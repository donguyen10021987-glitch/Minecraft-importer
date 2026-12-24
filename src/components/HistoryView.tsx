import React, { useMemo, useState } from 'react';
import { Check, Copy, History, Search, Trash2 } from 'lucide-react';
import type { HistoryRecord, PackCategory } from '../types/mcpack';
import {
  formatBytes,
  formatDateTimeVi,
  getCategoryLabel,
} from '../utils/mcText';
import { safeCopyText } from '../utils/safeStorage';

interface HistoryViewProps {
  records: HistoryRecord[];
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onNotify: (message: string, tone?: 'success' | 'info' | 'warning') => void;
}

const ACTION_LABELS: Record<HistoryRecord['action'], string> = {
  shared: 'Import',
  downloaded: 'Tải',
  fixed: 'Sửa',
  scanned: 'Quét',
  inspected: 'Xem',
  ad_watched: 'Quảng cáo',
};

export const HistoryView: React.FC<HistoryViewProps> = ({
  records,
  onRemove,
  onClearAll,
  onNotify,
}) => {
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'ad' | PackCategory>(
    'all'
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((item) => {
      if (categoryFilter === 'ad') {
        if (item.action !== 'ad_watched') return false;
      } else if (categoryFilter !== 'all') {
        if (item.action === 'ad_watched' || item.category !== categoryFilter) {
          return false;
        }
      }
      if (q) {
        const hay = `${item.name} ${item.fileName} ${item.uuid} ${item.note ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, query, categoryFilter]);

  const handleCopyUuid = async (record: HistoryRecord) => {
    if (!record.uuid) return;
    const ok = await safeCopyText(record.uuid);
    if (ok) {
      setCopiedId(record.id);
      setTimeout(() => setCopiedId(null), 1500);
    } else {
      onNotify('Không thể sao chép UUID.', 'warning');
    }
  };

  return (
    <div className="animate-subtle-rise space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-2xl font-bold tracking-tight text-[var(--text-main)]">
          Lịch sử
        </h2>

        {records.length > 0 && (
          <div className="flex items-center gap-2">
            {confirmClear ? (
              <>
                <span className="text-xs text-[var(--text-muted)]">
                  Xóa hết?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClear(false);
                  }}
                  className="inline-flex min-h-[38px] items-center rounded-xl bg-red-700 px-3.5 text-xs font-semibold text-white hover:bg-red-800 cursor-pointer"
                >
                  Xác nhận
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-main)] cursor-pointer"
                >
                  Hủy
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Xóa tất cả</span>
              </button>
            )}
          </div>
        )}
      </div>

      {records.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-10 text-center">
          <History
            className="mx-auto h-6 w-6 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <h3 className="mt-3 text-sm font-semibold text-[var(--text-main)]">
            Chưa có lịch sử
          </h3>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-4 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm..."
                className="min-h-[42px] w-full rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] pl-9 pr-3 text-sm text-[var(--text-main)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'ad', label: 'Quảng cáo' },
                  { id: 'resource', label: 'Resource' },
                  { id: 'behavior', label: 'Behavior' },
                  { id: 'world', label: 'World' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === tab.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-main)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] divide-y divide-[var(--border-line)]">
            {filtered.length === 0 ? (
              <p className="p-8 text-center text-sm text-[var(--text-muted)]">
                Không có kết quả.
              </p>
            ) : (
              filtered.map((item) => (
                <article
                  key={item.id}
                  className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
                >
                  <div className="min-w-0 space-y-1">
                    <h3 className="truncate text-sm font-semibold text-[var(--text-main)]">
                      {item.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                      {item.action === 'ad_watched' ? (
                        <>
                          <span>Quảng cáo</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {formatDateTimeVi(item.timestamp)}
                          </span>
                        </>
                      ) : (
                        <>
                          <span>{getCategoryLabel(item.category)}</span>
                          {item.fileName.includes('.') && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[var(--text-main)]">
                                {item.fileName
                                  .slice(item.fileName.lastIndexOf('.'))
                                  .toLowerCase()}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {item.versionText}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatBytes(item.fileSize)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {formatDateTimeVi(item.timestamp)}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                      {item.note || ACTION_LABELS[item.action]}
                      {item.fixesApplied > 0
                        ? ` · ${item.fixesApplied} sửa đổi`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 sm:shrink-0">
                    {item.uuid && (
                      <button
                        type="button"
                        onClick={() => handleCopyUuid(item)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] hover:opacity-85 whitespace-nowrap cursor-pointer"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>Đã chép</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>UUID</span>
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 cursor-pointer"
                      aria-label={`Xóa ${item.name}`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </article>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
};
