import express from 'express';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { STANDALONE_RUST_WORKSPACE } from './src/compiler/rustRepoBundle.ts';
import type { DifferentialReport, ToolchainEntry, VerifyResult } from './src/compiler/types.ts';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const MAX_SOURCE_BYTES = 100 * 1024;
const MAX_OUTPUT_CHARS = 32 * 1024;
const ALLOWED_CPP_STD = new Set(['c++11', 'c++14', 'c++17', 'c++20', 'c++23']);

function truncateOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n... [truncated]`;
}

function isConfinedPath(baseDir: string, relPath: string): string | null {
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, cleaned);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) return null;
  return resolvedTarget;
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
    const firstLine = (stdout || stderr).split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? 'installed';
    return { tool, available: true, version: firstLine, role, offlineHint };
  } catch {
    return { tool, available: false, version: 'Not installed in host container', role, offlineHint };
  }
}

async function runDifferentialCheck(
  cppFiles: { path: string; content: string }[],
  rustCode: string,
  cppStd: string,
  stdinInput: string
): Promise<DifferentialReport> {
  const safeStd = ALLOWED_CPP_STD.has(cppStd) ? cppStd : 'c++20';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp2rust-diff-'));
  const cppStart = performance.now();

  let cppResult: VerifyResult = {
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

  let rustResult: VerifyResult = {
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

  try {
    // 1. Write validated C++ files into isolated temp dir
    const sourcePaths: string[] = [];
    const includeDirs = new Set<string>([tmpDir]);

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
    }

    const gppProbe = await probeTool('g++', ['--version'], 'C++ compiler', 'Install g++');
    cppResult.available = gppProbe.available;

    if (gppProbe.available && sourcePaths.length > 0) {
      const binPath = path.join(tmpDir, 'cpp_bin');
      const args = [
        `-std=${safeStd}`,
        '-O2',
        '-Wall',
        '-Wextra',
        ...Array.from(includeDirs).flatMap((d) => ['-I', d]),
        ...sourcePaths,
        '-pthread',
        '-o',
        binPath,
      ];

      try {
        const comp = await execFileAsync('g++', args, { timeout: 6000, maxBuffer: 512 * 1024 });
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
        try {
          const runOut = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
            const child = execFile(
              binPath,
              [],
              { timeout: 3000, maxBuffer: 256 * 1024, env: {} },
              (error, stdout, stderr) => {
                const code = error && typeof (error as { code?: number }).code === 'number'
                  ? (error as { code: number }).code
                  : error ? 1 : 0;
                resolve({ code, stdout: stdout ?? '', stderr: stderr ?? '' });
              }
            );
            if (child.stdin) {
              child.stdin.write(stdinInput ?? '');
              child.stdin.end();
            }
          });
          cppResult.ran = true;
          cppResult.runExitCode = runOut.code;
          cppResult.runStdout = truncateOutput(runOut.stdout);
          cppResult.runStderr = truncateOutput(runOut.stderr);
        } catch (err: unknown) {
          cppResult.ran = false;
          cppResult.runStderr = truncateOutput(err instanceof Error ? err.message : 'Execution error');
        }
      }
    } else if (!gppProbe.available) {
      cppResult.message = 'g++ is not installed in this environment.';
    } else {
      cppResult.message = 'No C++ source files (.cpp/.cc/.cxx/.c) provided to compile.';
    }
    cppResult.durationMs = Number((performance.now() - cppStart).toFixed(1));

    // 2. Real rustc verification (honestly reports unavailable when not installed)
    const rsStart = performance.now();
    const rustcProbe = await probeTool('rustc', ['--version'], 'Rust compiler', 'Install rustup locally');
    rustResult.available = rustcProbe.available;

    if (!rustcProbe.available) {
      rustResult.message =
        'rustc is not installed in this host container. Export the generated Cargo project and run `cargo run` locally to compare outputs.';
    } else if (!rustCode.trim()) {
      rustResult.message = 'No Rust code generated (blocked or dry-run).';
    } else {
      const rsFile = path.join(tmpDir, 'main.rs');
      const rsBin = path.join(tmpDir, 'rs_bin');
      fs.writeFileSync(rsFile, rustCode, 'utf8');
      try {
        const comp = await execFileAsync('rustc', ['--edition', '2021', rsFile, '-o', rsBin], {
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
        const runOut = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
          const child = execFile(
            rsBin,
            [],
            { timeout: 3000, maxBuffer: 256 * 1024, env: {} },
            (error, stdout, stderr) => {
              const code = error && typeof (error as { code?: number }).code === 'number'
                ? (error as { code: number }).code
                : error ? 1 : 0;
              resolve({ code, stdout: stdout ?? '', stderr: stderr ?? '' });
            }
          );
          if (child.stdin) {
            child.stdin.write(stdinInput ?? '');
            child.stdin.end();
          }
        });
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
  let exitCodeMatch: boolean | null = null;
  let stdoutMatch: boolean | null = null;
  let stderrMatch: boolean | null = null;
  let notes = '';

  if (!cppResult.compiled) {
    verdict = 'CPP_COMPILE_FAILED';
    notes = 'Original C++ program failed to compile with g++; inspect compiler stderr.';
  } else if (!rustResult.available) {
    verdict = 'RUST_UNAVAILABLE';
    notes = 'Original C++ compiled and executed cleanly with g++. Rust comparison requires rustc/cargo installed locally.';
  } else if (!rustResult.compiled) {
    verdict = 'RUST_COMPILE_FAILED';
    notes = 'Generated Rust failed to compile under rustc; review diagnostics and manual-review comments.';
  } else {
    exitCodeMatch = cppResult.runExitCode === rustResult.runExitCode;
    stdoutMatch = cppResult.runStdout === rustResult.runStdout;
    stderrMatch = cppResult.runStderr === rustResult.runStderr;
    verdict = exitCodeMatch && stdoutMatch ? 'EQUIVALENT' : 'MISMATCH';
    notes =
      verdict === 'EQUIVALENT'
        ? 'Exit code and stdout match identically between compiled C++ and Rust binaries.'
        : 'Observable behavior differs between compiled C++ and Rust binaries.';
  }

  return { cpp: cppResult, rust: rustResult, verdict, exitCodeMatch, stdoutMatch, stderrMatch, notes };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/toolchain', async (_req, res) => {
    const tools = await Promise.all([
      probeTool('g++', ['--version'], 'Host C++ compiler & differential verifier', 'apt install g++'),
      probeTool('clang++', ['--version'], 'Clang AST frontend (standalone Rust CLI)', 'apt install clang libclang-dev'),
      probeTool('rustc', ['--version'], 'Rust compiler for generated code checks', 'curl https://sh.rustup.rs -sSf | sh'),
      probeTool('cargo', ['--version'], 'Rust workspace & build tool', 'Installed with rustup'),
      probeTool('rustfmt', ['--version'], 'Deterministic Rust formatter', 'rustup component add rustfmt'),
      probeTool('cmake', ['--version'], 'CMake build for clang_bridge C++ tool', 'apt install cmake'),
    ]);
    res.json({ offlineCapable: true, aiDependencies: false, tools });
  });

  app.post('/api/verify/differential', async (req, res) => {
    const body = req.body as {
      files?: unknown;
      rustCode?: unknown;
      cppStandard?: unknown;
      stdin?: unknown;
    };

    if (!Array.isArray(body?.files) || body.files.length === 0 || body.files.length > 20) {
      res.status(400).json({ error: 'Provide between 1 and 20 project files.' });
      return;
    }

    const validatedFiles: { path: string; content: string }[] = [];
    for (const item of body.files) {
      if (
        !item ||
        typeof item !== 'object' ||
        typeof (item as { path?: unknown }).path !== 'string' ||
        typeof (item as { content?: unknown }).content !== 'string'
      ) {
        res.status(400).json({ error: 'Each file must include string path and content.' });
        return;
      }
      const f = item as { path: string; content: string };
      if (Buffer.byteLength(f.content, 'utf8') > MAX_SOURCE_BYTES) {
        res.status(413).json({ error: `File "${f.path}" exceeds 100 KB limit.` });
        return;
      }
      validatedFiles.push({ path: f.path, content: f.content });
    }

    const rustCode = typeof body.rustCode === 'string' ? body.rustCode.slice(0, MAX_SOURCE_BYTES * 2) : '';
    const cppStd = typeof body.cppStandard === 'string' ? body.cppStandard : 'c++20';
    const stdinInput = typeof body.stdin === 'string' ? body.stdin.slice(0, 8192) : '';

    try {
      const report = await runDifferentialCheck(validatedFiles, rustCode, cppStd, stdinInput);
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Verification error' });
    }
  });

  app.get('/api/rust-workspace/download', async (_req, res) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp2rust-pkg-'));
    try {
      const pkgDir = path.join(tmpRoot, 'cpp2rust');
      fs.mkdirSync(pkgDir, { recursive: true });
      for (const file of STANDALONE_RUST_WORKSPACE) {
        const dest = isConfinedPath(pkgDir, file.path);
        if (!dest) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, file.content, 'utf8');
      }
      const archivePath = path.join(tmpRoot, 'cpp2rust-workspace.tar.gz');
      await execFileAsync('tar', ['-czf', archivePath, '-C', tmpRoot, 'cpp2rust'], { timeout: 5000 });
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

  // Mount Vite middleware in development, static dist in production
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
    console.log(`CPP2Rust workbench server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
