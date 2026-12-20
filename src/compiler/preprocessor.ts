import type { Diagnostic, MacroDef, PreprocessorOutput, ProjectFile } from './types';

function evalConstExpr(expr: string, macros: Map<string, MacroDef>): number {
  const tokens = expr
    .replace(/defined\s*\(\s*([A-Za-z_]\w*)\s*\)/g, (_, name: string) => (macros.has(name) ? '1' : '0'))
    .replace(/defined\s+([A-Za-z_]\w*)/g, (_, name: string) => (macros.has(name) ? '1' : '0'))
    .trim();

  if (!tokens) return 0;
  // Safe deterministic recursive expression evaluator (no eval/Function!)
  const parts = tokens.match(/&&|\|\||==|!=|<=|>=|[()!<>+\-*/]|[A-Za-z_]\w*|\d+/g) ?? [];
  let pos = 0;

  const peek = () => parts[pos];
  const consume = () => parts[pos++];

  function parseOr(): number {
    let left = parseAnd();
    while (peek() === '||') {
      consume();
      const right = parseAnd();
      left = left || right ? 1 : 0;
    }
    return left;
  }

  function parseAnd(): number {
    let left = parseEq();
    while (peek() === '&&') {
      consume();
      const right = parseEq();
      left = left && right ? 1 : 0;
    }
    return left;
  }

  function parseEq(): number {
    let left = parseRel();
    while (peek() === '==' || peek() === '!=') {
      const op = consume();
      const right = parseRel();
      left = op === '==' ? (left === right ? 1 : 0) : left !== right ? 1 : 0;
    }
    return left;
  }

  function parseRel(): number {
    let left = parseAdd();
    while (peek() === '<' || peek() === '>' || peek() === '<=' || peek() === '>=') {
      const op = consume();
      const right = parseAdd();
      if (op === '<') left = left < right ? 1 : 0;
      else if (op === '>') left = left > right ? 1 : 0;
      else if (op === '<=') left = left <= right ? 1 : 0;
      else left = left >= right ? 1 : 0;
    }
    return left;
  }

  function parseAdd(): number {
    let left = parseMul();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseMul();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseMul(): number {
    let left = parseUnary();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parseUnary();
      if (op === '*') left = left * right;
      else left = right !== 0 ? Math.trunc(left / right) : 0;
    }
    return left;
  }

  function parseUnary(): number {
    if (peek() === '!') {
      consume();
      return parseUnary() ? 0 : 1;
    }
    if (peek() === '-') {
      consume();
      return -parseUnary();
    }
    if (peek() === '(') {
      consume();
      const v = parseOr();
      if (peek() === ')') consume();
      return v;
    }
    const tok = consume();
    if (!tok) return 0;
    if (/^\d+$/.test(tok)) return parseInt(tok, 10);
    const m = macros.get(tok);
    if (m && !m.isFunctionLike && /^\d+$/.test(m.body.trim())) {
      return parseInt(m.body.trim(), 10);
    }
    return 0;
  }

  return parseOr();
}

function substituteObjectMacro(line: string, macros: Map<string, MacroDef>): string {
  // Token-aware identifier substitution (never touches strings or comments)
  let out = '';
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += line[i++];
      while (i < line.length) {
        if (line[i] === '\\' && i + 1 < line.length) {
          out += line[i] + line[i + 1];
          i += 2;
          continue;
        }
        out += line[i];
        if (line[i++] === quote) break;
      }
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') {
      out += line.slice(i);
      break;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_]/.test(line[j])) j++;
      const ident = line.slice(i, j);
      const m = macros.get(ident);
      if (m && !m.isFunctionLike && !m.hasTokenPasteOrStringify && m.body.trim() !== '') {
        out += m.body.trim();
      } else {
        out += ident;
      }
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function preprocessFile(
  file: ProjectFile,
  projectFiles: ProjectFile[],
  predefinedDefines: string[] = []
): PreprocessorOutput {
  const diagnostics: Diagnostic[] = [];
  const macros = new Map<string, MacroDef>();
  const resolvedIncludes: string[] = [];
  const systemIncludes: string[] = [];
  const includedOnce = new Set<string>();
  const lineMap: number[] = [];

  for (const d of predefinedDefines) {
    const eq = d.indexOf('=');
    const name = eq === -1 ? d : d.slice(0, eq);
    const body = eq === -1 ? '1' : d.slice(eq + 1);
    macros.set(name, {
      name,
      body,
      file: '<command-line>',
      line: 0,
      isFunctionLike: false,
      hasTokenPasteOrStringify: false,
    });
  }

  const fileMap = new Map<string, ProjectFile>();
  for (const pf of projectFiles) {
    fileMap.set(pf.path.replace(/\\/g, '/'), pf);
  }

  function findHeader(inc: string, fromPath: string): ProjectFile | undefined {
    const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
    const candidates = [dir ? `${dir}/${inc}` : inc, inc, `include/${inc}`];
    for (const c of candidates) {
      const f = fileMap.get(c);
      if (f) return f;
    }
    return undefined;
  }

  const condStack: { parentActive: boolean; active: boolean; matched: boolean }[] = [];
  const isActive = () => condStack.every((c) => c.active);

  const outLines: string[] = [];

  function processLines(path: string, content: string, depth: number) {
    if (depth > 16) {
      diagnostics.push({
        id: `pp-depth-${path}`,
        code: 'PP001',
        severity: 'error',
        stage: 'Preprocessor',
        message: `Include depth exceeded while processing "${path}".`,
        span: { file: path, line: 1, column: 1 },
      });
      return;
    }
    const lines = content.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const lineNo = idx + 1;
      const raw = lines[idx];
      const trimmed = raw.trim();

      if (trimmed.startsWith('#')) {
        const rest = trimmed.slice(1).trim();
        const spaceIdx = rest.search(/\s/);
        const dir = spaceIdx === -1 ? rest : rest.slice(0, spaceIdx);
        const arg = spaceIdx === -1 ? '' : rest.slice(spaceIdx + 1).trim();

        if (dir === 'ifdef') {
          const parent = isActive();
          const active = parent && macros.has(arg.split(/\s+/)[0]);
          condStack.push({ parentActive: parent, active, matched: active });
          continue;
        }
        if (dir === 'ifndef') {
          const parent = isActive();
          const active = parent && !macros.has(arg.split(/\s+/)[0]);
          condStack.push({ parentActive: parent, active, matched: active });
          continue;
        }
        if (dir === 'if') {
          const parent = isActive();
          const active = parent && evalConstExpr(arg, macros) !== 0;
          condStack.push({ parentActive: parent, active, matched: active });
          continue;
        }
        if (dir === 'elif') {
          const top = condStack[condStack.length - 1];
          if (!top) continue;
          const active = top.parentActive && !top.matched && evalConstExpr(arg, macros) !== 0;
          top.active = active;
          top.matched = top.matched || active;
          continue;
        }
        if (dir === 'else') {
          const top = condStack[condStack.length - 1];
          if (!top) continue;
          const active = top.parentActive && !top.matched;
          top.active = active;
          top.matched = true;
          continue;
        }
        if (dir === 'endif') {
          condStack.pop();
          continue;
        }

        if (!isActive()) continue;

        if (dir === 'pragma') {
          if (arg === 'once') {
            includedOnce.add(path);
          }
          continue;
        }
        if (dir === 'undef') {
          macros.delete(arg.split(/\s+/)[0]);
          continue;
        }
        if (dir === 'define') {
          const matchFn = /^([A-Za-z_]\w*)\(([^)]*)\)\s*(.*)$/.exec(arg);
          if (matchFn) {
            const [, name, paramsStr, body] = matchFn;
            const complex = body.includes('##') || /(^|[^#])#[A-Za-z_]/.test(body);
            macros.set(name, {
              name,
              params: paramsStr.split(',').map((s) => s.trim()).filter(Boolean),
              body,
              file: path,
              line: lineNo,
              isFunctionLike: true,
              hasTokenPasteOrStringify: complex,
            });
            if (complex) {
              diagnostics.push({
                id: `pp-macro-${path}-${lineNo}`,
                code: 'PP002',
                severity: 'warning',
                stage: 'Preprocessor',
                message: `Complex macro "${name}" uses token pasting or stringification; preserved for diagnostics instead of naive text substitution.`,
                span: { file: path, line: lineNo, column: 1 },
                feature: 'preprocessor_token_paste',
                requiresManualReview: true,
              });
            }
          } else {
            const matchObj = /^([A-Za-z_]\w*)(?:\s+(.*))?$/.exec(arg);
            if (matchObj) {
              const [, name, body = ''] = matchObj;
              macros.set(name, {
                name,
                body: body.trim(),
                file: path,
                line: lineNo,
                isFunctionLike: false,
                hasTokenPasteOrStringify: body.includes('##'),
              });
            }
          }
          continue;
        }
        if (dir === 'include') {
          if (arg.startsWith('<') && arg.endsWith('>')) {
            const hdr = arg.slice(1, -1);
            if (!systemIncludes.includes(hdr)) systemIncludes.push(hdr);
          } else if (arg.startsWith('"')) {
            const end = arg.indexOf('"', 1);
            const inc = end > 1 ? arg.slice(1, end) : '';
            const found = findHeader(inc, path);
            if (found) {
              if (!resolvedIncludes.includes(found.path)) {
                resolvedIncludes.push(found.path);
              }
              if (!includedOnce.has(found.path)) {
                processLines(found.path, found.content, depth + 1);
              }
            } else {
              diagnostics.push({
                id: `pp-inc-${path}-${lineNo}`,
                code: 'PP003',
                severity: 'warning',
                stage: 'Preprocessor',
                message: `Header "${inc}" could not be resolved during preprocessing.`,
                span: { file: path, line: lineNo, column: 1 },
              });
            }
          }
          continue;
        }
        if (dir === 'error' || dir === 'warning') {
          diagnostics.push({
            id: `pp-dir-${path}-${lineNo}`,
            code: dir === 'error' ? 'PP004' : 'PP005',
            severity: dir === 'error' ? 'error' : 'warning',
            stage: 'Preprocessor',
            message: `Preprocessor #${dir}: ${arg}`,
            span: { file: path, line: lineNo, column: 1 },
          });
        }
        continue;
      }

      if (!isActive()) continue;
      const expanded = macros.size > 0 ? substituteObjectMacro(raw, macros) : raw;
      outLines.push(expanded);
      lineMap.push(lineNo);
    }
  }

  processLines(file.path, file.content, 0);

  return {
    file: file.path,
    source: outLines.join('\n'),
    macros: Array.from(macros.values()),
    resolvedIncludes,
    systemIncludes,
    diagnostics,
    lineMap,
  };
}
