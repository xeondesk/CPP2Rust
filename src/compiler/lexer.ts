import type { Token } from './types';

export const CPP_KEYWORDS = new Set([
  'alignas', 'alignof', 'auto', 'bool', 'break', 'case', 'catch', 'char',
  'char8_t', 'char16_t', 'char32_t', 'class', 'concept', 'const', 'consteval',
  'constexpr', 'constinit', 'const_cast', 'continue', 'co_await', 'co_return',
  'co_yield', 'decltype', 'default', 'delete', 'do', 'double', 'dynamic_cast',
  'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for',
  'friend', 'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace',
  'new', 'noexcept', 'nullptr', 'operator', 'override', 'final', 'private',
  'protected', 'public', 'register', 'reinterpret_cast', 'requires', 'return',
  'short', 'signed', 'sizeof', 'static', 'static_assert', 'static_cast',
  'struct', 'switch', 'template', 'this', 'thread_local', 'throw', 'true',
  'try', 'typedef', 'typeid', 'typename', 'union', 'unsigned', 'using',
  'virtual', 'void', 'volatile', 'wchar_t', 'while',
]);

const MULTI_PUNCT = [
  '<<=', '>>=', '<=>', '...', '->*',
  '::', '->', '<<', '>>', '<=', '>=', '==', '!=',
  '&&', '||', '++', '--', '+=', '-=', '*=', '/=',
  '%=', '&=', '|=', '^=', '.*',
];

export function tokenizeCpp(source: string, file: string, lineMap?: number[]): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = source.length;

  const origLine = (l: number) => (lineMap && lineMap[l - 1] !== undefined ? lineMap[l - 1] : l);

  while (i < n) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      col++;
      continue;
    }
    if (ch === '\n') {
      i++;
      line++;
      col = 1;
      continue;
    }

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') {
        i++;
        col++;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      col += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') {
          line++;
          col = 1;
        } else {
          col++;
        }
        i++;
      }
      if (i < n) {
        i += 2;
        col += 2;
      }
      continue;
    }

    // Raw string R"(...)"
    if (ch === 'R' && source[i + 1] === '"') {
      const startLine = origLine(line);
      const startCol = col;
      let delimEnd = i + 2;
      while (delimEnd < n && source[delimEnd] !== '(') delimEnd++;
      const delim = source.slice(i + 2, delimEnd);
      const endSeq = `)${delim}"`;
      const endIdx = source.indexOf(endSeq, delimEnd + 1);
      const bodyEnd = endIdx === -1 ? n : endIdx;
      const body = source.slice(delimEnd + 1, bodyEnd);
      const total = (endIdx === -1 ? n : endIdx + endSeq.length) - i;
      for (let k = 0; k < total; k++) {
        if (source[i + k] === '\n') { line++; col = 1; } else { col++; }
      }
      i += total;
      tokens.push({ kind: 'string', text: JSON.stringify(body), span: { file, line: startLine, column: startCol } });
      continue;
    }

    // String literal
    if (ch === '"') {
      const startLine = origLine(line);
      const startCol = col;
      let j = i + 1;
      col++;
      while (j < n) {
        if (source[j] === '\\' && j + 1 < n) {
          j += 2;
          col += 2;
          continue;
        }
        if (source[j] === '"') {
          j++;
          col++;
          break;
        }
        if (source[j] === '\n') {
          line++;
          col = 1;
        } else {
          col++;
        }
        j++;
      }
      tokens.push({ kind: 'string', text: source.slice(i, j), span: { file, line: startLine, column: startCol } });
      i = j;
      continue;
    }

    // Char literal
    if (ch === "'") {
      const startLine = origLine(line);
      const startCol = col;
      let j = i + 1;
      col++;
      while (j < n) {
        if (source[j] === '\\' && j + 1 < n) {
          j += 2;
          col += 2;
          continue;
        }
        if (source[j] === "'") {
          j++;
          col++;
          break;
        }
        j++;
        col++;
      }
      tokens.push({ kind: 'char', text: source.slice(i, j), span: { file, line: startLine, column: startCol } });
      i = j;
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const startLine = origLine(line);
      const startCol = col;
      let j = i;
      if (source[j] === '0' && (source[j + 1] === 'x' || source[j + 1] === 'X' || source[j + 1] === 'b' || source[j + 1] === 'B')) {
        j += 2;
        while (j < n && /[0-9a-fA-F']/.test(source[j])) j++;
      } else {
        while (j < n && /[0-9'.]/.test(source[j])) j++;
        if (j < n && (source[j] === 'e' || source[j] === 'E')) {
          j++;
          if (j < n && (source[j] === '+' || source[j] === '-')) j++;
          while (j < n && /[0-9]/.test(source[j])) j++;
        }
      }
      const numText = source.slice(i, j).replace(/'/g, '');
      let suffixStart = j;
      while (j < n && /[uUlLfF]/.test(source[j])) j++;
      const suffix = j > suffixStart ? source.slice(suffixStart, j) : undefined;
      col += j - i;
      i = j;
      tokens.push({
        kind: 'number',
        text: numText,
        suffix,
        span: { file, line: startLine, column: startCol },
      });
      continue;
    }

    // Identifier / Keyword
    if (/[A-Za-z_]/.test(ch)) {
      const startLine = origLine(line);
      const startCol = col;
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(source[j])) j++;
      const text = source.slice(i, j);
      col += j - i;
      i = j;
      tokens.push({
        kind: CPP_KEYWORDS.has(text) ? 'keyword' : 'ident',
        text,
        span: { file, line: startLine, column: startCol },
      });
      continue;
    }

    // Multi-char punctuation
    let matchedPunct: string | undefined;
    for (const p of MULTI_PUNCT) {
      if (source.startsWith(p, i)) {
        matchedPunct = p;
        break;
      }
    }
    const punct = matchedPunct ?? ch;
    tokens.push({
      kind: 'punct',
      text: punct,
      span: { file, line: origLine(line), column: col },
    });
    i += punct.length;
    col += punct.length;
  }

  tokens.push({
    kind: 'eof',
    text: '',
    span: { file, line: origLine(line), column: col },
  });

  return tokens;
}
