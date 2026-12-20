import type {
  CppClassDecl,
  CppDecl,
  CppEnumDecl,
  CppExpr,
  CppFunctionDecl,
  CppStmt,
  CppTranslationUnit,
  CppTypeRef,
} from './ast';
import type { Diagnostic, SourceSpan } from './types';

export interface IrType {
  id: string;
  cppRaw: string;
  base: string;
  isConst: boolean;
  isVolatile: boolean;
  pointerDepth: number;
  isRef: boolean;
  isRvalueRef: boolean;
  templateArgs: IrType[];
  arraySize?: string;
}

export interface IrOwnershipMeta {
  kind: 'owned' | 'borrowed' | 'borrowed_mut' | 'unique_heap' | 'shared_rc' | 'shared_arc' | 'weak' | 'raw_ptr' | 'value';
  mutable: boolean;
  nullable: boolean;
  escapes: boolean;
  threadShared: boolean;
}

export interface IrSafetyMeta {
  level: 'safe' | 'unsafe-required' | 'manual-review';
  reasons: string[];
}

export interface IrParam {
  name: string;
  type: IrType;
  ownership: IrOwnershipMeta;
  defaultValue?: IrExpr;
  span: SourceSpan;
}

export interface IrVarDecl {
  name: string;
  type: IrType;
  init?: IrExpr;
  isStatic: boolean;
  isConstexpr: boolean;
  ownership: IrOwnershipMeta;
  safety: IrSafetyMeta;
  span: SourceSpan;
}

export type IrExpr =
  | { kind: 'literal'; litType: 'int' | 'float' | 'string' | 'char' | 'bool' | 'nullptr'; value: string; suffix?: string; span: SourceSpan }
  | { kind: 'ident'; name: string; span: SourceSpan }
  | { kind: 'binary'; op: string; left: IrExpr; right: IrExpr; span: SourceSpan }
  | { kind: 'unary'; op: string; operand: IrExpr; prefix: boolean; span: SourceSpan }
  | { kind: 'ternary'; cond: IrExpr; thenExpr: IrExpr; elseExpr: IrExpr; span: SourceSpan }
  | { kind: 'call'; callee: IrExpr; args: IrExpr[]; templateArgs?: string[]; span: SourceSpan }
  | { kind: 'member'; object: IrExpr; member: string; isArrow: boolean; span: SourceSpan }
  | { kind: 'index'; object: IrExpr; index: IrExpr; span: SourceSpan }
  | { kind: 'cast'; castKind: string; targetType: IrType; expr: IrExpr; span: SourceSpan }
  | { kind: 'init_list'; elements: IrExpr[]; span: SourceSpan }
  | { kind: 'alloc'; targetType: IrType; args: IrExpr[]; isArray: boolean; arraySize?: IrExpr; span: SourceSpan }
  | { kind: 'dealloc'; operand: IrExpr; isArray: boolean; span: SourceSpan }
  | { kind: 'sizeof'; operandText: string; span: SourceSpan }
  | { kind: 'lambda'; capture: string; params: IrParam[]; returnType?: IrType; body: IrBlock; span: SourceSpan }
  | { kind: 'raw'; text: string; span: SourceSpan };

export type IrStmt =
  | IrBlock
  | { kind: 'var_decl'; decl: IrVarDecl; span: SourceSpan }
  | { kind: 'expr'; expr: IrExpr; span: SourceSpan }
  | { kind: 'return'; value?: IrExpr; span: SourceSpan }
  | { kind: 'if'; cond: IrExpr; thenBranch: IrStmt; elseBranch?: IrStmt; span: SourceSpan }
  | { kind: 'while'; cond: IrExpr; body: IrStmt; span: SourceSpan }
  | { kind: 'do_while'; body: IrStmt; cond: IrExpr; span: SourceSpan }
  | { kind: 'for'; init?: IrStmt; cond?: IrExpr; step?: IrExpr; body: IrStmt; span: SourceSpan }
  | { kind: 'range_for'; varType: IrType; varName: string; isRef: boolean; isConst: boolean; iterable: IrExpr; body: IrStmt; span: SourceSpan }
  | { kind: 'switch'; expr: IrExpr; cases: { test?: IrExpr; stmts: IrStmt[]; hasFallthrough: boolean; span: SourceSpan }[]; span: SourceSpan }
  | { kind: 'try'; body: IrBlock; catches: { paramType?: IrType; paramName?: string; isCatchAll: boolean; body: IrBlock; span: SourceSpan }[]; span: SourceSpan }
  | { kind: 'throw'; value?: IrExpr; span: SourceSpan }
  | { kind: 'break'; span: SourceSpan }
  | { kind: 'continue'; span: SourceSpan }
  | { kind: 'goto'; label: string; span: SourceSpan }
  | { kind: 'label'; label: string; stmt: IrStmt; span: SourceSpan }
  | { kind: 'empty'; span: SourceSpan };

export interface IrBlock {
  kind: 'block';
  stmts: IrStmt[];
  span: SourceSpan;
}

export interface IrFunction {
  id: string;
  name: string;
  rustName: string;
  returnType: IrType;
  params: IrParam[];
  body?: IrBlock;
  templateParams: { kind: 'type' | 'nontype'; name: string; typeName?: string }[];
  isStatic: boolean;
  isConst: boolean;
  isVirtual: boolean;
  isOverride: boolean;
  isPureVirtual: boolean;
  isConstructor: boolean;
  isDestructor: boolean;
  isOperator: boolean;
  isVariadic: boolean;
  throwsExceptions: boolean;
  memberInitList: { name: string; args: IrExpr[] }[];
  ownerClass?: string;
  access?: 'public' | 'private' | 'protected';
  safety: IrSafetyMeta;
  span: SourceSpan;
}

export interface IrField {
  name: string;
  type: IrType;
  init?: IrExpr;
  isStatic: boolean;
  access: 'public' | 'private' | 'protected';
  span: SourceSpan;
}

export interface IrClass {
  id: string;
  name: string;
  isStruct: boolean;
  bases: { access: string; name: string; isVirtual: boolean }[];
  fields: IrField[];
  methods: IrFunction[];
  templateParams: { kind: 'type' | 'nontype'; name: string; typeName?: string }[];
  hasVirtual: boolean;
  isAbstract: boolean;
  friends: string[];
  hasDestructor: boolean;
  span: SourceSpan;
}

export interface IrEnum {
  id: string;
  name: string;
  isScoped: boolean;
  underlyingType?: string;
  variants: { name: string; value?: IrExpr; span: SourceSpan }[];
  span: SourceSpan;
}

export interface IrUnsupported {
  feature: string;
  rawText: string;
  reason: string;
  span: SourceSpan;
}

export interface IrModule {
  id: string;
  sourceFile: string;
  name: string;
  namespace?: string;
  submodules: IrModule[];
  functions: IrFunction[];
  classes: IrClass[];
  enums: IrEnum[];
  globals: IrVarDecl[];
  typeAliases: { alias: string; target: IrType; span: SourceSpan }[];
  usingNamespaces: string[];
  unsupported: IrUnsupported[];
}

let typeCounter = 0;

function lowerType(t: CppTypeRef): IrType {
  typeCounter++;
  return {
    id: `T${typeCounter}`,
    cppRaw: t.raw,
    base: t.base,
    isConst: t.isConst,
    isVolatile: t.isVolatile,
    pointerDepth: t.pointerDepth,
    isRef: t.isRef,
    isRvalueRef: t.isRvalueRef,
    templateArgs: t.templateArgs.map(lowerType),
    arraySize: t.arraySize,
  };
}

function defaultOwnership(t: IrType): IrOwnershipMeta {
  if (t.base === 'std::unique_ptr' || t.base === 'unique_ptr') {
    return { kind: 'unique_heap', mutable: !t.isConst, nullable: true, escapes: false, threadShared: false };
  }
  if (t.base === 'std::shared_ptr' || t.base === 'shared_ptr') {
    return { kind: 'shared_rc', mutable: !t.isConst, nullable: true, escapes: true, threadShared: false };
  }
  if (t.base === 'std::weak_ptr' || t.base === 'weak_ptr') {
    return { kind: 'weak', mutable: false, nullable: true, escapes: true, threadShared: false };
  }
  if (t.pointerDepth > 0) {
    return { kind: 'raw_ptr', mutable: !t.isConst, nullable: true, escapes: false, threadShared: false };
  }
  if (t.isRef) {
    return { kind: t.isConst ? 'borrowed' : 'borrowed_mut', mutable: !t.isConst, nullable: false, escapes: false, threadShared: false };
  }
  return { kind: 'value', mutable: false, nullable: false, escapes: false, threadShared: false };
}

function lowerExpr(e: CppExpr): IrExpr {
  switch (e.kind) {
    case 'literal':
    case 'ident':
    case 'sizeof':
    case 'raw':
      return { ...e };
    case 'binary':
      return { kind: 'binary', op: e.op, left: lowerExpr(e.left), right: lowerExpr(e.right), span: e.span };
    case 'unary':
      return { kind: 'unary', op: e.op, operand: lowerExpr(e.operand), prefix: e.prefix, span: e.span };
    case 'ternary':
      return { kind: 'ternary', cond: lowerExpr(e.cond), thenExpr: lowerExpr(e.thenExpr), elseExpr: lowerExpr(e.elseExpr), span: e.span };
    case 'call':
      return { kind: 'call', callee: lowerExpr(e.callee), args: e.args.map(lowerExpr), templateArgs: e.templateArgs, span: e.span };
    case 'member':
      return { kind: 'member', object: lowerExpr(e.object), member: e.member, isArrow: e.isArrow, span: e.span };
    case 'index':
      return { kind: 'index', object: lowerExpr(e.object), index: lowerExpr(e.index), span: e.span };
    case 'cast':
      return { kind: 'cast', castKind: e.castKind, targetType: lowerType(e.targetType), expr: lowerExpr(e.expr), span: e.span };
    case 'init_list':
      return { kind: 'init_list', elements: e.elements.map(lowerExpr), span: e.span };
    case 'new':
      return {
        kind: 'alloc',
        targetType: lowerType(e.targetType),
        args: e.args.map(lowerExpr),
        isArray: e.isArray,
        arraySize: e.arraySize ? lowerExpr(e.arraySize) : undefined,
        span: e.span,
      };
    case 'delete':
      return { kind: 'dealloc', operand: lowerExpr(e.operand), isArray: e.isArray, span: e.span };
    case 'lambda':
      return {
        kind: 'lambda',
        capture: e.capture,
        params: e.params.map((p) => {
          const ty = lowerType(p.type);
          return { name: p.name, type: ty, ownership: defaultOwnership(ty), span: p.span };
        }),
        returnType: e.returnType ? lowerType(e.returnType) : undefined,
        body: lowerBlock(e.body),
        span: e.span,
      };
  }
}

function lowerStmt(s: CppStmt): IrStmt {
  switch (s.kind) {
    case 'block':
      return lowerBlock(s);
    case 'var_decl': {
      const ty = lowerType(s.decl.type);
      return {
        kind: 'var_decl',
        decl: {
          name: s.decl.name,
          type: ty,
          init: s.decl.init ? lowerExpr(s.decl.init) : undefined,
          isStatic: s.decl.isStatic,
          isConstexpr: s.decl.isConstexpr,
          ownership: defaultOwnership(ty),
          safety: { level: 'safe', reasons: [] },
          span: s.decl.span,
        },
        span: s.span,
      };
    }
    case 'expr':
      return { kind: 'expr', expr: lowerExpr(s.expr), span: s.span };
    case 'return':
      return { kind: 'return', value: s.value ? lowerExpr(s.value) : undefined, span: s.span };
    case 'if':
      return { kind: 'if', cond: lowerExpr(s.cond), thenBranch: lowerStmt(s.thenBranch), elseBranch: s.elseBranch ? lowerStmt(s.elseBranch) : undefined, span: s.span };
    case 'while':
      return { kind: 'while', cond: lowerExpr(s.cond), body: lowerStmt(s.body), span: s.span };
    case 'do_while':
      return { kind: 'do_while', body: lowerStmt(s.body), cond: lowerExpr(s.cond), span: s.span };
    case 'for':
      return {
        kind: 'for',
        init: s.init ? lowerStmt(s.init) : undefined,
        cond: s.cond ? lowerExpr(s.cond) : undefined,
        step: s.step ? lowerExpr(s.step) : undefined,
        body: lowerStmt(s.body),
        span: s.span,
      };
    case 'range_for':
      return {
        kind: 'range_for',
        varType: lowerType(s.varType),
        varName: s.varName,
        isRef: s.isRef,
        isConst: s.isConst,
        iterable: lowerExpr(s.iterable),
        body: lowerStmt(s.body),
        span: s.span,
      };
    case 'switch':
      return {
        kind: 'switch',
        expr: lowerExpr(s.expr),
        cases: s.cases.map((c) => ({
          test: c.test ? lowerExpr(c.test) : undefined,
          stmts: c.stmts.map(lowerStmt),
          hasFallthrough: c.hasFallthrough,
          span: c.span,
        })),
        span: s.span,
      };
    case 'try':
      return {
        kind: 'try',
        body: lowerBlock(s.body),
        catches: s.catches.map((c) => ({
          paramType: c.paramType ? lowerType(c.paramType) : undefined,
          paramName: c.paramName,
          isCatchAll: c.isCatchAll,
          body: lowerBlock(c.body),
          span: c.span,
        })),
        span: s.span,
      };
    case 'throw':
      return { kind: 'throw', value: s.value ? lowerExpr(s.value) : undefined, span: s.span };
    case 'break':
      return { kind: 'break', span: s.span };
    case 'continue':
      return { kind: 'continue', span: s.span };
    case 'goto':
      return { kind: 'goto', label: s.label, span: s.span };
    case 'label':
      return { kind: 'label', label: s.label, stmt: lowerStmt(s.stmt), span: s.span };
    case 'empty':
      return { kind: 'empty', span: s.span };
  }
}

function lowerBlock(b: { stmts: CppStmt[]; span: SourceSpan }): IrBlock {
  return { kind: 'block', stmts: b.stmts.map(lowerStmt), span: b.span };
}

function blockHasThrow(block?: IrBlock): boolean {
  if (!block) return false;
  for (const s of block.stmts) {
    if (s.kind === 'throw') return true;
    if (s.kind === 'block' && blockHasThrow(s)) return true;
    if (s.kind === 'if') {
      if (s.thenBranch.kind === 'block' && blockHasThrow(s.thenBranch)) return true;
      if (s.elseBranch?.kind === 'block' && blockHasThrow(s.elseBranch)) return true;
    }
    if ((s.kind === 'while' || s.kind === 'for' || s.kind === 'range_for' || s.kind === 'do_while') && s.body.kind === 'block' && blockHasThrow(s.body)) {
      return true;
    }
  }
  return false;
}

function lowerFunction(fn: CppFunctionDecl, idx: number): IrFunction {
  const body = fn.body ? lowerBlock(fn.body) : undefined;
  return {
    id: `fn_${fn.name}_${idx}`,
    name: fn.name,
    rustName: fn.name,
    returnType: lowerType(fn.returnType),
    params: fn.params.map((p) => {
      const ty = lowerType(p.type);
      return {
        name: p.name,
        type: ty,
        ownership: defaultOwnership(ty),
        defaultValue: p.defaultValue ? lowerExpr(p.defaultValue) : undefined,
        span: p.span,
      };
    }),
    body,
    templateParams: fn.templateParams.map((tp) => ({ kind: tp.kind, name: tp.name, typeName: tp.typeName })),
    isStatic: fn.isStatic,
    isConst: fn.isConst,
    isVirtual: fn.isVirtual,
    isOverride: fn.isOverride,
    isPureVirtual: fn.isPureVirtual,
    isConstructor: fn.isConstructor,
    isDestructor: fn.isDestructor,
    isOperator: fn.isOperator,
    isVariadic: fn.isVariadic,
    throwsExceptions: blockHasThrow(body),
    memberInitList: fn.memberInitList.map((m) => ({ name: m.name, args: m.args.map(lowerExpr) })),
    ownerClass: fn.ownerClass,
    access: fn.access,
    safety: { level: 'safe', reasons: [] },
    span: fn.span,
  };
}

function lowerClass(cls: CppClassDecl, idx: number): IrClass {
  return {
    id: `cls_${cls.name}_${idx}`,
    name: cls.name,
    isStruct: cls.kind === 'struct',
    bases: cls.bases.map((b) => ({ access: b.access, name: b.name, isVirtual: b.isVirtual })),
    fields: cls.fields.map((f) => ({
      name: f.name,
      type: lowerType(f.type),
      init: f.init ? lowerExpr(f.init) : undefined,
      isStatic: f.isStatic,
      access: f.access,
      span: f.span,
    })),
    methods: cls.methods.map((m, mi) => lowerFunction(m, idx * 100 + mi)),
    templateParams: cls.templateParams.map((tp) => ({ kind: tp.kind, name: tp.name, typeName: tp.typeName })),
    hasVirtual: cls.hasVirtual,
    isAbstract: cls.isAbstract,
    friends: cls.friends,
    hasDestructor: cls.methods.some((m) => m.isDestructor),
    span: cls.span,
  };
}

function lowerEnum(e: CppEnumDecl, idx: number): IrEnum {
  return {
    id: `enum_${e.name}_${idx}`,
    name: e.name,
    isScoped: e.isScoped,
    underlyingType: e.underlyingType,
    variants: e.variants.map((v) => ({ name: v.name, value: v.value ? lowerExpr(v.value) : undefined, span: v.span })),
    span: e.span,
  };
}

function populateModule(mod: IrModule, decls: CppDecl[], seed: number) {
  let fnIdx = seed;
  for (const d of decls) {
    switch (d.kind) {
      case 'namespace': {
        const sub: IrModule = {
          id: `mod_${d.name}_${fnIdx++}`,
          sourceFile: mod.sourceFile,
          name: d.name.replace(/::/g, '_'),
          namespace: d.name,
          submodules: [],
          functions: [],
          classes: [],
          enums: [],
          globals: [],
          typeAliases: [],
          usingNamespaces: [],
          unsupported: [],
        };
        populateModule(sub, d.decls, fnIdx * 10);
        mod.submodules.push(sub);
        break;
      }
      case 'function':
        mod.functions.push(lowerFunction(d, fnIdx++));
        break;
      case 'class':
      case 'struct':
        mod.classes.push(lowerClass(d, fnIdx++));
        break;
      case 'enum':
        mod.enums.push(lowerEnum(d, fnIdx++));
        break;
      case 'var': {
        const ty = lowerType(d.type);
        mod.globals.push({
          name: d.name,
          type: ty,
          init: d.init ? lowerExpr(d.init) : undefined,
          isStatic: d.isStatic,
          isConstexpr: d.isConstexpr,
          ownership: defaultOwnership(ty),
          safety: { level: 'safe', reasons: [] },
          span: d.span,
        });
        break;
      }
      case 'using':
        if (d.isNamespaceDirective) mod.usingNamespaces.push(d.target);
        else if (d.alias) {
          mod.typeAliases.push({
            alias: d.alias,
            target: {
              id: `TA_${++typeCounter}`,
              cppRaw: d.target,
              base: d.target.trim(),
              isConst: false,
              isVolatile: false,
              pointerDepth: 0,
              isRef: false,
              isRvalueRef: false,
              templateArgs: [],
            },
            span: d.span,
          });
        }
        break;
      case 'typedef':
        mod.typeAliases.push({ alias: d.alias, target: lowerType(d.targetType), span: d.span });
        break;
      case 'unsupported':
        mod.unsupported.push({ feature: d.feature, rawText: d.rawText, reason: d.reason, span: d.span });
        break;
    }
  }
}

export function buildIrModule(unit: CppTranslationUnit): IrModule {
  typeCounter = 0;
  const modName = unit.file.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_');
  const mod: IrModule = {
    id: `mod_${modName}`,
    sourceFile: unit.file,
    name: modName,
    submodules: [],
    functions: [],
    classes: [],
    enums: [],
    globals: [],
    typeAliases: [],
    usingNamespaces: [],
    unsupported: [],
  };
  populateModule(mod, unit.decls, 1);
  return mod;
}

/**
 * Validates IR invariants before transformation / code generation.
 */
export function validateIr(mod: IrModule): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  function checkModule(m: IrModule) {
    const classNames = new Set<string>();
    for (const c of m.classes) {
      if (classNames.has(c.name)) {
        diagnostics.push({
          id: `ir-dup-cls-${c.name}-${c.span.line}`,
          code: 'IR001',
          severity: 'error',
          stage: 'IR Validation',
          message: `Duplicate class/struct definition "${c.name}" in module ${m.name}.`,
          span: c.span,
        });
      }
      classNames.add(c.name);
      for (const f of c.fields) {
        if (f.type.base === 'void' && f.type.pointerDepth === 0) {
          diagnostics.push({
            id: `ir-void-field-${c.name}-${f.name}`,
            code: 'IR002',
            severity: 'error',
            stage: 'IR Validation',
            message: `Field "${c.name}::${f.name}" has invalid incomplete type "void".`,
            span: f.span,
          });
        }
      }
    }

    for (const g of m.globals) {
      if (g.type.base === 'void' && g.type.pointerDepth === 0) {
        diagnostics.push({
          id: `ir-void-var-${g.name}`,
          code: 'IR003',
          severity: 'error',
          stage: 'IR Validation',
          message: `Global variable "${g.name}" cannot have value type "void".`,
          span: g.span,
        });
      }
    }

    for (const fn of m.functions) {
      for (const p of fn.params) {
        if (!p.type.base) {
          diagnostics.push({
            id: `ir-param-type-${fn.name}-${p.name}`,
            code: 'IR004',
            severity: 'error',
            stage: 'IR Validation',
            message: `Parameter "${p.name}" of "${fn.name}" is missing a resolved type.`,
            span: p.span,
          });
        }
      }
      if (fn.isVariadic) {
        diagnostics.push({
          id: `ir-variadic-${fn.name}`,
          code: 'IR005',
          severity: 'warning',
          stage: 'IR Validation',
          message: `Function "${fn.name}" uses C-style variadics (...); Rust requires explicit slice/macro or unsafe extern "C" ABI.`,
          span: fn.span,
          feature: 'variadic_function',
          requiresManualReview: true,
        });
      }
    }

    for (const u of m.unsupported) {
      diagnostics.push({
        id: `ir-unsup-${u.feature}-${u.span.line}`,
        code: 'IR006',
        severity: 'warning',
        stage: 'IR Validation',
        message: `Unsupported construct "${u.feature}": ${u.reason}`,
        span: u.span,
        feature: u.feature,
        requiresManualReview: true,
      });
    }

    for (const sub of m.submodules) checkModule(sub);
  }

  checkModule(mod);
  return diagnostics;
}
