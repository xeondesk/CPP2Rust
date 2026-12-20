import { analyzeModule } from './analysis';
import { discoverProject } from './discovery';
import { buildIrModule, validateIr, type IrModule } from './ir';
import { tokenizeCpp } from './lexer';
import { parseCpp } from './parser';
import { preprocessFile } from './preprocessor';
import { buildGeneratedProjectFiles } from './rustCodegen';
import { resolveSymbols } from './symbolTable';
import { getTargetSpec } from './targets';
import { translateIrToRustAst, type RustModuleAst } from './translator';
import {
  COMPILER_PROTOCOL_VERSION,
  type Diagnostic,
  type GeneratedFile,
  type OwnershipRecord,
  type ParseRecoveryRecord,
  type PipelineReport,
  type ProjectFile,
  type StageResult,
  type StageStatus,
  type TranspilerOptions,
  type TypeMappingRecord,
  type UnsafeAuditRecord,
  type UnsupportedFeature,
} from './types';

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function formatCliCommand(files: ProjectFile[], options: TranspilerOptions, projectName: string): string {
  const input = files.length === 1 ? files[0].path : `./${projectName}`;
  const out = files.length === 1 ? `-o ${files[0].path.replace(/\.(cpp|cc|cxx|c)$/i, '.rs')}` : `-o ./${projectName}_rust`;
  const flags: string[] = [out];
  if (options.mode === 'strict') flags.push('--strict');
  if (options.mode === 'safe') flags.push('--mode safe');
  if (options.mode === 'compat') flags.push('--mode compat');
  flags.push(`--target ${options.target}`);
  flags.push(`--edition ${options.edition}`);
  if (options.jobs > 1) flags.push(`--jobs ${options.jobs}`);
  if (options.dryRun) flags.push('--dry-run');
  if (options.explain) flags.push('--explain');
  if (options.strictCheck) flags.push('--check');
  flags.push('--report');
  return `cpp2rust ${input} ${flags.join(' ')}`;
}

function stageStatusFromDiags(diags: Diagnostic[]): StageStatus {
  if (diags.some((d) => d.severity === 'error')) return 'FAILED';
  if (diags.some((d) => d.severity === 'warning')) return 'WARNING';
  return 'SUCCESS';
}

export function runCpp2RustPipeline(
  projectFiles: ProjectFile[],
  options: TranspilerOptions
): PipelineReport {
  const stages: StageResult[] = [];
  const allDiags: Diagnostic[] = [];
  const allOwnership: OwnershipRecord[] = [];
  const allTypeMappings: TypeMappingRecord[] = [];
  const allUnsupported: UnsupportedFeature[] = [];
  const allRecoveries: ParseRecoveryRecord[] = [];
  const allUnsafeAudit: UnsafeAuditRecord[] = [];

  const targetSpec = getTargetSpec(options.target);
  const totalCppLines = projectFiles
    .filter((f) => /\.(cpp|cc|cxx|c|h|hpp|hh|hxx)$/i.test(f.path))
    .reduce((acc, f) => acc + f.content.split(/\r?\n/).length, 0);

  // Stage 1: Project Discovery & Build-System Analysis
  let t0 = nowMs();
  const { graph, diagnostics: discDiags } = discoverProject(
    projectFiles,
    options.cppStandard,
    options.projectName
  );
  allDiags.push(...discDiags);
  stages.push({
    index: 1,
    name: 'Project discovery & build config',
    status: stageStatusFromDiags(discDiags),
    durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
    summary: `${graph.sources.length} source, ${graph.headers.length} header, ${graph.buildConfig.detectedSystem}`,
    warnings: discDiags.filter((d) => d.severity === 'warning').length,
    errors: discDiags.filter((d) => d.severity === 'error').length,
  });

  const unitsToCompile = graph.sources.length > 0 ? graph.sources : graph.headers;
  const fileMap = new Map<string, ProjectFile>();
  for (const pf of projectFiles) fileMap.set(pf.path.replace(/\\/g, '/'), pf);

  // Stage 2: Preprocessor & Header Resolution
  t0 = nowMs();
  const ppOutputs = [];
  const ppDiags: Diagnostic[] = [];
  for (const unit of unitsToCompile) {
    const pf = fileMap.get(unit.path);
    if (!pf) continue;
    const pp = preprocessFile(pf, projectFiles, graph.buildConfig.defines);
    ppOutputs.push(pp);
    ppDiags.push(...pp.diagnostics);
  }
  allDiags.push(...ppDiags);
  stages.push({
    index: 2,
    name: 'Preprocessor & header resolution',
    status: ppOutputs.length === 0 ? 'FAILED' : stageStatusFromDiags(ppDiags),
    durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
    summary: `${ppOutputs.reduce((a, p) => a + p.macros.length, 0)} macros, ${ppOutputs.reduce((a, p) => a + p.systemIncludes.length, 0)} std headers`,
    warnings: ppDiags.filter((d) => d.severity === 'warning').length,
    errors: ppDiags.filter((d) => d.severity === 'error').length,
  });

  // Stage 3: C++ Lexer & Recursive-Descent Parser (Preview)
  t0 = nowMs();
  const parseDiags: Diagnostic[] = [];
  const parsedUnits = [];
  let tokenCount = 0;
  for (const pp of ppOutputs) {
    const tokens = tokenizeCpp(pp.source, pp.file, pp.lineMap);
    tokenCount += tokens.length;
    const { unit, diagnostics, recoveries } = parseCpp(tokens, pp.file);
    parsedUnits.push(unit);
    allRecoveries.push(...recoveries);

    // In Strict Mode, ANY skipped token or parse recovery is a blocking error — zero silent drops.
    if (options.mode === 'strict') {
      for (const d of diagnostics) {
        if (d.code.startsWith('PARSE00')) {
          parseDiags.push({
            ...d,
            severity: 'error',
            hint: 'Strict Mode forbids skipping unrecognized syntax tokens. Fix the syntax or use the native Clang frontend.',
          });
        } else {
          parseDiags.push(d);
        }
      }
    } else {
      parseDiags.push(...diagnostics);
    }
  }
  allDiags.push(...parseDiags);
  stages.push({
    index: 3,
    name: 'C++ lexing & AST parsing',
    status: parsedUnits.length === 0 ? 'FAILED' : stageStatusFromDiags(parseDiags),
    durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
    summary: `${tokenCount} tokens, ${allRecoveries.length} skipped token(s)`,
    warnings: parseDiags.filter((d) => d.severity === 'warning').length,
    errors: parseDiags.filter((d) => d.severity === 'error').length,
  });

  // Stage 4: IR Construction & Validation
  t0 = nowMs();
  const irModules: IrModule[] = [];
  const irDiags: Diagnostic[] = [];
  for (const unit of parsedUnits) {
    const ir = buildIrModule(unit);
    irModules.push(ir);
    irDiags.push(...validateIr(ir));
  }
  allDiags.push(...irDiags);
  stages.push({
    index: 4,
    name: 'IR construction & validation',
    status: stageStatusFromDiags(irDiags),
    durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
    summary: `${irModules.length} validated IR module(s)`,
    warnings: irDiags.filter((d) => d.severity === 'warning').length,
    errors: irDiags.filter((d) => d.severity === 'error').length,
  });

  // Stage 5: Symbol & Scope Resolution
  t0 = nowMs();
  const symDiags: Diagnostic[] = [];
  let totalSymbols = 0;
  let totalOverloads = 0;
  for (const ir of irModules) {
    const { table, diagnostics } = resolveSymbols(ir);
    totalSymbols += table.symbols.length;
    totalOverloads += table.overloadCount;
    symDiags.push(...diagnostics);
  }
  allDiags.push(...symDiags);
  stages.push({
    index: 5,
    name: 'Symbol & scope resolution',
    status: stageStatusFromDiags(symDiags),
    durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
    summary: `${totalSymbols} symbols, ${totalOverloads} overload(s) disambiguated`,
    warnings: symDiags.filter((d) => d.severity === 'warning').length,
    errors: symDiags.filter((d) => d.severity === 'error').length,
  });

  // Stage 6: Type, Control Flow, Ownership & Safety Analysis
  t0 = nowMs();
  const analyses = [];
  const anaDiags: Diagnostic[] = [];
  for (const ir of irModules) {
    const a = analyzeModule(ir, targetSpec, options.mode);
    analyses.push(a);
    allOwnership.push(...a.ownership);
    allTypeMappings.push(...a.typeMappings);
    allUnsupported.push(...a.unsupported);
    anaDiags.push(...a.diagnostics);
  }
  allDiags.push(...anaDiags);
  stages.push({
    index: 6,
    name: 'Type & ownership analysis',
    status: stageStatusFromDiags(anaDiags),
    durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
    summary: `${allOwnership.length} bindings analyzed (${targetSpec.dataModel})`,
    warnings: anaDiags.filter((d) => d.severity === 'warning').length,
    errors: anaDiags.filter((d) => d.severity === 'error').length,
  });

  // Strict Mode blocks on ANY error OR parse recovery / skipped token.
  const hasStrictErrors =
    options.mode === 'strict' &&
    (allDiags.some((d) => d.severity === 'error') || allRecoveries.length > 0);

  // Stage 7: C++ to Rust Transformation & AST Generation
  t0 = nowMs();
  const translatedFiles: { rustPath: string; sourceFile: string; ast: RustModuleAst }[] = [];
  let functionsTranslated = 0;
  let structsTranslated = 0;
  let enumsTranslated = 0;
  let unsafeBlocks = 0;
  let rustAstSample: unknown = null;

  if (!hasStrictErrors) {
    for (let i = 0; i < irModules.length; i++) {
      const ir = irModules[i];
      const ana = analyses[i];
      const out = translateIrToRustAst(ir, ana, targetSpec, options.mode);
      functionsTranslated += out.functionsTranslated;
      structsTranslated += out.structsTranslated;
      enumsTranslated += out.enumsTranslated;
      unsafeBlocks += out.unsafeBlockCount;
      allUnsafeAudit.push(...out.unsafeAudit);
      const isMainFile = graph.entryPoints.includes(ir.sourceFile);
      const baseName = ir.sourceFile
        .split('/')
        .pop()!
        .replace(/\.(cpp|cc|cxx|c|h|hpp|hh|hxx)$/i, '')
        .replace(/[^A-Za-z0-9_]/g, '_')
        .toLowerCase();
      translatedFiles.push({
        rustPath: isMainFile ? 'src/main.rs' : `src/${baseName}.rs`,
        sourceFile: ir.sourceFile,
        ast: out.module,
      });
      if (!rustAstSample) rustAstSample = out.module;
    }
    stages.push({
      index: 7,
      name: 'Rust AST transformation',
      status: unsafeBlocks > 0 || allRecoveries.length > 0 ? 'WARNING' : 'SUCCESS',
      durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
      summary: `${functionsTranslated} fn, ${structsTranslated} struct, ${unsafeBlocks} unsafe`,
      warnings: unsafeBlocks + allRecoveries.length,
      errors: 0,
    });
  } else {
    stages.push({
      index: 7,
      name: 'Rust AST transformation',
      status: 'FAILED',
      durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
      summary: 'Blocked by Strict Mode policy',
      warnings: 0,
      errors: allDiags.filter((d) => d.severity === 'error').length,
    });
  }

  // Stage 8: Rust Code Generation & Cargo Packaging
  t0 = nowMs();
  let generatedFiles: GeneratedFile[] = [];
  const hasMain = graph.entryPoints.length > 0;
  const projectName = options.projectName || graph.buildConfig.projectName;
  const summaryReport = {
    protocolVersion: COMPILER_PROTOCOL_VERSION,
    engineKind: 'browser_preview',
    projectName,
    mode: options.mode,
    target: targetSpec.triple,
    dataModel: targetSpec.dataModel,
    edition: options.edition,
    aiUsed: false,
    warnings: allDiags.filter((d) => d.severity === 'warning').length,
    errors: allDiags.filter((d) => d.severity === 'error').length,
    skippedTokens: allRecoveries.length,
    unsupportedConstructs: allUnsupported.length,
    unsafeBlocks,
    unsafeAudit: allUnsafeAudit,
    parseRecoveries: allRecoveries,
    diagnostics: allDiags.map((d) => ({ code: d.code, severity: d.severity, stage: d.stage, message: d.message, span: d.span })),
  };

  if (options.dryRun) {
    stages.push({
      index: 8,
      name: 'Rust code generation',
      status: 'SKIPPED',
      durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
      summary: 'Skipped (--dry-run enabled)',
      warnings: 0,
      errors: 0,
    });
  } else if (hasStrictErrors) {
    stages.push({
      index: 8,
      name: 'Rust code generation',
      status: 'FAILED',
      durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
      summary: 'No Rust emitted (Strict Mode rejected source)',
      warnings: 0,
      errors: allDiags.filter((d) => d.severity === 'error').length,
    });
  } else {
    generatedFiles = buildGeneratedProjectFiles(projectName, options.edition, translatedFiles, hasMain, summaryReport);
    stages.push({
      index: 8,
      name: 'Rust code generation',
      status: allRecoveries.length > 0 ? 'WARNING' : 'SUCCESS',
      durationMs: Math.max(0.1, Number((nowMs() - t0).toFixed(2))),
      summary: `${generatedFiles.length} output artifact(s) generated`,
      warnings: allRecoveries.length,
      errors: 0,
    });
  }

  const totalRustLines = generatedFiles
    .filter((f) => f.kind === 'rust')
    .reduce((acc, f) => acc + f.content.split(/\r?\n/).length, 0);

  const errorCount = allDiags.filter((d) => d.severity === 'error').length;
  const warningCount = allDiags.filter((d) => d.severity === 'warning').length;
  const overallStatus: StageStatus = stages.some((s) => s.status === 'FAILED')
    ? 'FAILED'
    : stages.some((s) => s.status === 'WARNING') || allRecoveries.length > 0
      ? 'WARNING'
      : 'SUCCESS';

  return {
    protocolVersion: COMPILER_PROTOCOL_VERSION,
    engineKind: 'browser_preview',
    projectName,
    timestamp: new Date().toISOString(),
    options,
    targetSpec,
    cliCommand: formatCliCommand(projectFiles, options, projectName),
    stages,
    overallStatus,
    graph,
    diagnostics: allDiags,
    parseRecoveries: allRecoveries,
    unsafeAudit: allUnsafeAudit,
    unsupported: allUnsupported,
    ownership: allOwnership,
    typeMappings: allTypeMappings,
    generatedFiles,
    irJson: JSON.stringify(irModules.length === 1 ? irModules[0] : irModules, null, 2),
    rustAstJson: rustAstSample ? JSON.stringify(rustAstSample, null, 2) : '// No Rust AST emitted',
    stats: {
      filesProcessed: unitsToCompile.length,
      headersResolved: ppOutputs.reduce((a, p) => a + p.resolvedIncludes.length, 0),
      filesGenerated: generatedFiles.length,
      functionsTranslated,
      structsTranslated,
      enumsTranslated,
      unsafeBlocks,
      skippedTokens: allRecoveries.length,
      warnings: warningCount,
      errors: errorCount,
      unsupportedCount: allUnsupported.length,
      linesCpp: totalCppLines,
      linesRust: totalRustLines,
    },
    blockedByStrictMode: hasStrictErrors,
    dryRun: options.dryRun,
  };
}
