import type { IrBlock, IrExpr, IrFunction, IrModule, IrStmt } from './ir';
import type {
  ConversionMode,
  Diagnostic,
  OwnershipRecord,
  TargetSpec,
  TypeMappingRecord,
  UnsupportedFeature,
} from './types';
import { mapCppTypeToRust } from './typeSystem';

const MUTATING_METHODS = new Set([
  'push_back', 'pop_back', 'push_front', 'pop_front', 'insert', 'erase', 'clear',
  'resize', 'reserve', 'append', 'push', 'pop', 'emplace', 'emplace_back',
  'sort', 'reverse', 'swap', 'reset', 'store', 'fetch_add', 'fetch_sub', 'lock', 'unlock',
]);

const THREAD_KEYWORDS = new Set([
  'std::thread', 'thread', 'std::async', 'async', 'std::mutex', 'mutex',
  'std::lock_guard', 'lock_guard', 'std::unique_lock', 'unique_lock',
  'std::condition_variable', 'condition_variable', 'std::atomic', 'atomic',
]);

export interface AnalysisResult {
  mutatedVars: Map<string, Set<string>>; // fn.id -> Set<varName>
  ownership: OwnershipRecord[];
  typeMappings: TypeMappingRecord[];
  diagnostics: Diagnostic[];
  unsupported: UnsupportedFeature[];
  usesConcurrency: boolean;
  usesExceptions: boolean;
  unsafeRequiredCount: number;
}

function exprMentionsThread(e?: IrExpr): boolean {
  if (!e) return false;
  switch (e.kind) {
    case 'ident':
      return THREAD_KEYWORDS.has(e.name);
    case 'call':
      return exprMentionsThread(e.callee) || e.args.some(exprMentionsThread);
    case 'binary':
      return exprMentionsThread(e.left) || exprMentionsThread(e.right);
    case 'unary':
      return exprMentionsThread(e.operand);
    case 'member':
      return exprMentionsThread(e.object);
    case 'lambda':
      return blockMentionsThread(e.body);
    default:
      return false;
  }
}

function blockMentionsThread(b?: IrBlock): boolean {
  if (!b) return false;
  for (const s of b.stmts) {
    if (s.kind === 'var_decl') {
      if (THREAD_KEYWORDS.has(s.decl.type.base) || exprMentionsThread(s.decl.init)) return true;
    } else if (s.kind === 'expr' && exprMentionsThread(s.expr)) return true;
    else if (s.kind === 'block' && blockMentionsThread(s)) return true;
    else if (s.kind === 'if') {
      if (s.thenBranch.kind === 'block' && blockMentionsThread(s.thenBranch)) return true;
      if (s.elseBranch?.kind === 'block' && blockMentionsThread(s.elseBranch)) return true;
    }
  }
  return false;
}

function collectMutationsInExpr(e: IrExpr | undefined, mutated: Set<string>, parentAssignTarget = false) {
  if (!e) return;
  switch (e.kind) {
    case 'ident':
      if (parentAssignTarget) mutated.add(e.name);
      break;
    case 'binary':
      if (['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='].includes(e.op)) {
        if (e.left.kind === 'ident') mutated.add(e.left.name);
        else if (e.left.kind === 'index' && e.left.object.kind === 'ident') mutated.add(e.left.object.name);
        else if (e.left.kind === 'member' && e.left.object.kind === 'ident') mutated.add(e.left.object.name);
        collectMutationsInExpr(e.left, mutated, false);
        collectMutationsInExpr(e.right, mutated, false);
      } else {
        collectMutationsInExpr(e.left, mutated, false);
        collectMutationsInExpr(e.right, mutated, false);
      }
      break;
    case 'unary':
      if (e.op === '++' || e.op === '--') {
        if (e.operand.kind === 'ident') mutated.add(e.operand.name);
        else if (e.operand.kind === 'member' && e.operand.object.kind === 'ident') mutated.add(e.operand.object.name);
      }
      collectMutationsInExpr(e.operand, mutated, false);
      break;
    case 'call':
      if (e.callee.kind === 'member' && MUTATING_METHODS.has(e.callee.member)) {
        if (e.callee.object.kind === 'ident') mutated.add(e.callee.object.name);
      }
      // std::sort(v.begin(), v.end()) or std::reverse(v.begin(), v.end())
      if (e.callee.kind === 'ident' && (e.callee.name === 'std::sort' || e.callee.name === 'sort' || e.callee.name === 'std::reverse' || e.callee.name === 'reverse')) {
        const first = e.args[0];
        if (first?.kind === 'call' && first.callee.kind === 'member' && first.callee.object.kind === 'ident') {
          mutated.add(first.callee.object.name);
        }
      }
      // std::cin >> x mutates x
      if (e.callee.kind === 'ident') {
        collectMutationsInExpr(e.callee, mutated, false);
      }
      for (const a of e.args) collectMutationsInExpr(a, mutated, false);
      break;
    case 'ternary':
      collectMutationsInExpr(e.cond, mutated, false);
      collectMutationsInExpr(e.thenExpr, mutated, false);
      collectMutationsInExpr(e.elseExpr, mutated, false);
      break;
    case 'member':
      collectMutationsInExpr(e.object, mutated, false);
      break;
    case 'index':
      collectMutationsInExpr(e.object, mutated, false);
      collectMutationsInExpr(e.index, mutated, false);
      break;
    case 'cast':
      collectMutationsInExpr(e.expr, mutated, false);
      break;
    case 'init_list':
      for (const el of e.elements) collectMutationsInExpr(el, mutated, false);
      break;
    case 'alloc':
      for (const a of e.args) collectMutationsInExpr(a, mutated, false);
      if (e.arraySize) collectMutationsInExpr(e.arraySize, mutated, false);
      break;
    case 'dealloc':
      collectMutationsInExpr(e.operand, mutated, false);
      break;
    case 'lambda':
      collectMutationsInBlock(e.body, mutated);
      break;
  }
}

function collectCinTargets(e: IrExpr | undefined, mutated: Set<string>) {
  if (!e) return;
  if (e.kind === 'binary' && e.op === '>>') {
    if (e.right.kind === 'ident') mutated.add(e.right.name);
    collectCinTargets(e.left, mutated);
  }
}

function collectMutationsInStmt(s: IrStmt, mutated: Set<string>) {
  switch (s.kind) {
    case 'block':
      collectMutationsInBlock(s, mutated);
      break;
    case 'var_decl':
      collectMutationsInExpr(s.decl.init, mutated);
      break;
    case 'expr':
      collectMutationsInExpr(s.expr, mutated);
      if (s.expr.kind === 'binary' && s.expr.op === '>>') {
        collectCinTargets(s.expr, mutated);
      }
      break;
    case 'return':
    case 'throw':
      collectMutationsInExpr(s.value, mutated);
      break;
    case 'if':
      collectMutationsInExpr(s.cond, mutated);
      collectMutationsInStmt(s.thenBranch, mutated);
      if (s.elseBranch) collectMutationsInStmt(s.elseBranch, mutated);
      break;
    case 'while':
    case 'do_while':
      collectMutationsInExpr(s.cond, mutated);
      collectMutationsInStmt(s.body, mutated);
      break;
    case 'for':
      if (s.init) collectMutationsInStmt(s.init, mutated);
      collectMutationsInExpr(s.cond, mutated);
      collectMutationsInExpr(s.step, mutated);
      collectMutationsInStmt(s.body, mutated);
      break;
    case 'range_for':
      collectMutationsInExpr(s.iterable, mutated);
      collectMutationsInStmt(s.body, mutated);
      break;
    case 'switch':
      collectMutationsInExpr(s.expr, mutated);
      for (const c of s.cases) {
        for (const st of c.stmts) collectMutationsInStmt(st, mutated);
      }
      break;
    case 'try':
      collectMutationsInBlock(s.body, mutated);
      for (const c of s.catches) collectMutationsInBlock(c.body, mutated);
      break;
    case 'label':
      collectMutationsInStmt(s.stmt, mutated);
      break;
  }
}

function collectMutationsInBlock(b: IrBlock, mutated: Set<string>) {
  for (const s of b.stmts) collectMutationsInStmt(s, mutated);
}

export function analyzeModule(
  mod: IrModule,
  target: TargetSpec,
  mode: ConversionMode
): AnalysisResult {
  const mutatedVars = new Map<string, Set<string>>();
  const ownership: OwnershipRecord[] = [];
  const typeMappings: TypeMappingRecord[] = [];
  const diagnostics: Diagnostic[] = [];
  const unsupported: UnsupportedFeature[] = [];
  let usesConcurrency = false;
  let usesExceptions = false;
  let unsafeRequiredCount = 0;

  function recordTypeMapping(cppRaw: string, ty: Parameters<typeof mapCppTypeToRust>[0], span?: Parameters<typeof mapCppTypeToRust>[0] extends never ? never : IrFunction['span']) {
    const mapped = mapCppTypeToRust(ty, target, mode, usesConcurrency);
    if (!typeMappings.some((tm) => tm.cppType === cppRaw && tm.rustType === mapped.rustType)) {
      typeMappings.push({
        cppType: cppRaw,
        rustType: mapped.rustType,
        targetTriple: target.triple,
        compatibility: mapped.compatibility,
        notes: mapped.notes,
        span,
      });
    }
  }

  function scanStmtSafety(s: IrStmt, fnName: string, scope: string, mutated: Set<string>) {
    switch (s.kind) {
      case 'block':
        for (const st of s.stmts) scanStmtSafety(st, fnName, scope, mutated);
        break;
      case 'var_decl': {
        const d = s.decl;
        const isMut = mutated.has(d.name);
        d.ownership.mutable = isMut;
        d.ownership.threadShared = usesConcurrency && d.ownership.kind === 'shared_rc';
        if (d.ownership.threadShared) d.ownership.kind = 'shared_arc';

        recordTypeMapping(d.type.cppRaw, d.type, d.span);

        if (d.type.pointerDepth > 0 && !(d.type.base === 'char' && d.type.isConst && d.type.pointerDepth === 1)) {
          unsafeRequiredCount++;
          const safetyState = mode === 'strict' ? 'rejected' : mode === 'compat' ? 'unsafe-required' : 'manual-review';
          d.safety = { level: safetyState === 'rejected' ? 'manual-review' : safetyState, reasons: ['Raw pointer cannot be proven memory-safe'] };
          ownership.push({
            id: `own-${fnName}-${d.name}-${d.span.line}`,
            symbol: d.name,
            scope,
            cppConstruct: d.type.cppRaw,
            rustStrategy: mode === 'compat' ? `${d.type.isConst ? '*const' : '*mut'} (scoped unsafe)` : 'Manual review (Option<&T> / Box<T>)',
            mutability: isMut ? 'mutable' : 'immutable',
            safety: mode === 'strict' ? 'rejected' : mode === 'compat' ? 'unsafe-scoped' : 'manual-review',
            justification: 'Raw pointer may be null, aliased, or undergo pointer arithmetic; refusing blind conversion to &T.',
            span: d.span,
          });
          diagnostics.push({
            id: `own-raw-${d.name}-${d.span.line}`,
            code: 'OWN001',
            severity: mode === 'strict' ? 'error' : 'warning',
            stage: 'Ownership Analysis',
            message: `Raw pointer "${d.name}" (${d.type.cppRaw}) in ${fnName} cannot be proven safe.`,
            span: d.span,
            feature: 'raw_pointer',
            requiresUnsafe: true,
            requiresManualReview: mode !== 'compat',
            hint: mode === 'compat'
              ? 'Preserved as raw pointer with documented SAFETY block.'
              : 'Replace with std::unique_ptr, std::shared_ptr, std::optional, or reference where possible.',
          });
        } else if (d.type.base.includes('unique_ptr')) {
          ownership.push({
            id: `own-${fnName}-${d.name}-${d.span.line}`,
            symbol: d.name,
            scope,
            cppConstruct: d.type.cppRaw,
            rustStrategy: 'Box<T>',
            mutability: isMut ? 'mutable' : 'immutable',
            safety: 'safe',
            justification: 'Unique heap ownership transfers cleanly to Rust Box<T> with deterministic Drop.',
            span: d.span,
          });
        } else if (d.type.base.includes('shared_ptr')) {
          const arc = usesConcurrency;
          ownership.push({
            id: `own-${fnName}-${d.name}-${d.span.line}`,
            symbol: d.name,
            scope,
            cppConstruct: d.type.cppRaw,
            rustStrategy: arc ? 'Arc<T>' : 'Rc<T>',
            mutability: isMut ? 'mutable' : 'immutable',
            safety: 'safe',
            justification: arc
              ? 'Shared ownership crosses thread boundary; selected thread-safe Arc<T>.'
              : 'Single-threaded shared ownership detected; selected Rc<T>.',
            span: d.span,
          });
        } else if (d.type.base.includes('weak_ptr')) {
          ownership.push({
            id: `own-${fnName}-${d.name}-${d.span.line}`,
            symbol: d.name,
            scope,
            cppConstruct: d.type.cppRaw,
            rustStrategy: usesConcurrency ? 'sync::Weak<T>' : 'rc::Weak<T>',
            mutability: isMut ? 'mutable' : 'immutable',
            safety: 'safe',
            justification: 'Non-owning cycle-breaking pointer mapped to Weak<T>.',
            span: d.span,
          });
        } else if (d.init?.kind === 'alloc') {
          ownership.push({
            id: `own-new-${fnName}-${d.name}-${d.span.line}`,
            symbol: d.name,
            scope,
            cppConstruct: 'new / delete',
            rustStrategy: 'Box::new(...) / Vec::with_capacity(...)',
            mutability: isMut ? 'mutable' : 'immutable',
            safety: mode === 'strict' ? 'rejected' : 'manual-review',
            justification: 'Manual heap allocation detected; prefer Box<T> or Vec<T> to guarantee automatic Drop.',
            span: d.span,
          });
        } else {
          ownership.push({
            id: `own-val-${fnName}-${d.name}-${d.span.line}`,
            symbol: d.name,
            scope,
            cppConstruct: d.type.cppRaw,
            rustStrategy: d.type.isRef ? (d.type.isConst ? '&T' : '&mut T') : isMut ? 'let mut' : 'let',
            mutability: isMut ? 'mutable' : 'immutable',
            safety: 'safe',
            justification: isMut
              ? 'Binding mutated in body (assignment, increment, or mutating method call).'
              : 'Binding never mutated after initialization; emitted as immutable.',
            span: d.span,
          });
        }

        if (d.init?.kind === 'dealloc') {
          diagnostics.push({
            id: `own-del-${d.span.line}`,
            code: 'OWN002',
            severity: mode === 'strict' ? 'error' : 'warning',
            stage: 'Ownership Analysis',
            message: `Manual delete detected; Rust drops owned values automatically.`,
            span: d.span,
            feature: 'manual_delete',
            requiresManualReview: true,
          });
        }
        break;
      }
      case 'expr': {
        if (s.expr.kind === 'dealloc') {
          diagnostics.push({
            id: `own-del-stmt-${s.span.line}`,
            code: 'OWN002',
            severity: mode === 'strict' ? 'error' : 'warning',
            stage: 'Ownership Analysis',
            message: `Manual delete expression in ${fnName} has no direct Rust equivalent (handled by Drop).`,
            span: s.span,
            feature: 'manual_delete',
            requiresManualReview: true,
          });
        }
        if (s.expr.kind === 'unary' && s.expr.op === '*' && mode === 'strict') {
          unsafeRequiredCount++;
          diagnostics.push({
            id: `own-deref-${s.span.line}`,
            code: 'OWN003',
            severity: 'error',
            stage: 'Ownership Analysis',
            message: `Pointer dereference in ${fnName} requires unsafe Rust in Strict Mode.`,
            span: s.span,
            feature: 'raw_pointer_deref',
            requiresUnsafe: true,
          });
        }
        if (s.expr.kind === 'cast' && s.expr.castKind === 'reinterpret_cast') {
          unsafeRequiredCount++;
          diagnostics.push({
            id: `safe-reint-${s.span.line}`,
            code: 'SAFE001',
            severity: mode === 'strict' ? 'error' : 'warning',
            stage: 'Safety Analysis',
            message: `reinterpret_cast in ${fnName} bypasses type safety; use explicit transmute/bytemuck only after audit.`,
            span: s.span,
            feature: 'reinterpret_cast',
            requiresUnsafe: true,
          });
          unsupported.push({
            feature: 'reinterpret_cast',
            rawText: 'reinterpret_cast',
            reason: 'Type-punning cast violates safe Rust aliasing and alignment guarantees.',
            span: s.span,
          } as unknown as UnsupportedFeature);
        }
        break;
      }
      case 'goto': {
        unsupported.push({
          feature: 'goto',
          file: s.span.file,
          line: s.span.line,
          column: s.span.column,
          reason: `Unstructured jump "goto ${s.label}" has no direct Rust statement equivalent.`,
          severity: mode === 'strict' ? 'error' : 'warning',
        });
        diagnostics.push({
          id: `cfg-goto-${s.span.line}`,
          code: 'CFG001',
          severity: mode === 'strict' ? 'error' : 'warning',
          stage: 'Control Flow Analysis',
          message: `Unstructured goto "${s.label}" in ${fnName}; refactor into labeled loop/break or state machine.`,
          span: s.span,
          feature: 'goto',
          requiresManualReview: true,
        });
        break;
      }
      case 'switch': {
        const hasFall = s.cases.some((c) => c.hasFallthrough);
        if (hasFall) {
          diagnostics.push({
            id: `cfg-fall-${s.span.line}`,
            code: 'CFG002',
            severity: 'warning',
            stage: 'Control Flow Analysis',
            message: `Switch statement in ${fnName} contains implicit case fallthrough; Rust match arms do not fall through.`,
            span: s.span,
            feature: 'switch_fallthrough',
            requiresManualReview: true,
          });
        }
        for (const c of s.cases) {
          for (const st of c.stmts) scanStmtSafety(st, fnName, scope, mutated);
        }
        break;
      }
      case 'try': {
        usesExceptions = true;
        diagnostics.push({
          id: `exc-try-${s.span.line}`,
          code: 'EXC001',
          severity: mode === 'strict' ? 'error' : 'warning',
          stage: 'Exception Analysis',
          message: `try/catch block in ${fnName} mapped to Result/closure compatibility pattern; unwinding semantics differ from C++.`,
          span: s.span,
          feature: 'exceptions',
          requiresManualReview: true,
        });
        scanStmtSafety(s.body, fnName, scope, mutated);
        for (const c of s.catches) scanStmtSafety(c.body, fnName, scope, mutated);
        break;
      }
      case 'throw': {
        usesExceptions = true;
        diagnostics.push({
          id: `exc-throw-${s.span.line}`,
          code: 'EXC002',
          severity: mode === 'strict' ? 'error' : 'warning',
          stage: 'Exception Analysis',
          message: `throw statement in ${fnName} lowered to Err(...) return path where supported; verify RAII unwinding order.`,
          span: s.span,
          feature: 'exceptions',
          requiresManualReview: true,
        });
        break;
      }
      case 'if':
        scanStmtSafety(s.thenBranch, fnName, scope, mutated);
        if (s.elseBranch) scanStmtSafety(s.elseBranch, fnName, scope, mutated);
        break;
      case 'while':
      case 'do_while':
      case 'for':
      case 'range_for':
        if (s.kind === 'for' && s.init) scanStmtSafety(s.init, fnName, scope, mutated);
        scanStmtSafety(s.body, fnName, scope, mutated);
        break;
      case 'label':
        scanStmtSafety(s.stmt, fnName, scope, mutated);
        break;
    }
  }

  function analyzeFunction(fn: IrFunction, scope: string) {
    if (blockMentionsThread(fn.body)) usesConcurrency = true;
    const mutated = new Set<string>();
    if (fn.body) collectMutationsInBlock(fn.body, mutated);
    mutatedVars.set(fn.id, mutated);

    recordTypeMapping(fn.returnType.cppRaw, fn.returnType, fn.span);
    for (const p of fn.params) {
      recordTypeMapping(p.type.cppRaw, p.type, p.span);
      if (p.type.pointerDepth > 0 && !(p.type.base === 'char' && p.type.isConst && p.type.pointerDepth === 1)) {
        unsafeRequiredCount++;
        ownership.push({
          id: `own-param-${fn.name}-${p.name}`,
          symbol: p.name,
          scope: `${scope}${fn.name}`,
          cppConstruct: p.type.cppRaw,
          rustStrategy: mode === 'compat' ? `${p.type.isConst ? '*const' : '*mut'} (raw ptr)` : 'Manual review (&T / Option<&T>)',
          mutability: p.type.isConst ? 'immutable' : 'mutable',
          safety: mode === 'strict' ? 'rejected' : mode === 'compat' ? 'unsafe-scoped' : 'manual-review',
          justification: 'Raw pointer parameter lacks nullability and lifetime guarantees.',
          span: p.span,
        });
        diagnostics.push({
          id: `own-param-ptr-${fn.name}-${p.name}`,
          code: 'OWN004',
          severity: mode === 'strict' ? 'error' : 'warning',
          stage: 'Ownership Analysis',
          message: `Raw pointer parameter "${p.name}: ${p.type.cppRaw}" in "${fn.name}" requires safety review.`,
          span: p.span,
          feature: 'raw_pointer',
          requiresUnsafe: true,
        });
      }
    }

    if (fn.body) scanStmtSafety(fn.body, fn.name, `${scope}${fn.name}`, mutated);

    // Control flow check: non-void function missing return
    if (
      fn.body &&
      !fn.isConstructor &&
      !fn.isDestructor &&
      fn.name !== 'main' &&
      fn.returnType.base !== 'void' &&
      fn.body.stmts.length > 0 &&
      !fn.body.stmts.some((s) => s.kind === 'return' || s.kind === 'if' || s.kind === 'switch' || s.kind === 'try')
    ) {
      diagnostics.push({
        id: `cfg-ret-${fn.name}`,
        code: 'CFG003',
        severity: 'warning',
        stage: 'Control Flow Analysis',
        message: `Non-void function "${fn.name}" may be missing a return statement on some control-flow path.`,
        span: fn.span,
      });
    }
  }

  function visitModule(m: IrModule, scope: string) {
    // First pass: detect concurrency usage across module
    for (const fn of m.functions) {
      if (blockMentionsThread(fn.body)) usesConcurrency = true;
    }
    for (const cls of m.classes) {
      for (const meth of cls.methods) {
        if (blockMentionsThread(meth.body)) usesConcurrency = true;
      }
    }

    for (const fn of m.functions) analyzeFunction(fn, scope);
    for (const cls of m.classes) {
      if (cls.bases.length > 0) {
        diagnostics.push({
          id: `oop-inh-${cls.name}`,
          code: 'OOP001',
          severity: 'info',
          stage: 'Type Analysis',
          message: `Class "${cls.name}" inherits from ${cls.bases.map((b) => b.name).join(', ')}; translated via composition field + trait implementation (Rust has no native class inheritance).`,
          span: cls.span,
        });
      }
      if (cls.friends.length > 0) {
        diagnostics.push({
          id: `oop-friend-${cls.name}`,
          code: 'OOP002',
          severity: 'warning',
          stage: 'Type Analysis',
          message: `Class "${cls.name}" declares friend(s); use pub(crate) visibility carefully to preserve encapsulation.`,
          span: cls.span,
        });
      }
      for (const f of cls.fields) recordTypeMapping(f.type.cppRaw, f.type, f.span);
      for (const meth of cls.methods) analyzeFunction(meth, `${scope}${cls.name}::`);
    }
    for (const u of m.unsupported) {
      unsupported.push({
        feature: u.feature,
        file: u.span.file,
        line: u.span.line,
        column: u.span.column,
        reason: u.reason,
        severity: mode === 'strict' ? 'error' : 'warning',
      });
    }
    for (const sub of m.submodules) visitModule(sub, `${scope}${sub.name}::`);
  }

  visitModule(mod, '');

  // Normalize any pushed unsupported entries
  const normalizedUnsupported: UnsupportedFeature[] = unsupported
    .filter((u): u is UnsupportedFeature => typeof u.file === 'string')
    .concat(
      unsupported
        .filter((u) => typeof (u as unknown as { span?: { file: string; line: number; column: number } }).span !== 'undefined' && !u.file)
        .map((u) => {
          const sp = (u as unknown as { span: { file: string; line: number; column: number } }).span;
          return {
            feature: u.feature,
            file: sp.file,
            line: sp.line,
            column: sp.column,
            reason: u.reason,
            severity: mode === 'strict' ? 'error' as const : 'warning' as const,
          };
        })
    );

  return {
    mutatedVars,
    ownership,
    typeMappings,
    diagnostics,
    unsupported: normalizedUnsupported,
    usesConcurrency,
    usesExceptions,
    unsafeRequiredCount,
  };
}
