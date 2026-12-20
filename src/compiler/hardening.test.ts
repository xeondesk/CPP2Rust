import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  createRateLimiter,
  detectAiPackagesInManifest,
  evaluateDifferentialVerdict,
  formatAuditLogEntry,
  isConfinedPath,
  validateDifferentialPayload,
  verifyBearerToken,
} from '../serverSecurity.ts';
import { isPresetModified, parsePersistedWorkspace } from '../utils/workspaceStorage.ts';
import { discoverProject, parseCommandLine, parseCompileCommandsDocument } from './discovery.ts';
import { EXAMPLE_PRESETS } from './examples.ts';
import { runCpp2RustPipeline } from './pipeline.ts';
import { COMPILER_PROTOCOL_VERSION, type TranspilerOptions } from './types.ts';

const baseOpts: TranspilerOptions = {
  mode: 'safe',
  target: 'x86_64-unknown-linux-gnu',
  cppStandard: 'c++20',
  edition: '2024',
  jobs: 4,
  explain: false,
  dryRun: false,
  strictCheck: true,
};

test('Strict Mode blocks output when parser skips unexpected tokens', () => {
  const broken = [{ path: 'broken.cpp', content: '@@@ int main() { return 0; }' }];
  const strict = runCpp2RustPipeline(broken, { ...baseOpts, mode: 'strict' });
  assert.equal(strict.blockedByStrictMode, true);
  assert.equal(strict.overallStatus, 'FAILED');
  assert.equal(strict.generatedFiles.length, 0);
  assert.ok(strict.stats.skippedTokens > 0);
  assert.ok(strict.parseRecoveries.length > 0);

  const safe = runCpp2RustPipeline(broken, { ...baseOpts, mode: 'safe' });
  assert.equal(safe.overallStatus, 'WARNING');
  assert.ok(safe.stats.skippedTokens > 0);
});

test('Compatibility Mode records structured unsafeAudit entries with spans', () => {
  const code = [{ path: 'ptr.cpp', content: 'int read(const int* p) { return *p; }' }];
  const report = runCpp2RustPipeline(code, { ...baseOpts, mode: 'compat' });
  assert.equal(report.protocolVersion, COMPILER_PROTOCOL_VERSION);
  assert.equal(report.engineKind, 'browser_preview');
  assert.ok(report.unsafeAudit.length >= 1);
  assert.equal(report.unsafeAudit[0].construct, 'raw_pointer_deref');
  assert.equal(report.unsafeAudit[0].file, 'ptr.cpp');
});

test('parseCommandLine preserves quoted paths, spaces, and backslash escapes', () => {
  const args = parseCommandLine(
    'clang++ -std=c++20 -I "my include/dir" -isystem \'/opt/sys headers\' -DFOO=\\"bar\\" -target aarch64-apple-darwin src/a\\ b.cpp'
  );
  assert.ok(args.includes('my include/dir'));
  assert.ok(args.includes('/opt/sys headers'));
  assert.ok(args.includes('-DFOO="bar"'));
  assert.ok(args.includes('src/a b.cpp'));
  assert.ok(args.includes('-target'));
  assert.ok(args.includes('aarch64-apple-darwin'));
});

test('parseCompileCommandsDocument honors directory, arguments, -isystem, -include, -target, --sysroot, and link flags', () => {
  const json = JSON.stringify([
    {
      directory: 'build/sub',
      file: '../../src/main.cpp',
      arguments: [
        'clang++',
        '-std=c++17',
        '-I../inc',
        '-isystem',
        '../../third_party',
        '-include',
        '../../pch.hpp',
        '-DDEBUG=1',
        '--target=x86_64-unknown-linux-gnu',
        '--sysroot=/opt/sysroot',
        '-pthread',
        '-lstdc++fs',
        '-fsanitize=address',
      ],
    },
    {
      directory: 'proj',
      file: 'src/util.cpp',
      command: 'g++ -std=c++20 -I"include dir" -DMESSAGE=1 src/util.cpp',
    },
  ]);

  const { entries, diagnostics } = parseCompileCommandsDocument(json);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].file, 'src/main.cpp');
  assert.equal(entries[0].cppStandard, 'c++17');
  assert.ok(entries[0].includeDirs.includes('build/inc'));
  assert.ok(entries[0].systemIncludeDirs.includes('third_party'));
  assert.ok(entries[0].forcedIncludes.includes('pch.hpp'));
  assert.equal(entries[0].targetTriple, 'x86_64-unknown-linux-gnu');
  assert.equal(entries[0].sysroot, '/opt/sysroot');
  assert.ok(entries[0].linkFlags.includes('-pthread'));
  assert.ok(entries[0].linkFlags.includes('-lstdc++fs'));
  assert.ok(entries[0].unsupportedFlags.includes('-fsanitize=address'));
  assert.ok(diagnostics.some((d) => d.code === 'DISC012'));

  assert.equal(entries[1].cppStandard, 'c++20');
  assert.ok(entries[1].includeDirs.includes('proj/include dir'));

  const disc = discoverProject(
    [
      { path: 'compile_commands.json', content: json },
      { path: 'src/main.cpp', content: 'int main() { return 0; }' },
    ],
    'c++11'
  );
  assert.equal(disc.graph.buildConfig.detectedSystem, 'compile_commands.json');
  assert.equal(disc.graph.buildConfig.cppStandard, 'c++20');
  assert.ok(disc.graph.buildConfig.externalDeps.includes('stdc++fs'));
});

test('differential verdict enforces strict stderr policy vs ignore policy', () => {
  const strict = evaluateDifferentialVerdict(0, 'hello\n', 'warn A', 0, 'hello\n', 'warn B', 'strict');
  assert.equal(strict.verdict, 'MISMATCH');
  assert.equal(strict.stdoutMatch, true);
  assert.equal(strict.stderrMatch, false);
  assert.equal(strict.verdictLabel, 'Mismatch — stderr differs');

  const ignored = evaluateDifferentialVerdict(0, 'hello\n', 'warn A', 0, 'hello\n', 'warn B', 'ignore');
  assert.equal(ignored.verdict, 'EQUIVALENT');
  assert.match(ignored.verdictLabel, /Equivalent for supplied test inputs/);

  const matchAll = evaluateDifferentialVerdict(0, 'hello\n', '', 0, 'hello\n', '', 'strict');
  assert.equal(matchAll.verdict, 'EQUIVALENT');
  assert.equal(matchAll.verdictLabel, 'Equivalent for supplied test inputs');
});

test('upload validator blocks duplicates, traversal paths, bad extensions, and oversized projects', () => {
  assert.equal(
    validateDifferentialPayload({
      files: [
        { path: 'main.cpp', content: 'int main(){}' },
        { path: 'main.cpp', content: 'int main(){}' },
      ],
    }).ok,
    false
  );
  assert.equal(
    validateDifferentialPayload({
      files: [{ path: '../etc/passwd', content: 'nope' }],
    }).ok,
    false
  );
  assert.equal(
    validateDifferentialPayload({
      files: [{ path: 'payload.sh', content: 'echo hi' }],
    }).ok,
    false
  );
  assert.equal(
    validateDifferentialPayload({
      files: [
        { path: 'a.cpp', content: 'x'.repeat(95 * 1024) },
        { path: 'b.cpp', content: 'x'.repeat(95 * 1024) },
        { path: 'c.cpp', content: 'x'.repeat(95 * 1024) },
      ],
    }).ok,
    false
  );

  const good = validateDifferentialPayload({
    files: [{ path: 'src/main.cpp', content: 'int main() { return 0; }' }],
    rustEdition: '2021',
    stderrPolicy: 'ignore',
  });
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.equal(good.rustEdition, '2021');
    assert.equal(good.stderrPolicy, 'ignore');
  }
});

test('path confinement, bearer auth, rate limiter, and AI manifest detection behave strictly', () => {
  assert.equal(isConfinedPath('/tmp/root', '../escape.rs'), null);
  assert.equal(isConfinedPath('/tmp/root', '/etc/passwd'), null);
  assert.equal(isConfinedPath('/tmp/root', 'crates/main.rs'), '/tmp/root/crates/main.rs');

  assert.equal(verifyBearerToken(undefined, undefined), true);
  assert.equal(verifyBearerToken(undefined, 'secret-token'), false);
  assert.equal(verifyBearerToken('Bearer wrong', 'secret-token'), false);
  assert.equal(verifyBearerToken('Bearer secret-token', 'secret-token'), true);

  const rl = createRateLimiter(2, 1000);
  assert.equal(rl('127.0.0.1', 0).allowed, true);
  assert.equal(rl('127.0.0.1', 100).allowed, true);
  assert.equal(rl('127.0.0.1', 200).allowed, false);
  assert.equal(rl('127.0.0.1', 1200).allowed, true);

  assert.deepEqual(detectAiPackagesInManifest({ dependencies: { react: '19.0.0' } }), []);
  assert.deepEqual(detectAiPackagesInManifest({ dependencies: { '@google/genai': '^2.0.0', react: '19.0.0' } }), [
    '@google/genai',
  ]);
});

test('golden fixture math_pair.cpp matches checked-in Rust snapshot', () => {
  const fixtureDir = path.resolve(process.cwd(), 'tests/fixtures');
  const cpp = fs.readFileSync(path.join(fixtureDir, 'math_pair.cpp'), 'utf8');
  const expected = fs.readFileSync(path.join(fixtureDir, 'math_pair.expected.rs'), 'utf8').trim();
  const report = runCpp2RustPipeline([{ path: 'math_pair.cpp', content: cpp }], {
    ...baseOpts,
    mode: 'strict',
  });
  assert.equal(report.blockedByStrictMode, false);
  const libRs = report.generatedFiles.find((f) => f.path === 'src/lib.rs');
  assert.ok(libRs);
  assert.equal(libRs.content.trim(), expected);
});

test('golden fixture control_flow.cpp matches checked-in Rust snapshot', () => {
  const fixtureDir = path.resolve(process.cwd(), 'tests/fixtures');
  const cpp = fs.readFileSync(path.join(fixtureDir, 'control_flow.cpp'), 'utf8');
  const expected = fs.readFileSync(path.join(fixtureDir, 'control_flow.expected.rs'), 'utf8').trim();
  const report = runCpp2RustPipeline([{ path: 'control_flow.cpp', content: cpp }], {
    ...baseOpts,
    mode: 'strict',
  });
  assert.equal(report.blockedByStrictMode, false);
  assert.equal(report.overallStatus, 'SUCCESS');
  const libRs = report.generatedFiles.find((f) => f.path === 'src/lib.rs');
  assert.ok(libRs);
  assert.equal(libRs.content.trim(), expected);
});

test('Strict Mode blocks goto labels and raw pointer dereferences', () => {
  const gotoCode = [{ path: 'jump.cpp', content: 'int f(int x) { if (x) goto done; return 1; done: return 0; }' }];
  const gotoReport = runCpp2RustPipeline(gotoCode, { ...baseOpts, mode: 'strict' });
  assert.equal(gotoReport.blockedByStrictMode, true);
  assert.equal(gotoReport.generatedFiles.length, 0);

  const ptrCode = [{ path: 'ptr.cpp', content: 'int deref(int* p) { return *p; }' }];
  const ptrReport = runCpp2RustPipeline(ptrCode, { ...baseOpts, mode: 'strict' });
  assert.equal(ptrReport.blockedByStrictMode, true);
  assert.equal(ptrReport.generatedFiles.length, 0);
});

test('tests/fixtures/ast_v1_sample.json conforms to native/schemas/clang_ast_v1.schema.json contract', () => {
  const schema = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'native/schemas/clang_ast_v1.schema.json'), 'utf8')
  );
  const sample = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'tests/fixtures/ast_v1_sample.json'), 'utf8')
  );

  for (const req of schema.required as string[]) {
    assert.ok(req in sample, `missing required root key: ${req}`);
  }
  assert.equal(sample.schemaVersion, schema.properties.schemaVersion.const);

  const validDeclKinds = new Set<string>(schema.$defs.decl.properties.kind.enum);
  const validStmtKinds = new Set<string>(schema.$defs.stmt.properties.kind.enum);
  const validExprKinds = new Set<string>(schema.$defs.expr.properties.kind.enum);

  assert.ok(validStmtKinds.has('for'), 'schema must include for stmt kind');
  assert.ok('forInit' in schema.$defs.stmt.properties, 'schema must define forInit');
  assert.ok('forStep' in schema.$defs.stmt.properties, 'schema must define forStep');

  const checkSpan = (span: Record<string, unknown> | undefined) => {
    if (!span) return;
    for (const req of schema.$defs.span.required as string[]) {
      assert.ok(req in span, `missing span.${req}`);
    }
    assert.ok(typeof span.line === 'number' && span.line >= 1);
    assert.ok(typeof span.column === 'number' && span.column >= 1);
  };

  const checkType = (ty: Record<string, unknown>) => {
    for (const req of schema.$defs.typeRef.required as string[]) {
      assert.ok(req in ty, `missing typeRef.${req}`);
    }
  };

  const checkExpr = (expr: Record<string, unknown>) => {
    assert.ok(validExprKinds.has(String(expr.kind)), `invalid expr.kind: ${String(expr.kind)}`);
    checkSpan(expr.span as Record<string, unknown> | undefined);
    if (expr.left) checkExpr(expr.left as Record<string, unknown>);
    if (expr.right) checkExpr(expr.right as Record<string, unknown>);
    if (expr.operand) checkExpr(expr.operand as Record<string, unknown>);
    if (expr.callee) checkExpr(expr.callee as Record<string, unknown>);
    if (Array.isArray(expr.args)) {
      for (const a of expr.args) checkExpr(a as Record<string, unknown>);
    }
  };

  let sawForStmt = false;
  const checkStmt = (stmt: Record<string, unknown>) => {
    assert.ok(validStmtKinds.has(String(stmt.kind)), `invalid stmt.kind: ${String(stmt.kind)}`);
    if (stmt.kind === 'for') sawForStmt = true;
    checkSpan(stmt.span as Record<string, unknown> | undefined);
    if (stmt.type) checkType(stmt.type as Record<string, unknown>);
    if (stmt.init) checkExpr(stmt.init as Record<string, unknown>);
    if (stmt.forInit) checkStmt(stmt.forInit as Record<string, unknown>);
    if (stmt.forStep) checkExpr(stmt.forStep as Record<string, unknown>);
    if (stmt.cond) checkExpr(stmt.cond as Record<string, unknown>);
    if (stmt.expr) checkExpr(stmt.expr as Record<string, unknown>);
    if (stmt.body) checkStmt(stmt.body as Record<string, unknown>);
    if (stmt.thenBranch) checkStmt(stmt.thenBranch as Record<string, unknown>);
    if (stmt.elseBranch) checkStmt(stmt.elseBranch as Record<string, unknown>);
    if (Array.isArray(stmt.stmts)) {
      for (const s of stmt.stmts) checkStmt(s as Record<string, unknown>);
    }
  };

  for (const tu of sample.translationUnits as Array<Record<string, unknown>>) {
    assert.ok(typeof tu.sourceFile === 'string' && tu.sourceFile.length > 0);
    for (const decl of tu.declarations as Array<Record<string, unknown>>) {
      assert.ok(validDeclKinds.has(String(decl.kind)), `invalid decl.kind: ${String(decl.kind)}`);
      checkSpan(decl.span as Record<string, unknown> | undefined);
      if (decl.returnType) checkType(decl.returnType as Record<string, unknown>);
      if (Array.isArray(decl.fields)) {
        for (const f of decl.fields as Array<Record<string, unknown>>) {
          checkType(f.type as Record<string, unknown>);
          checkSpan(f.span as Record<string, unknown> | undefined);
        }
      }
      if (Array.isArray(decl.params)) {
        for (const p of decl.params as Array<Record<string, unknown>>) {
          checkType(p.type as Record<string, unknown>);
          checkSpan(p.span as Record<string, unknown> | undefined);
        }
      }
      if (decl.body) checkStmt(decl.body as Record<string, unknown>);
    }
  }
  assert.ok(sawForStmt, 'sample AST should exercise the new for statement node');
});

test('workspace persistence validator rejects corrupt/oversized payloads and detects preset edits', () => {
  assert.equal(parsePersistedWorkspace(null, baseOpts), null);
  assert.equal(parsePersistedWorkspace('{not-json', baseOpts), null);
  assert.equal(parsePersistedWorkspace(JSON.stringify({ version: 2, files: [] }), baseOpts), null);
  assert.equal(
    parsePersistedWorkspace(
      JSON.stringify({ version: 1, files: [{ path: 'a.cpp', content: 'x'.repeat(260 * 1024) }] }),
      baseOpts
    ),
    null
  );

  const validRaw = JSON.stringify({
    version: 1,
    presetId: 'unknown-preset',
    files: [{ path: 'custom.cpp', content: 'int main() { return 0; }' }],
    activeFilePath: 'missing.cpp',
    options: { mode: 'strict', target: 'bad-target', cppStandard: 'c++17', edition: '2021', dryRun: true },
    stderrPolicy: 'ignore',
    stdinValue: '42',
  });
  const parsed = parsePersistedWorkspace(validRaw, baseOpts);
  assert.ok(parsed);
  assert.equal(parsed.presetId, EXAMPLE_PRESETS[0].id);
  assert.equal(parsed.activeFilePath, 'custom.cpp');
  assert.equal(parsed.options.mode, 'strict');
  assert.equal(parsed.options.target, baseOpts.target);
  assert.equal(parsed.options.cppStandard, 'c++17');
  assert.equal(parsed.options.edition, '2021');
  assert.equal(parsed.options.dryRun, true);
  assert.equal(parsed.stderrPolicy, 'ignore');
  assert.equal(parsed.stdinValue, '42');

  const preset = EXAMPLE_PRESETS[0];
  assert.equal(isPresetModified(preset.id, preset.files), false);
  assert.equal(
    isPresetModified(preset.id, [{ path: preset.files[0].path, content: `${preset.files[0].content}\n// edit` }]),
    true
  );
});

test('audit log entry hashes client IP and never emits raw source code', () => {
  const line = formatAuditLogEntry({
    timestamp: '2026-12-20T00:00:00.000Z',
    clientIp: '203.0.113.42',
    outcome: 'executed',
    httpStatus: 200,
    fileCount: 2,
    totalBytes: 512,
    stderrPolicy: 'strict',
    verdict: 'EQUIVALENT',
    durationMs: 123.7,
  });
  assert.ok(!line.includes('203.0.113.42'));
  const entry = JSON.parse(line);
  assert.equal(entry.event, 'cpp2rust.verify.audit');
  assert.equal(entry.clientHash.length, 12);
  assert.equal(entry.outcome, 'executed');
  assert.equal(entry.httpStatus, 200);
  assert.equal(entry.fileCount, 2);
  assert.equal(entry.totalBytes, 512);
  assert.equal(entry.durationMs, 124);
  assert.equal(entry.verdict, 'EQUIVALENT');
});

test('fuzz boundary suite never crashes and enforces Strict Mode + byte-identical determinism', () => {
  const adversarialSamples = [
    '',
    '   \n\t\n  ',
    '/* unterminated block comment',
    'const char* s = "unterminated string literal',
    '{{{{{{{{{{}}}}}}}}}}',
    'for (;;',
    'template <typename T, typename U = int> struct S { T x; ',
    'int f(int a, ) { return a + ; }',
    '@@@ $$$ ### %%% ^^^',
    'namespace A { namespace B { class C { virtual void m() = 0; }; } }',
    'int main() { int x = 1; return x; } /* trailing',
    'struct P { int x; int y; };\n'.repeat(20),
    '1234567890123456789012345678901234567890ULL',
    '\u0000\u0001\u0002 int ok() { return 1; }',
  ];

  // Deterministic LCG synthetic token fuzzer
  let seed = 0x5f3759df;
  const vocab = ['int', 'struct', 'return', 'for', 'while', 'if', '{', '}', '(', ')', ';', '*', '&', '++', '+', '=', '"s"', '/*', '*/', '@@@', 'goto'];
  for (let i = 0; i < 20; i++) {
    let snippet = '';
    for (let j = 0; j < 18; j++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      snippet += vocab[seed % vocab.length] + (j % 5 === 0 ? '\n' : ' ');
    }
    adversarialSamples.push(snippet);
  }

  for (let idx = 0; idx < adversarialSamples.length; idx++) {
    const content = adversarialSamples[idx];
    const files = [{ path: `fuzz_${idx}.cpp`, content }];

    const strictA = runCpp2RustPipeline(files, { ...baseOpts, mode: 'strict' });
    const strictB = runCpp2RustPipeline(files, { ...baseOpts, mode: 'strict' });

    if (strictA.stats.skippedTokens > 0 || strictA.parseRecoveries.length > 0) {
      assert.equal(strictA.blockedByStrictMode, true, `sample ${idx} skipped tokens without blocking`);
      assert.equal(strictA.generatedFiles.length, 0, `sample ${idx} emitted files in Strict Mode after skip`);
    }

    assert.equal(strictA.overallStatus, strictB.overallStatus, `non-deterministic status on sample ${idx}`);
    assert.deepEqual(
      strictA.generatedFiles.map((f) => [f.path, f.content]),
      strictB.generatedFiles.map((f) => [f.path, f.content]),
      `non-deterministic output on sample ${idx}`
    );
  }
});

