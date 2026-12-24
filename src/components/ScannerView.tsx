import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Download,
  Package,
  Play,
  RotateCcw,
  Search,
  Share2,
  Square,
  Upload,
  Wrench,
} from 'lucide-react';
import type {
  AndroidDeviceInfo,
  PackCategory,
  ScannedPackItem,
  ScanProgress,
} from '../types/mcpack';
import {
  downloadFile,
  scanFileList,
  shareOrImportFile,
} from '../utils/mcpackEngine';
import {
  formatBytes,
  formatDateTimeVi,
  getCategoryLabel,
} from '../utils/mcText';
import { FormattedMcText } from './FormattedMcText';
import { ConfirmActionModal } from './ConfirmActionModal';
import {
  AD_REWARD_CREDITS,
  createTransactionId,
  IMPORT_TOKEN_COST,
} from '../utils/creditsStore';

interface ScannerViewProps {
  device: AndroidDeviceInfo;
  scannedItems: ScannedPackItem[];
  onScannedItemsChange: (items: ScannedPackItem[]) => void;
  onInspectItem: (item: ScannedPackItem) => void;
  onNotify: (message: string, tone?: 'success' | 'info' | 'warning') => void;
  onRecordAction: (
    item: ScannedPackItem,
    action: 'shared' | 'downloaded' | 'scanned'
  ) => void;
  credits: number;
  adRewardCredits: number;
  onSpendTokens: (amount: number, txId: string) => boolean;
  onOpenRewardAd: (reason?: string) => void;
  onOpenFile: (file: File) => void;
}

type StatusFilter = 'all' | 'ready' | 'issues';
type CategoryFilter = 'all' | PackCategory;
type SortKey = 'newest' | 'size' | 'name';

export const ScannerView: React.FC<ScannerViewProps> = ({
  device,
  scannedItems,
  onScannedItemsChange,
  onInspectItem,
  onNotify,
  onRecordAction,
  credits,
  adRewardCredits,
  onSpendTokens,
  onOpenRewardAd,
  onOpenFile,
}) => {
  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [scanLabel, setScanLabel] = useState<string>('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [isDragging, setIsDragging] = useState(false);
  const [pendingImportItem, setPendingImportItem] = useState<ScannedPackItem | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileSelection = async (files: FileList | null, label: string) => {
    if (!files || files.length === 0) return;
    if (files.length === 1) {
      onOpenFile(files[0]);
      return;
    }
    setScanError(null);

    const controller = new AbortController();
    abortRef.current = controller;
    setIsScanning(true);
    setScanLabel(label);
    setProgress({
      phase: 'walking',
      filesVisited: 0,
      candidatesFound: 0,
      packsInspected: 0,
      currentPath: label,
      skippedCount: 0,
    });

    try {
      const found = await scanFileList(
        files,
        (p) => setProgress(p),
        controller.signal
      );
      onScannedItemsChange(found);
      onNotify(
        found.length > 0
          ? `${files.length} tệp · ${found.length} gói`
          : `Không tìm thấy gói hợp lệ.`,
        found.length > 0 ? 'success' : 'info'
      );
    } catch {
      setScanError('Lỗi đọc tệp.');
    } finally {
      setIsScanning(false);
      abortRef.current = null;
    }
  };

  const handleQuickImport = (item: ScannedPackItem) => {
    if (
      item.hasNestedRoot ||
      item.hasWrongExtension ||
      (item.duplicateWith?.length ?? 0) > 0
    ) {
      onInspectItem(item);
      onNotify('Mở trình kiểm tra để sửa lỗi trước khi import.', 'info');
      return;
    }

    setPendingImportItem(item);
  };

  const executeConfirmedQuickImport = async () => {
    if (!pendingImportItem || isConfirmBusy) return;
    const item = pendingImportItem;
    const txId = createTransactionId();

    if (credits < IMPORT_TOKEN_COST) {
      setPendingImportItem(null);
      onOpenRewardAd(`Cần ${IMPORT_TOKEN_COST} token.`);
      return;
    }

    setIsConfirmBusy(true);
    try {
      if (device.supportsWebShareFiles) {
        const result = await shareOrImportFile(item.file, item.plainName);
        if (result === 'shared') {
          const charged = onSpendTokens(IMPORT_TOKEN_COST, txId);
          if (charged) {
            onRecordAction(item, 'shared');
            onNotify(`Import thành công (-${IMPORT_TOKEN_COST} token).`, 'success');
          }
        } else if (result === 'cancelled') {
          onNotify('Đã hủy.', 'info');
        } else if (result === 'unsupported') {
          const ok = downloadFile(item.file, item.fileName);
          if (ok) {
            const charged = onSpendTokens(IMPORT_TOKEN_COST, txId);
            if (charged) {
              onRecordAction(item, 'downloaded');
              onNotify(`Đã tải (-${IMPORT_TOKEN_COST} token).`, 'info');
            }
          } else {
            onNotify('Lỗi tải tệp.', 'warning');
          }
        } else {
          onNotify('Lỗi chia sẻ.', 'warning');
        }
      } else {
        const ok = downloadFile(item.file, item.fileName);
        if (ok) {
          const charged = onSpendTokens(IMPORT_TOKEN_COST, txId);
          if (charged) {
            onRecordAction(item, 'downloaded');
            onNotify(`Đã tải (-${IMPORT_TOKEN_COST} token).`, 'info');
          }
        } else {
          onNotify('Lỗi tải tệp.', 'warning');
        }
      }
      setPendingImportItem(null);
    } catch {
      onNotify('Lỗi import.', 'warning');
      setPendingImportItem(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  const stats = useMemo(() => {
    const total = scannedItems.length;
    const ready = scannedItems.filter(
      (i) => i.isValidPack && i.errorCount === 0 && !i.duplicateWith?.length
    ).length;
    const needsFix = total - ready;
    const dupCount = scannedItems.filter(
      (i) => (i.duplicateWith?.length ?? 0) > 0
    ).length;
    return { total, ready, needsFix, dupCount };
  }, [scannedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = scannedItems.filter((item) => {
      if (statusFilter === 'ready') {
        if (
          !item.isValidPack ||
          item.errorCount > 0 ||
          item.duplicateWith?.length
        ) {
          return false;
        }
      }
      if (statusFilter === 'issues') {
        if (
          item.isValidPack &&
          item.errorCount === 0 &&
          !item.duplicateWith?.length
        ) {
          return false;
        }
      }
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (q) {
        const hay =
          `${item.plainName} ${item.fileName} ${item.folderPath} ${item.uuid}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'newest') return b.lastModified - a.lastModified;
      if (sortBy === 'size') return b.fileSize - a.fileSize;
      return a.plainName.localeCompare(b.plainName, 'vi');
    });

    return list;
  }, [scannedItems, searchQuery, statusFilter, categoryFilter, sortBy]);

  const handleDropOnCard = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
    await handleFileSelection(e.dataTransfer.files, 'Tệp đã thả');
  };

  const isEmptyIdle = scannedItems.length === 0 && !isScanning;

  return (
    <div
      className={`animate-subtle-rise flex flex-col gap-4 ${
        isEmptyIdle ? 'min-h-[calc(100dvh-180px)] justify-center md:min-h-[calc(100dvh-190px)]' : ''
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".mcpack,.mcaddon,.mcworld,.mctemplate,.zip,application/zip,application/octet-stream"
        className="hidden"
        onChange={(e) => {
          void handleFileSelection(e.target.files, 'Tệp đã chọn');
          e.target.value = '';
        }}
      />

      {/* Unified File Picker Card */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDropOnCard}
        className={`rounded-2xl border p-5 transition-colors sm:p-6 ${
          isDragging
            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
            : 'border-[var(--border-line)] bg-[var(--bg-surface)]'
        }`}
      >
        {isScanning ? (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-red-700 px-6 text-sm font-semibold text-white transition-colors hover:bg-red-800 whitespace-nowrap cursor-pointer"
          >
            <Square className="h-4 w-4 fill-current" aria-hidden="true" />
            <span>Dừng quét</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap cursor-pointer"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Chọn tệp</span>
          </button>
        )}

        {progress && (isScanning || progress.phase === 'done') && (
          <div className="mt-4 border-t border-[var(--border-line)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text-main)]">
                {progress.phase === 'walking'
                  ? `Đang duyệt "${scanLabel}"...`
                  : progress.phase === 'inspecting'
                    ? `Đang phân tích (${progress.packsInspected}/${progress.candidatesFound})...`
                    : `Hoàn tất quét "${scanLabel}"`}
              </span>
              <span className="font-mono tabular-nums">
                {progress.filesVisited} tệp · {scannedItems.length} gói
              </span>
            </div>
            {isScanning && (
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                  style={{
                    width:
                      progress.phase === 'inspecting' &&
                      progress.candidatesFound > 0
                        ? `${Math.max(
                            12,
                            Math.round(
                              (progress.packsInspected /
                                progress.candidatesFound) *
                                100
                            )
                          )}%`
                        : '38%',
                  }}
                />
              </div>
            )}
            {progress.currentPath && isScanning && (
              <p className="mt-1.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                {progress.currentPath}
              </p>
            )}
          </div>
        )}

        {scanError && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{scanError}</span>
          </div>
        )}
      </section>

      {/* Quick Credits Summary Row */}
      <section className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-5 py-3.5">
        <div className="text-xs text-[var(--text-muted)]">
          Còn{' '}
          <strong className="font-mono text-sm font-semibold text-[var(--text-main)] tabular-nums">
            {credits}
          </strong>{' '}
          token
        </div>
        <button
          type="button"
          onClick={() => onOpenRewardAd()}
          className="inline-flex min-h-[38px] w-fit shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--text-main)] hover:opacity-85 whitespace-nowrap cursor-pointer"
        >
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          <span>+{adRewardCredits} token</span>
        </button>
      </section>

      {/* Results */}
      {scannedItems.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
              <span className="font-semibold text-[var(--text-main)] tabular-nums">
                {stats.total} gói tìm thấy
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">
                {stats.ready} sẵn sàng
              </span>
              {stats.needsFix > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-700 dark:text-amber-400 tabular-nums">
                    {stats.needsFix} cần kiểm tra
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                onScannedItemsChange([]);
                setProgress(null);
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Xóa kết quả</span>
            </button>
          </div>

          {stats.dupCount > 0 && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">{stats.dupCount} gói trùng UUID</span>
            </div>
          )}

          {/* Filters */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-4">
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm..."
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] pl-9 pr-3 text-sm text-[var(--text-main)] placeholder:text-[var(--text-muted)]"
                />
              </div>
              <select
                aria-label="Sắp xếp"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="min-h-[42px] rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)]"
              >
                <option value="newest">Mới nhất</option>
                <option value="size">Dung lượng lớn</option>
                <option value="name">Tên A-Z</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
                {(
                  [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'ready', label: 'Sẵn sàng' },
                    { id: 'issues', label: 'Cần sửa' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFilter === tab.id
                        ? 'bg-[var(--bg-surface)] text-[var(--text-main)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
                {(
                  [
                    { id: 'all', label: 'Mọi loại' },
                    { id: 'resource', label: 'Resource' },
                    { id: 'behavior', label: 'Behavior' },
                    { id: 'skin', label: 'Skin' },
                    { id: 'world', label: 'World' },
                    { id: 'addon', label: 'Addon' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id)}
                    className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      categoryFilter === cat.id
                        ? 'bg-[var(--bg-surface)] text-[var(--text-main)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Items */}
          <div className="overflow-hidden rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] divide-y divide-[var(--border-line)]">
            {filteredItems.length === 0 ? (
              <p className="p-8 text-center text-sm text-[var(--text-muted)]">
                Không có gói nào khớp bộ lọc.
              </p>
            ) : (
              filteredItems.map((item) => {
                const hasIssue =
                  !item.isValidPack ||
                  item.errorCount > 0 ||
                  item.hasWrongExtension ||
                  (item.duplicateWith?.length ?? 0) > 0;

                return (
                  <article
                    key={item.id}
                    className="flex flex-col gap-3.5 p-4 transition-colors hover:bg-[var(--bg-subtle)]/50 sm:flex-row sm:items-center sm:justify-between sm:p-5"
                  >
                    <button
                      type="button"
                      onClick={() => onInspectItem(item)}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left cursor-pointer"
                    >
                      {item.iconDataUrl ? (
                        <img
                          src={item.iconDataUrl}
                          alt={`Biểu tượng ${item.plainName}`}
                          referrerPolicy="no-referrer"
                          className="h-12 w-12 shrink-0 rounded-xl border border-[var(--border-line)] object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                          <Package className="h-5 w-5" aria-hidden="true" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1">
                        <h3 className="truncate text-sm font-semibold text-[var(--text-main)]">
                          <FormattedMcText text={item.name} />
                        </h3>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                          <span>{getCategoryLabel(item.category)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[var(--text-main)]">
                            {item.extension}
                          </span>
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
                            {formatDateTimeVi(item.lastModified)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="truncate font-mono text-[var(--text-muted)]">
                            {item.folderPath}/{item.fileName}
                          </span>
                          {hasIssue ? (
                            <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                {item.parseError
                                  ? 'File hỏng'
                                  : item.duplicateWith?.length
                                    ? 'Trùng UUID'
                                    : item.hasNestedRoot
                                      ? 'Lỗi thư mục gốc'
                                      : item.hasWrongExtension
                                        ? 'Cần đổi .mcpack'
                                        : `${item.errorCount} lỗi`}
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Sẵn sàng</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 sm:shrink-0">
                      <button
                        type="button"
                        onClick={() => handleQuickImport(item)}
                        className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-colors whitespace-nowrap sm:flex-initial cursor-pointer ${
                          hasIssue
                            ? 'bg-amber-800 text-white hover:bg-amber-900 dark:bg-amber-500 dark:text-amber-950'
                            : 'bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]'
                        }`}
                      >
                        {hasIssue ? (
                          <>
                            <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Sửa & nhập</span>
                          </>
                        ) : (
                          <>
                            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Import vào Minecraft</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onInspectItem(item)}
                        className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] text-[var(--text-main)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        aria-label={`Xem chi tiết ${item.plainName}`}
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      )}
      <ConfirmActionModal
        open={pendingImportItem !== null}
        title="Xác nhận import"
        question={`Import "${pendingImportItem?.plainName ?? ''}"?`}
        cost={IMPORT_TOKEN_COST}
        currentTokens={credits}
        isBusy={isConfirmBusy}
        onCancel={() => {
          if (!isConfirmBusy) setPendingImportItem(null);
        }}
        onConfirm={() => void executeConfirmedQuickImport()}
        onOpenRewardAd={onOpenRewardAd}
      />
    </div>
  );
};
