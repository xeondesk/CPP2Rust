import { EXAMPLE_PRESETS } from '../compiler/examples.ts';
import type {
  ConversionMode,
  CppStandard,
  ProjectFile,
  RustEdition,
  StderrPolicy,
  TargetTriple,
  TranspilerOptions,
} from '../compiler/types.ts';

export const WORKSPACE_STORAGE_KEY = 'cpp2rust.workspace.v1';
const MAX_PERSISTED_FILES = 20;
const MAX_PERSISTED_BYTES = 256 * 1024;

export interface PersistedWorkspace {
  version: 1;
  presetId: string;
  files: ProjectFile[];
  activeFilePath: string;
  options: TranspilerOptions;
  stderrPolicy: StderrPolicy;
  stdinValue: string;
}

const VALID_MODES = new Set<ConversionMode>(['safe', 'compat', 'strict']);
const VALID_STDS = new Set<CppStandard>(['c++11', 'c++14', 'c++17', 'c++20', 'c++23']);
const VALID_EDITIONS = new Set<RustEdition>(['2021', '2024']);
const VALID_TARGETS = new Set<TargetTriple>([
  'x86_64-unknown-linux-gnu',
  'x86_64-pc-windows-msvc',
  'aarch64-apple-darwin',
  'wasm32-unknown-unknown',
]);

export function parsePersistedWorkspace(raw: string | null, fallbackOptions: TranspilerOptions): PersistedWorkspace | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.files)) return null;
    if (parsed.files.length === 0 || parsed.files.length > MAX_PERSISTED_FILES) return null;

    let totalLen = 0;
    const validFiles: ProjectFile[] = [];
    for (const item of parsed.files) {
      if (!item || typeof item.path !== 'string' || typeof item.content !== 'string') return null;
      const trimmedPath = item.path.trim();
      if (!trimmedPath) return null;
      totalLen += item.content.length;
      if (totalLen > MAX_PERSISTED_BYTES) return null;
      validFiles.push({ path: trimmedPath, content: item.content });
    }

    const presetId =
      typeof parsed.presetId === 'string' && EXAMPLE_PRESETS.some((p) => p.id === parsed.presetId)
        ? parsed.presetId
        : EXAMPLE_PRESETS[0].id;

    const activeFilePath =
      typeof parsed.activeFilePath === 'string' && validFiles.some((f) => f.path === parsed.activeFilePath)
        ? parsed.activeFilePath
        : validFiles[0].path;

    const rawOpts = parsed.options ?? ({} as Partial<TranspilerOptions>);
    const options: TranspilerOptions = {
      ...fallbackOptions,
      projectName: typeof rawOpts.projectName === 'string' ? rawOpts.projectName : presetId,
      mode: VALID_MODES.has(rawOpts.mode as ConversionMode) ? (rawOpts.mode as ConversionMode) : fallbackOptions.mode,
      target: VALID_TARGETS.has(rawOpts.target as TargetTriple)
        ? (rawOpts.target as TargetTriple)
        : fallbackOptions.target,
      cppStandard: VALID_STDS.has(rawOpts.cppStandard as CppStandard)
        ? (rawOpts.cppStandard as CppStandard)
        : fallbackOptions.cppStandard,
      edition: VALID_EDITIONS.has(rawOpts.edition as RustEdition)
        ? (rawOpts.edition as RustEdition)
        : fallbackOptions.edition,
      dryRun: Boolean(rawOpts.dryRun),
      strictCheck: true,
    };

    const stderrPolicy: StderrPolicy = parsed.stderrPolicy === 'ignore' ? 'ignore' : 'strict';
    const stdinValue = typeof parsed.stdinValue === 'string' ? parsed.stdinValue.slice(0, 8192) : '';

    return {
      version: 1,
      presetId,
      files: validFiles,
      activeFilePath,
      options,
      stderrPolicy,
      stdinValue,
    };
  } catch {
    return null;
  }
}

export function loadWorkspaceState(fallbackOptions: TranspilerOptions): PersistedWorkspace | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return parsePersistedWorkspace(window.localStorage.getItem(WORKSPACE_STORAGE_KEY), fallbackOptions);
  } catch {
    return null;
  }
}

export function saveWorkspaceState(state: Omit<PersistedWorkspace, 'version'>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const totalLen = state.files.reduce((sum, f) => sum + f.content.length, 0);
    if (state.files.length === 0 || state.files.length > MAX_PERSISTED_FILES || totalLen > MAX_PERSISTED_BYTES) {
      return false;
    }
    const payload: PersistedWorkspace = { version: 1, ...state };
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearWorkspaceState(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
  } catch {
    // Ignore storage access failures in private iframes
  }
}

export function isPresetModified(presetId: string, files: ProjectFile[]): boolean {
  const preset = EXAMPLE_PRESETS.find((p) => p.id === presetId);
  if (!preset) return true;
  if (files.length !== preset.files.length) return true;
  for (let i = 0; i < preset.files.length; i++) {
    if (files[i].path !== preset.files[i].path || files[i].content !== preset.files[i].content) {
      return true;
    }
  }
  return false;
}
