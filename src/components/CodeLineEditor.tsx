import React, { useMemo, useRef, useState } from 'react';
import { Search, WrapText, X } from 'lucide-react';

interface CodeLineEditorProps {
  value: string;
  onChange: (next: string) => void;
  minHeightClass?: string;
}

export const CodeLineEditor: React.FC<CodeLineEditorProps> = ({
  value,
  onChange,
  minHeightClass = 'min-h-[300px]',
}) => {
  const [activeLine, setActiveLine] = useState(1);
  const [activeCol, setActiveCol] = useState(1);
  const [wrapLines, setWrapLines] = useState(false);
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [jumpLineInput, setJumpLineInput] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const lines = useMemo(() => value.split('\n'), [value]);
  const lineCount = lines.length;

  const matchCount = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return 0;
    const hay = value.toLowerCase();
    let count = 0;
    let idx = 0;
    while ((idx = hay.indexOf(q, idx)) !== -1) {
      count++;
      idx += q.length;
    }
    return count;
  }, [findQuery, value]);

  const updateCursorMeta = (el: HTMLTextAreaElement) => {
    const pos = el.selectionStart ?? 0;
    const before = el.value.slice(0, pos);
    const lastNl = before.lastIndexOf('\n');
    const lineNum = before.split('\n').length;
    const colNum = pos - lastNl;
    setActiveLine(lineNum);
    setActiveCol(colNum);
  };

  const syncScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
        updateCursorMeta(el);
      });
    }
  };

  const handleJumpToLine = () => {
    const target = Number.parseInt(jumpLineInput, 10);
    if (!Number.isFinite(target) || target < 1 || !textareaRef.current) return;
    const clamped = Math.min(target, lineCount);
    let offset = 0;
    for (let i = 0; i < clamped - 1; i++) {
      offset += lines[i].length + 1;
    }
    const el = textareaRef.current;
    el.focus();
    el.setSelectionRange(offset, offset + (lines[clamped - 1]?.length ?? 0));
    const lineHeight = 20;
    el.scrollTop = Math.max(0, (clamped - 4) * lineHeight);
    syncScroll();
    setActiveLine(clamped);
    setActiveCol(1);
    setJumpLineInput('');
  };

  const handleFindNext = () => {
    const q = findQuery.trim().toLowerCase();
    const el = textareaRef.current;
    if (!q || !el) return;
    const startFrom = el.selectionEnd ?? 0;
    const lower = value.toLowerCase();
    let idx = lower.indexOf(q, startFrom);
    if (idx === -1) idx = lower.indexOf(q, 0);
    if (idx === -1) return;
    el.focus();
    el.setSelectionRange(idx, idx + q.length);
    const lineNum = value.slice(0, idx).split('\n').length;
    el.scrollTop = Math.max(0, (lineNum - 4) * 20);
    syncScroll();
    updateCursorMeta(el);
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)]">
      {/* Compact Editor Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-line)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
        <span className="font-mono tabular-nums">
          Dòng {activeLine}:{activeCol} · {lineCount} dòng
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setWrapLines((v) => !v)}
            aria-pressed={wrapLines}
            title="Xuống dòng"
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 font-medium transition-colors cursor-pointer ${
              wrapLines
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'hover:bg-[var(--bg-surface)] hover:text-[var(--text-main)]'
            }`}
          >
            <WrapText className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setShowFind((v) => !v)}
            aria-pressed={showFind}
            title="Tìm"
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 font-medium transition-colors cursor-pointer ${
              showFind
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'hover:bg-[var(--bg-surface)] hover:text-[var(--text-main)]'
            }`}
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {showFind && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-line)] bg-[var(--bg-subtle)] px-2.5 py-1.5">
          <input
            type="text"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleFindNext();
            }}
            placeholder="Tìm trong tệp..."
            className="h-8 min-w-[120px] flex-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2.5 font-mono text-xs text-[var(--text-main)]"
          />
          {findQuery.trim() && (
            <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
              {matchCount}
            </span>
          )}
          <button
            type="button"
            onClick={handleFindNext}
            className="h-8 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
          >
            Tiếp
          </button>
          <input
            type="number"
            min={1}
            max={lineCount}
            value={jumpLineInput}
            onChange={(e) => setJumpLineInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleJumpToLine();
            }}
            placeholder="Dòng #"
            className="h-8 w-20 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2 font-mono text-xs text-[var(--text-main)]"
          />
          <button
            type="button"
            onClick={handleJumpToLine}
            className="h-8 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
          >
            Tới
          </button>
          <button
            type="button"
            onClick={() => setShowFind(false)}
            aria-label="Đóng"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Line-numbered Code Area */}
      <div className={`relative flex flex-1 overflow-hidden ${minHeightClass}`}>
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-11 shrink-0 select-none overflow-hidden border-r border-[var(--border-line)] bg-[var(--bg-subtle)] py-3 pr-2 text-right font-mono text-[11px] leading-[20px] text-[var(--text-muted)] tabular-nums sm:w-12"
        >
          {lines.map((_, idx) => {
            const num = idx + 1;
            const isActive = num === activeLine;
            return (
              <div
                key={num}
                className={
                  isActive
                    ? 'font-semibold text-[var(--accent)]'
                    : 'opacity-70'
                }
              >
                {num}
              </div>
            );
          })}
        </div>

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            updateCursorMeta(e.currentTarget);
          }}
          onClick={(e) => updateCursorMeta(e.currentTarget)}
          onKeyUp={(e) => updateCursorMeta(e.currentTarget)}
          onKeyDown={handleKeyDown}
          onScroll={syncScroll}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap={wrapLines ? 'soft' : 'off'}
          className="flex-1 resize-none overflow-auto bg-[var(--bg-surface)] px-3 py-3 font-mono text-xs leading-[20px] text-[var(--text-main)] focus:outline-none"
        />
      </div>
    </div>
  );
};
