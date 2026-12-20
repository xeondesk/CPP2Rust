import { AlertTriangle, CheckCircle2, Info, Play, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { DifferentialReport, PipelineReport } from '../compiler/types';
import { HighlightedCode } from './HighlightedCode';

type InspectorTab = 'diagnostics' | 'ownership' | 'differential' | 'ir';

interface InspectorPanelProps {
  report: PipelineReport;
  diffReport: DifferentialReport | null;
  diffLoading: boolean;
  diffError: string | null;
  stdinValue: string;
  onStdinChange: (v: string) => void;
  onRunDifferential: () => void;
}

export function InspectorPanel({
  report,
  diffReport,
  diffLoading,
  diffError,
  stdinValue,
  onStdinChange,
  onRunDifferential,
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
        <div className="flex items-center gap-3 text-xs text-slate-500 py-2 tabular-nums">
          <span>{report.stats.errors} {report.stats.errors === 1 ? 'error' : 'errors'}</span>
          <span aria-hidden="true">·</span>
          <span>{report.stats.warnings} {report.stats.warnings === 1 ? 'warning' : 'warnings'}</span>
          <span aria-hidden="true">·</span>
          <span>{report.stats.unsupportedCount} unsupported</span>
        </div>
      </div>

      <div className="p-4 max-h-[300px] overflow-auto">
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
                        {d.span ? `${d.span.file}:${d.span.line}:${d.span.column}` : '—'}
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
              <button
                type="button"
                onClick={onRunDifferential}
                disabled={diffLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{diffLoading ? 'Running g++...' : 'Run Differential Check'}</span>
              </button>
            </div>

            {diffError && (
              <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
                {diffError}
              </div>
            )}

            {!diffReport && !diffLoading && !diffError && (
              <p className="text-xs text-slate-600">
                Click Run Differential Check to compile and run the original C++ program with the host g++ compiler and compare with rustc when available.
              </p>
            )}

            {diffReport && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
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
                    Verdict: {diffReport.verdict}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-slate-600">{diffReport.notes}</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/50">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="font-semibold text-slate-900">Original C++ (g++)</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        exit: {diffReport.cpp.runExitCode ?? diffReport.cpp.compileExitCode ?? 'n/a'} · {diffReport.cpp.durationMs}ms
                      </span>
                    </div>
                    <pre className="text-[11.5px] font-mono text-slate-800 whitespace-pre-wrap bg-white border border-slate-200 rounded p-2.5 min-h-[72px]">
                      {diffReport.cpp.compiled
                        ? diffReport.cpp.runStdout || diffReport.cpp.runStderr || '(no output)'
                        : diffReport.cpp.compileStderr || diffReport.cpp.message || '(failed to compile)'}
                    </pre>
                  </div>

                  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/50">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="font-semibold text-slate-900">Generated Rust (rustc)</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {diffReport.rust.available ? `exit: ${diffReport.rust.runExitCode ?? 'n/a'} · ${diffReport.rust.durationMs}ms` : 'rustc not installed'}
                      </span>
                    </div>
                    <pre className="text-[11.5px] font-mono text-slate-700 whitespace-pre-wrap bg-white border border-slate-200 rounded p-2.5 min-h-[72px]">
                      {diffReport.rust.available
                        ? diffReport.rust.compiled
                          ? diffReport.rust.runStdout || diffReport.rust.runStderr || '(no output)'
                          : diffReport.rust.compileStderr || '(compile error)'
                        : diffReport.rust.message || 'Install rustc/cargo locally to verify generated Rust.'}
                    </pre>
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
