import { AlertTriangle, CheckCircle2, Info, Lock, Play, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { DifferentialReport, PipelineReport, StderrPolicy } from '../compiler/types';
import { HighlightedCode } from './HighlightedCode';

type InspectorTab = 'diagnostics' | 'ownership' | 'differential' | 'ir';

interface InspectorPanelProps {
  report: PipelineReport;
  diffReport: DifferentialReport | null;
  diffLoading: boolean;
  diffError: string | null;
  differentialEnabled: boolean;
  differentialAuthRequired: boolean;
  stderrPolicy: StderrPolicy;
  onStderrPolicyChange: (policy: StderrPolicy) => void;
  stdinValue: string;
  onStdinChange: (v: string) => void;
  onRunDifferential: () => void;
  onNavigateToSpan?: (file: string, line: number, column: number) => void;
}

export function InspectorPanel({
  report,
  diffReport,
  diffLoading,
  diffError,
  differentialEnabled,
  differentialAuthRequired,
  stderrPolicy,
  onStderrPolicyChange,
  stdinValue,
  onStdinChange,
  onRunDifferential,
  onNavigateToSpan,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('diagnostics');
  const [irMode, setIrMode] = useState<'ir' | 'rust_ast'>('ir');

  return (
    <section
      aria-label="Compiler inspector"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 border-b border-slate-200 bg-slate-50/70">
        <div role="tablist" aria-label="Inspector sections" className="flex items-center gap-1 overflow-x-auto">
          {[
            { id: 'diagnostics' as const, label: `Diagnostics (${report.diagnostics.length})` },
            { id: 'ownership' as const, label: `Ownership & Types (${report.ownership.length})` },
            { id: 'differential' as const, label: 'Differential Test' },
            { id: 'ir' as const, label: 'IR & Rust AST' },
          ].map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`px-3 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#c2410c] text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 py-2 tabular-nums">
          <span>{report.stats.errors} {report.stats.errors === 1 ? 'error' : 'errors'}</span>
          <span aria-hidden="true">·</span>
          <span>{report.stats.warnings} {report.stats.warnings === 1 ? 'warning' : 'warnings'}</span>
          <span aria-hidden="true">·</span>
          <span>{report.stats.skippedTokens} skipped</span>
          <span aria-hidden="true">·</span>
          <span>{report.stats.unsupportedCount} unsupported</span>
        </div>
      </div>

      <div className="p-4 max-h-[340px] overflow-auto">
        {tab === 'diagnostics' && (
          report.diagnostics.length === 0 ? (
            <p className="text-sm text-slate-600 py-4">
              No diagnostics emitted. All discovered constructs parsed and analyzed cleanly.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-semibold">Severity</th>
                    <th className="py-2 pr-4 font-semibold">Code</th>
                    <th className="py-2 pr-4 font-semibold">Stage</th>
                    <th className="py-2 pr-4 font-semibold">Location</th>
                    <th className="py-2 font-semibold">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.diagnostics.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="py-2 pr-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            d.severity === 'error'
                              ? 'text-red-700'
                              : d.severity === 'warning'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {d.severity === 'error' && <XCircle className="w-3.5 h-3.5" />}
                          {d.severity === 'warning' && <AlertTriangle className="w-3.5 h-3.5" />}
                          {d.severity === 'info' && <Info className="w-3.5 h-3.5" />}
                          {d.severity.toUpperCase()}
                        </span>
                      </td>
                      <td className="py-2 pr-4 font-mono text-slate-700 whitespace-nowrap">{d.code}</td>
                      <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{d.stage}</td>
                      <td className="py-2 pr-4 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                        {d.span ? (
                          onNavigateToSpan ? (
                            <button
                              type="button"
                              onClick={() => onNavigateToSpan(d.span!.file, d.span!.line, d.span!.column)}
                              className="text-[#c2410c] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c2410c]/40 rounded"
                              title={`Jump to ${d.span.file}:${d.span.line}:${d.span.column}`}
                            >
                              {`${d.span.file}:${d.span.line}:${d.span.column}`}
                            </button>
                          ) : (
                            `${d.span.file}:${d.span.line}:${d.span.column}`
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 text-slate-800">
                        <div>{d.message}</div>
                        {d.hint && <div className="text-slate-500 mt-0.5">{d.hint}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'ownership' && (
          <div className="space-y-6">
            {report.unsafeAudit.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-amber-800 mb-2">
                  Unsafe block audit ({report.unsafeAudit.length})
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-4 font-semibold">Construct</th>
                        <th className="py-2 pr-4 font-semibold">Location</th>
                        <th className="py-2 font-semibold">Justification</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.unsafeAudit.map((u) => (
                        <tr key={u.id}>
                          <td className="py-2 pr-4 font-mono text-amber-800 whitespace-nowrap">{u.construct}</td>
                          <td className="py-2 pr-4 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                            {onNavigateToSpan ? (
                              <button
                                type="button"
                                onClick={() => onNavigateToSpan(u.file, u.line, u.column)}
                                className="text-[#c2410c] hover:underline rounded"
                              >
                                {u.file}:{u.line}:{u.column}
                              </button>
                            ) : (
                              `${u.file}:${u.line}:${u.column}`
                            )}
                          </td>
                          <td className="py-2 text-slate-700">{u.justification}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div>
              <h3 className="text-xs font-semibold text-slate-900 mb-2">
                Inferred ownership &amp; mutability
              </h3>
              {report.ownership.length === 0 ? (
                <p className="text-xs text-slate-500">No local bindings analyzed in this translation unit.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-4 font-semibold">Symbol</th>
                        <th className="py-2 pr-4 font-semibold">C++ Type</th>
                        <th className="py-2 pr-4 font-semibold">Rust Strategy</th>
                        <th className="py-2 pr-4 font-semibold">Safety</th>
                        <th className="py-2 font-semibold">Justification</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.ownership.map((o) => (
                        <tr key={o.id} className="hover:bg-slate-50">
                          <td className="py-2 pr-4 font-mono text-slate-900 whitespace-nowrap">{o.symbol}</td>
                          <td className="py-2 pr-4 font-mono text-slate-600 whitespace-nowrap">{o.cppConstruct}</td>
                          <td className="py-2 pr-4 font-mono text-slate-900 whitespace-nowrap">{o.rustStrategy}</td>
                          <td
                            className={`py-2 pr-4 font-medium whitespace-nowrap ${
                              o.safety === 'safe'
                                ? 'text-emerald-700'
                                : o.safety === 'rejected'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {o.safety}
                          </td>
                          <td className="py-2 text-slate-600">{o.justification}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-900 mb-2">
                Target-ABI type mappings ({report.targetSpec.label})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-4 font-semibold">C++ Type</th>
                      <th className="py-2 pr-4 font-semibold">Rust Type</th>
                      <th className="py-2 pr-4 font-semibold">Compatibility</th>
                      <th className="py-2 font-semibold">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.typeMappings.map((tm, i) => (
                      <tr key={`${tm.cppType}-${i}`} className="hover:bg-slate-50">
                        <td className="py-2 pr-4 font-mono text-slate-700 whitespace-nowrap">{tm.cppType}</td>
                        <td className="py-2 pr-4 font-mono text-slate-900 whitespace-nowrap">{tm.rustType}</td>
                        <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{tm.compatibility}</td>
                        <td className="py-2 text-slate-600">{tm.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === 'differential' && (
          <div className="space-y-4">
            {!differentialEnabled && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-md space-y-2 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>Server-side code execution is disabled by default</span>
                </div>
                <p className="text-amber-800 leading-relaxed">
                  To protect the host environment, <span className="font-mono">/api/verify/differential</span> rejects execution requests unless explicitly opted in. On a trusted local workstation, start the server with:
                </p>
                <pre className="font-mono text-[11px] bg-white border border-amber-200 rounded px-2.5 py-2 text-slate-800 overflow-x-auto">
                  CPP2RUST_ENABLE_DIFFERENTIAL=true npm run dev
                </pre>
                <p className="text-amber-800">
                  Or export the generated Cargo project and compare outputs offline with <span className="font-mono">g++</span> and <span className="font-mono">cargo run</span>.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[220px]">
                <label htmlFor="diff-stdin" className="block text-xs font-medium text-slate-700 mb-1">
                  Test stdin payload (passed identically to C++ and Rust binaries)
                </label>
                <input
                  id="diff-stdin"
                  type="text"
                  value={stdinValue}
                  onChange={(e) => onStdinChange(e.target.value)}
                  placeholder="Optional standard input..."
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#c2410c]/30 focus:border-[#c2410c]"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 pb-2 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={stderrPolicy === 'strict'}
                  onChange={(e) => onStderrPolicyChange(e.target.checked ? 'strict' : 'ignore')}
                  className="rounded border-slate-300 accent-[#c2410c]"
                />
                <span>Strict stderr matching</span>
              </label>

              <button
                type="button"
                onClick={onRunDifferential}
                disabled={diffLoading || !differentialEnabled}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{diffLoading ? 'Running...' : 'Run Differential Check'}</span>
              </button>
            </div>

            {differentialEnabled && differentialAuthRequired && (
              <p className="text-[11.5px] text-slate-500">
                Bearer token authentication is enabled on this server (<span className="font-mono">CPP2RUST_VERIFY_TOKEN</span>).
              </p>
            )}

            {diffError && (
              <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
                {diffError}
              </div>
            )}

            {diffReport && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 font-semibold ${
                      diffReport.verdict === 'EQUIVALENT'
                        ? 'text-emerald-700'
                        : diffReport.verdict === 'RUST_UNAVAILABLE'
                          ? 'text-amber-700'
                          : 'text-red-700'
                    }`}
                  >
                    {diffReport.verdict === 'EQUIVALENT' ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <AlertTriangle className="w-4 h-4" />
                    )}
                    {diffReport.verdictLabel}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-slate-600">{diffReport.notes}</span>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-[11.5px] font-mono text-slate-600">
                  <span>C++ build: {diffReport.cppBuildMode}</span>
                  <span>Rust build: {diffReport.rustBuildMode} (ed. {diffReport.rustEdition})</span>
                  <span>stderr policy: {diffReport.stderrPolicy}</span>
                  {diffReport.exitCodeMatch !== null && (
                    <span>
                      exit: {diffReport.exitCodeMatch ? 'match' : 'diff'} · stdout:{' '}
                      {diffReport.stdoutMatch ? 'match' : 'diff'} · stderr:{' '}
                      {diffReport.stderrMatch ? 'match' : 'diff'}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/50 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">Original C++ (g++)</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        exit: {diffReport.cpp.runExitCode ?? diffReport.cpp.compileExitCode ?? 'n/a'} · {diffReport.cpp.durationMs}ms
                      </span>
                    </div>
                    <pre className="text-[11.5px] font-mono text-slate-800 whitespace-pre-wrap bg-white border border-slate-200 rounded p-2.5 min-h-[60px]">
                      {diffReport.cpp.compiled
                        ? diffReport.cpp.runStdout || '(empty stdout)'
                        : diffReport.cpp.compileStderr || diffReport.cpp.message || '(failed to compile)'}
                    </pre>
                    {diffReport.cpp.compiled && diffReport.cpp.runStderr && (
                      <pre className="text-[11px] font-mono text-amber-800 whitespace-pre-wrap bg-amber-50 border border-amber-200 rounded p-2">
                        stderr: {diffReport.cpp.runStderr}
                      </pre>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/50 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">Generated Rust ({diffReport.rust.tool})</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {diffReport.rust.available ? `exit: ${diffReport.rust.runExitCode ?? 'n/a'} · ${diffReport.rust.durationMs}ms` : 'rustc not installed'}
                      </span>
                    </div>
                    <pre className="text-[11.5px] font-mono text-slate-700 whitespace-pre-wrap bg-white border border-slate-200 rounded p-2.5 min-h-[60px]">
                      {diffReport.rust.available
                        ? diffReport.rust.compiled
                          ? diffReport.rust.runStdout || '(empty stdout)'
                          : diffReport.rust.compileStderr || '(compile error)'
                        : diffReport.rust.message || 'Install rustc/cargo locally to verify generated Rust.'}
                    </pre>
                    {diffReport.rust.compiled && diffReport.rust.runStderr && (
                      <pre className="text-[11px] font-mono text-amber-800 whitespace-pre-wrap bg-amber-50 border border-amber-200 rounded p-2">
                        stderr: {diffReport.rust.runStderr}
                      </pre>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'ir' && (
          <div className="space-y-3">
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md w-fit">
              <button
                type="button"
                onClick={() => setIrMode('ir')}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  irMode === 'ir' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Normalized IR (JSON)
              </button>
              <button
                type="button"
                onClick={() => setIrMode('rust_ast')}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  irMode === 'rust_ast' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Rust AST (JSON)
              </button>
            </div>
            <pre className="text-[11.5px] leading-5 font-mono bg-slate-50 border border-slate-200 rounded-md p-3 overflow-auto max-h-[220px]">
              <HighlightedCode
                code={irMode === 'ir' ? report.irJson : report.rustAstJson}
                language="json"
              />
            </pre>
          </div>
        )}
      </div>
    </section>
  );
}
