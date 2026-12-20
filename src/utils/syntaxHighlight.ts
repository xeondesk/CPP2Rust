export type HighlightLanguage =
  | 'cpp'
  | 'rust'
  | 'toml'
  | 'json'
  | 'cmake'
  | 'bash'
  | 'markdown'
  | 'plain';

export type HighlightTokenKind =
  | 'plain'
  | 'keyword'
  | 'type'
  | 'string'
  | 'char'
  | 'number'
  | 'comment'
  | 'preprocessor'
  | 'macro'
  | 'attribute'
  | 'function'
  | 'key'
  | 'operator';

export interface HighlightToken {
  kind: HighlightTokenKind;
  text: string;
}

export const TOKEN_CLASSES: Record<HighlightTokenKind, string> = {
  plain: 'text-slate-800',
  keyword: 'text-[#9a3412] font-medium',
  type: 'text-[#0369a1]',
  string: 'text-[#15803d]',
  char: 'text-[#15803d]',
  number: 'text-[#0f766e]',
  comment: 'text-slate-500 italic',
  preprocessor: 'text-[#9f1239]',
  macro: 'text-[#b45309]',
  attribute: 'text-[#6d28d9]',
  function: 'text-[#1d4ed8]',
  key: 'text-[#1e3a8a] font-medium',
  operator: 'text-slate-600',
};

const CPP_KEYWORDS = new Set([
  'alignas', 'alignof', 'auto', 'break', 'case', 'catch', 'class', 'concept',
  'const', 'consteval', 'constexpr', 'constinit', 'const_cast', 'continue',
  'co_await', 'co_return', 'co_yield', 'decltype', 'default', 'delete', 'do',
  'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false',
  'final', 'for', 'friend', 'goto', 'if', 'inline', 'mutable', 'namespace',
  'new', 'noexcept', 'nullptr', 'operator', 'override', 'private', 'protected',
  'public', 'register', 'reinterpret_cast', 'requires', 'return', 'sizeof',
  'static', 'static_assert', 'static_cast', 'struct', 'switch', 'template',
  'this', 'thread_local', 'throw', 'true', 'try', 'typedef', 'typeid',
  'typename', 'union', 'using', 'virtual', 'volatile', 'while',
]);

const CPP_TYPES = new Set([
  'bool', 'char', 'char8_t', 'char16_t', 'char32_t', 'double', 'float', 'int',
  'long', 'short', 'signed', 'unsigned', 'void', 'wchar_t', 'size_t',
  'ptrdiff_t', 'ssize_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t',
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'std', 'string', 'string_view',
  'vector', 'array', 'list', 'deque', 'map', 'unordered_map', 'set',
  'unordered_set', 'queue', 'stack', 'pair', 'tuple', 'optional', 'variant',
  'unique_ptr', 'shared_ptr', 'weak_ptr', 'function', 'thread', 'mutex',
  'recursive_mutex', 'shared_mutex', 'lock_guard', 'unique_lock',
  'condition_variable', 'atomic', 'future', 'promise', 'ifstream', 'ofstream',
  'fstream', 'runtime_error', 'invalid_argument', 'exception',
]);

const RUST_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else',
  'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop',
  'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self',
  'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use',
  'where', 'while',
]);

const RUST_TYPES = new Set([
  'bool', 'char', 'f32', 'f64', 'i8', 'i16', 'i32', 'i64', 'i128', 'isize',
  'u8', 'u16', 'u32', 'u64', 'u128', 'usize', 'str', 'String', 'Vec', 'Box',
  'Rc', 'Arc', 'Weak', 'RefCell', 'Cell', 'Mutex', 'MutexGuard', 'RwLock',
  'Condvar', 'Option', 'Some', 'None', 'Result', 'Ok', 'Err', 'HashMap',
  'HashSet', 'BTreeMap', 'BTreeSet', 'VecDeque', 'LinkedList', 'AtomicBool',
  'AtomicI32', 'AtomicU32', 'AtomicI64', 'AtomicUsize', 'Ordering', 'File',
  'Path', 'PathBuf', 'ExitCode', 'Drop', 'Clone', 'Copy', 'Debug', 'Default',
  'PartialEq', 'Eq', 'Ord', 'Hash', 'Add', 'Sub', 'Mul', 'Div', 'Send', 'Sync',
]);

const CMAKE_KEYWORDS = new Set([
  'cmake_minimum_required', 'project', 'set', 'add_executable', 'add_library',
  'target_include_directories', 'target_link_libraries', 'include_directories',
  'find_package', 'add_compile_definitions', 'add_definitions', 'if', 'else',
  'endif', 'PUBLIC', 'PRIVATE', 'INTERFACE', 'REQUIRED', 'CONFIG', 'LANGUAGES',
  'CXX', 'VERSION',
]);

const BASH_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'do', 'done', 'while', 'set',
  'export', 'echo', 'exit', 'command', 'return',
]);

export function detectLanguage(fileName: string): HighlightLanguage {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.rs')) return 'rust';
  if (/\.(cpp|cc|cxx|c|h|hpp|hh|hxx)$/.test(lower)) return 'cpp';
  if (lower.endsWith('.toml')) return 'toml';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('cmakelists.txt') || lower.endsWith('.cmake')) return 'cmake';
  if (lower.endsWith('.sh') || lower.endsWith('.bash')) return 'bash';
  if (lower.endsWith('.md')) return 'markdown';
  return 'plain';
}

function pushToken(tokens: HighlightToken[], kind: HighlightTokenKind, text: string) {
  if (!text) return;
  const prev = tokens[tokens.length - 1];
  if (prev && prev.kind === kind) {
    prev.text += text;
  } else {
    tokens.push({ kind, text });
  }
}

function readQuoted(src: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (src[i] === quote) return i + 1;
    i++;
  }
  return src.length;
}

function readNumber(src: string, start: number): number {
  let i = start;
  if (src[i] === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X' || src[i + 1] === 'b' || src[i + 1] === 'B')) {
    i += 2;
    while (i < src.length && /[0-9a-fA-F_']/.test(src[i])) i++;
  } else {
    while (i < src.length && /[0-9_'.]/.test(src[i])) {
      if (src[i] === '.' && src[i + 1] === '.') break;
      i++;
    }
    if (i < src.length && (src[i] === 'e' || src[i] === 'E')) {
      i++;
      if (src[i] === '+' || src[i] === '-') i++;
      while (i < src.length && /[0-9_]/.test(src[i])) i++;
    }
  }
  while (i < src.length && /[uUlLfFi_0-9]/.test(src[i])) {
    // Allow Rust numeric suffixes like _i32, _u64, _f32, _usize
    if (src[i] === '_' && /[a-zA-Z]/.test(src[i + 1] ?? '')) {
      i++;
      while (i < src.length && /[a-zA-Z0-9]/.test(src[i])) i++;
      break;
    }
    if (/[iIuUfF]/.test(src[i]) && src[i - 1] === '_') {
      while (i < src.length && /[a-zA-Z0-9]/.test(src[i])) i++;
      break;
    }
    if (/[uUlLfF]/.test(src[i])) {
      i++;
    } else {
      break;
    }
  }
  return i;
}

function highlightCodeLike(src: string, lang: 'cpp' | 'rust'): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  const keywords = lang === 'cpp' ? CPP_KEYWORDS : RUST_KEYWORDS;
  const types = lang === 'cpp' ? CPP_TYPES : RUST_TYPES;
  let i = 0;
  let atLineStart = true;

  while (i < src.length) {
    const ch = src[i];

    // Newline tracking
    if (ch === '\n') {
      pushToken(tokens, 'plain', '\n');
      i++;
      atLineStart = true;
      continue;
    }

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      pushToken(tokens, 'plain', ch);
      i++;
      continue;
    }

    // Line comments
    if (ch === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? src.length : end;
      pushToken(tokens, 'comment', src.slice(i, stop));
      i = stop;
      continue;
    }

    // Block comments
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      pushToken(tokens, 'comment', src.slice(i, stop));
      i = stop;
      atLineStart = false;
      continue;
    }

    // C++ preprocessor directive
    if (lang === 'cpp' && atLineStart && ch === '#') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? src.length : end;
      const line = src.slice(i, stop);
      // Split header string <...> or "..." if present on #include
      const angleStart = line.indexOf('<');
      const angleEnd = line.indexOf('>', angleStart + 1);
      const quoteStart = line.indexOf('"');
      const quoteEnd = quoteStart !== -1 ? line.indexOf('"', quoteStart + 1) : -1;
      if (line.trimStart().startsWith('#include') && angleStart !== -1 && angleEnd !== -1) {
        pushToken(tokens, 'preprocessor', line.slice(0, angleStart));
        pushToken(tokens, 'string', line.slice(angleStart, angleEnd + 1));
        pushToken(tokens, 'plain', line.slice(angleEnd + 1));
      } else if (line.trimStart().startsWith('#include') && quoteStart !== -1 && quoteEnd !== -1) {
        pushToken(tokens, 'preprocessor', line.slice(0, quoteStart));
        pushToken(tokens, 'string', line.slice(quoteStart, quoteEnd + 1));
        pushToken(tokens, 'plain', line.slice(quoteEnd + 1));
      } else {
        pushToken(tokens, 'preprocessor', line);
      }
      i = stop;
      continue;
    }

    // Rust attribute #[...] or #![...]
    if (lang === 'rust' && ch === '#' && (src[i + 1] === '[' || (src[i + 1] === '!' && src[i + 2] === '['))) {
      let j = i;
      let depth = 0;
      while (j < src.length) {
        if (src[j] === '[') depth++;
        else if (src[j] === ']') {
          depth--;
          if (depth === 0) {
            j++;
            break;
          }
        }
        j++;
      }
      pushToken(tokens, 'attribute', src.slice(i, j));
      i = j;
      atLineStart = false;
      continue;
    }

    // String literal
    if (ch === '"') {
      const stop = readQuoted(src, i, '"');
      pushToken(tokens, 'string', src.slice(i, stop));
      i = stop;
      atLineStart = false;
      continue;
    }

    // Char literal or Rust lifetime
    if (ch === "'") {
      if (lang === 'rust' && /[a-zA-Z_]/.test(src[i + 1] ?? '') && src[i + 2] !== "'") {
        let j = i + 2;
        while (j < src.length && /[a-zA-Z0-9_]/.test(src[j])) j++;
        pushToken(tokens, 'attribute', src.slice(i, j));
        i = j;
      } else {
        const stop = readQuoted(src, i, "'");
        pushToken(tokens, 'char', src.slice(i, stop));
        i = stop;
      }
      atLineStart = false;
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const stop = readNumber(src, i);
      pushToken(tokens, 'number', src.slice(i, stop));
      i = stop;
      atLineStart = false;
      continue;
    }

    // Identifier / Keyword / Type / Macro / Function
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      const word = src.slice(i, j);
      if (lang === 'rust' && src[j] === '!' && src[j + 1] !== '=') {
        pushToken(tokens, 'macro', `${word}!`);
        i = j + 1;
      } else if (keywords.has(word)) {
        pushToken(tokens, 'keyword', word);
        i = j;
      } else if (types.has(word) || (word.length > 1 && /^[A-Z][a-zA-Z0-9_]*$/.test(word) && !/^[A-Z0-9_]+$/.test(word))) {
        pushToken(tokens, 'type', word);
        i = j;
      } else if (src[j] === '(') {
        pushToken(tokens, 'function', word);
        i = j;
      } else {
        pushToken(tokens, 'plain', word);
        i = j;
      }
      atLineStart = false;
      continue;
    }

    // Operators / Punctuation
    if (/[+\-*/%=<>!&|^~?:.,;()[\]{}]/.test(ch)) {
      pushToken(tokens, 'operator', ch);
      i++;
      atLineStart = false;
      continue;
    }

    pushToken(tokens, 'plain', ch);
    i++;
    atLineStart = false;
  }

  return tokens;
}

function highlightJson(src: string): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"') {
      const stop = readQuoted(src, i, '"');
      let look = stop;
      while (look < src.length && (src[look] === ' ' || src[look] === '\t')) look++;
      const isKey = src[look] === ':';
      pushToken(tokens, isKey ? 'key' : 'string', src.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '-' && /[0-9]/.test(src[i + 1] ?? '') || /[0-9]/.test(ch)) {
      const stop = readNumber(src, i === 0 ? 0 : i + (ch === '-' ? 1 : 0));
      pushToken(tokens, 'number', src.slice(i, stop));
      i = stop;
      continue;
    }
    if (/[a-z]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[a-z]/.test(src[j])) j++;
      const w = src.slice(i, j);
      pushToken(tokens, w === 'true' || w === 'false' || w === 'null' ? 'keyword' : 'plain', w);
      i = j;
      continue;
    }
    pushToken(tokens, 'operator', ch);
    i++;
  }
  return tokens;
}

function highlightToml(src: string): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  const lines = src.split('\n');
  lines.forEach((line, idx) => {
    if (idx > 0) pushToken(tokens, 'plain', '\n');
    const trimmed = line.trimStart();
    const lead = line.slice(0, line.length - trimmed.length);
    if (lead) pushToken(tokens, 'plain', lead);
    if (trimmed.startsWith('#')) {
      pushToken(tokens, 'comment', trimmed);
      return;
    }
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      pushToken(tokens, 'keyword', trimmed);
      return;
    }
    const eq = trimmed.indexOf('=');
    if (eq !== -1) {
      pushToken(tokens, 'key', trimmed.slice(0, eq));
      pushToken(tokens, 'operator', '=');
      const rhs = trimmed.slice(eq + 1);
      // Tokenize rhs simply
      let i = 0;
      while (i < rhs.length) {
        const ch = rhs[i];
        if (ch === '"') {
          const stop = readQuoted(rhs, i, '"');
          pushToken(tokens, 'string', rhs.slice(i, stop));
          i = stop;
        } else if (/[0-9]/.test(ch)) {
          const stop = readNumber(rhs, i);
          pushToken(tokens, 'number', rhs.slice(i, stop));
          i = stop;
        } else if (rhs.startsWith('true', i) || rhs.startsWith('false', i)) {
          const w = rhs.startsWith('true', i) ? 'true' : 'false';
          pushToken(tokens, 'keyword', w);
          i += w.length;
        } else {
          pushToken(tokens, 'plain', ch);
          i++;
        }
      }
      return;
    }
    pushToken(tokens, 'plain', trimmed);
  });
  return tokens;
}

function highlightSimpleLineLang(src: string, keywords: Set<string>): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '#') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? src.length : end;
      pushToken(tokens, 'comment', src.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '"') {
      const stop = readQuoted(src, i, '"');
      pushToken(tokens, 'string', src.slice(i, stop));
      i = stop;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      const w = src.slice(i, j);
      pushToken(tokens, keywords.has(w) ? 'keyword' : 'plain', w);
      i = j;
      continue;
    }
    pushToken(tokens, 'plain', ch);
    i++;
  }
  return tokens;
}

function highlightMarkdown(src: string): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  const lines = src.split('\n');
  lines.forEach((line, idx) => {
    if (idx > 0) pushToken(tokens, 'plain', '\n');
    if (line.startsWith('#')) pushToken(tokens, 'keyword', line);
    else if (line.startsWith('```')) pushToken(tokens, 'attribute', line);
    else pushToken(tokens, 'plain', line);
  });
  return tokens;
}

export function highlightCode(source: string, language: HighlightLanguage): HighlightToken[] {
  if (!source) return [];
  switch (language) {
    case 'cpp':
    case 'rust':
      return highlightCodeLike(source, language);
    case 'json':
      return highlightJson(source);
    case 'toml':
      return highlightToml(source);
    case 'cmake':
      return highlightSimpleLineLang(source, CMAKE_KEYWORDS);
    case 'bash':
      return highlightSimpleLineLang(source, BASH_KEYWORDS);
    case 'markdown':
      return highlightMarkdown(source);
    default:
      return [{ kind: 'plain', text: source }];
  }
}
