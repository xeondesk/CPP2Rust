import { useCallback, useEffect, useRef, useState } from 'react';
import { runCpp2RustPipeline } from './pipeline';
import type { PipelineReport, ProjectFile, TranspilerOptions } from './types';
import type { WorkerRequest, WorkerResponse } from './worker';

export function useCompilerWorker(initialFiles: ProjectFile[], initialOptions: TranspilerOptions) {
  const [report, setReport] = useState<PipelineReport>(() =>
    runCpp2RustPipeline(initialFiles, initialOptions)
  );
  const [isCompiling, setIsCompiling] = useState(false);
  const [usingWorker, setUsingWorker] = useState(false);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const pendingRef = useRef(new Map<number, (r: PipelineReport) => void>());

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const { id, report: nextReport } = event.data;
        const resolver = pendingRef.current.get(id);
        pendingRef.current.delete(id);
        if (nextReport && id === reqIdRef.current) {
          setReport(nextReport);
          setIsCompiling(false);
        }
        if (resolver && nextReport) resolver(nextReport);
      };
      worker.onerror = () => {
        // Gracefully fall back to synchronous execution if worker bundling/runtime fails
        setUsingWorker(false);
        setIsCompiling(false);
        workerRef.current = null;
      };
      workerRef.current = worker;
      setUsingWorker(true);
      return () => {
        worker.terminate();
        workerRef.current = null;
        pendingRef.current.clear();
      };
    } catch {
      setUsingWorker(false);
    }
  }, []);

  const runPipeline = useCallback((files: ProjectFile[], options: TranspilerOptions): Promise<PipelineReport> => {
    const id = ++reqIdRef.current;
    const worker = workerRef.current;
    if (worker) {
      setIsCompiling(true);
      return new Promise<PipelineReport>((resolve) => {
        pendingRef.current.set(id, resolve);
        const payload: WorkerRequest = { id, files, options };
        worker.postMessage(payload);
      });
    }
    const syncReport = runCpp2RustPipeline(files, options);
    setReport(syncReport);
    setIsCompiling(false);
    return Promise.resolve(syncReport);
  }, []);

  return { report, isCompiling, usingWorker, runPipeline };
}
