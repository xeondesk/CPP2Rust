export type ConversionMode = 'safe' | 'compat' | 'strict';
export type CppStandard = 'c++11' | 'c++14' | 'c++17' | 'c++20' | 'c++23';
export type RustEdition = '2021' | '2024';
export type DiagnosticSeverity = 'error' | 'warning' | 'info';
export type StageStatus = 'SUCCESS' | 'WARNING' | 'FAILED' | 'SKIPPED';
export type StderrPolicy = 'strict' | 'ignore';

export const COMPILER_PROTOCOL_VERSION = '1.0';

export type TargetTriple =
  | 'x86_64-unknown-linux-gnu'
  | 'x86_64-pc-windows-msvc'
  | 'aarch64-apple-darwin'
  | 'wasm32-unknown-unknown';

export interface TargetSpec {
  triple: TargetTriple;
  label: string;
  dataModel: 'LP64' | 'LLP64' | 'ILP32';
  pointerBits: 32 | 64;
  charSigned: boolean;
  shortBits: 16;
  intBits: 32;
  longBits: 32 | 64;
  longLongBits: 64;
  wcharBits: 16 | 32;
  sizeType: 'usize';
  ptrDiffType: 'isize';
}

export interface SourceSpan {
  file: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
}

export interface Diagnostic {
  id: string;
  code: string;
  severity: DiagnosticSeverity;
  stage: string;
  message: string;
  span?: SourceSpan;
  hint?: string;
  feature?: string;
  requiresManualReview?: boolean;
  requiresUnsafe?: boolean;
}

export interface ParseRecoveryRecord {
  file: string;
  token: string;
  reason: string;
  span: SourceSpan;
}

export interface UnsafeAuditRecord {
  id: string;
  construct: string;
  file: string;
  line: number;
  column: number;
  justification: string;
}

export interface StageResult {
  index: number;
  name: string;
  status: StageStatus;
  durationMs: number;
  summary: string;
  warnings: number;
  errors: number;
}

export type ProjectFileKind = 'source' | 'header' | 'build' | 'other';

export interface ProjectFile {
  path: string;
  content: string;
}

export interface DiscoveredFile {
  path: string;
  kind: ProjectFileKind;
  includes: string[];
  hasMain: boolean;
  sizeBytes: number;
}

export interface DependencyEdge {
  from: string;
  to: string;
  resolved: boolean;
}

export interface CompileCommandEntry {
  file: string;
  directory: string;
  arguments: string[];
  includeDirs: string[];
  systemIncludeDirs: string[];
  forcedIncludes: string[];
  defines: string[];
  cppStandard?: CppStandard;
  targetTriple?: string;
  sysroot?: string;
  linkFlags: string[];
  unsupportedFlags: string[];
}

export interface BuildConfig {
  detectedSystem: 'CMake' | 'Makefile' | 'compile_commands.json' | 'Meson' | 'Visual Studio' | 'Direct Files';
  projectName: string;
  cppStandard: CppStandard;
  includeDirs: string[];
  systemIncludeDirs: string[];
  defines: string[];
  flags: string[];
  linkFlags: string[];
  externalDeps: string[];
  targetTriple?: string;
  sysroot?: string;
  compileEntries?: CompileCommandEntry[];
}

export interface ProjectGraph {
  files: DiscoveredFile[];
  sources: DiscoveredFile[];
  headers: DiscoveredFile[];
  buildFiles: DiscoveredFile[];
  edges: DependencyEdge[];
  entryPoints: string[];
  buildConfig: BuildConfig;
  topologicalOrder: string[];
  circularDeps: string[][];
}

export interface MacroDef {
  name: string;
  params?: string[];
  body: string;
  file: string;
  line: number;
  isFunctionLike: boolean;
  hasTokenPasteOrStringify: boolean;
}

export interface PreprocessorOutput {
  file: string;
  source: string;
  macros: MacroDef[];
  resolvedIncludes: string[];
  systemIncludes: string[];
  diagnostics: Diagnostic[];
  lineMap: number[];
}

export type TokenKind =
  | 'ident'
  | 'number'
  | 'string'
  | 'char'
  | 'keyword'
  | 'punct'
  | 'eof';

export interface Token {
  kind: TokenKind;
  text: string;
  span: SourceSpan;
  suffix?: string;
}

export interface TranspilerOptions {
  mode: ConversionMode;
  target: TargetTriple;
  cppStandard: CppStandard;
  edition: RustEdition;
  jobs: number;
  explain: boolean;
  dryRun: boolean;
  strictCheck: boolean;
  projectName?: string;
}

export interface OwnershipRecord {
  id: string;
  symbol: string;
  scope: string;
  cppConstruct: string;
  rustStrategy: string;
  mutability: 'immutable' | 'mutable';
  safety: 'safe' | 'unsafe-scoped' | 'manual-review' | 'rejected';
  justification: string;
  span?: SourceSpan;
}

export interface TypeMappingRecord {
  cppType: string;
  rustType: string;
  targetTriple: TargetTriple;
  compatibility: 'exact' | 'widening' | 'narrowing' | 'cast_required' | 'unsafe_ptr' | 'incompatible';
  notes: string;
  span?: SourceSpan;
}

export interface UnsupportedFeature {
  feature: string;
  file: string;
  line: number;
  column: number;
  reason: string;
  severity: 'error' | 'warning';
}

export interface GeneratedFile {
  path: string;
  content: string;
  kind: 'rust' | 'cargo' | 'report' | 'docs';
}

export interface FeatureMatrixRow {
  category: string;
  feature: string;
  status: 'Fully supported' | 'Partially supported' | 'Requires unsafe Rust' | 'Requires manual intervention' | 'Unsupported';
  cppVersions: string;
  notes: string;
  testFixture?: string;
}

export interface ConversionStats {
  filesProcessed: number;
  headersResolved: number;
  filesGenerated: number;
  functionsTranslated: number;
  structsTranslated: number;
  enumsTranslated: number;
  unsafeBlocks: number;
  skippedTokens: number;
  warnings: number;
  errors: number;
  unsupportedCount: number;
  linesCpp: number;
  linesRust: number;
}

export interface PipelineReport {
  protocolVersion: string;
  engineKind: 'browser_preview';
  projectName: string;
  timestamp: string;
  options: TranspilerOptions;
  targetSpec: TargetSpec;
  cliCommand: string;
  stages: StageResult[];
  overallStatus: StageStatus;
  graph: ProjectGraph;
  diagnostics: Diagnostic[];
  parseRecoveries: ParseRecoveryRecord[];
  unsafeAudit: UnsafeAuditRecord[];
  unsupported: UnsupportedFeature[];
  ownership: OwnershipRecord[];
  typeMappings: TypeMappingRecord[];
  generatedFiles: GeneratedFile[];
  irJson: string;
  rustAstJson: string;
  stats: ConversionStats;
  blockedByStrictMode: boolean;
  dryRun: boolean;
}

export interface ToolchainEntry {
  tool: string;
  available: boolean;
  version: string;
  role: string;
  offlineHint: string;
}

export interface ToolchainResponse {
  protocolVersion: string;
  offlineCapable: boolean;
  aiDependencies: boolean;
  aiPackagesFound: string[];
  differentialExecutionEnabled: boolean;
  differentialAuthRequired: boolean;
  tools: ToolchainEntry[];
}

export interface VerifyResult {
  tool: string;
  available: boolean;
  compiled: boolean;
  ran: boolean;
  compileExitCode: number | null;
  compileStdout: string;
  compileStderr: string;
  runExitCode: number | null;
  runStdout: string;
  runStderr: string;
  durationMs: number;
  message?: string;
}

export interface DifferentialReport {
  cpp: VerifyResult;
  rust: VerifyResult;
  verdict: 'EQUIVALENT' | 'MISMATCH' | 'CPP_COMPILE_FAILED' | 'RUST_UNAVAILABLE' | 'RUST_COMPILE_FAILED';
  verdictLabel: string;
  stderrPolicy: StderrPolicy;
  cppBuildMode: 'compile_commands' | 'direct_flags';
  rustBuildMode: 'cargo_project' | 'single_file_fallback' | 'unavailable';
  rustEdition: RustEdition;
  exitCodeMatch: boolean | null;
  stdoutMatch: boolean | null;
  stderrMatch: boolean | null;
  notes: string;
}
