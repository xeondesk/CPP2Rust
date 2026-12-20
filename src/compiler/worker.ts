import { runCpp2RustPipeline } from './pipeline';
import type { PipelineReport, ProjectFile, TranspilerOptions } from './types';

export interface WorkerRequest {
  id: number;
  files: ProjectFile[];
  options: TranspilerOptions;
}

export interface WorkerResponse {
  id: number;
  report?: PipelineReport;
  error?: string;
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const { id, files, options } = event.data;
  try {
    const report = runCpp2RustPipeline(files, options);
    const response: WorkerResponse = { id, report };
    self.postMessage(response);
  } catch (err) {
    const response: WorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Compiler worker failed unexpectedly.',
    };
    self.postMessage(response);
  }
});
