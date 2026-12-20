import { AlertTriangle, Check, Copy, Download, FileCode2, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { HighlightedCode } from './HighlightedCode';

interface WorkspaceFileMeta {
  path: string;
  sizeBytes: number;
  description: string;
}

interface WorkspaceFileContent {
  path: string;
  description: string;
  content: string;
  sizeBytes: number;
}

export function RustCrateView() {
  const [files, setFiles] = useState<WorkspaceFileMeta[]>([]);
  const [protocolVersion, setProtocolVersion] = useState<string>('1.0');
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedPath, setSelectedPath] = useState<string>('');
  const [activeFile, setActiveFile] = useState<WorkspaceFileContent | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadList = async () => {
    setListLoading(true);
    setListError(null);
    try {
      const res = await fetch('/api/rust-workspace/files');
      const data = await res.json();
      if (!res.ok) {
        setListError(data?.error || 'Unable to load checked-in native workspace.');
        return;
      }
      const nextFiles: WorkspaceFileMeta[] = Array.isArray(data.files) ? data.files : [];
      setFiles(nextFiles);
      if (typeof data.protocolVersion === 'string') setProtocolVersion(data.protocolVersion);
      if (nextFiles.length > 0) {
        const preferred =
          nextFiles.find((f) => f.path === 'crates/cpp2rust-cli/src/main.rs') ?? nextFiles[0];
        setSelectedPath((prev) => (nextFiles.some((f) => f.path === prev) ? prev : preferred.path));
      }
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Unable to reach workspace server.');
    } finally {
      setListLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, []);

  useEffect(() => {
    if (!selectedPath) return;
    let cancelled = false;
    setFileLoading(true);
    setFileError(null);
    fetch(`/api/rust-workspace/file?path=${encodeURIComponent(selectedPath)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Failed to read file.');
        return data as WorkspaceFileContent;
      })
      .then((data) => {
        if (!cancelled) setActiveFile(data);
      })
      .catch((err) => {
        if (!cancelled) setFileError(err instanceof Error ? err.message : 'Failed to load file.');
      })
      .finally(() => {
        if (!cancelled) setFileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPath]);

  const handleCopy = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore restricted clipboard
    }
  };

  const lines = activeFile ? activeFile.content.split('\n') : [];

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Canonical Native Rust &amp; Clang Workspace
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Served directly from the checked-in <span className="font-mono text-slate-900">native/</span> directory (AST schema v{protocolVersion}) so the explorer, archive download, and CI workflows stay identical.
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

      {listError ? (
        <div className="bg-red-50 border border-red-200 rounded-lg p-5 flex items-center justify-between gap-4 text-xs text-red-800">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {listError}
          </span>
          <button
            type="button"
            onClick={loadList}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-red-300 rounded-md font-semibold text-red-800 hover:bg-red-100"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-5 items-stretch">
          <nav
            aria-label="Rust crate files"
            className="bg-white border border-slate-200 rounded-lg p-3 space-y-0.5 max-h-[600px] overflow-auto"
          >
            <div className="px-2 py-1.5 text-xs font-semibold text-slate-500">
              {listLoading ? 'Loading native/...' : `native/ (${files.length} files)`}
            </div>
            {!listLoading && files.length === 0 && (
              <p className="px-2 py-3 text-xs text-slate-500">No files found in native/.</p>
            )}
            {files.map((file) => {
              const active = file.path === selectedPath;
              return (
                <button
                  key={file.path}
                  type="button"
                  title={file.path}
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
                <div className="text-xs font-mono font-semibold text-slate-900 truncate">
                  {activeFile?.path || selectedPath || 'Select a file'}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {activeFile?.description || (fileLoading ? 'Reading from disk...' : '')}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                disabled={!activeFile}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded transition-colors shrink-0 disabled:opacity-40"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="overflow-auto max-h-[540px] flex-1 bg-white">
              {fileError ? (
                <div className="p-5 text-xs text-red-700">{fileError}</div>
              ) : fileLoading && !activeFile ? (
                <div className="p-5 text-xs text-slate-500">Loading file contents...</div>
              ) : activeFile ? (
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
              ) : (
                <div className="p-5 text-xs text-slate-500">Select a file from native/ to inspect.</div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
