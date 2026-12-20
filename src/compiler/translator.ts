import type { AnalysisResult } from './analysis';
import type { IrBlock, IrClass, IrEnum, IrExpr, IrFunction, IrModule, IrStmt } from './ir';
import type { ConversionMode, TargetSpec, UnsafeAuditRecord } from './types';
import { mapCppTypeToRust } from './typeSystem';

export interface RustModuleAst {
  name: string;
  imports: string[];
  items: RustItem[];
}

export type RustItem =
  | { kind: 'comment'; text: string }
  | { kind: 'const'; name: string; ty: string; value: string }
  | { kind: 'type_alias'; name: string; target: string }
  | { kind: 'enum'; name: string; variants: { name: string; value?: string }[] }
  | { kind: 'struct'; name: string; generics: string; fields: { pub: boolean; name: string; ty: string }[]; derives: string[] }
  | { kind: 'trait'; name: string; methods: { name: string; sig: string }[] }
  | { kind: 'impl'; target: string; traitName?: string; generics: string; methods: RustFnAst[] }
  | { kind: 'fn'; fn: RustFnAst }
  | { kind: 'mod'; mod: RustModuleAst };

export interface RustFnAst {
  pub: boolean;
  name: string;
  generics: string;
  params: string[];
  retType: string;
  body?: string[];
  comments: string[];
}

export interface TranslationOutput {
  module: RustModuleAst;
  unsafeBlockCount: number;
  unsafeAudit: UnsafeAuditRecord[];
  functionsTranslated: number;
  structsTranslated: number;
  enumsTranslated: number;
}

function toSnakeCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/::/g, '_')
    .replace(/[^A-Za-z0-9_]/g, '_')
    .toLowerCase();
}

function escapeRustIdent(name: string): string {
  const reserved = new Set(['type', 'match', 'ref', 'mod', 'fn', 'impl', 'trait', 'let', 'mut', 'move', 'loop', 'in', 'use', 'where', 'as', 'self', 'super', 'crate', 'box', 'abstract', 'final', 'override', 'virtual', 'async', 'await', 'dyn']);
  return reserved.has(name) ? `r#${name}` : name;
}

export function translateIrToRustAst(
  ir: IrModule,
  analysis: AnalysisResult,
  target: TargetSpec,
  mode: ConversionMode
): TranslationOutput {
  const imports = new Set<string>();
  let unsafeBlockCount = 0;
  const unsafeAudit: UnsafeAuditRecord[] = [];
  let functionsTranslated = 0;
  let structsTranslated = 0;
  let enumsTranslated = 0;

  function mapType(t: Parameters<typeof mapCppTypeToRust>[0]): string {
    const res = mapCppTypeToRust(t, target, mode, analysis.usesConcurrency);
    for (const imp of res.imports) imports.add(imp);
    return res.rustType;
  }

  function flattenStreamChain(expr: IrExpr, op: '<<' | '>>'): { root: IrExpr; items: IrExpr[] } | null {
    const items: IrExpr[] = [];
    let cur: IrExpr = expr;
    while (cur.kind === 'binary' && cur.op === op) {
      items.unshift(cur.right);
      cur = cur.left;
    }
    if (items.length === 0) return null;
    return { root: cur, items };
  }

  function translateExpr(e: IrExpr): string {
    switch (e.kind) {
      case 'literal': {
        if (e.litType === 'nullptr') return mode === 'compat' ? 'std::ptr::null_mut()' : 'None';
        if (e.litType === 'bool') return e.value;
        if (e.litType === 'string') return e.value;
        if (e.litType === 'char') return e.value;
        if (e.litType === 'float') {
          const isF32 = e.suffix?.toLowerCase().includes('f');
          return isF32 ? `${e.value}_f32` : e.value;
        }
        if (e.suffix) {
          const s = e.suffix.toLowerCase();
          if (s.includes('ull')) return `${e.value}_u64`;
          if (s.includes('ll')) return `${e.value}_i64`;
          if (s === 'u') return `${e.value}_u32`;
          if (s === 'ul') return `${e.value}_usize`;
        }
        return e.value;
      }
      case 'ident': {
        if (e.name === 'this') return 'self';
        if (e.name === 'std::endl' || e.name === 'endl') return '"\\n"';
        if (e.name === 'std::nullopt' || e.name === 'nullopt') return 'None';
        if (e.name.startsWith('std::memory_order_')) {
          const ord = e.name.slice('std::memory_order_'.length);
          imports.add('std::sync::atomic::Ordering');
          const ordMap: Record<string, string> = {
            relaxed: 'Ordering::Relaxed',
            acquire: 'Ordering::Acquire',
            release: 'Ordering::Release',
            acq_rel: 'Ordering::AcqRel',
            seq_cst: 'Ordering::SeqCst',
          };
          return ordMap[ord] ?? `Ordering::SeqCst /* ${ord} */`;
        }
        return escapeRustIdent(e.name.replace(/^std::/, ''));
      }
      case 'binary': {
        // std::cout / std::cerr stream chains
        if (e.op === '<<') {
          const chain = flattenStreamChain(e, '<<');
          if (chain && chain.root.kind === 'ident' && (chain.root.name === 'std::cout' || chain.root.name === 'cout' || chain.root.name === 'std::cerr' || chain.root.name === 'cerr')) {
            const isErr = chain.root.name.includes('cerr');
            const last = chain.items[chain.items.length - 1];
            const endsWithNewline =
              (last?.kind === 'ident' && (last.name === 'std::endl' || last.name === 'endl')) ||
              (last?.kind === 'literal' && last.litType === 'string' && last.value === '"\\n"');
            const filtered = endsWithNewline ? chain.items.slice(0, -1) : chain.items;
            const fmtParts: string[] = [];
            const args: string[] = [];
            for (const item of filtered) {
              if (item.kind === 'literal' && item.litType === 'string') {
                const unquoted = item.value.slice(1, -1).replace(/\{/g, '{{').replace(/\}/g, '}}');
                fmtParts.push(unquoted);
              } else {
                fmtParts.push('{}');
                args.push(translateExpr(item));
              }
            }
            const macro = isErr ? (endsWithNewline ? 'eprintln!' : 'eprint!') : (endsWithNewline ? 'println!' : 'print!');
            if (args.length === 0) return `${macro}("${fmtParts.join('')}")`;
            return `${macro}("${fmtParts.join('')}", ${args.join(', ')})`;
          }
        }
        // std::cin >> x
        if (e.op === '>>') {
          const chain = flattenStreamChain(e, '>>');
          if (chain && chain.root.kind === 'ident' && (chain.root.name === 'std::cin' || chain.root.name === 'cin')) {
            imports.add('std::io');
            const targetVar = chain.items[0] ? translateExpr(chain.items[0]) : 'input';
            return `{ let mut _buf = String::new(); io::stdin().read_line(&mut _buf).ok(); ${targetVar} = _buf.trim().parse().unwrap_or_default(); }`;
          }
        }
        if (e.op === ',') {
          return `{ ${translateExpr(e.left)}; ${translateExpr(e.right)} }`;
        }
        if (e.op === '<=>') {
          return `${translateExpr(e.left)}.cmp(&${translateExpr(e.right)})`;
        }
        const left = translateExpr(e.left);
        const right = translateExpr(e.right);
        return `${left} ${e.op} ${right}`;
      }
      case 'unary': {
        const inner = translateExpr(e.operand);
        if (e.op === '++') return `${inner} += 1`;
        if (e.op === '--') return `${inner} -= 1`;
        if (e.op === '*') {
          if (mode === 'compat') {
            unsafeBlockCount++;
            unsafeAudit.push({
              id: `unsafe-${ir.sourceFile}-${unsafeBlockCount}`,
              construct: 'raw_pointer_deref',
              file: e.span?.file ?? ir.sourceFile,
              line: e.span?.line ?? 1,
              column: e.span?.column ?? 1,
              justification: 'Raw pointer dereference preserved from C++ in Compatibility Mode.',
            });
            return `/* SAFETY: raw pointer dereference preserved from C++ */ unsafe { *${inner} }`;
          }
          return `*${inner} /* TODO(cpp2rust): verify non-null borrow safety */`;
        }
        if (e.op === '&') return `&${inner}`;
        if (e.op === '~') return `!${inner}`;
        return `${e.op}${inner}`;
      }
      case 'ternary':
        return `if ${translateExpr(e.cond)} { ${translateExpr(e.thenExpr)} } else { ${translateExpr(e.elseExpr)} }`;
      case 'call': {
        // Handle known stdlib free functions
        if (e.callee.kind === 'ident') {
          const cname = e.callee.name;
          if (cname === 'std::make_unique' || cname === 'make_unique') {
            const inner = e.args.length === 0 ? `${e.templateArgs?.[0] ?? 'Default'}::default()` : e.args.length === 1 ? translateExpr(e.args[0]) : `${e.templateArgs?.[0] ?? 'Struct'}::new(${e.args.map(translateExpr).join(', ')})`;
            return `Box::new(${inner})`;
          }
          if (cname === 'std::make_shared' || cname === 'make_shared') {
            const smart = analysis.usesConcurrency ? 'Arc' : 'Rc';
            imports.add(analysis.usesConcurrency ? 'std::sync::Arc' : 'std::rc::Rc');
            const inner = e.args.length === 0 ? `${e.templateArgs?.[0] ?? 'Default'}::default()` : e.args.length === 1 ? translateExpr(e.args[0]) : `${e.templateArgs?.[0] ?? 'Struct'}::new(${e.args.map(translateExpr).join(', ')})`;
            return `${smart}::new(${inner})`;
          }
          if (cname === 'std::move' || cname === 'move') {
            return e.args[0] ? translateExpr(e.args[0]) : '/* move */';
          }
          if (cname === 'std::sort' || cname === 'sort') {
            const target = extractIteratorContainer(e.args[0]);
            if (e.args[2]) {
              return `${target}.sort_by(${translateExpr(e.args[2])})`;
            }
            return `${target}.sort()`;
          }
          if (cname === 'std::reverse' || cname === 'reverse') {
            return `${extractIteratorContainer(e.args[0])}.reverse()`;
          }
          if (cname === 'std::accumulate' || cname === 'accumulate') {
            const target = extractIteratorContainer(e.args[0]);
            const init = e.args[2] ? translateExpr(e.args[2]) : '0';
            return `${target}.iter().fold(${init}, |acc, &x| acc + x)`;
          }
          if (cname === 'std::count' || cname === 'count') {
            const target = extractIteratorContainer(e.args[0]);
            const val = e.args[2] ? translateExpr(e.args[2]) : '0';
            return `${target}.iter().filter(|&&x| x == ${val}).count()`;
          }
          if (cname === 'std::find' || cname === 'find') {
            const target = extractIteratorContainer(e.args[0]);
            const val = e.args[2] ? translateExpr(e.args[2]) : '0';
            return `${target}.iter().find(|&&x| x == ${val})`;
          }
          if (cname === 'std::max' || cname === 'max') {
            return `std::cmp::max(${e.args.map(translateExpr).join(', ')})`;
          }
          if (cname === 'std::min' || cname === 'min') {
            return `std::cmp::min(${e.args.map(translateExpr).join(', ')})`;
          }
          if (cname === 'std::to_string' || cname === 'to_string') {
            return `(${e.args.map(translateExpr).join(', ')}).to_string()`;
          }
          if (cname === 'std::sqrt' || cname === 'sqrt') {
            return `(${translateExpr(e.args[0])}).sqrt()`;
          }
          if (cname === 'std::abs' || cname === 'abs') {
            return `(${translateExpr(e.args[0])}).abs()`;
          }
          if (cname === 'std::make_pair' || cname === 'make_pair') {
            return `(${e.args.map(translateExpr).join(', ')})`;
          }
          if (cname === 'std::runtime_error' || cname === 'std::invalid_argument' || cname === 'std::exception') {
            return `${e.args.map(translateExpr).join(', ')}.to_string()`;
          }
        }

        // Handle container / string member calls
        if (e.callee.kind === 'member') {
          const obj = translateExpr(e.callee.object);
          const m = e.callee.member;
          const args = e.args.map(translateExpr);
          switch (m) {
            case 'push_back': return `${obj}.push(${args.join(', ')})`;
            case 'pop_back': return `${obj}.pop()`;
            case 'size':
            case 'length': return `${obj}.len()`;
            case 'empty': return `${obj}.is_empty()`;
            case 'clear': return `${obj}.clear()`;
            case 'back': return `${obj}.last().unwrap()`;
            case 'front': return `${obj}.first().unwrap()`;
            case 'at': return `${obj}[${args[0]} as usize]`;
            case 'append': return `${obj}.push_str(${args.join(', ')})`;
            case 'c_str': return `${obj}.as_str()`;
            case 'substr': return args.length === 2 ? `&${obj}[${args[0]}..${args[0]} + ${args[1]}]` : `&${obj}[${args[0]}..]`;
            case 'find': return `${obj}.find(${args.join(', ')})`;
            case 'has_value': return `${obj}.is_some()`;
            case 'value': return `${obj}.unwrap()`;
            case 'value_or': return `${obj}.unwrap_or(${args.join(', ')})`;
            case 'get': return `${obj}.as_ref()`;
            case 'what': return `${obj}.as_str()`;
            case 'join': return `${obj}.join().unwrap()`;
            case 'load': return `${obj}.load(${args[0] ?? 'Ordering::SeqCst'})`;
            case 'store': return `${obj}.store(${args[0]}, ${args[1] ?? 'Ordering::SeqCst'})`;
            case 'fetch_add': return `${obj}.fetch_add(${args[0]}, ${args[1] ?? 'Ordering::SeqCst'})`;
            case 'insert': return `${obj}.insert(${args.join(', ')})`;
            case 'contains':
            case 'count': return `${obj}.contains_key(&${args[0]})`;
            default:
              return `${obj}.${toSnakeCase(m)}(${args.join(', ')})`;
          }
        }

        const callee = translateExpr(e.callee);
        return `${callee}(${e.args.map(translateExpr).join(', ')})`;
      }
      case 'member': {
        const obj = translateExpr(e.object);
        if (e.member === 'first') return `${obj}.0`;
        if (e.member === 'second') return `${obj}.1`;
        return `${obj}.${toSnakeCase(e.member)}`;
      }
      case 'index': {
        const obj = translateExpr(e.object);
        const idx = translateExpr(e.index);
        return `${obj}[${idx} as usize]`;
      }
      case 'cast': {
        const inner = translateExpr(e.expr);
        const targetTy = mapType(e.targetType);
        if (e.castKind === 'reinterpret_cast') {
          if (mode === 'compat') {
            unsafeBlockCount++;
            unsafeAudit.push({
              id: `unsafe-${ir.sourceFile}-${unsafeBlockCount}`,
              construct: 'reinterpret_cast',
              file: e.span?.file ?? ir.sourceFile,
              line: e.span?.line ?? 1,
              column: e.span?.column ?? 1,
              justification: 'reinterpret_cast lowered to std::mem::transmute — verify layout and alignment.',
            });
            return `/* SAFETY: reinterpret_cast lowered to transmute — verify layout & alignment */ unsafe { std::mem::transmute::<_, ${targetTy}>(${inner}) }`;
          }
          return `${inner} as ${targetTy} /* TODO(cpp2rust): unsafe reinterpret_cast requires manual audit */`;
        }
        return `(${inner}) as ${targetTy}`;
      }
      case 'init_list':
        return `vec![${e.elements.map(translateExpr).join(', ')}]`;
      case 'alloc': {
        const ty = mapType(e.targetType);
        if (e.isArray && e.arraySize) {
          return `vec![${ty}::default(); ${translateExpr(e.arraySize)} as usize]`;
        }
        if (e.args.length === 0) return `Box::new(${ty}::default())`;
        return `Box::new(${ty}::new(${e.args.map(translateExpr).join(', ')}))`;
      }
      case 'dealloc':
        return `drop(${translateExpr(e.operand)}) /* C++ delete lowered to explicit drop */`;
      case 'sizeof':
        return `std::mem::size_of::<${e.operandText}>()`;
      case 'lambda': {
        const params = e.params.map((p) => `${escapeRustIdent(p.name)}: ${mapType(p.type)}`).join(', ');
        const moveKw = e.capture.includes('=') || e.capture.includes('move') ? 'move ' : '';
        const bodyStmts = translateBlockStmts(e.body, new Set());
        if (bodyStmts.length === 1 && bodyStmts[0].startsWith('return ')) {
          return `${moveKw}|${params}| ${bodyStmts[0].slice(7).replace(/;$/, '')}`;
        }
        return `${moveKw}|${params}| { ${bodyStmts.join(' ')} }`;
      }
      case 'raw':
        return e.text;
    }
  }

  function extractIteratorContainer(e?: IrExpr): string {
    if (e?.kind === 'call' && e.callee.kind === 'member' && (e.callee.member === 'begin' || e.callee.member === 'cbegin')) {
      return translateExpr(e.callee.object);
    }
    return e ? translateExpr(e) : 'items';
  }

  function translateBlockStmts(block: IrBlock, mutated: Set<string>, isLastReturn = false): string[] {
    const out: string[] = [];
    for (let i = 0; i < block.stmts.length; i++) {
      const s = block.stmts[i];
      const isTail = isLastReturn && i === block.stmts.length - 1;
      out.push(...translateStmt(s, mutated, isTail));
    }
    return out;
  }

  function translateStmt(s: IrStmt, mutated: Set<string>, isTail = false): string[] {
    switch (s.kind) {
      case 'empty':
        return [];
      case 'block':
        return ['{', ...translateBlockStmts(s, mutated).map((l) => `    ${l}`), '}'];
      case 'var_decl': {
        const d = s.decl;
        const isMut = mutated.has(d.name);
        const rustName = escapeRustIdent(d.name);
        const isAuto = d.type.base === 'auto';
        const rustTy = isAuto ? '' : `: ${mapType(d.type)}`;
        const mutKw = isMut ? 'mut ' : '';

        // std::lock_guard<std::mutex> lock(mtx);
        if (d.type.base.includes('lock_guard') || d.type.base.includes('unique_lock')) {
          const mtxArg = d.init?.kind === 'call' && d.init.args[0] ? translateExpr(d.init.args[0]) : 'mtx';
          return [`let ${mutKw}${rustName} = ${mtxArg}.lock().expect("mutex poisoned");`];
        }

        // std::thread t(fn, ...);
        if (d.type.base.includes('thread') && d.init?.kind === 'call') {
          imports.add('std::thread');
          const fnArg = d.init.args[0] ? translateExpr(d.init.args[0]) : '|| {}';
          const rest = d.init.args.slice(1).map(translateExpr).join(', ');
          return [`let ${mutKw}${rustName} = thread::spawn(move || ${fnArg}(${rest}));`];
        }

        let initStr = '';
        if (d.init) {
          if (d.init.kind === 'literal' && d.init.litType === 'string' && d.type.base.includes('string') && !d.type.isRef) {
            initStr = `String::from(${d.init.value})`;
          } else if (d.init.kind === 'init_list' && d.type.base.includes('array')) {
            initStr = `[${d.init.elements.map(translateExpr).join(', ')}]`;
          } else if (d.init.kind === 'init_list' && d.type.base.includes('vector')) {
            initStr = `vec![${d.init.elements.map(translateExpr).join(', ')}]`;
          } else if (d.init.kind === 'init_list' && d.type.arraySize !== undefined) {
            initStr = `[${d.init.elements.map(translateExpr).join(', ')}]`;
          } else {
            initStr = translateExpr(d.init);
          }
        } else {
          if (d.type.base.includes('vector')) initStr = 'Vec::new()';
          else if (d.type.base.includes('unordered_map')) initStr = 'HashMap::new()';
          else if (d.type.base.includes('map')) initStr = 'BTreeMap::new()';
          else if (d.type.base.includes('string')) initStr = 'String::new()';
          else if (d.type.base.includes('optional')) initStr = 'None';
          else initStr = `${mapType(d.type)}::default()`;
        }
        if (d.isConstexpr && !isMut && !isAuto) {
          return [`const ${d.name.toUpperCase()}${rustTy} = ${initStr};`];
        }
        return [`let ${mutKw}${rustName}${rustTy} = ${initStr};`];
      }
      case 'expr': {
        if (s.expr.kind === 'unary' && (s.expr.op === '++' || s.expr.op === '--')) {
          return [`${translateExpr(s.expr)};`];
        }
        return [`${translateExpr(s.expr)};`];
      }
      case 'return': {
        if (!s.value) return [isTail ? '' : 'return;'].filter(Boolean);
        const val = translateExpr(s.value);
        return [isTail ? val : `return ${val};`];
      }
      case 'break':
        return ['break;'];
      case 'continue':
        return ['continue;'];
      case 'goto':
        return [`// TODO(cpp2rust): unstructured goto "${s.label}" requires manual control-flow refactor`];
      case 'label':
        return [`// label: ${s.label}`, ...translateStmt(s.stmt, mutated)];
      case 'if': {
        const cond = translateExpr(s.cond);
        const thenLines = s.thenBranch.kind === 'block'
          ? translateBlockStmts(s.thenBranch, mutated)
          : translateStmt(s.thenBranch, mutated);
        const out = [`if ${cond} {`, ...thenLines.map((l) => `    ${l}`), '}'];
        if (s.elseBranch) {
          if (s.elseBranch.kind === 'if') {
            const sub = translateStmt(s.elseBranch, mutated);
            out[out.length - 1] = `} else ${sub[0]}`;
            out.push(...sub.slice(1));
          } else {
            const elseLines = s.elseBranch.kind === 'block'
              ? translateBlockStmts(s.elseBranch, mutated)
              : translateStmt(s.elseBranch, mutated);
            out[out.length - 1] = '} else {';
            out.push(...elseLines.map((l) => `    ${l}`), '}');
          }
        }
        return out;
      }
      case 'while': {
        const bodyLines = s.body.kind === 'block' ? translateBlockStmts(s.body, mutated) : translateStmt(s.body, mutated);
        return [`while ${translateExpr(s.cond)} {`, ...bodyLines.map((l) => `    ${l}`), '}'];
      }
      case 'do_while': {
        const bodyLines = s.body.kind === 'block' ? translateBlockStmts(s.body, mutated) : translateStmt(s.body, mutated);
        return ['loop {', ...bodyLines.map((l) => `    ${l}`), `    if !(${translateExpr(s.cond)}) { break; }`, '}'];
      }
      case 'for': {
        // Detect canonical loop: for (int i = A; i < B; i++)
        if (
          s.init?.kind === 'var_decl' &&
          s.cond?.kind === 'binary' &&
          (s.cond.op === '<' || s.cond.op === '<=') &&
          s.step?.kind === 'unary' &&
          s.step.op === '++' &&
          s.init.decl.init &&
          s.cond.left.kind === 'ident' &&
          s.cond.left.name === s.init.decl.name
        ) {
          const loopVar = escapeRustIdent(s.init.decl.name);
          const start = translateExpr(s.init.decl.init);
          const end = translateExpr(s.cond.right);
          const rangeOp = s.cond.op === '<=' ? '..=' : '..';
          const bodyLines = s.body.kind === 'block' ? translateBlockStmts(s.body, mutated) : translateStmt(s.body, mutated);
          return [`for ${loopVar} in ${start}${rangeOp}${end} {`, ...bodyLines.map((l) => `    ${l}`), '}'];
        }
        // General while fallback preserving exact init/step order
        const out: string[] = [];
        if (s.init) out.push(...translateStmt(s.init, mutated));
        const bodyLines = s.body.kind === 'block' ? translateBlockStmts(s.body, mutated) : translateStmt(s.body, mutated);
        out.push(`while ${s.cond ? translateExpr(s.cond) : 'true'} {`);
        out.push(...bodyLines.map((l) => `    ${l}`));
        if (s.step) out.push(`    ${translateExpr(s.step)};`);
        out.push('}');
        return out;
      }
      case 'range_for': {
        const iterExpr = translateExpr(s.iterable);
        const iterMethod = s.isRef ? (s.isConst ? '.iter()' : '.iter_mut()') : '.iter()';
        const pat = s.isRef ? escapeRustIdent(s.varName) : `&${escapeRustIdent(s.varName)}`;
        const bodyLines = s.body.kind === 'block' ? translateBlockStmts(s.body, mutated) : translateStmt(s.body, mutated);
        return [`for ${pat} in ${iterExpr}${iterMethod} {`, ...bodyLines.map((l) => `    ${l}`), '}'];
      }
      case 'switch': {
        const out = [`match ${translateExpr(s.expr)} {`];
        for (const c of s.cases) {
          const pat = c.test ? translateExpr(c.test) : '_';
          const stmts = c.stmts.filter((st) => st.kind !== 'break');
          const lines = stmts.flatMap((st) => translateStmt(st, mutated));
          if (c.hasFallthrough) {
            out.push(`    // WARNING: C++ switch fallthrough detected; verify arm semantics`);
          }
          out.push(`    ${pat} => {`, ...lines.map((l) => `        ${l}`), '    }');
        }
        if (!s.cases.some((c) => !c.test)) {
          out.push('    _ => {}');
        }
        out.push('}');
        return out;
      }
      case 'try': {
        const tryLines = translateBlockStmts(s.body, mutated);
        const out = [
          '// NOTE: C++ try/catch lowered to Result closure; unwinding semantics differ.',
          'let _try_result: Result<(), String> = (|| -> Result<(), String> {',
          ...tryLines.map((l) => `    ${l}`),
          '    Ok(())',
          '})();',
          'if let Err(_err) = _try_result {',
        ];
        for (const c of s.catches) {
          const bind = c.paramName ? `    let ${escapeRustIdent(c.paramName)} = _err;` : '';
          if (bind) out.push(bind);
          const cLines = translateBlockStmts(c.body, mutated);
          out.push(...cLines.map((l) => `    ${l}`));
        }
        out.push('}');
        return out;
      }
      case 'throw': {
        const errExpr = s.value ? translateExpr(s.value) : '"exception".to_string()';
        return [`return Err(${errExpr});`];
      }
    }
  }

  function translateFunction(fn: IrFunction, isMethod: boolean, ownerName?: string): RustFnAst {
    functionsTranslated++;
    const mutated = analysis.mutatedVars.get(fn.id) ?? new Set<string>();
    const comments: string[] = [];

    if (fn.isConstructor && ownerName) {
      const params = fn.params.map((p) => `${escapeRustIdent(p.name)}: ${mapType(p.type)}`);
      const bodyLines: string[] = [];
      if (fn.memberInitList.length > 0) {
        bodyLines.push('Self {');
        for (const item of fn.memberInitList) {
          bodyLines.push(`    ${toSnakeCase(item.name)}: ${item.args.map(translateExpr).join(', ')},`);
        }
        bodyLines.push('}');
      } else if (fn.body) {
        bodyLines.push(...translateBlockStmts(fn.body, mutated, true));
      }
      return {
        pub: true,
        name: 'new',
        generics: '',
        params,
        retType: 'Self',
        body: bodyLines,
        comments: ['Translated from C++ constructor'],
      };
    }

    if (fn.isDestructor) {
      return {
        pub: false,
        name: 'drop',
        generics: '',
        params: ['&mut self'],
        retType: '',
        body: fn.body ? translateBlockStmts(fn.body, mutated) : [],
        comments: ['Translated from C++ destructor to Rust Drop trait'],
      };
    }

    const params: string[] = [];
    if (isMethod && !fn.isStatic) {
      params.push(fn.isConst ? '&self' : '&mut self');
    }
    for (const p of fn.params) {
      params.push(`${escapeRustIdent(p.name)}: ${mapType(p.type)}`);
      if (p.defaultValue) {
        comments.push(`Original C++ default argument: ${p.name} = ${translateExpr(p.defaultValue)}`);
      }
    }

    let retType = '';
    const isMain = !isMethod && fn.name === 'main';
    if (!isMain && fn.returnType.base !== 'void') {
      retType = mapType(fn.returnType);
      if (fn.throwsExceptions) {
        retType = `Result<${retType}, String>`;
        comments.push('Wrapped return type in Result<T, String> due to throw statement');
      }
    } else if (fn.throwsExceptions && !isMain) {
      retType = 'Result<(), String>';
    }

    const generics = fn.templateParams.length > 0
      ? `<${fn.templateParams.map((tp) => tp.kind === 'type' ? `${tp.name}: std::ops::Add<Output = ${tp.name}> + Copy` : `const ${tp.name}: usize`).join(', ')}>`
      : '';

    let body: string[] | undefined;
    if (fn.body) {
      body = translateBlockStmts(fn.body, mutated, !isMain);
      if (isMain) {
        // Drop trailing `return 0;` in Rust main()
        body = body.filter((line, idx) => !(idx === body!.length - 1 && line.trim() === 'return 0;'));
      }
    }

    const rustName = isMain ? 'main' : fn.isOperator ? operatorMethodName(fn.name) : toSnakeCase(fn.rustName);

    return {
      pub: !isMain && fn.access !== 'private',
      name: rustName,
      generics,
      params,
      retType,
      body,
      comments,
    };
  }

  function operatorMethodName(opName: string): string {
    if (opName === 'operator+') return 'add';
    if (opName === 'operator-') return 'sub';
    if (opName === 'operator*') return 'mul';
    if (opName === 'operator/') return 'div';
    if (opName === 'operator==') return 'eq';
    return toSnakeCase(opName);
  }

  function operatorTraitName(opName: string, clsName: string): string | undefined {
    if (opName === 'operator+') { imports.add('std::ops::Add'); return `Add<Output = ${clsName}>`; }
    if (opName === 'operator-') { imports.add('std::ops::Sub'); return `Sub<Output = ${clsName}>`; }
    if (opName === 'operator*') { imports.add('std::ops::Mul'); return `Mul<Output = ${clsName}>`; }
    if (opName === 'operator/') { imports.add('std::ops::Div'); return `Div<Output = ${clsName}>`; }
    if (opName === 'operator==') return 'PartialEq';
    return undefined;
  }

  function translateClass(cls: IrClass): RustItem[] {
    structsTranslated++;
    const items: RustItem[] = [];
    const generics = cls.templateParams.length > 0
      ? `<${cls.templateParams.map((tp) => tp.name).join(', ')}>`
      : '';

    // Abstract class / virtual methods -> Rust trait
    if (cls.isAbstract || cls.hasVirtual) {
      const traitMethods = cls.methods
        .filter((m) => m.isVirtual || m.isPureVirtual)
        .map((m) => {
          const selfParam = m.isConst ? '&self' : '&mut self';
          const params = [selfParam, ...m.params.map((p) => `${escapeRustIdent(p.name)}: ${mapType(p.type)}`)].join(', ');
          const ret = m.returnType.base !== 'void' ? ` -> ${mapType(m.returnType)}` : '';
          return { name: toSnakeCase(m.name), sig: `fn ${toSnakeCase(m.name)}(${params})${ret};` };
        });
      if (traitMethods.length > 0) {
        items.push({ kind: 'comment', text: `Trait extracted from C++ virtual interface "${cls.name}"` });
        items.push({ kind: 'trait', name: `${cls.name}Interface`, methods: traitMethods });
      }
    }

    const fields: { pub: boolean; name: string; ty: string }[] = [];
    // Inheritance via composition (never fake Rust inheritance)
    for (const base of cls.bases) {
      items.push({ kind: 'comment', text: `C++ base class "${base.name}" represented via composition` });
      fields.push({ pub: base.access === 'public', name: `base_${toSnakeCase(base.name)}`, ty: base.name });
    }
    for (const f of cls.fields) {
      if (f.isStatic) continue;
      fields.push({ pub: f.access === 'public', name: toSnakeCase(f.name), ty: mapType(f.type) });
    }

    items.push({
      kind: 'struct',
      name: cls.name,
      generics,
      fields,
      derives: cls.isStruct ? ['Debug', 'Clone', 'Default'] : ['Debug', 'Clone'],
    });

    const regularMethods = cls.methods.filter((m) => !m.isDestructor && !m.isOperator && !m.isPureVirtual && !m.isOverride);
    if (regularMethods.length > 0) {
      items.push({
        kind: 'impl',
        target: cls.name,
        generics,
        methods: regularMethods.map((m) => translateFunction(m, true, cls.name)),
      });
    }

    // Override methods -> impl BaseInterface for Derived
    const overrides = cls.methods.filter((m) => m.isOverride && cls.bases.length > 0);
    if (overrides.length > 0 && cls.bases[0]) {
      items.push({
        kind: 'impl',
        target: cls.name,
        traitName: `${cls.bases[0].name}Interface`,
        generics,
        methods: overrides.map((m) => translateFunction({ ...m, access: 'private' }, true, cls.name)),
      });
    }

    // Operator overloads -> std::ops traits
    for (const opFn of cls.methods.filter((m) => m.isOperator)) {
      const traitName = operatorTraitName(opFn.name, cls.name);
      if (traitName) {
        const translated = translateFunction({ ...opFn, access: 'private' }, true, cls.name);
        if (traitName.startsWith('Add') || traitName.startsWith('Sub') || traitName.startsWith('Mul') || traitName.startsWith('Div')) {
          translated.params = ['self', ...opFn.params.map((p) => `${escapeRustIdent(p.name)}: ${mapType(p.type)}`)];
          translated.body = [`type Output = Self;`, ...(translated.body ?? [])];
        }
        items.push({
          kind: 'impl',
          target: cls.name,
          traitName,
          generics,
          methods: [translated],
        });
      }
    }

    // Destructor -> Drop trait
    const dtor = cls.methods.find((m) => m.isDestructor);
    if (dtor) {
      items.push({
        kind: 'impl',
        target: cls.name,
        traitName: 'Drop',
        generics,
        methods: [translateFunction(dtor, true, cls.name)],
      });
    }

    return items;
  }

  function translateEnum(e: IrEnum): RustItem {
    enumsTranslated++;
    return {
      kind: 'enum',
      name: e.name,
      variants: e.variants.map((v) => ({
        name: v.name,
        value: v.value ? translateExpr(v.value) : undefined,
      })),
    };
  }

  function translateModule(mod: IrModule): RustModuleAst {
    const items: RustItem[] = [];
    for (const u of mod.unsupported) {
      items.push({ kind: 'comment', text: `UNSUPPORTED (${u.feature}): ${u.reason}` });
    }
    for (const ta of mod.typeAliases) {
      items.push({ kind: 'type_alias', name: ta.alias, target: mapType(ta.target) });
    }
    for (const g of mod.globals) {
      items.push({
        kind: 'const',
        name: g.name.toUpperCase(),
        ty: mapType(g.type),
        value: g.init ? translateExpr(g.init) : `${mapType(g.type)}::default()`,
      });
    }
    for (const e of mod.enums) {
      items.push(translateEnum(e));
    }
    for (const c of mod.classes) {
      items.push(...translateClass(c));
    }
    for (const fn of mod.functions) {
      items.push({ kind: 'fn', fn: translateFunction(fn, false) });
    }
    for (const sub of mod.submodules) {
      items.push({ kind: 'mod', mod: translateModule(sub) });
    }
    return {
      name: toSnakeCase(mod.name),
      imports: [],
      items,
    };
  }

  const rootMod = translateModule(ir);
  rootMod.imports = Array.from(imports).sort();

  return {
    module: rootMod,
    unsafeBlockCount,
    unsafeAudit,
    functionsTranslated,
    structsTranslated,
    enumsTranslated,
  };
}
