import { Check, Copy, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HighlightedCode } from './HighlightedCode';

interface CodePaneProps {
  title: string;
  subtitle?: string;
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  fileName: string;
  tabs?: { id: string; label: string }[];
  activeTab?: string;
  onSelectTab?: (id: string) => void;
  emptyMessage?: string;
  highlightLine?: number | null;
  jumpTarget?: { line: number; column: number; nonce: number } | null;
}

export function CodePane({
  title,
  subtitle,
  value,
  onChange,
  readOnly = false,
  fileName,
  tabs,
  activeTab,
  onSelectTab,
  emptyMessage,
  highlightLine = null,
  jumpTarget = null,
}: CodePaneProps) {
  const [copied, setCopied] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const lines = value ? value.split('\n') : [''];

  useEffect(() => {
    if (!jumpTarget || readOnly) return;
    const targetLine = Math.max(1, Math.min(lines.length, jumpTarget.line));
    const targetCol = Math.max(1, jumpTarget.column);

    let offset = 0;
    for (let i = 0; i < targetLine - 1; i++) {
      offset += lines[i].length + 1;
    }
    offset = Math.min(value.length, offset + Math.min(targetCol - 1, lines[targetLine - 1]?.length ?? 0));

    const container = scrollContainerRef.current;
    if (container) {
      const lineHeightPx = 19.2; // 12px * 1.6
      const desiredTop = Math.max(0, (targetLine - 4) * lineHeightPx);
      container.scrollTo({ top: desiredTop, behavior: 'smooth' });
    }

    const ta = textareaRef.current;
    if (ta) {
      ta.focus();
      ta.setSelectionRange(offset, offset);
    }
  }, [jumpTarget, readOnly, value, lines.length]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked in restricted iframe contexts
    }
  };

  const handleDownload = () => {
    const blob = new Blob([value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName.split('/').pop() || 'output.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      aria-label={title}
      className="flex flex-col min-w-0 bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-xs font-semibold text-slate-900 whitespace-nowrap shrink-0">
            {title}
          </h2>
          {subtitle && (
            <>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="text-xs text-slate-500 truncate">{subtitle}</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!value}
            aria-label={`Copy ${title}`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={!value}
            aria-label={`Download ${fileName}`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
        </div>
      </div>

      {tabs && tabs.length > 0 && (
        <div
          role="tablist"
          aria-label={`${title} files`}
          className="flex items-center gap-1 px-3 py-1.5 border-b border-slate-200 bg-white overflow-x-auto"
        >
          {tabs.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => onSelectTab?.(tab.id)}
                className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {emptyMessage && !value ? (
        <div className="flex-1 min-h-[410px] flex items-center justify-center p-8 text-center">
          <p className="text-sm text-slate-600 max-w-md leading-relaxed">{emptyMessage}</p>
        </div>
      ) : readOnly ? (
        <div className="flex-1 min-h-[410px] max-h-[520px] overflow-auto bg-white">
          <pre className="flex text-[12px] leading-[1.6] font-mono py-3">
            <code
              aria-hidden="true"
              className="select-none text-right pr-3 pl-3 text-slate-400 border-r border-slate-100 shrink-0 tabular-nums"
            >
              {lines.map((_, i) => `${i + 1}\n`).join('')}
            </code>
            <HighlightedCode
              code={value}
              fileName={fileName}
              className="pl-3.5 pr-4 whitespace-pre flex-1"
            />
          </pre>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className="flex flex-1 min-h-[410px] max-h-[520px] overflow-auto bg-white"
        >
          <div
            aria-hidden="true"
            className="select-none text-right pr-3 pl-3 py-3 text-[12px] leading-[1.6] font-mono text-slate-400 border-r border-slate-100 bg-slate-50/40 shrink-0 tabular-nums"
          >
            {lines.map((_, i) => {
              const lineNum = i + 1;
              const isHighlighted = highlightLine === lineNum;
              return (
                <div
                  key={i}
                  className={isHighlighted ? 'text-[#c2410c] font-semibold -mx-3 px-3 bg-amber-100/80' : ''}
                >
                  {lineNum}
                </div>
              );
            })}
          </div>
          <div className="relative grid flex-1 min-w-[260px]">
            {highlightLine !== null && highlightLine >= 1 && highlightLine <= lines.length && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-0 right-0 bg-amber-100/55 border-y border-amber-200/70"
                style={{
                  top: `${12 + (highlightLine - 1) * 19.2}px`,
                  height: '19.2px',
                }}
              />
            )}
            <pre
              aria-hidden="true"
              className="col-start-1 row-start-1 pointer-events-none py-3 px-3.5 text-[12px] leading-[1.6] font-mono whitespace-pre overflow-hidden m-0 relative"
            >
              <HighlightedCode code={`${value}\n`} fileName={fileName} />
            </pre>
            <textarea
              ref={textareaRef}
              aria-label={`${title} editor`}
              value={value}
              onChange={(e) => onChange?.(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              className="code-input col-start-1 row-start-1 w-full h-full py-3 px-3.5 text-[12px] leading-[1.6] font-mono text-transparent caret-slate-900 bg-transparent selection:bg-sky-200/60 focus:outline-none resize-none whitespace-pre overflow-hidden relative"
            />
          </div>
        </div>
      )}
    </section>
  );
}
