import type {
  BuildConfig,
  CompileCommandEntry,
  CppStandard,
  DependencyEdge,
  Diagnostic,
  DiscoveredFile,
  ProjectFile,
  ProjectFileKind,
  ProjectGraph,
} from './types';

const SOURCE_EXTS = ['.cpp', '.cc', '.cxx', '.c'];
const HEADER_EXTS = ['.h', '.hpp', '.hh', '.hxx'];
const BUILD_FILES = ['CMakeLists.txt', 'Makefile', 'compile_commands.json', 'meson.build'];
const VALID_STDS = new Set<CppStandard>(['c++11', 'c++14', 'c++17', 'c++20', 'c++23']);

export function classifyFile(path: string): ProjectFileKind {
  const lower = path.toLowerCase();
  const base = path.split('/').pop() ?? path;
  if (BUILD_FILES.includes(base) || lower.endsWith('.vcxproj')) {
    return 'build';
  }
  if (SOURCE_EXTS.some((ext) => lower.endsWith(ext))) {
    return 'source';
  }
  if (HEADER_EXTS.some((ext) => lower.endsWith(ext))) {
    return 'header';
  }
  return 'other';
}

export function normalizePosixPath(p: string): string {
  const isAbs = p.startsWith('/');
  const parts = p.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop();
      } else if (!isAbs) {
        out.push('..');
      }
    } else {
      out.push(part);
    }
  }
  const joined = out.join('/');
  return isAbs ? `/${joined}` : joined;
}

function resolveAgainstDir(dir: string, target: string): string {
  const normalizedTarget = target.replace(/\\/g, '/');
  if (!dir || dir === '.' || normalizedTarget.startsWith('/') || /^[A-Za-z]:\//.test(normalizedTarget)) {
    return normalizePosixPath(normalizedTarget);
  }
  return normalizePosixPath(`${dir}/${normalizedTarget}`);
}

function dirname(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '' : p.slice(0, idx);
}

/**
 * Quote- and escape-aware command-line tokenizer for compile_commands.json `command` strings.
 * Preserves spaces inside single/double quotes and backslash escapes.
 */
export function parseCommandLine(command: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let hasToken = false;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
        hasToken = true;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\' && i + 1 < command.length && ['"', '\\', '$', '`'].includes(command[i + 1])) {
        current += command[++i];
        hasToken = true;
      } else {
        current += ch;
        hasToken = true;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
    } else if (ch === '\\' && i + 1 < command.length) {
      current += command[++i];
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
    } else {
      current += ch;
      hasToken = true;
    }
  }

  if (hasToken) tokens.push(current);
  return tokens;
}

/**
 * Extracts #include directives by scanning line-by-line (character scanner, not AST replacement).
 */
export function scanIncludes(source: string): string[] {
  const results: string[] = [];
  const lines = source.split(/\r?\n/);
  for (const raw of lines) {
    let i = 0;
    while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) i++;
    if (raw[i] !== '#') continue;
    i++;
    while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) i++;
    if (!raw.startsWith('include', i)) continue;
    i += 7;
    while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) i++;
    if (raw[i] === '"') {
      const end = raw.indexOf('"', i + 1);
      if (end > i + 1) results.push(raw.slice(i + 1, end));
    } else if (raw[i] === '<') {
      const end = raw.indexOf('>', i + 1);
      if (end > i + 1) results.push(`<${raw.slice(i + 1, end)}>`);
    }
  }
  return results;
}

function detectHasMain(source: string): boolean {
  const lines = source.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('//')) continue;
    if (trimmed.includes('main') && (trimmed.includes('int main(') || trimmed.includes('int main (') || trimmed.includes('auto main('))) {
      return true;
    }
  }
  return false;
}

function parseCmakeConfig(content: string, base: BuildConfig): BuildConfig {
  const cfg: BuildConfig = {
    ...base,
    detectedSystem: 'CMake',
    includeDirs: [...base.includeDirs],
    systemIncludeDirs: [...base.systemIncludeDirs],
    defines: [...base.defines],
    flags: [...base.flags],
    linkFlags: [...base.linkFlags],
    externalDeps: [...base.externalDeps],
  };

  for (const line of content.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('#') || !t) continue;

    if (t.startsWith('project(')) {
      const inner = t.slice(8, t.indexOf(')') > 8 ? t.indexOf(')') : undefined).trim();
      const name = inner.split(/\s+/)[0];
      if (name) cfg.projectName = name;
    } else if (t.includes('CMAKE_CXX_STANDARD')) {
      const parts = t.replace(/[()"]/g, ' ').trim().split(/\s+/);
      const idx = parts.indexOf('CMAKE_CXX_STANDARD');
      const val = parts[idx + 1];
      if (val === '11' || val === '14' || val === '17' || val === '20' || val === '23') {
        cfg.cppStandard = `c++${val}` as CppStandard;
      }
    } else if (t.startsWith('target_include_directories(') || t.startsWith('include_directories(')) {
      const inner = t.slice(t.indexOf('(') + 1, t.lastIndexOf(')') > -1 ? t.lastIndexOf(')') : undefined);
      for (const tok of parseCommandLine(inner)) {
        if (!tok || tok === 'PUBLIC' || tok === 'PRIVATE' || tok === 'INTERFACE' || tok === cfg.projectName) continue;
        const cleaned = tok.replace(/\$\{CMAKE_CURRENT_SOURCE_DIR\}\/?/g, '');
        if (cleaned && !cfg.includeDirs.includes(cleaned)) cfg.includeDirs.push(cleaned);
      }
    } else if (t.startsWith('add_compile_definitions(') || t.startsWith('add_definitions(')) {
      const inner = t.slice(t.indexOf('(') + 1, t.lastIndexOf(')') > -1 ? t.lastIndexOf(')') : undefined);
      for (const tok of parseCommandLine(inner)) {
        const clean = tok.replace(/^-D/, '');
        if (clean && !cfg.defines.includes(clean)) cfg.defines.push(clean);
      }
    } else if (t.startsWith('find_package(')) {
      const inner = t.slice(13, t.indexOf(')') > 13 ? t.indexOf(')') : undefined);
      const pkg = inner.trim().split(/\s+/)[0];
      if (pkg && !cfg.externalDeps.includes(pkg)) cfg.externalDeps.push(pkg);
    }
  }
  return cfg;
}

function parseMakefileConfig(content: string, base: BuildConfig): BuildConfig {
  const cfg: BuildConfig = {
    ...base,
    detectedSystem: 'Makefile',
    includeDirs: [...base.includeDirs],
    systemIncludeDirs: [...base.systemIncludeDirs],
    defines: [...base.defines],
    flags: [...base.flags],
    linkFlags: [...base.linkFlags],
    externalDeps: [...base.externalDeps],
  };
  for (const line of content.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('#')) continue;
    if (t.startsWith('CXXFLAGS')) {
      const rhs = t.split('=').slice(1).join('=').trim();
      for (const tok of parseCommandLine(rhs)) {
        if (!tok) continue;
        cfg.flags.push(tok);
        if (tok.startsWith('-std=c++')) {
          const std = tok.slice(5) as CppStandard;
          if (VALID_STDS.has(std)) cfg.cppStandard = std;
        } else if (tok.startsWith('-I') && tok.length > 2) {
          cfg.includeDirs.push(tok.slice(2));
        } else if (tok.startsWith('-D') && tok.length > 2) {
          cfg.defines.push(tok.slice(2));
        }
      }
    } else if (t.startsWith('LDFLAGS') || t.includes('-l')) {
      for (const tok of parseCommandLine(t)) {
        if (tok.startsWith('-l') && tok.length > 2) {
          cfg.linkFlags.push(tok);
          const lib = tok.slice(2);
          if (!cfg.externalDeps.includes(lib)) cfg.externalDeps.push(lib);
        }
      }
    }
  }
  return cfg;
}

export function parseCompileCommandsDocument(
  content: string
): { entries: CompileCommandEntry[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const entries: CompileCommandEntry[] = [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    diagnostics.push({
      id: 'disc-cc-json-err',
      code: 'DISC010',
      severity: 'error',
      stage: 'Discovery',
      message: `Invalid compile_commands.json: ${err instanceof Error ? err.message : 'JSON parse error'}.`,
    });
    return { entries, diagnostics };
  }

  if (!Array.isArray(parsed)) {
    diagnostics.push({
      id: 'disc-cc-array-err',
      code: 'DISC011',
      severity: 'error',
      stage: 'Discovery',
      message: 'compile_commands.json root value must be an array of compilation database entries.',
    });
    return { entries, diagnostics };
  }

  for (let idx = 0; idx < parsed.length; idx++) {
    const raw = parsed[idx] as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') continue;
    const directory = typeof raw.directory === 'string' ? raw.directory : '';
    const file = typeof raw.file === 'string' ? resolveAgainstDir(directory, raw.file) : '';
    const args: string[] = Array.isArray(raw.arguments)
      ? raw.arguments.filter((a): a is string => typeof a === 'string')
      : typeof raw.command === 'string'
        ? parseCommandLine(raw.command)
        : [];

    const includeDirs: string[] = [];
    const systemIncludeDirs: string[] = [];
    const forcedIncludes: string[] = [];
    const defines: string[] = [];
    const linkFlags: string[] = [];
    const unsupportedFlags: string[] = [];
    let cppStandard: CppStandard | undefined;
    let targetTriple: string | undefined;
    let sysroot: string | undefined;

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-I' && args[i + 1]) {
        includeDirs.push(resolveAgainstDir(directory, args[++i]));
      } else if (a.startsWith('-I') && a.length > 2) {
        includeDirs.push(resolveAgainstDir(directory, a.slice(2)));
      } else if (a === '-isystem' && args[i + 1]) {
        systemIncludeDirs.push(resolveAgainstDir(directory, args[++i]));
      } else if (a.startsWith('-isystem') && a.length > 8) {
        systemIncludeDirs.push(resolveAgainstDir(directory, a.slice(8)));
      } else if (a === '-include' && args[i + 1]) {
        forcedIncludes.push(resolveAgainstDir(directory, args[++i]));
      } else if (a === '-D' && args[i + 1]) {
        defines.push(args[++i]);
      } else if (a.startsWith('-D') && a.length > 2) {
        defines.push(a.slice(2));
      } else if (a.startsWith('-std=')) {
        const std = a.slice(5).toLowerCase() as CppStandard;
        if (VALID_STDS.has(std)) {
          cppStandard = std;
        } else if (std.startsWith('gnu++')) {
          const mapped = std.replace('gnu++', 'c++') as CppStandard;
          if (VALID_STDS.has(mapped)) cppStandard = mapped;
          unsupportedFlags.push(a);
        }
      } else if (a === '-target' && args[i + 1]) {
        targetTriple = args[++i];
      } else if (a.startsWith('--target=')) {
        targetTriple = a.slice('--target='.length);
      } else if (a === '--sysroot' && args[i + 1]) {
        sysroot = resolveAgainstDir(directory, args[++i]);
      } else if (a.startsWith('--sysroot=')) {
        sysroot = resolveAgainstDir(directory, a.slice('--sysroot='.length));
      } else if (a.startsWith('-l') && a.length > 2) {
        linkFlags.push(a);
      } else if (a.startsWith('-L') && a.length > 2) {
        linkFlags.push(`-L${resolveAgainstDir(directory, a.slice(2))}`);
      } else if (a === '-pthread') {
        linkFlags.push(a);
      } else if (a.startsWith('-fsanitize=') || a.startsWith('-fplugin=') || a === '-fopenmp') {
        unsupportedFlags.push(a);
      }
    }

    if (unsupportedFlags.length > 0) {
      diagnostics.push({
        id: `disc-cc-flag-${idx}`,
        code: 'DISC012',
        severity: 'warning',
        stage: 'Discovery',
        message: `Unsupported compiler flag(s) in compile_commands.json entry ${file || idx}: ${unsupportedFlags.join(', ')}.`,
        hint: 'These flags are recorded for audit but may require manual build.rs or Cargo profile configuration.',
      });
    }

    entries.push({
      file,
      directory,
      arguments: args,
      includeDirs,
      systemIncludeDirs,
      forcedIncludes,
      defines,
      cppStandard,
      targetTriple,
      sysroot,
      linkFlags,
      unsupportedFlags,
    });
  }

  return { entries, diagnostics };
}

function applyCompileCommands(content: string, base: BuildConfig): { cfg: BuildConfig; diagnostics: Diagnostic[] } {
  const { entries, diagnostics } = parseCompileCommandsDocument(content);
  const cfg: BuildConfig = {
    ...base,
    detectedSystem: 'compile_commands.json',
    includeDirs: [...base.includeDirs],
    systemIncludeDirs: [...base.systemIncludeDirs],
    defines: [...base.defines],
    flags: [...base.flags],
    linkFlags: [...base.linkFlags],
    externalDeps: [...base.externalDeps],
    compileEntries: entries,
  };

  for (const e of entries) {
    if (e.cppStandard) cfg.cppStandard = e.cppStandard;
    if (e.targetTriple && !cfg.targetTriple) cfg.targetTriple = e.targetTriple;
    if (e.sysroot && !cfg.sysroot) cfg.sysroot = e.sysroot;
    for (const d of e.includeDirs) if (!cfg.includeDirs.includes(d)) cfg.includeDirs.push(d);
    for (const d of e.systemIncludeDirs) if (!cfg.systemIncludeDirs.includes(d)) cfg.systemIncludeDirs.push(d);
    for (const def of e.defines) if (!cfg.defines.includes(def)) cfg.defines.push(def);
    for (const lf of e.linkFlags) {
      if (!cfg.linkFlags.includes(lf)) cfg.linkFlags.push(lf);
      if (lf.startsWith('-l') && lf.length > 2) {
        const lib = lf.slice(2);
        if (!cfg.externalDeps.includes(lib)) cfg.externalDeps.push(lib);
      }
    }
  }

  return { cfg, diagnostics };
}

export function discoverProject(
  projectFiles: ProjectFile[],
  fallbackStandard: CppStandard,
  fallbackName?: string
): { graph: ProjectGraph; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const discovered: DiscoveredFile[] = [];
  const pathSet = new Set(projectFiles.map((f) => normalizePosixPath(f.path)));

  let buildConfig: BuildConfig = {
    detectedSystem: 'Direct Files',
    projectName: fallbackName || 'cpp2rust_output',
    cppStandard: fallbackStandard,
    includeDirs: ['include', '.'],
    systemIncludeDirs: [],
    defines: [],
    flags: [],
    linkFlags: [],
    externalDeps: [],
  };

  for (const pf of projectFiles) {
    const norm = normalizePosixPath(pf.path);
    const kind = classifyFile(norm);
    const includes = kind === 'source' || kind === 'header' ? scanIncludes(pf.content) : [];
    const hasMain = kind === 'source' ? detectHasMain(pf.content) : false;

    discovered.push({
      path: norm,
      kind,
      includes,
      hasMain,
      sizeBytes: new TextEncoder().encode(pf.content).length,
    });

    const base = norm.split('/').pop() ?? norm;
    if (base === 'CMakeLists.txt') {
      buildConfig = parseCmakeConfig(pf.content, buildConfig);
    } else if (base === 'Makefile' && buildConfig.detectedSystem === 'Direct Files') {
      buildConfig = parseMakefileConfig(pf.content, buildConfig);
    } else if (base === 'compile_commands.json') {
      const res = applyCompileCommands(pf.content, buildConfig);
      buildConfig = res.cfg;
      diagnostics.push(...res.diagnostics);
    } else if (base === 'meson.build' && buildConfig.detectedSystem === 'Direct Files') {
      buildConfig.detectedSystem = 'Meson';
    } else if (norm.toLowerCase().endsWith('.vcxproj') && buildConfig.detectedSystem === 'Direct Files') {
      buildConfig.detectedSystem = 'Visual Studio';
    }
  }

  if (buildConfig.detectedSystem !== 'Direct Files') {
    diagnostics.push({
      id: `disc-build-${buildConfig.detectedSystem}`,
      code: 'DISC001',
      severity: 'info',
      stage: 'Discovery',
      message: `Detected ${buildConfig.detectedSystem} configuration (standard: ${buildConfig.cppStandard}, project: ${buildConfig.projectName}).`,
    });
  }

  const edges: DependencyEdge[] = [];
  for (const df of discovered) {
    if (df.kind !== 'source' && df.kind !== 'header') continue;
    const dir = dirname(df.path);
    for (const inc of df.includes) {
      if (inc.startsWith('<') && inc.endsWith('>')) continue;
      const candidates = [
        normalizePosixPath(dir ? `${dir}/${inc}` : inc),
        normalizePosixPath(inc),
        ...buildConfig.includeDirs.map((d) => normalizePosixPath(`${d}/${inc}`)),
        ...buildConfig.systemIncludeDirs.map((d) => normalizePosixPath(`${d}/${inc}`)),
      ];
      const match = candidates.find((c) => pathSet.has(c));
      if (match) {
        edges.push({ from: df.path, to: match, resolved: true });
      } else {
        edges.push({ from: df.path, to: inc, resolved: false });
        diagnostics.push({
          id: `disc-inc-${df.path}-${inc}`,
          code: 'DISC002',
          severity: 'warning',
          stage: 'Discovery',
          message: `Unresolved local header "${inc}" referenced from ${df.path}.`,
          span: { file: df.path, line: 1, column: 1 },
          hint: 'Add the header file to the project tree or configure include directories.',
        });
      }
    }
  }

  const nodes = discovered.filter((f) => f.kind === 'source' || f.kind === 'header').map((f) => f.path);
  const depsMap = new Map<string, string[]>();
  for (const n of nodes) depsMap.set(n, []);
  for (const e of edges) {
    if (e.resolved && depsMap.has(e.from)) {
      depsMap.get(e.from)!.push(e.to);
    }
  }

  const visited = new Set<string>();
  const active = new Set<string>();
  const order: string[] = [];
  const circularDeps: string[][] = [];

  function dfs(node: string, stack: string[]) {
    if (active.has(node)) {
      const idx = stack.indexOf(node);
      circularDeps.push(stack.slice(idx).concat(node));
      return;
    }
    if (visited.has(node)) return;
    active.add(node);
    const deps = (depsMap.get(node) ?? []).slice().sort();
    for (const d of deps) dfs(d, [...stack, node]);
    active.delete(node);
    visited.add(node);
    order.push(node);
  }

  for (const n of nodes.slice().sort()) dfs(n, []);

  if (circularDeps.length > 0) {
    diagnostics.push({
      id: 'disc-cycle-0',
      code: 'DISC003',
      severity: 'warning',
      stage: 'Discovery',
      message: `Circular header dependency detected: ${circularDeps[0].join(' -> ')}.`,
      hint: 'Break include cycles with forward declarations or unified Rust modules.',
    });
  }

  const sources = discovered.filter((f) => f.kind === 'source');
  const headers = discovered.filter((f) => f.kind === 'header');
  const buildFiles = discovered.filter((f) => f.kind === 'build');
  const entryPoints = sources.filter((s) => s.hasMain).map((s) => s.path);

  return {
    graph: {
      files: discovered,
      sources,
      headers,
      buildFiles,
      edges,
      entryPoints,
      buildConfig,
      topologicalOrder: order,
      circularDeps,
    },
    diagnostics,
  };
}
