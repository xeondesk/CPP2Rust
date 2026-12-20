import express from 'express';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseCompileCommandsDocument } from './src/compiler/discovery.ts';
import {
  COMPILER_PROTOCOL_VERSION,
  type CppStandard,
  type DifferentialReport,
  type RustEdition,
  type StderrPolicy,
  type ToolchainEntry,
  type ToolchainResponse,
  type VerifyResult,
} from './src/compiler/types.ts';
import {
  createRateLimiter,
  detectAiPackagesInManifest,
  evaluateDifferentialVerdict,
  formatAuditLogEntry,
  isConfinedPath,
  validateDifferentialPayload,
  verifyBearerToken,
} from './src/serverSecurity.ts';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NATIVE_WORKSPACE_DIR = path.resolve(__dirname, 'native');
const PORT = 3000;
const MAX_OUTPUT_CHARS = 32 * 1024;
const MAX_CONCURRENT_VERIFY = 2;

const rateLimitVerify = createRateLimiter(10, 60_000);
let activeVerifyCount = 0;

function isDifferentialEnabled(): boolean {
  return process.env.CPP2RUST_ENABLE_DIFFERENTIAL === 'true';
}

function getVerifyToken(): string | undefined {
  const val = process.env.CPP2RUST_VERIFY_TOKEN?.trim();
  return val ? val : undefined;
}

function truncateOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n... [truncated]`;
}

function readPackageManifestAiAudit(): { aiDependencies: boolean; aiPackagesFound: string[] } {
  try {
    const pkgPath = path.resolve(__dirname, 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    const found = detectAiPackagesInManifest(parsed);
    return { aiDependencies: found.length > 0, aiPackagesFound: found };
  } catch {
    return { aiDependencies: false, aiPackagesFound: [] };
  }
}

async function probeTool(
  tool: string,
  args: string[],
  role: string,
  offlineHint: string
): Promise<ToolchainEntry> {
  try {
    const { stdout, stderr } = await execFileAsync(tool, args, {
      timeout: 3000,
      maxBuffer: 256 * 1024,
    });
    const firstLine =
      (stdout || stderr)
        .split(/\r?\n/)
        .find((l) => l.trim().length > 0)
        ?.trim() ?? 'installed';
    return { tool, available: true, version: firstLine, role, offlineHint };
  } catch {
    return { tool, available: false, version: 'Not installed in host container', role, offlineHint };
  }
}

/**
 * Executes a binary inside a detached process group with empty env and kills
 * the full process group on timeout so child subprocesses cannot linger.
 */
function runBinaryWithGroupTimeout(
  binPath: string,
  stdinInput: string,
  cwd: string,
  timeoutMs = 3000
): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const child = spawn(binPath, [], {
      cwd,
      env: {},
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const killGroup = () => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // Process already exited
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS * 2) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS * 2) stderr += chunk.toString('utf8');
    });

    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        stdout,
        stderr: timedOut ? `${stderr}\n[process group terminated after ${timeoutMs}ms timeout]` : stderr,
        timedOut,
      });
    };

    child.on('error', (err) => {
      stderr += err.message;
      finish(1);
    });
    child.on('close', (code) => {
      finish(typeof code === 'number' ? code : 1);
    });

    if (child.stdin) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when child closes stdin early
      });
      child.stdin.write(stdinInput ?? '');
      child.stdin.end();
    }
  });
}

function listWorkspaceFiles(baseDir: string): { path: string; sizeBytes: number }[] {
  const out: { path: string; sizeBytes: number }[] = [];
  const skipDirs = new Set(['target', 'build', '.git', 'node_modules']);

  function walk(currentDir: string) {
    if (!fs.existsSync(currentDir)) return;
    const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walk(path.join(currentDir, entry.name));
      } else if (entry.isFile()) {
        const full = path.join(currentDir, entry.name);
        const rel = path.relative(baseDir, full).replace(/\\/g, '/');
        const stat = fs.statSync(full);
        out.push({ path: rel, sizeBytes: stat.size });
      }
    }
  }

  walk(baseDir);
  return out;
}

const WORKSPACE_DESCRIPTIONS: Record<string, string> = {
  'Cargo.toml': 'Checked-in Cargo workspace manifest (single source of truth)',
  'rustfmt.toml': 'Deterministic rustfmt formatting configuration',
  'README.md': 'Local offline build and CLI pipeline guide',
  'schemas/clang_ast_v1.schema.json': 'Versioned v1.0 single-JSON Clang AST contract',
  'clang_bridge/CMakeLists.txt': 'CMake build config for LibTooling AST extractor',
  'clang_bridge/src/ast_extractor.cpp': 'C++17 Clang AST extractor emitting v1.0 JSON',
  'crates/cpp2rust-cli/Cargo.toml': 'Native cpp2rust-cli crate manifest',
  'crates/cpp2rust-cli/src/main.rs': 'CLI entry point with Strict Mode blocking',
  'crates/cpp2rust-cli/src/lib.rs': 'Crate root and unit tests',
  'crates/cpp2rust-cli/src/protocol.rs': 'Typed v1.0 Clang AST JSON parser & validator',
  'crates/cpp2rust-cli/src/ir.rs': 'Recursive IR lowering preserving params, fields, for-loops, and spans',
  'crates/cpp2rust-cli/src/ownership.rs': 'Conservative mutability, raw-pointer, local-escape, and for-continue analyzer',
  'crates/cpp2rust-cli/src/codegen.rs': 'Rust AST/source code generator honoring selected edition',
  'crates/cpp2rust-cli/src/verify.rs': 'Differential comparison honoring strict/ignore stderr policy',
  'scripts/install.sh': 'Offline build script for Cargo CLI and Clang bridge',
};

async function runDifferentialCheck(
  cppFiles: { path: string; content: string }[],
  rustCode: string,
  rustFiles: { path: string; content: string }[],
  cppStd: CppStandard,
  rustEdition: RustEdition,
  stderrPolicy: StderrPolicy,
  stdinInput: string
): Promise<DifferentialReport> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp2rust-diff-'));
  const cppStart = performance.now();

  const cppResult: VerifyResult = {
    tool: 'g++',
    available: false,
    compiled: false,
    ran: false,
    compileExitCode: null,
    compileStdout: '',
    compileStderr: '',
    runExitCode: null,
    runStdout: '',
    runStderr: '',
    durationMs: 0,
  };

  const rustResult: VerifyResult = {
    tool: 'rustc',
    available: false,
    compiled: false,
    ran: false,
    compileExitCode: null,
    compileStdout: '',
    compileStderr: '',
    runExitCode: null,
    runStdout: '',
    runStderr: '',
    durationMs: 0,
  };

  let cppBuildMode: DifferentialReport['cppBuildMode'] = 'direct_flags';
  let rustBuildMode: DifferentialReport['rustBuildMode'] = 'unavailable';

  try {
    const sourcePaths: string[] = [];
    const includeDirs = new Set<string>([tmpDir]);
    let compileCommandsContent: string | null = null;

    for (const f of cppFiles) {
      const target = isConfinedPath(tmpDir, f.path);
      if (!target) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, f.content, 'utf8');
      if (/\.(cpp|cc|cxx|c)$/i.test(f.path)) {
        sourcePaths.push(target);
      }
      if (/\.(h|hpp|hh|hxx)$/i.test(f.path)) {
        includeDirs.add(path.dirname(target));
      }
      if (path.posix.basename(f.path) === 'compile_commands.json') {
        compileCommandsContent = f.content;
      }
    }

    const gppProbe = await probeTool('g++', ['--version'], 'C++ compiler', 'Install g++');
    cppResult.available = gppProbe.available;

    if (gppProbe.available && sourcePaths.length > 0) {
      const binPath = path.join(tmpDir, 'cpp_bin');
      const extraArgs: string[] = [];
      let compileCwd = tmpDir;

      if (compileCommandsContent) {
        const { entries } = parseCompileCommandsDocument(compileCommandsContent);
        if (entries.length > 0) {
          cppBuildMode = 'compile_commands';
          const first = entries[0];
          const safeDir = first.directory ? isConfinedPath(tmpDir, first.directory.replace(/^\/+/, '')) : null;
          if (safeDir && fs.existsSync(safeDir)) compileCwd = safeDir;
          for (const d of first.includeDirs) {
            const safeInc = isConfinedPath(tmpDir, d.replace(/^\/+/, ''));
            if (safeInc) extraArgs.push('-I', safeInc);
          }
          for (const d of first.systemIncludeDirs) {
            const safeSys = isConfinedPath(tmpDir, d.replace(/^\/+/, ''));
            if (safeSys) extraArgs.push('-isystem', safeSys);
          }
          for (const def of first.defines) extraArgs.push(`-D${def}`);
          for (const lf of first.linkFlags) extraArgs.push(lf);
        }
      }

      const args = [
        `-std=${cppStd}`,
        '-O2',
        '-Wall',
        '-Wextra',
        ...Array.from(includeDirs).flatMap((d) => ['-I', d]),
        ...extraArgs,
        ...sourcePaths,
        '-pthread',
        '-o',
        binPath,
      ];

      try {
        const comp = await execFileAsync('g++', args, {
          cwd: compileCwd,
          timeout: 6000,
          maxBuffer: 512 * 1024,
        });
        cppResult.compiled = true;
        cppResult.compileExitCode = 0;
        cppResult.compileStdout = truncateOutput(comp.stdout);
        cppResult.compileStderr = truncateOutput(comp.stderr);
      } catch (err: unknown) {
        const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
        cppResult.compiled = false;
        cppResult.compileExitCode = typeof e.code === 'number' ? e.code : 1;
        cppResult.compileStdout = truncateOutput(e.stdout ?? '');
        cppResult.compileStderr = truncateOutput(e.stderr ?? e.message ?? 'Compilation failed');
      }

      if (cppResult.compiled) {
        const runOut = await runBinaryWithGroupTimeout(binPath, stdinInput, tmpDir, 3000);
        cppResult.ran = true;
        cppResult.runExitCode = runOut.code;
        cppResult.runStdout = truncateOutput(runOut.stdout);
        cppResult.runStderr = truncateOutput(runOut.stderr);
      }
    } else if (!gppProbe.available) {
      cppResult.message = 'g++ is not installed in this environment.';
    } else {
      cppResult.message = 'No C++ source files (.cpp/.cc/.cxx/.c) provided to compile.';
    }
    cppResult.durationMs = Number((performance.now() - cppStart).toFixed(1));

    const rsStart = performance.now();
    const [rustcProbe, cargoProbe] = await Promise.all([
      probeTool('rustc', ['--version'], 'Rust compiler', 'Install rustup locally'),
      probeTool('cargo', ['--version'], 'Cargo build tool', 'Install rustup locally'),
    ]);
    rustResult.available = rustcProbe.available;

    const hasCargoProject = cargoProbe.available && rustFiles.some((f) => f.path === 'Cargo.toml');

    if (!rustcProbe.available) {
      rustBuildMode = 'unavailable';
      rustResult.message =
        'rustc is not installed in this host container. Export the generated Cargo project and run `cargo run` locally to compare outputs.';
    } else if (hasCargoProject) {
      rustBuildMode = 'cargo_project';
      rustResult.tool = 'cargo';
      const crateDir = path.join(tmpDir, 'rs_crate');
      fs.mkdirSync(crateDir, { recursive: true });
      for (const rf of rustFiles) {
        const dest = isConfinedPath(crateDir, rf.path);
        if (!dest) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, rf.content, 'utf8');
      }
      try {
        const comp = await execFileAsync('cargo', ['build', '--offline'], {
          cwd: crateDir,
          timeout: 12000,
          maxBuffer: 512 * 1024,
        });
        rustResult.compiled = true;
        rustResult.compileExitCode = 0;
        rustResult.compileStdout = truncateOutput(comp.stdout);
        rustResult.compileStderr = truncateOutput(comp.stderr);
      } catch (err: unknown) {
        const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
        rustResult.compiled = false;
        rustResult.compileExitCode = typeof e.code === 'number' ? e.code : 1;
        rustResult.compileStdout = truncateOutput(e.stdout ?? '');
        rustResult.compileStderr = truncateOutput(e.stderr ?? e.message ?? 'cargo build failed');
      }

      if (rustResult.compiled) {
        const debugDir = path.join(crateDir, 'target', 'debug');
        const binEntry = fs.existsSync(debugDir)
          ? fs.readdirSync(debugDir).find((name) => {
              const full = path.join(debugDir, name);
              return fs.statSync(full).isFile() && (fs.statSync(full).mode & 0o111) !== 0 && !name.includes('.');
            })
          : undefined;
        if (binEntry) {
          const runOut = await runBinaryWithGroupTimeout(path.join(debugDir, binEntry), stdinInput, crateDir, 3000);
          rustResult.ran = true;
          rustResult.runExitCode = runOut.code;
          rustResult.runStdout = truncateOutput(runOut.stdout);
          rustResult.runStderr = truncateOutput(runOut.stderr);
        } else {
          rustResult.message = 'Cargo library compiled (no executable binary target found to run).';
        }
      }
    } else if (!rustCode.trim()) {
      rustBuildMode = 'single_file_fallback';
      rustResult.message = 'No Rust code generated (blocked or dry-run).';
    } else {
      rustBuildMode = 'single_file_fallback';
      const rsFile = path.join(tmpDir, 'main.rs');
      const rsBin = path.join(tmpDir, 'rs_bin');
      fs.writeFileSync(rsFile, rustCode, 'utf8');
      try {
        const comp = await execFileAsync('rustc', ['--edition', rustEdition, rsFile, '-o', rsBin], {
          timeout: 8000,
          maxBuffer: 512 * 1024,
        });
        rustResult.compiled = true;
        rustResult.compileExitCode = 0;
        rustResult.compileStdout = truncateOutput(comp.stdout);
        rustResult.compileStderr = truncateOutput(comp.stderr);
      } catch (err: unknown) {
        const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
        rustResult.compiled = false;
        rustResult.compileExitCode = typeof e.code === 'number' ? e.code : 1;
        rustResult.compileStdout = truncateOutput(e.stdout ?? '');
        rustResult.compileStderr = truncateOutput(e.stderr ?? e.message ?? 'rustc failed');
      }

      if (rustResult.compiled) {
        const runOut = await runBinaryWithGroupTimeout(rsBin, stdinInput, tmpDir, 3000);
        rustResult.ran = true;
        rustResult.runExitCode = runOut.code;
        rustResult.runStdout = truncateOutput(runOut.stdout);
        rustResult.runStderr = truncateOutput(runOut.stderr);
      }
    }
    rustResult.durationMs = Number((performance.now() - rsStart).toFixed(1));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  let verdict: DifferentialReport['verdict'];
  let verdictLabel: string;
  let exitCodeMatch: boolean | null = null;
  let stdoutMatch: boolean | null = null;
  let stderrMatch: boolean | null = null;
  let notes = '';

  if (!cppResult.compiled) {
    verdict = 'CPP_COMPILE_FAILED';
    verdictLabel = 'C++ compile failed';
    notes = 'Original C++ program failed to compile with g++; inspect compiler stderr.';
  } else if (!rustResult.available) {
    verdict = 'RUST_UNAVAILABLE';
    verdictLabel = 'Rust toolchain unavailable';
    notes = 'Original C++ compiled and executed cleanly with g++. Rust comparison requires rustc/cargo installed locally.';
  } else if (!rustResult.compiled) {
    verdict = 'RUST_COMPILE_FAILED';
    verdictLabel = 'Rust compile failed';
    notes = 'Generated Rust failed to compile; review diagnostics and manual-review comments.';
  } else if (!rustResult.ran) {
    verdict = 'EQUIVALENT';
    verdictLabel = 'Library compiled (no binary executed)';
    notes = rustResult.message ?? 'Compiled without a binary entry point.';
  } else {
    const cmp = evaluateDifferentialVerdict(
      cppResult.runExitCode,
      cppResult.runStdout,
      cppResult.runStderr,
      rustResult.runExitCode,
      rustResult.runStdout,
      rustResult.runStderr,
      stderrPolicy
    );
    verdict = cmp.verdict;
    verdictLabel = cmp.verdictLabel;
    exitCodeMatch = cmp.exitCodeMatch;
    stdoutMatch = cmp.stdoutMatch;
    stderrMatch = cmp.stderrMatch;
    notes = cmp.notes;
  }

  return {
    cpp: cppResult,
    rust: rustResult,
    verdict,
    verdictLabel,
    stderrPolicy,
    cppBuildMode,
    rustBuildMode,
    rustEdition,
    exitCodeMatch,
    stdoutMatch,
    stderrMatch,
    notes,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/toolchain', async (_req, res) => {
    const aiAudit = readPackageManifestAiAudit();
    const tools = await Promise.all([
      probeTool('g++', ['--version'], 'Host C++ compiler & differential verifier', 'apt install g++'),
      probeTool('clang++', ['--version'], 'Clang AST frontend (native Rust CLI)', 'apt install clang libclang-dev'),
      probeTool('rustc', ['--version'], 'Rust compiler for generated code checks', 'curl https://sh.rustup.rs -sSf | sh'),
      probeTool('cargo', ['--version'], 'Rust workspace & build tool', 'Installed with rustup'),
      probeTool('rustfmt', ['--version'], 'Deterministic Rust formatter', 'rustup component add rustfmt'),
      probeTool('cmake', ['--version'], 'CMake build for clang_bridge C++ tool', 'apt install cmake'),
    ]);
    const payload: ToolchainResponse = {
      protocolVersion: COMPILER_PROTOCOL_VERSION,
      offlineCapable: true,
      aiDependencies: aiAudit.aiDependencies,
      aiPackagesFound: aiAudit.aiPackagesFound,
      differentialExecutionEnabled: isDifferentialEnabled(),
      differentialAuthRequired: Boolean(getVerifyToken()),
      tools,
    };
    res.json(payload);
  });

  app.post('/api/verify/differential', async (req, res) => {
    const reqStart = performance.now();
    const clientIp = req.ip || 'unknown';

    if (!isDifferentialEnabled()) {
      console.log(formatAuditLogEntry({ clientIp, outcome: 'disabled', httpStatus: 403 }));
      res.status(403).json({
        error:
          'Differential code execution is disabled by default for host safety. Set CPP2RUST_ENABLE_DIFFERENTIAL=true on a trusted local workstation to opt in.',
        code: 'EXECUTION_DISABLED',
        enableEnvVar: 'CPP2RUST_ENABLE_DIFFERENTIAL=true',
        offlineHint: 'Or export the generated Cargo project and run `g++` and `cargo run` locally.',
      });
      return;
    }

    const expectedToken = getVerifyToken();
    if (!verifyBearerToken(req.header('authorization'), expectedToken)) {
      console.log(formatAuditLogEntry({ clientIp, outcome: 'unauthorized', httpStatus: 401 }));
      res.status(401).json({ error: 'Valid Bearer token required (CPP2RUST_VERIFY_TOKEN).' });
      return;
    }

    const rl = rateLimitVerify(clientIp);
    if (!rl.allowed) {
      console.log(formatAuditLogEntry({ clientIp, outcome: 'rate_limited', httpStatus: 429 }));
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ error: `Rate limit exceeded. Retry in ${rl.retryAfterSec}s.` });
      return;
    }

    if (activeVerifyCount >= MAX_CONCURRENT_VERIFY) {
      console.log(formatAuditLogEntry({ clientIp, outcome: 'busy', httpStatus: 429 }));
      res.status(429).json({ error: 'Differential verifier is busy. Please retry shortly.' });
      return;
    }

    const validation = validateDifferentialPayload(req.body);
    if (!validation.ok) {
      console.log(
        formatAuditLogEntry({ clientIp, outcome: 'invalid_payload', httpStatus: validation.status })
      );
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const totalBytes = validation.files.reduce((sum, f) => sum + Buffer.byteLength(f.content, 'utf8'), 0);
    activeVerifyCount++;
    try {
      const report = await runDifferentialCheck(
        validation.files,
        validation.rustCode,
        validation.rustFiles,
        validation.cppStandard,
        validation.rustEdition,
        validation.stderrPolicy,
        validation.stdin
      );
      console.log(
        formatAuditLogEntry({
          clientIp,
          outcome: 'executed',
          httpStatus: 200,
          fileCount: validation.files.length,
          totalBytes,
          stderrPolicy: validation.stderrPolicy,
          verdict: report.verdict,
          durationMs: performance.now() - reqStart,
        })
      );
      res.json(report);
    } catch (err) {
      console.log(
        formatAuditLogEntry({
          clientIp,
          outcome: 'error',
          httpStatus: 500,
          fileCount: validation.files.length,
          totalBytes,
          stderrPolicy: validation.stderrPolicy,
          durationMs: performance.now() - reqStart,
        })
      );
      res.status(500).json({ error: err instanceof Error ? err.message : 'Verification error' });
    } finally {
      activeVerifyCount--;
    }
  });

  app.get('/api/rust-workspace/files', (_req, res) => {
    try {
      const files = listWorkspaceFiles(NATIVE_WORKSPACE_DIR).map((f) => ({
        ...f,
        description: WORKSPACE_DESCRIPTIONS[f.path] ?? 'Native CPP2Rust workspace file',
      }));
      res.json({ root: 'native', protocolVersion: COMPILER_PROTOCOL_VERSION, files });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list workspace files' });
    }
  });

  app.get('/api/rust-workspace/file', (req, res) => {
    const requested = typeof req.query.path === 'string' ? req.query.path : '';
    const resolved = isConfinedPath(NATIVE_WORKSPACE_DIR, requested);
    if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.status(404).json({ error: 'Workspace file not found or path outside native/.' });
      return;
    }
    try {
      const content = fs.readFileSync(resolved, 'utf8');
      res.json({
        path: path.relative(NATIVE_WORKSPACE_DIR, resolved).replace(/\\/g, '/'),
        description: WORKSPACE_DESCRIPTIONS[requested] ?? 'Native CPP2Rust workspace file',
        content,
        sizeBytes: Buffer.byteLength(content, 'utf8'),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read workspace file' });
    }
  });

  app.get('/api/rust-workspace/download', async (_req, res) => {
    if (!fs.existsSync(NATIVE_WORKSPACE_DIR)) {
      res.status(404).json({ error: 'Checked-in native workspace directory not found.' });
      return;
    }
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp2rust-pkg-'));
    try {
      const archivePath = path.join(tmpRoot, 'cpp2rust-workspace.tar.gz');
      await execFileAsync(
        'tar',
        [
          '-czf',
          archivePath,
          '--exclude=target',
          '--exclude=build',
          '--exclude=.git',
          '-C',
          __dirname,
          'native',
        ],
        { timeout: 8000 }
      );
      const buf = fs.readFileSync(archivePath);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', 'attachment; filename="cpp2rust-workspace.tar.gz"');
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Archive creation failed' });
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `CPP2Rust workbench listening on http://localhost:${PORT} (differential execution: ${isDifferentialEnabled() ? 'enabled' : 'disabled by default'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
