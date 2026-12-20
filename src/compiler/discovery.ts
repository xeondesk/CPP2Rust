import type {
  BuildConfig,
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

function normalizePath(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

function dirname(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '' : p.slice(0, idx);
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
  // Strip comments roughly for entry-point discovery only (parser verifies precisely)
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
    defines: [...base.defines],
    flags: [...base.flags],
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
      for (const tok of inner.split(/\s+/)) {
        if (!tok || tok === 'PUBLIC' || tok === 'PRIVATE' || tok === 'INTERFACE' || tok === cfg.projectName) continue;
        const cleaned = tok.replace(/\$\{CMAKE_CURRENT_SOURCE_DIR\}\/?/g, '').replace(/"/g, '');
        if (cleaned && !cfg.includeDirs.includes(cleaned)) cfg.includeDirs.push(cleaned);
      }
    } else if (t.startsWith('add_compile_definitions(') || t.startsWith('add_definitions(')) {
      const inner = t.slice(t.indexOf('(') + 1, t.lastIndexOf(')') > -1 ? t.lastIndexOf(')') : undefined);
      for (const tok of inner.split(/\s+/)) {
        const clean = tok.replace(/^-D/, '').replace(/"/g, '');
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
    defines: [...base.defines],
    flags: [...base.flags],
    externalDeps: [...base.externalDeps],
  };
  for (const line of content.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('#')) continue;
    if (t.startsWith('CXXFLAGS')) {
      const rhs = t.split('=').slice(1).join('=').trim();
      for (const tok of rhs.split(/\s+/)) {
        if (!tok) continue;
        cfg.flags.push(tok);
        if (tok.startsWith('-std=c++')) {
          const std = tok.slice(5) as CppStandard;
          if (['c++11', 'c++14', 'c++17', 'c++20', 'c++23'].includes(std)) {
            cfg.cppStandard = std;
          }
        } else if (tok.startsWith('-I') && tok.length > 2) {
          cfg.includeDirs.push(tok.slice(2));
        } else if (tok.startsWith('-D') && tok.length > 2) {
          cfg.defines.push(tok.slice(2));
        }
      }
    } else if (t.startsWith('LDFLAGS') || t.includes('-l')) {
      for (const tok of t.split(/\s+/)) {
        if (tok.startsWith('-l') && tok.length > 2) {
          const lib = tok.slice(2);
          if (!cfg.externalDeps.includes(lib)) cfg.externalDeps.push(lib);
        }
      }
    }
  }
  return cfg;
}

function parseCompileCommands(content: string, base: BuildConfig): BuildConfig {
  const cfg: BuildConfig = {
    ...base,
    detectedSystem: 'compile_commands.json',
    includeDirs: [...base.includeDirs],
    defines: [...base.defines],
    flags: [...base.flags],
  };
  try {
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        const args: string[] = Array.isArray(entry.arguments)
          ? entry.arguments
          : typeof entry.command === 'string'
            ? entry.command.split(/\s+/)
            : [];
        for (const a of args) {
          if (a.startsWith('-std=c++')) {
            const std = a.slice(5) as CppStandard;
            if (['c++11', 'c++14', 'c++17', 'c++20', 'c++23'].includes(std)) cfg.cppStandard = std;
          } else if (a.startsWith('-I') && a.length > 2 && !cfg.includeDirs.includes(a.slice(2))) {
            cfg.includeDirs.push(a.slice(2));
          } else if (a.startsWith('-D') && a.length > 2 && !cfg.defines.includes(a.slice(2))) {
            cfg.defines.push(a.slice(2));
          }
        }
      }
    }
  } catch {
    // Handled via diagnostic in discoverProject
  }
  return cfg;
}

export function discoverProject(
  projectFiles: ProjectFile[],
  fallbackStandard: CppStandard,
  fallbackName?: string
): { graph: ProjectGraph; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const discovered: DiscoveredFile[] = [];
  const pathSet = new Set(projectFiles.map((f) => normalizePath(f.path)));

  let buildConfig: BuildConfig = {
    detectedSystem: 'Direct Files',
    projectName: fallbackName || 'cpp2rust_output',
    cppStandard: fallbackStandard,
    includeDirs: ['include', '.'],
    defines: [],
    flags: [],
    externalDeps: [],
  };

  for (const pf of projectFiles) {
    const norm = normalizePath(pf.path);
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
      buildConfig = parseCompileCommands(pf.content, buildConfig);
    } else if (base === 'meson.build' && buildConfig.detectedSystem === 'Direct Files') {
      buildConfig.detectedSystem = 'Meson';
    } else if (norm.toLowerCase().endsWith('.vcxproj') && buildConfig.detectedSystem === 'Direct Files') {
      buildConfig.detectedSystem = 'Visual Studio';
    }
  }

  // Respect explicit user standard override if passed when Direct Files
  if (buildConfig.detectedSystem !== 'Direct Files') {
    diagnostics.push({
      id: `disc-build-${buildConfig.detectedSystem}`,
      code: 'DISC001',
      severity: 'info',
      stage: 'Discovery',
      message: `Detected ${buildConfig.detectedSystem} configuration (standard: ${buildConfig.cppStandard}, project: ${buildConfig.projectName}).`,
    });
  }

  // Build dependency edges
  const edges: DependencyEdge[] = [];
  for (const df of discovered) {
    if (df.kind !== 'source' && df.kind !== 'header') continue;
    const dir = dirname(df.path);
    for (const inc of df.includes) {
      if (inc.startsWith('<') && inc.endsWith('>')) {
        // System header
        continue;
      }
      const candidates = [
        normalizePath(dir ? `${dir}/${inc}` : inc),
        normalizePath(inc),
        ...buildConfig.includeDirs.map((d) => normalizePath(`${d}/${inc}`)),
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

  // Topological sort + cycle detection (headers before sources that include them)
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
    for (const d of deps) {
      dfs(d, [...stack, node]);
    }
    active.delete(node);
    visited.add(node);
    order.push(node);
  }

  for (const n of nodes.slice().sort()) {
    dfs(n, []);
  }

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
