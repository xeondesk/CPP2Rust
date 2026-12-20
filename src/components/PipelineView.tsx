import { AlertTriangle, CheckCircle2, MinusCircle, Terminal, XCircle } from 'lucide-react';
import type { PipelineReport, StageStatus, ToolchainResponse } from '../compiler/types';

interface PipelineViewProps {
  report: PipelineReport;
  toolchainMeta: ToolchainResponse | null;
}

function StatusBadgeText({ status }: { status: StageStatus }) {
  if (status === 'SUCCESS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5" />
        SUCCESS
      </span>
    );
  }
  if (status === 'WARNING') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <AlertTriangle className="w-3.5 h-3.5" />
        WARNING
      </span>
    );
  }
  if (status === 'SKIPPED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
        <MinusCircle className="w-3.5 h-3.5" />
        SKIPPED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
      <XCircle className="w-3.5 h-3.5" />
      FAILED
    </span>
  );
}

export function PipelineView({ report, toolchainMeta }: PipelineViewProps) {
  const nodes = report.graph.files.filter((f) => f.kind === 'source' || f.kind === 'header');
  const nodePositions = new Map<string, { x: number; y: number }>();
  const cols = Math.max(1, Math.min(4, nodes.length));
  nodes.forEach((n, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    nodePositions.set(n.path, { x: 110 + col * 210, y: 52 + row * 82 });
  });
  const svgHeight = Math.max(120, (Math.ceil(nodes.length / cols) || 1) * 86 + 24);
  const toolchain = toolchainMeta?.tools ?? [];

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Compiler Pipeline Trace
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Experimental browser preview (schema v{report.protocolVersion}) across {report.stages.length} stages for{' '}
            <span className="font-mono text-slate-900">{report.projectName}</span>
          </p>
        </div>
        <StatusBadgeText status={report.overallStatus} />
      </div>

      {/* CLI equivalent bar */}
      <div className="bg-slate-900 text-slate-100 rounded-lg px-4 py-3 flex items-center gap-3 overflow-x-auto">
        <Terminal className="w-4 h-4 text-slate-400 shrink-0" />
        <code className="text-xs font-mono whitespace-nowrap">{report.cliCommand}</code>
      </div>

      {/* KPI summary strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[
          { label: 'Files processed', value: report.stats.filesProcessed },
          { label: 'Artifacts generated', value: report.stats.filesGenerated },
          { label: 'Functions translated', value: report.stats.functionsTranslated },
          { label: 'Skipped tokens', value: report.stats.skippedTokens },
          { label: 'Unsupported constructs', value: report.stats.unsupportedCount },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-slate-200 rounded-lg px-4 py-3.5">
            <div className="text-xs text-slate-500">{k.label}</div>
            <div className="text-2xl font-semibold text-slate-900 mt-1 tabular-nums">{k.value}</div>
          </div>
        ))}
      </div>

      {/* Stage Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Stage execution report</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="py-2.5 pl-5 pr-4 font-semibold">Stage</th>
                <th className="py-2.5 pr-4 font-semibold">Status</th>
                <th className="py-2.5 pr-4 font-semibold">Summary</th>
                <th className="py-2.5 pr-4 font-semibold text-right">Warnings</th>
                <th className="py-2.5 pr-4 font-semibold text-right">Errors</th>
                <th className="py-2.5 pr-5 font-semibold text-right">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.stages.map((s) => (
                <tr key={s.index} className="hover:bg-slate-50/70">
                  <td className="py-3 pl-5 pr-4 font-medium text-slate-900 whitespace-nowrap">
                    <span className="font-mono text-slate-400 mr-2 tabular-nums">
                      [{s.index}/{report.stages.length}]
                    </span>
                    {s.name}
                  </td>
                  <td className="py-3 pr-4 whitespace-nowrap">
                    <StatusBadgeText status={s.status} />
                  </td>
                  <td className="py-3 pr-4 text-slate-600">{s.summary}</td>
                  <td className="py-3 pr-4 text-right font-mono tabular-nums text-slate-700">{s.warnings}</td>
                  <td className="py-3 pr-4 text-right font-mono tabular-nums text-slate-700">{s.errors}</td>
                  <td className="py-3 pr-5 text-right font-mono tabular-nums text-slate-500">{s.durationMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Dependency Graph */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <h2 className="text-sm font-semibold text-slate-900">Header &amp; source dependency graph</h2>
          <span className="text-xs text-slate-500">
            Build config: {report.graph.buildConfig.detectedSystem} · {report.graph.buildConfig.cppStandard}
          </span>
        </div>
        <div className="overflow-x-auto bg-slate-50 border border-slate-200 rounded-md p-3">
          <svg
            width={Math.max(420, cols * 220)}
            height={svgHeight}
            role="img"
            aria-label="Project header and source dependency graph"
            className="block"
          >
            <defs>
              <marker id="dep-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
                <polygon points="0 0, 8 3, 0 6" fill="#64748b" />
              </marker>
            </defs>
            {report.graph.edges
              .filter((e) => e.resolved && nodePositions.has(e.from) && nodePositions.has(e.to))
              .map((e, i) => {
                const a = nodePositions.get(e.from)!;
                const b = nodePositions.get(e.to)!;
                return (
                  <line
                    key={i}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="#64748b"
                    strokeWidth="1.5"
                    markerEnd="url(#dep-arrow)"
                  />
                );
              })}
            {nodes.map((n) => {
              const pos = nodePositions.get(n.path)!;
              const isHeader = n.kind === 'header';
              return (
                <g key={n.path} transform={`translate(${pos.x - 88}, ${pos.y - 20})`}>
                  <rect
                    width="176"
                    height="40"
                    rx="6"
                    fill={isHeader ? '#f1f5f9' : '#ffffff'}
                    stroke={n.hasMain ? '#c2410c' : '#94a3b8'}
                    strokeWidth={n.hasMain ? '1.8' : '1'}
                  />
                  <text
                    x="88"
                    y="24"
                    textAnchor="middle"
                    fontSize="11.5"
                    fontFamily="JetBrains Mono, monospace"
                    fill="#0f172a"
                  >
                    {n.path.length > 21 ? `...${n.path.slice(-18)}` : n.path}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Dynamic Manifest & Host Toolchain Audit */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Detected host environment &amp; manifest audit</h2>
          <span className="text-xs text-slate-500">
            Live probe via /api/toolchain · schema v{toolchainMeta?.protocolVersion ?? report.protocolVersion}
          </span>
        </div>

        <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <span>
            AI packages in <span className="font-mono">package.json</span>:{' '}
            <strong className={toolchainMeta?.aiDependencies ? 'text-red-700' : 'text-emerald-700'}>
              {toolchainMeta === null
                ? 'Checking...'
                : toolchainMeta.aiDependencies
                  ? toolchainMeta.aiPackagesFound.join(', ')
                  : 'None detected (verified dynamically)'}
            </strong>
          </span>
          <span>
            Differential execution:{' '}
            <strong className={toolchainMeta?.differentialExecutionEnabled ? 'text-amber-700' : 'text-emerald-700'}>
              {toolchainMeta?.differentialExecutionEnabled ? 'Enabled (opt-in)' : 'Disabled by default'}
            </strong>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="py-2.5 pl-5 pr-4 font-semibold">Binary</th>
                <th className="py-2.5 pr-4 font-semibold">Status</th>
                <th className="py-2.5 pr-4 font-semibold">Version / Detail</th>
                <th className="py-2.5 pr-4 font-semibold">Role</th>
                <th className="py-2.5 pr-5 font-semibold">Local Install</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {toolchain.map((t) => (
                <tr key={t.tool} className="hover:bg-slate-50/70">
                  <td className="py-3 pl-5 pr-4 font-mono font-medium text-slate-900 whitespace-nowrap">{t.tool}</td>
                  <td className={`py-3 pr-4 font-semibold whitespace-nowrap ${t.available ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {t.available ? 'Available' : 'Missing'}
                  </td>
                  <td className="py-3 pr-4 font-mono text-slate-600">{t.version}</td>
                  <td className="py-3 pr-4 text-slate-700">{t.role}</td>
                  <td className="py-3 pr-5 font-mono text-slate-500 whitespace-nowrap">{t.offlineHint}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
