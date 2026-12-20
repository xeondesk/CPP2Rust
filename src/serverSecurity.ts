import crypto from 'node:crypto';
import path from 'node:path';
import type { CppStandard, RustEdition, StderrPolicy } from './compiler/types.ts';

export const MAX_FILE_COUNT = 20;
export const MAX_SOURCE_BYTES = 100 * 1024;
export const MAX_TOTAL_PROJECT_BYTES = 256 * 1024;
export const MAX_STDIN_BYTES = 8 * 1024;
export const ALLOWED_CPP_STD = new Set<CppStandard>(['c++11', 'c++14', 'c++17', 'c++20', 'c++23']);
export const ALLOWED_RUST_EDITIONS = new Set<RustEdition>(['2021', '2024']);
export const ALLOWED_UPLOAD_EXTS = new Set([
  '.cpp',
  '.cc',
  '.cxx',
  '.c',
  '.h',
  '.hpp',
  '.hh',
  '.hxx',
  '.json',
  '.txt',
]);
export const ALLOWED_BUILD_BASENAMES = new Set(['CMakeLists.txt', 'Makefile', 'meson.build']);

const KNOWN_AI_PACKAGES = [
  '@google/genai',
  '@google/generative-ai',
  'openai',
  '@anthropic-ai/sdk',
  'cohere-ai',
  'langchain',
  '@langchain/core',
  '@huggingface/inference',
  '@xenova/transformers',
  'ollama',
  'ai',
];

export function detectAiPackagesInManifest(manifest: {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}): string[] {
  const allNames = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ]);
  return Array.from(allNames)
    .filter((pkg) => {
      if (KNOWN_AI_PACKAGES.includes(pkg)) return true;
      return pkg.startsWith('@langchain/') || pkg.startsWith('@huggingface/');
    })
    .sort();
}

export function isConfinedPath(baseDir: string, relPath: string): string | null {
  if (!relPath || typeof relPath !== 'string') return null;
  if (relPath.includes('\0') || /[\r\n]/.test(relPath)) return null;
  const normalizedSlashes = relPath.replace(/\\/g, '/');
  if (normalizedSlashes.startsWith('/')) return null;
  const segments = normalizedSlashes.split('/');
  if (segments.some((s) => s === '..' || s === '' || s === '.')) {
    // Allow trailing or single-segment filenames only if normalized cleanly; reject '..' outright
    if (segments.some((s) => s === '..')) return null;
  }
  const cleaned = path.posix.normalize(normalizedSlashes).replace(/^\.\//, '');
  if (!cleaned || cleaned === '.' || cleaned.startsWith('/') || cleaned.startsWith('..')) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, cleaned);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) return null;
  return resolvedTarget;
}

export function isAllowedProjectFilename(filePath: string): boolean {
  const base = path.posix.basename(filePath.replace(/\\/g, '/'));
  if (ALLOWED_BUILD_BASENAMES.has(base)) return true;
  const ext = path.posix.extname(base).toLowerCase();
  return ALLOWED_UPLOAD_EXTS.has(ext);
}

export interface ValidatedUploadResult {
  ok: true;
  files: { path: string; content: string }[];
  rustCode: string;
  rustFiles: { path: string; content: string }[];
  cppStandard: CppStandard;
  rustEdition: RustEdition;
  stderrPolicy: StderrPolicy;
  stdin: string;
}

export interface ValidationErrorResult {
  ok: false;
  status: number;
  error: string;
}

export function validateDifferentialPayload(body: unknown): ValidatedUploadResult | ValidationErrorResult {
  if (!body || typeof body !== 'object') {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }
  const input = body as {
    files?: unknown;
    rustCode?: unknown;
    rustFiles?: unknown;
    cppStandard?: unknown;
    rustEdition?: unknown;
    stderrPolicy?: unknown;
    stdin?: unknown;
  };

  if (!Array.isArray(input.files) || input.files.length === 0 || input.files.length > MAX_FILE_COUNT) {
    return { ok: false, status: 400, error: `Provide between 1 and ${MAX_FILE_COUNT} project files.` };
  }

  const seenPaths = new Set<string>();
  const validatedFiles: { path: string; content: string }[] = [];
  let totalBytes = 0;

  for (const item of input.files) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as { path?: unknown }).path !== 'string' ||
      typeof (item as { content?: unknown }).content !== 'string'
    ) {
      return { ok: false, status: 400, error: 'Each file must include string path and content.' };
    }
    const f = item as { path: string; content: string };
    const cleanPath = path.posix.normalize(f.path.replace(/\\/g, '/'));
    if (
      !cleanPath ||
      cleanPath.startsWith('/') ||
      cleanPath.startsWith('..') ||
      cleanPath.includes('\0') ||
      cleanPath.split('/').includes('..')
    ) {
      return { ok: false, status: 400, error: `Invalid or unsafe file path: "${f.path}".` };
    }
    if (!isAllowedProjectFilename(cleanPath)) {
      return {
        ok: false,
        status: 400,
        error: `Unsupported file extension for "${cleanPath}". Allowed: C/C++ sources, headers, JSON, TXT, or build manifests.`,
      };
    }
    if (seenPaths.has(cleanPath)) {
      return { ok: false, status: 400, error: `Duplicate file path detected: "${cleanPath}".` };
    }
    seenPaths.add(cleanPath);

    const fileBytes = Buffer.byteLength(f.content, 'utf8');
    if (fileBytes > MAX_SOURCE_BYTES) {
      return { ok: false, status: 413, error: `File "${cleanPath}" exceeds 100 KB per-file limit.` };
    }
    totalBytes += fileBytes;
    if (totalBytes > MAX_TOTAL_PROJECT_BYTES) {
      return { ok: false, status: 413, error: 'Total project payload exceeds 256 KB limit.' };
    }
    validatedFiles.push({ path: cleanPath, content: f.content });
  }

  const rustFiles: { path: string; content: string }[] = [];
  if (Array.isArray(input.rustFiles)) {
    let rsTotal = 0;
    const seenRs = new Set<string>();
    for (const item of input.rustFiles.slice(0, MAX_FILE_COUNT)) {
      if (
        !item ||
        typeof item !== 'object' ||
        typeof (item as { path?: unknown }).path !== 'string' ||
        typeof (item as { content?: unknown }).content !== 'string'
      ) {
        continue;
      }
      const rf = item as { path: string; content: string };
      const clean = path.posix.normalize(rf.path.replace(/\\/g, '/'));
      if (!clean || clean.startsWith('/') || clean.startsWith('..') || clean.includes('\0') || seenRs.has(clean)) {
        continue;
      }
      if (clean !== 'Cargo.toml' && !clean.endsWith('.rs')) continue;
      const bytes = Buffer.byteLength(rf.content, 'utf8');
      if (bytes > MAX_SOURCE_BYTES) continue;
      rsTotal += bytes;
      if (rsTotal > MAX_TOTAL_PROJECT_BYTES) break;
      seenRs.add(clean);
      rustFiles.push({ path: clean, content: rf.content });
    }
  }

  const rustCode = typeof input.rustCode === 'string' ? input.rustCode.slice(0, MAX_SOURCE_BYTES * 2) : '';
  const cppStandard: CppStandard =
    typeof input.cppStandard === 'string' && ALLOWED_CPP_STD.has(input.cppStandard as CppStandard)
      ? (input.cppStandard as CppStandard)
      : 'c++20';
  const rustEdition: RustEdition =
    typeof input.rustEdition === 'string' && ALLOWED_RUST_EDITIONS.has(input.rustEdition as RustEdition)
      ? (input.rustEdition as RustEdition)
      : '2024';
  const stderrPolicy: StderrPolicy = input.stderrPolicy === 'ignore' ? 'ignore' : 'strict';
  const stdin = typeof input.stdin === 'string' ? input.stdin.slice(0, MAX_STDIN_BYTES) : '';

  return {
    ok: true,
    files: validatedFiles,
    rustCode,
    rustFiles,
    cppStandard,
    rustEdition,
    stderrPolicy,
    stdin,
  };
}

export function verifyBearerToken(authHeader: string | undefined, expectedToken: string | undefined): boolean {
  if (!expectedToken) return true;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const supplied = authHeader.slice('Bearer '.length).trim();
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function evaluateDifferentialVerdict(
  cppExit: number | null,
  cppStdout: string,
  cppStderr: string,
  rustExit: number | null,
  rustStdout: string,
  rustStderr: string,
  stderrPolicy: StderrPolicy
): {
  verdict: 'EQUIVALENT' | 'MISMATCH';
  verdictLabel: string;
  exitCodeMatch: boolean;
  stdoutMatch: boolean;
  stderrMatch: boolean;
  notes: string;
} {
  const exitCodeMatch = cppExit === rustExit;
  const stdoutMatch = cppStdout === rustStdout;
  const stderrMatch = cppStderr === rustStderr;
  const equivalent = exitCodeMatch && stdoutMatch && (stderrPolicy === 'ignore' || stderrMatch);

  if (equivalent) {
    const ignoredDiff = !stderrMatch && stderrPolicy === 'ignore';
    return {
      verdict: 'EQUIVALENT',
      verdictLabel: ignoredDiff
        ? 'Equivalent for supplied test inputs (stderr ignored)'
        : 'Equivalent for supplied test inputs',
      exitCodeMatch,
      stdoutMatch,
      stderrMatch,
      notes: ignoredDiff
        ? 'Exit code and stdout match for the supplied test inputs. Stderr differed but was ignored per policy.'
        : 'Exit code, stdout, and stderr match identically for the supplied test inputs (not a formal whole-program proof).',
    };
  }

  let notes = 'Observable behavior differs for the supplied test inputs.';
  if (!exitCodeMatch) notes = `Exit codes differ (C++: ${cppExit}, Rust: ${rustExit}).`;
  else if (!stdoutMatch) notes = 'Stdout output differs between compiled C++ and Rust binaries.';
  else if (!stderrMatch) notes = 'Stderr output differs under strict stderr matching policy.';

  return {
    verdict: 'MISMATCH',
    verdictLabel: !stderrMatch && exitCodeMatch && stdoutMatch ? 'Mismatch — stderr differs' : 'Mismatch',
    exitCodeMatch,
    stdoutMatch,
    stderrMatch,
    notes,
  };
}

export function createRateLimiter(maxPerWindow: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return function allow(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const entry = hits.get(key);
    if (!entry || now >= entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (entry.count >= maxPerWindow) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    }
    entry.count++;
    return { allowed: true, retryAfterSec: 0 };
  };
}

export interface VerifyAuditInput {
  timestamp?: string;
  clientIp: string;
  outcome: 'disabled' | 'unauthorized' | 'rate_limited' | 'busy' | 'invalid_payload' | 'executed' | 'error';
  httpStatus: number;
  fileCount?: number;
  totalBytes?: number;
  verdict?: string;
  stderrPolicy?: StderrPolicy;
  durationMs?: number;
}

export function formatAuditLogEntry(input: VerifyAuditInput): string {
  const clientHash = crypto
    .createHash('sha256')
    .update(input.clientIp || 'unknown')
    .digest('hex')
    .slice(0, 12);

  return JSON.stringify({
    event: 'cpp2rust.verify.audit',
    ts: input.timestamp ?? new Date().toISOString(),
    clientHash,
    outcome: input.outcome,
    httpStatus: input.httpStatus,
    fileCount: input.fileCount ?? 0,
    totalBytes: input.totalBytes ?? 0,
    stderrPolicy: input.stderrPolicy ?? null,
    verdict: input.verdict ?? null,
    durationMs: typeof input.durationMs === 'number' ? Math.round(input.durationMs) : 0,
  });
}

