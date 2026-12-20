import {
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  FolderOpen,
  Menu,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { CodePane } from './components/CodePane';
import { InspectorPanel } from './components/InspectorPanel';
import { LibraryMapView } from './components/LibraryMapView';
import { PipelineView } from './components/PipelineView';
import { RustCrateView } from './components/RustCrateView';
import { EXAMPLE_PRESETS } from './compiler/examples';
import { TARGET_SPECS } from './compiler/targets';
import { useCompilerWorker } from './compiler/useCompilerWorker';
import {
  clearWorkspaceState,
  isPresetModified,
  loadWorkspaceState,
  saveWorkspaceState,
} from './utils/workspaceStorage';
import type {
  ConversionMode,
  CppStandard,
  DifferentialReport,
  ProjectFile,
  RustEdition,
  StderrPolicy,
  TargetTriple,
  ToolchainResponse,
  TranspilerOptions,
} from './compiler/types';

type NavView = 'workbench' | 'pipeline' | 'library' | 'crate';

const DEFAULT_OPTIONS: TranspilerOptions = {
  mode: 'safe',
  target: 'x86_64-unknown-linux-gnu',
  cppStandard: 'c++20',
  edition: '2024',
  jobs: 4,
  explain: false,
  dryRun: false,
  strictCheck: true,
};

export default function App() {
  const [view, setView] = useState<NavView>('workbench');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [initialWorkspace] = useState(() =>
    loadWorkspaceState({ ...DEFAULT_OPTIONS, projectName: EXAMPLE_PRESETS[0].id })
  );

  const [presetId, setPresetId] = useState(initialWorkspace?.presetId ?? EXAMPLE_PRESETS[0].id);
  const [files, setFiles] = useState<ProjectFile[]>(
    initialWorkspace?.files ?? EXAMPLE_PRESETS[0].files
  );
  const [activeFilePath, setActiveFilePath] = useState(
    initialWorkspace?.activeFilePath ?? EXAMPLE_PRESETS[0].files[0].path
  );
  const [options, setOptions] = useState<TranspilerOptions>(
    initialWorkspace?.options ?? {
      ...DEFAULT_OPTIONS,
      projectName: EXAMPLE_PRESETS[0].id,
    }
  );

  const { report, isCompiling, usingWorker, runPipeline } = useCompilerWorker(
    initialWorkspace?.files ?? EXAMPLE_PRESETS[0].files,
    initialWorkspace?.options ?? { ...DEFAULT_OPTIONS, projectName: EXAMPLE_PRESETS[0].id }
  );

  const [activeOutPath, setActiveOutPath] = useState<string>('src/main.rs');
  const [newFileName, setNewFileName] = useState('');
  const [showNewFile, setShowNewFile] = useState(false);
  const [jumpTarget, setJumpTarget] = useState<{
    file: string;
    line: number;
    column: number;
    nonce: number;
  } | null>(null);

  const [toolchainMeta, setToolchainMeta] = useState<ToolchainResponse | null>(null);
  const [diffReport, setDiffReport] = useState<DifferentialReport | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [stderrPolicy, setStderrPolicy] = useState<StderrPolicy>(
    initialWorkspace?.stderrPolicy ?? 'strict'
  );
  const [stdinValue, setStdinValue] = useState(initialWorkspace?.stdinValue ?? '');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    saveWorkspaceState({
      presetId,
      files,
      activeFilePath,
      options,
      stderrPolicy,
      stdinValue,
    });
  }, [presetId, files, activeFilePath, options, stderrPolicy, stdinValue]);

  useEffect(() => {
    fetch('/api/toolchain')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.tools && Array.isArray(data.tools)) setToolchainMeta(data as ToolchainResponse);
      })
      .catch(() => {
        // Offline / server unavailable
      });
  }, []);

  const executeTranspile = async (nextFiles: ProjectFile[], nextOpts: TranspilerOptions) => {
    const res = await runPipeline(nextFiles, nextOpts);
    if (res.generatedFiles.length > 0) {
      const preferred =
        res.generatedFiles.find((f) => f.path === activeOutPath) ??
        res.generatedFiles.find((f) => f.path.endsWith('main.rs')) ??
        res.generatedFiles.find((f) => f.kind === 'rust') ??
        res.generatedFiles[0];
      setActiveOutPath(preferred.path);
    }
    return res;
  };

  const handleNavigateToSpan = (file: string, line: number, column: number) => {
    const exists = files.some((f) => f.path === file);
    if (exists) {
      setActiveFilePath(file);
    }
    setView('workbench');
    setJumpTarget({ file, line, column, nonce: Date.now() });
  };

  const handleSelectPreset = (id: string) => {
    const preset = EXAMPLE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setPresetId(preset.id);
    const cloned = preset.files.map((f) => ({ ...f }));
    setFiles(cloned);
    const mainFile = cloned.find((f) => f.path.endsWith('main.cpp')) ?? cloned[0];
    setActiveFilePath(mainFile.path);
    setStdinValue(preset.stdinSample);
    setDiffReport(null);
    setDiffError(null);
    const nextOpts = { ...options, projectName: preset.id };
    setOptions(nextOpts);
    executeTranspile(cloned, nextOpts);
    setSidebarOpen(false);
  };

  const handleResetPreset = () => {
    clearWorkspaceState();
    handleSelectPreset(presetId);
  };

  const presetModified = useMemo(() => isPresetModified(presetId, files), [presetId, files]);

  const handleUpdateFileContent = (content: string) => {
    setFiles((prev) => prev.map((f) => (f.path === activeFilePath ? { ...f, content } : f)));
  };

  const handleAddFile = () => {
    const trimmed = newFileName.trim().replace(/^\/+/, '');
    if (!trimmed || files.some((f) => f.path === trimmed)) return;
    const starter = /\.(h|hpp|hh|hxx)$/i.test(trimmed)
      ? `#pragma once\n\n// Add declarations here\n`
      : `// ${trimmed}\n`;
    const next = [...files, { path: trimmed, content: starter }];
    setFiles(next);
    setActiveFilePath(trimmed);
    setNewFileName('');
    setShowNewFile(false);
  };

  const handleDeleteFile = (path: string) => {
    if (files.length <= 1) return;
    const next = files.filter((f) => f.path !== path);
    setFiles(next);
    if (activeFilePath === path) setActiveFilePath(next[0].path);
    executeTranspile(next, options);
  };

  const handleUploadFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    const readers = Array.from(selected).map(
      (file) =>
        new Promise<ProjectFile>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve({ path: file.name, content: String(reader.result ?? '') });
          reader.readAsText(file);
        })
    );
    Promise.all(readers).then((loaded) => {
      const merged = [...files];
      for (const item of loaded) {
        const idx = merged.findIndex((m) => m.path === item.path);
        if (idx >= 0) merged[idx] = item;
        else merged.push(item);
      }
      setFiles(merged);
      setActiveFilePath(loaded[0].path);
      executeTranspile(merged, options);
    });
    e.target.value = '';
  };

  const handleRunDifferential = async () => {
    setDiffLoading(true);
    setDiffError(null);
    try {
      const fresh = await executeTranspile(files, options);
      const rustEntry =
        fresh.generatedFiles.find((f) => f.path === 'src/main.rs') ??
        fresh.generatedFiles.find((f) => f.kind === 'rust');
      const rustFiles = fresh.generatedFiles
        .filter((f) => f.kind === 'rust' || f.kind === 'cargo')
        .map((f) => ({ path: f.path, content: f.content }));
      const res = await fetch('/api/verify/differential', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files,
          rustCode: rustEntry?.content ?? '',
          rustFiles,
          cppStandard: options.cppStandard,
          rustEdition: options.edition,
          stderrPolicy,
          stdin: stdinValue,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDiffError(data?.error || 'Differential check failed.');
      } else {
        setDiffReport(data as DifferentialReport);
      }
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : 'Unable to reach verification server.');
    } finally {
      setDiffLoading(false);
    }
  };

  const activeInputFile = useMemo(
    () => files.find((f) => f.path === activeFilePath) ?? files[0],
    [files, activeFilePath]
  );

  const activeOutputFile = useMemo(
    () =>
      report.generatedFiles.find((f) => f.path === activeOutPath) ??
      report.generatedFiles.find((f) => f.path === 'src/main.rs') ??
      report.generatedFiles.find((f) => f.path === 'src/lib.rs') ??
      report.generatedFiles.find((f) => f.kind === 'rust') ??
      report.generatedFiles[0],
    [report.generatedFiles, activeOutPath]
  );

  const navItems: { id: NavView; label: string }[] = [
    { id: 'workbench', label: 'Workbench' },
    { id: 'pipeline', label: 'Pipeline' },
    { id: 'library', label: 'Library Map' },
    { id: 'crate', label: 'Rust Crate' },
  ];

  const rustTabs = report.generatedFiles.map((f) => ({ id: f.path, label: f.path }));

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="flex items-center justify-between gap-8 px-4 sm:px-6 h-14">
          {/* Zone 1: Single wordmark */}
          <button
            type="button"
            onClick={() => setView('workbench')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c2410c] rounded"
          >
            CPP2Rust
          </button>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
            {navItems.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  className={`text-sm font-medium py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-slate-900 border-[#c2410c]'
                      : 'text-slate-600 border-transparent hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action (+ mobile menu toggle) */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                executeTranspile(files, options);
                setView('workbench');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#c2410c] hover:bg-[#9a3412] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Transpiler</span>
            </button>
            <button
              type="button"
              aria-label="Toggle navigation menu"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-md"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav aria-label="Mobile navigation" className="md:hidden border-t border-slate-200 bg-white px-4 py-2 flex flex-wrap gap-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setView(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`px-3 py-1.5 text-sm font-medium rounded-md ${
                  view === item.id ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1 min-w-0">
        {view === 'workbench' && (
          <div className="flex flex-col lg:flex-row min-h-[calc(100vh-56px)]">
            {/* Sidebar Toggle on mobile */}
            <div className="lg:hidden flex items-center justify-between px-4 py-2 bg-white border-b border-slate-200">
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800"
              >
                <FolderOpen className="w-4 h-4" />
                <span>{sidebarOpen ? 'Hide Project & Settings' : 'Project & Settings'}</span>
              </button>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {report.overallStatus}
              </span>
            </div>

            {/* Project & Compiler Controls Sidebar */}
            <aside
              aria-label="Project explorer and compiler options"
              className={`${
                sidebarOpen ? 'block' : 'hidden'
              } lg:block w-full lg:w-[272px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 p-4 space-y-6 overflow-y-auto`}
            >
              {/* Presets */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="preset-select" className="block text-xs font-semibold text-slate-900">
                    C++ Project Preset
                  </label>
                  {presetModified && (
                    <button
                      type="button"
                      onClick={handleResetPreset}
                      title="Discard local edits and restore preset files"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#c2410c] hover:underline"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
                <select
                  id="preset-select"
                  value={presetId}
                  onChange={(e) => handleSelectPreset(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#c2410c]/30 focus:border-[#c2410c]"
                >
                  {EXAMPLE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <p className="text-[11.5px] text-slate-500 leading-relaxed">
                  {EXAMPLE_PRESETS.find((p) => p.id === presetId)?.description}
                </p>
              </div>

              {/* Project Files */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Project files ({files.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowNewFile((v) => !v)}
                      aria-label="Add new file"
                      className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Upload local C++ files"
                      className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                    >
                      <Upload className="w-3.5 h-3.5" />
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".cpp,.cc,.cxx,.c,.h,.hpp,.hh,.hxx,.txt,.json"
                      onChange={handleUploadFiles}
                      className="hidden"
                    />
                  </div>
                </div>

                {showNewFile && (
                  <div className="flex gap-1">
                    <input
                      type="text"
                      aria-label="New file path"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleAddFile();
                      }}
                      placeholder="src/helper.hpp"
                      className="flex-1 min-w-0 px-2 py-1 text-xs font-mono border border-slate-300 rounded focus:outline-none focus:border-[#c2410c]"
                    />
                    <button
                      type="button"
                      onClick={handleAddFile}
                      className="px-2.5 py-1 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800"
                    >
                      Add
                    </button>
                  </div>
                )}

                <ul className="space-y-0.5">
                  {files.map((f) => {
                    const active = f.path === activeFilePath;
                    return (
                      <li key={f.path} className="flex items-center group">
                        <button
                          type="button"
                          onClick={() => setActiveFilePath(f.path)}
                          className={`flex-1 min-w-0 text-left px-2.5 py-1.5 rounded text-xs font-mono truncate transition-colors ${
                            active
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {f.path}
                        </button>
                        {files.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteFile(f.path)}
                            aria-label={`Delete ${f.path}`}
                            className="p-1 ml-1 text-slate-400 hover:text-red-700 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Compiler Options */}
              <div className="space-y-3 pt-4 border-t border-slate-200">
                <h2 className="text-xs font-semibold text-slate-900">Compiler options</h2>

                <div className="space-y-1">
                  <span className="block text-xs text-slate-600">Conversion mode</span>
                  <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 rounded-md">
                    {(['safe', 'compat', 'strict'] as ConversionMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          const next = { ...options, mode: m };
                          setOptions(next);
                          executeTranspile(files, next);
                        }}
                        className={`py-1.5 text-xs font-medium rounded capitalize transition-colors ${
                          options.mode === m
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="target-select" className="block text-xs text-slate-600">
                    Target ABI
                  </label>
                  <select
                    id="target-select"
                    value={options.target}
                    onChange={(e) => {
                      const next = { ...options, target: e.target.value as TargetTriple };
                      setOptions(next);
                      executeTranspile(files, next);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#c2410c]"
                  >
                    {Object.values(TARGET_SPECS).map((t) => (
                      <option key={t.triple} value={t.triple}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="std-select" className="block text-xs text-slate-600">
                      C++ std
                    </label>
                    <select
                      id="std-select"
                      value={options.cppStandard}
                      onChange={(e) => {
                        const next = { ...options, cppStandard: e.target.value as CppStandard };
                        setOptions(next);
                        executeTranspile(files, next);
                      }}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#c2410c]"
                    >
                      {(['c++11', 'c++14', 'c++17', 'c++20', 'c++23'] as CppStandard[]).map((s) => (
                        <option key={s} value={s}>
                          {s.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="edition-select" className="block text-xs text-slate-600">
                      Rust ed.
                    </label>
                    <select
                      id="edition-select"
                      value={options.edition}
                      onChange={(e) => {
                        const next = { ...options, edition: e.target.value as RustEdition };
                        setOptions(next);
                        executeTranspile(files, next);
                      }}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#c2410c]"
                    >
                      <option value="2021">2021</option>
                      <option value="2024">2024</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={options.dryRun}
                    onChange={(e) => {
                      const next = { ...options, dryRun: e.target.checked };
                      setOptions(next);
                      executeTranspile(files, next);
                    }}
                    className="rounded border-slate-300 accent-[#c2410c]"
                  />
                  <span>Dry run (analyze only)</span>
                </label>
              </div>
            </aside>

            {/* Main Transpiler Workspace */}
            <div className="flex-1 min-w-0 p-4 sm:p-5 space-y-4">
              {/* Quiet single-line deterministic summary bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-white border border-slate-200 rounded-lg text-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-1.5 font-semibold ${
                      report.overallStatus === 'SUCCESS'
                        ? 'text-emerald-700'
                        : report.overallStatus === 'WARNING'
                          ? 'text-amber-700'
                          : 'text-red-700'
                    }`}
                  >
                    {report.overallStatus === 'SUCCESS' && <CheckCircle2 className="w-4 h-4" />}
                    {report.overallStatus === 'WARNING' && <AlertTriangle className="w-4 h-4" />}
                    {report.overallStatus === 'FAILED' && <XCircle className="w-4 h-4" />}
                    {report.overallStatus}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-slate-700">
                    Experimental browser preview (schema v{report.protocolVersion})
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setView('crate')}
                    className="text-[#c2410c] hover:underline font-medium"
                  >
                    Canonical native/ crate
                  </button>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-slate-600 font-mono tabular-nums">
                    {report.graph.buildConfig.detectedSystem}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-slate-600 font-mono tabular-nums">
                    {report.targetSpec.dataModel}
                  </span>
                </div>
                <div className="text-slate-500 font-mono tabular-nums">
                  {isCompiling ? 'Analyzing...' : `${report.stats.linesCpp} C++ LOC · ${report.stats.linesRust} Rust LOC · ${report.stats.unsafeBlocks} unsafe · ${report.stats.skippedTokens} skipped`}
                  {usingWorker ? ' · worker' : ''}
                </div>
              </div>

              {/* Side-by-side Code Editors */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
                <CodePane
                  title="C++ Source"
                  subtitle={activeInputFile.path}
                  value={activeInputFile.content}
                  onChange={(next) => {
                    handleUpdateFileContent(next);
                    if (jumpTarget && jumpTarget.file === activeInputFile.path) setJumpTarget(null);
                  }}
                  fileName={activeInputFile.path}
                  tabs={files.map((f) => ({ id: f.path, label: f.path }))}
                  activeTab={activeInputFile.path}
                  onSelectTab={(id) => {
                    setActiveFilePath(id);
                    if (jumpTarget && jumpTarget.file !== id) setJumpTarget(null);
                  }}
                  highlightLine={jumpTarget && jumpTarget.file === activeInputFile.path ? jumpTarget.line : null}
                  jumpTarget={jumpTarget && jumpTarget.file === activeInputFile.path ? jumpTarget : null}
                />
                <CodePane
                  title="Generated Rust"
                  subtitle={
                    report.blockedByStrictMode
                      ? 'Blocked by Strict Mode'
                      : report.dryRun
                        ? 'Dry run'
                        : activeOutputFile?.path ?? 'No output'
                  }
                  value={activeOutputFile?.content ?? ''}
                  readOnly
                  fileName={activeOutputFile?.path ?? 'output.rs'}
                  tabs={rustTabs}
                  activeTab={activeOutputFile?.path}
                  onSelectTab={setActiveOutPath}
                  emptyMessage={
                    report.blockedByStrictMode
                      ? `Strict Mode blocked Rust code generation due to ${report.stats.errors} unresolved safety or unsupported-feature error(s). Inspect the Diagnostics tab below.`
                      : report.dryRun
                        ? 'Dry-run mode analyzed the project without emitting Rust artifacts.'
                        : 'Run the transpiler to generate Rust source files.'
                  }
                />
              </div>

              {/* Bottom Inspector Panel */}
              <InspectorPanel
                report={report}
                diffReport={diffReport}
                diffLoading={diffLoading}
                diffError={diffError}
                differentialEnabled={toolchainMeta?.differentialExecutionEnabled ?? false}
                differentialAuthRequired={toolchainMeta?.differentialAuthRequired ?? false}
                stderrPolicy={stderrPolicy}
                onStderrPolicyChange={setStderrPolicy}
                stdinValue={stdinValue}
                onStdinChange={setStdinValue}
                onRunDifferential={handleRunDifferential}
                onNavigateToSpan={handleNavigateToSpan}
              />
            </div>
          </div>
        )}

        {view === 'pipeline' && <PipelineView report={report} toolchainMeta={toolchainMeta} />}
        {view === 'library' && <LibraryMapView />}
        {view === 'crate' && <RustCrateView />}
      </main>
    </div>
  );
}
