import assert from 'node:assert/strict';
import test from 'node:test';
import { EXAMPLE_PRESETS } from './examples';
import { tokenizeCpp } from './lexer';
import { parseCpp } from './parser';
import { runCpp2RustPipeline } from './pipeline';
import { preprocessFile } from './preprocessor';
import { getTargetSpec } from './targets';
import { checkTypeCompatibility, mapCppTypeToRust } from './typeSystem';
import type { TranspilerOptions } from './types';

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

test('preprocessor expands #define object macros and respects #ifdef/#ifndef', () => {
  const res = preprocessFile(
    {
      path: 'main.cpp',
      content: `#define LIMIT 10
#ifdef LIMIT
int a = LIMIT;
#else
int a = 0;
#endif
#ifndef MISSING
int b = 2;
#endif`,
    },
    []
  );
  assert.match(res.source, /int a = 10;/);
  assert.doesNotMatch(res.source, /int a = 0;/);
  assert.match(res.source, /int b = 2;/);
});

test('lexer captures source spans, multi-char punctuation, and numeric suffixes', () => {
  const tokens = tokenizeCpp('auto x = 42ull;\nstd::cout << x;', 'test.cpp');
  const numTok = tokens.find((t) => t.kind === 'number');
  assert.ok(numTok);
  assert.equal(numTok.text, '42');
  assert.equal(numTok.suffix, 'ull');
  assert.ok(tokens.some((t) => t.text === '::'));
  assert.ok(tokens.some((t) => t.text === '<<' && t.span.line === 2));
});

test('target-aware type system maps long differently for LP64 vs LLP64', () => {
  const lp64 = getTargetSpec('x86_64-unknown-linux-gnu');
  const llp64 = getTargetSpec('x86_64-pc-windows-msvc');
  const irLong = {
    id: 'T1',
    cppRaw: 'long',
    base: 'long',
    isConst: false,
    isVolatile: false,
    pointerDepth: 0,
    isRef: false,
    isRvalueRef: false,
    templateArgs: [],
  };
  assert.equal(mapCppTypeToRust(irLong, lp64, 'safe').rustType, 'i64');
  assert.equal(mapCppTypeToRust(irLong, llp64, 'safe').rustType, 'i32');
  assert.equal(checkTypeCompatibility('i32', 'i64'), 'widening');
  assert.equal(checkTypeCompatibility('i64', 'i32'), 'narrowing');
});

test('parser handles classes, virtual methods, constructors, destructors, and operators', () => {
  const src = `
    class Box {
    public:
      int v;
      Box(int n) : v(n) {}
      virtual int get() const { return v; }
      Box operator+(const Box& rhs) const { return Box(v + rhs.v); }
      ~Box() {}
    };
  `;
  const { unit } = parseCpp(tokenizeCpp(src, 'box.cpp'), 'box.cpp');
  assert.equal(unit.decls.length, 1);
  assert.equal(unit.decls[0].kind, 'class');
  if (unit.decls[0].kind === 'class') {
    assert.equal(unit.decls[0].name, 'Box');
    assert.equal(unit.decls[0].hasVirtual, true);
    assert.ok(unit.decls[0].methods.some((m) => m.isConstructor));
    assert.ok(unit.decls[0].methods.some((m) => m.isDestructor));
    assert.ok(unit.decls[0].methods.some((m) => m.isOperator && m.name === 'operator+'));
  }
});

test('STL preset transpiles cleanly to idiomatic Rust with Vec, sort, fold, println!', () => {
  const stl = EXAMPLE_PRESETS.find((p) => p.id === 'algorithms_stl')!;
  const report = runCpp2RustPipeline(stl.files, baseOpts);
  assert.equal(report.overallStatus, 'SUCCESS');
  const mainRs = report.generatedFiles.find((f) => f.path === 'src/main.rs');
  assert.ok(mainRs);
  assert.match(mainRs.content, /Vec<i32>/);
  assert.match(mainRs.content, /\.sort\(\)/);
  assert.match(mainRs.content, /\.fold\(/);
  assert.match(mainRs.content, /println!\(/);
  assert.match(mainRs.content, /for i in 0\.\.3/);
});

test('CMake multi-file project discovers build system, resolves headers, and disambiguates overloads', () => {
  const cmake = EXAMPLE_PRESETS.find((p) => p.id === 'cmake_multifile')!;
  const report = runCpp2RustPipeline(cmake.files, baseOpts);
  assert.equal(report.graph.buildConfig.detectedSystem, 'CMake');
  assert.equal(report.graph.buildConfig.projectName, 'vecmath');
  assert.equal(report.graph.buildConfig.cppStandard, 'c++20');
  assert.ok(report.graph.edges.some((e) => e.resolved && e.to === 'include/geometry.hpp'));
  assert.ok(report.diagnostics.some((d) => d.code === 'SYM001'));
});

test('Strict Mode honestly blocks Rust emission on raw pointers and goto', () => {
  const unsafePreset = EXAMPLE_PRESETS.find((p) => p.id === 'unsafe_boundary')!;
  const strictReport = runCpp2RustPipeline(unsafePreset.files, { ...baseOpts, mode: 'strict' });
  assert.equal(strictReport.blockedByStrictMode, true);
  assert.equal(strictReport.overallStatus, 'FAILED');
  assert.equal(strictReport.generatedFiles.length, 0);
  assert.ok(strictReport.stats.errors > 0);
});

test('Compatibility Mode scopes unsafe blocks with SAFETY justification comments', () => {
  const unsafePreset = EXAMPLE_PRESETS.find((p) => p.id === 'unsafe_boundary')!;
  const compatReport = runCpp2RustPipeline(unsafePreset.files, { ...baseOpts, mode: 'compat' });
  assert.equal(compatReport.blockedByStrictMode, false);
  const mainRs = compatReport.generatedFiles.find((f) => f.path === 'src/main.rs');
  assert.ok(mainRs);
  assert.match(mainRs.content, /SAFETY:/);
  assert.match(mainRs.content, /unsafe \{/);
  assert.ok(compatReport.stats.unsafeBlocks >= 1);
});

test('Smart pointers map unique_ptr to Box and shared_ptr to Rc', () => {
  const sp = EXAMPLE_PRESETS.find((p) => p.id === 'smart_pointers')!;
  const report = runCpp2RustPipeline(sp.files, baseOpts);
  const mainRs = report.generatedFiles.find((f) => f.path === 'src/main.rs');
  assert.ok(mainRs);
  assert.match(mainRs.content, /Box<Resource>/);
  assert.match(mainRs.content, /Rc<Resource>/);
  assert.match(mainRs.content, /Option<i32>/);
});
