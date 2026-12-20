import { Check, Copy, Download, FileCode2 } from 'lucide-react';
import { useState } from 'react';
import { STANDALONE_RUST_WORKSPACE } from '../compiler/rustRepoBundle';
import { HighlightedCode } from './HighlightedCode';

export function RustCrateView() {
  const [selectedPath, setSelectedPath] = useState('src/main.rs');
  const [copied, setCopied] = useState(false);

  const activeFile = STANDALONE_RUST_WORKSPACE.find((f) => f.path === selectedPath) ?? STANDALONE_RUST_WORKSPACE[0];
  const lines = activeFile.content.split('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore restricted clipboard
    }
  };

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Standalone Rust &amp; Clang LibTooling Workspace
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Complete offline Rust Cargo repository (<span className="font-mono text-slate-900">cpp2rust</span>) and C++ Clang AST extractor bridge (<span className="font-mono text-slate-900">clang_bridge</span>). Build locally with <span className="font-mono text-slate-900">./scripts/install.sh</span>.
          </p>
        </div>
        <a
          href="/api/rust-workspace/download"
          download="cpp2rust-workspace.tar.gz"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#c2410c] hover:bg-[#9a3412] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download cpp2rust-workspace.tar.gz</span>
        </a>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-5 items-stretch">
        <nav aria-label="Rust crate files" className="bg-white border border-slate-200 rounded-lg p-3 space-y-0.5 max-h-[600px] overflow-auto">
          <div className="px-2 py-1.5 text-xs font-semibold text-slate-500">
            cpp2rust/ ({STANDALONE_RUST_WORKSPACE.length} files)
          </div>
          {STANDALONE_RUST_WORKSPACE.map((file) => {
            const active = file.path === activeFile.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedPath(file.path)}
                className={`w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-mono transition-colors ${
                  active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                <span className="truncate">{file.path}</span>
              </button>
            );
          })}
        </nav>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col min-w-0">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 bg-slate-50/70">
            <div className="min-w-0">
              <div className="text-xs font-mono font-semibold text-slate-900 truncate">{activeFile.path}</div>
              <div className="text-xs text-slate-500 truncate">{activeFile.description}</div>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded transition-colors shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <div className="overflow-auto max-h-[540px] flex-1 bg-white">
            <pre className="flex text-[12px] leading-6 font-mono py-3">
              <code
                aria-hidden="true"
                className="select-none text-right pr-3 pl-3 text-slate-400 border-r border-slate-100 shrink-0 tabular-nums"
              >
                {lines.map((_, i) => `${i + 1}\n`).join('')}
              </code>
              <HighlightedCode
                code={activeFile.content}
                fileName={activeFile.path}
                className="pl-4 pr-4 whitespace-pre"
              />
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
