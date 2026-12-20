import type { IrType } from './ir';
import { rustIntForBits } from './targets';
import type { ConversionMode, TargetSpec, TypeMappingRecord } from './types';

export interface MappedType {
  rustType: string;
  imports: string[];
  compatibility: TypeMappingRecord['compatibility'];
  notes: string;
}

export function mapCppTypeToRust(
  type: IrType,
  target: TargetSpec,
  mode: ConversionMode,
  threadShared = false
): MappedType {
  const imports: string[] = [];
  const base = type.base.replace(/^std::/, '').trim();

  let mapped = '';
  let compatibility: TypeMappingRecord['compatibility'] = 'exact';
  let notes = 'Direct deterministic mapping';

  // Primitive types with target ABI awareness
  switch (base) {
    case 'void':
      mapped = '()';
      break;
    case 'bool':
      mapped = 'bool';
      break;
    case 'char':
      mapped = target.charSigned ? 'i8' : 'u8';
      compatibility = 'exact';
      notes = `Target ${target.dataModel}: char is ${target.charSigned ? 'signed' : 'unsigned'}`;
      break;
    case 'signed char':
    case 'int8_t':
      mapped = 'i8';
      break;
    case 'unsigned char':
    case 'uint8_t':
    case 'std::byte':
    case 'byte':
      mapped = 'u8';
      break;
    case 'short':
    case 'short int':
    case 'signed short':
    case 'int16_t':
      mapped = 'i16';
      break;
    case 'unsigned short':
    case 'unsigned short int':
    case 'uint16_t':
      mapped = 'u16';
      break;
    case 'int':
    case 'signed':
    case 'signed int':
    case 'int32_t':
      mapped = rustIntForBits(target.intBits, false);
      break;
    case 'unsigned':
    case 'unsigned int':
    case 'uint32_t':
      mapped = rustIntForBits(target.intBits, true);
      break;
    case 'long':
    case 'long int':
    case 'signed long':
      mapped = rustIntForBits(target.longBits, false);
      notes = `Target ABI ${target.dataModel}: long is ${target.longBits}-bit`;
      compatibility = target.longBits === 32 ? 'narrowing' : 'exact';
      break;
    case 'unsigned long':
    case 'unsigned long int':
      mapped = rustIntForBits(target.longBits, true);
      notes = `Target ABI ${target.dataModel}: unsigned long is ${target.longBits}-bit`;
      break;
    case 'long long':
    case 'long long int':
    case 'signed long long':
    case 'int64_t':
      mapped = 'i64';
      break;
    case 'unsigned long long':
    case 'unsigned long long int':
    case 'uint64_t':
      mapped = 'u64';
      break;
    case 'size_t':
      mapped = 'usize';
      break;
    case 'ptrdiff_t':
    case 'ssize_t':
      mapped = 'isize';
      break;
    case 'wchar_t':
      mapped = rustIntForBits(target.wcharBits, true);
      notes = `Target ABI ${target.dataModel}: wchar_t is ${target.wcharBits}-bit`;
      break;
    case 'float':
      mapped = 'f32';
      break;
    case 'double':
      mapped = 'f64';
      break;
    case 'long double':
      mapped = 'f64';
      compatibility = 'narrowing';
      notes = 'Rust has no stable f80/f128; narrowed to f64 with precision warning';
      break;
    case 'auto':
      mapped = '_';
      notes = 'Inferred by Rust type checker';
      break;
    case 'string':
      mapped = type.isRef && type.isConst ? '&str' : 'String';
      notes = type.isRef && type.isConst ? 'const std::string& borrowed as &str' : 'Owned UTF-8 String (C++ std::string allows arbitrary bytes)';
      if (type.isRef && type.isConst) {
        return { rustType: '&str', imports, compatibility: 'exact', notes };
      }
      break;
    case 'string_view':
      mapped = '&str';
      notes = 'Borrowed UTF-8 string slice';
      break;
    case 'vector': {
      const inner = type.templateArgs[0]
        ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared)
        : { rustType: 'i32', imports: [] };
      imports.push(...inner.imports);
      mapped = `Vec<${inner.rustType}>`;
      break;
    }
    case 'array': {
      const inner = type.templateArgs[0]
        ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared)
        : { rustType: 'i32', imports: [] };
      const sz = type.templateArgs[1]?.base ?? '0';
      imports.push(...inner.imports);
      mapped = `[${inner.rustType}; ${sz}]`;
      break;
    }
    case 'list': {
      const inner = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push('std::collections::LinkedList', ...inner.imports);
      mapped = `LinkedList<${inner.rustType}>`;
      break;
    }
    case 'deque':
    case 'queue': {
      const inner = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push('std::collections::VecDeque', ...inner.imports);
      mapped = `VecDeque<${inner.rustType}>`;
      break;
    }
    case 'stack': {
      const inner = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push(...inner.imports);
      mapped = `Vec<${inner.rustType}>`;
      break;
    }
    case 'map': {
      const k = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'String', imports: [] };
      const v = type.templateArgs[1] ? mapCppTypeToRust(type.templateArgs[1], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push('std::collections::BTreeMap', ...k.imports, ...v.imports);
      mapped = `BTreeMap<${k.rustType}, ${v.rustType}>`;
      notes = 'Ordered map; requires Ord on key type';
      break;
    }
    case 'unordered_map': {
      const k = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'String', imports: [] };
      const v = type.templateArgs[1] ? mapCppTypeToRust(type.templateArgs[1], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push('std::collections::HashMap', ...k.imports, ...v.imports);
      mapped = `HashMap<${k.rustType}, ${v.rustType}>`;
      notes = 'Unordered map; requires Eq + Hash on key type';
      break;
    }
    case 'set': {
      const k = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push('std::collections::BTreeSet', ...k.imports);
      mapped = `BTreeSet<${k.rustType}>`;
      break;
    }
    case 'unordered_set': {
      const k = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push('std::collections::HashSet', ...k.imports);
      mapped = `HashSet<${k.rustType}>`;
      break;
    }
    case 'optional': {
      const inner = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push(...inner.imports);
      mapped = `Option<${inner.rustType}>`;
      break;
    }
    case 'pair': {
      const a = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      const b = type.templateArgs[1] ? mapCppTypeToRust(type.templateArgs[1], target, mode, threadShared) : { rustType: 'i32', imports: [] };
      imports.push(...a.imports, ...b.imports);
      mapped = `(${a.rustType}, ${b.rustType})`;
      break;
    }
    case 'tuple': {
      const parts = type.templateArgs.map((ta) => mapCppTypeToRust(ta, target, mode, threadShared));
      for (const p of parts) imports.push(...p.imports);
      mapped = `(${parts.map((p) => p.rustType).join(', ')})`;
      break;
    }
    case 'unique_ptr': {
      const inner = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: '()', imports: [] };
      imports.push(...inner.imports);
      mapped = `Box<${inner.rustType}>`;
      notes = 'Unique heap ownership mapped to Box<T>';
      break;
    }
    case 'shared_ptr': {
      const inner = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: '()', imports: [] };
      imports.push(...inner.imports);
      if (threadShared) {
        imports.push('std::sync::Arc');
        mapped = `Arc<${inner.rustType}>`;
        notes = 'Thread-shared ownership justified Arc<T>';
      } else {
        imports.push('std::rc::Rc');
        mapped = `Rc<${inner.rustType}>`;
        notes = 'Single-threaded shared ownership mapped to Rc<T>';
      }
      break;
    }
    case 'weak_ptr': {
      const inner = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, threadShared) : { rustType: '()', imports: [] };
      imports.push(threadShared ? 'std::sync::Weak' : 'std::rc::Weak', ...inner.imports);
      mapped = `Weak<${inner.rustType}>`;
      break;
    }
    case 'atomic': {
      const inner = type.templateArgs[0]?.base ?? 'int';
      if (inner === 'bool') { imports.push('std::sync::atomic::AtomicBool'); mapped = 'AtomicBool'; }
      else if (inner === 'int' || inner === 'int32_t') { imports.push('std::sync::atomic::AtomicI32'); mapped = 'AtomicI32'; }
      else if (inner === 'unsigned int' || inner === 'uint32_t') { imports.push('std::sync::atomic::AtomicU32'); mapped = 'AtomicU32'; }
      else if (inner === 'long long' || inner === 'int64_t') { imports.push('std::sync::atomic::AtomicI64'); mapped = 'AtomicI64'; }
      else if (inner === 'size_t') { imports.push('std::sync::atomic::AtomicUsize'); mapped = 'AtomicUsize'; }
      else { mapped = `AtomicI64 /* ${inner} */`; compatibility = 'cast_required'; }
      notes = 'Explicit Ordering required on atomic loads/stores';
      break;
    }
    case 'mutex': {
      const inner = type.templateArgs[0] ? mapCppTypeToRust(type.templateArgs[0], target, mode, true) : { rustType: '()', imports: [] };
      imports.push('std::sync::Mutex', ...inner.imports);
      mapped = `Mutex<${inner.rustType}>`;
      notes = 'Rust Mutex wraps protected data rather than acting as a standalone lock';
      break;
    }
    case 'thread': {
      imports.push('std::thread');
      mapped = 'thread::JoinHandle<()>';
      break;
    }
    case 'ifstream':
    case 'ofstream':
    case 'fstream': {
      imports.push('std::fs::File');
      mapped = 'File';
      break;
    }
    case 'runtime_error':
    case 'exception':
    case 'invalid_argument': {
      mapped = 'String';
      compatibility = 'cast_required';
      notes = 'C++ exception mapped to descriptive error string (use thiserror or custom enum in production)';
      break;
    }
    default: {
      const cleanName = type.base.replace(/::/g, '::');
      if (type.templateArgs.length > 0) {
        const args = type.templateArgs.map((ta) => mapCppTypeToRust(ta, target, mode, threadShared));
        for (const a of args) imports.push(...a.imports);
        mapped = `${cleanName}<${args.map((a) => a.rustType).join(', ')}>`;
      } else {
        mapped = cleanName;
      }
      break;
    }
  }

  // Handle fixed-size C array
  if (type.arraySize !== undefined) {
    mapped = type.arraySize ? `[${mapped}; ${type.arraySize}]` : `Vec<${mapped}>`;
  }

  // Handle raw pointers honestly (never blindly turn into &T)
  if (type.pointerDepth > 0) {
    if (base === 'char' && type.isConst && type.pointerDepth === 1) {
      mapped = '&str';
      compatibility = 'exact';
      notes = 'const char* string literal parameter mapped to &str';
    } else if (mode === 'compat') {
      const prefix = type.isConst ? '*const ' : '*mut ';
      mapped = `${prefix.repeat(type.pointerDepth)}${mapped}`;
      compatibility = 'unsafe_ptr';
      notes = 'Raw pointer preserved as *const/*mut; dereferencing requires scoped unsafe block';
    } else {
      const prefix = type.isConst ? '*const ' : '*mut ';
      mapped = `${prefix.repeat(type.pointerDepth)}${mapped}`;
      compatibility = 'unsafe_ptr';
      notes = 'Raw pointer safety cannot be proven automatically; review before converting to &T / Box<T>';
    }
  } else if (type.isRef) {
    if (mapped !== '&str') {
      mapped = type.isConst ? `&${mapped}` : `&mut ${mapped}`;
    }
  }

  return { rustType: mapped, imports: Array.from(new Set(imports)), compatibility, notes };
}

export function checkTypeCompatibility(
  fromRust: string,
  toRust: string
): 'exact' | 'widening' | 'narrowing' | 'cast_required' | 'incompatible' {
  if (fromRust === toRust) return 'exact';
  const signedOrder = ['i8', 'i16', 'i32', 'i64', 'i128'];
  const unsignedOrder = ['u8', 'u16', 'u32', 'u64', 'u128'];
  const floatOrder = ['f32', 'f64'];

  const si = signedOrder.indexOf(fromRust);
  const sj = signedOrder.indexOf(toRust);
  if (si !== -1 && sj !== -1) return si < sj ? 'widening' : 'narrowing';

  const ui = unsignedOrder.indexOf(fromRust);
  const uj = unsignedOrder.indexOf(toRust);
  if (ui !== -1 && uj !== -1) return ui < uj ? 'widening' : 'narrowing';

  const fi = floatOrder.indexOf(fromRust);
  const fj = floatOrder.indexOf(toRust);
  if (fi !== -1 && fj !== -1) return fi < fj ? 'widening' : 'narrowing';

  if ((si !== -1 || ui !== -1) && fj !== -1) return 'cast_required';
  if (fromRust === 'String' && toRust === '&str') return 'cast_required';
  if (fromRust === '&str' && toRust === 'String') return 'cast_required';
  return 'incompatible';
}
