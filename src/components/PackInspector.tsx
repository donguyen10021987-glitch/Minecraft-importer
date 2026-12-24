import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FolderInput,
  Info,
  Package,
  Play,
  RefreshCw,
  Share2,
  Wrench,
} from 'lucide-react';
import type { AndroidDeviceInfo, InspectedArchive } from '../types/mcpack';
import type { GitCommit } from '../utils/archiveEditor';
import {
  downloadFile,
  fixAndExportPack,
  shareOrImportFile,
} from '../utils/mcpackEngine';
import { formatBytes, getCategoryLabel } from '../utils/mcText';
import { safeCopyText } from '../utils/safeStorage';
import {
  AD_REWARD_CREDITS,
  createTransactionId,
  EDIT_TOKEN_COST,
  IMPORT_TOKEN_COST,
} from '../utils/creditsStore';
import { FormattedMcText } from './FormattedMcText';
import { ConfirmActionModal } from './ConfirmActionModal';
import { PackGitExplorer } from './PackGitExplorer';
import { safeCopyMcpackToMinecraft } from '../utils/androidStoragePermissions';

interface PackInspectorProps {
  archive: InspectedArchive;
  device: AndroidDeviceInfo;
  hasBeenEdited: boolean;
  gitCommits: GitCommit[];
  activeCommitId: string;
  onClose: () => void;
  onArchiveUpdated: (nextFile: File, message?: string) => Promise<void>;
  onCommitSaved: (commit: Omit<GitCommit, 'id' | 'hash' | 'timestamp'>) => Promise<void>;
  onRestoreCommit: (commit: GitCommit) => Promise<void>;
  onRecordAction: (
    action: 'shared' | 'downloaded' | 'fixed',
    fixesApplied: number,
    overrideName?: string,
    overrideFileName?: string
  ) => void;
  onNotify: (message: string, tone?: 'success' | 'info' | 'warning') => void;
  credits: number;
  onSpendTokens: (amount: number, txId: string) => boolean;
  onOpenRewardAd: (reason?: string) => void;
}

type DetailTab = 'overview' | 'explorer' | 'git' | 'manifest';

type PendingAction =
  | { kind: 'share'; subIdx: number | null; title: string; question: string; cost: number }
  | { kind: 'download'; subIdx: number | null; title: string; question: string; cost: number }
  | {
      kind: 'edit';
      title: string;
      question: string;
      cost: number;
      overrides?: {
        regenerateUuid?: boolean;
        ensureIcon?: boolean;
        applyCustomMeta?: boolean;
      };
    };

export const PackInspector: React.FC<PackInspectorProps> = ({
  archive,
  device,
  hasBeenEdited,
  gitCommits,
  activeCommitId,
  onClose,
  onArchiveUpdated,
  onCommitSaved,
  onRestoreCommit,
  onRecordAction,
  onNotify,
  credits,
  onSpendTokens,
  onOpenRewardAd,
}) => {
  const [selectedSubIdx, setSelectedSubIdx] = useState(0);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const activeSub = archive.subPacks[selectedSubIdx] ?? archive.subPacks[0];
  const [customName, setCustomName] = useState(activeSub?.name ?? '');
  const [customDesc, setCustomDesc] = useState(activeSub?.description ?? '');
  const [customVersion, setCustomVersion] = useState(
    activeSub?.versionText && activeSub.versionText !== 'Chưa khai báo'
      ? activeSub.versionText
      : '1.0.0'
  );
  const [showEditor, setShowEditor] = useState(false);

  // Sync metadata form fields whenever archive changes (e.g. file edit or Git restore)
  useEffect(() => {
    const safeIdx =
      selectedSubIdx < archive.subPacks.length ? selectedSubIdx : 0;
    if (safeIdx !== selectedSubIdx) {
      setSelectedSubIdx(safeIdx);
    }
    const sub = archive.subPacks[safeIdx];
    if (sub) {
      setCustomName(sub.name);
      setCustomDesc(sub.description);
      setCustomVersion(
        sub.versionText !== 'Chưa khai báo' ? sub.versionText : '1.0.0'
      );
    }
  }, [archive.id, archive.subPacks, selectedSubIdx]);

  const handleSelectSubPack = (idx: number) => {
    setSelectedSubIdx(idx);
    const sub = archive.subPacks[idx];
    if (sub) {
      setCustomName(sub.name);
      setCustomDesc(sub.description);
      setCustomVersion(
        sub.versionText !== 'Chưa khai báo' ? sub.versionText : '1.0.0'
      );
    }
  };

  const allIssues = useMemo(
    () => activeSub?.issues ?? archive.globalIssues,
    [activeSub, archive.globalIssues]
  );

  const errorCount = allIssues.filter((i) => i.severity === 'error').length;
  const warningCount = allIssues.filter((i) => i.severity === 'warning').length;
  const fixableCount = allIssues.filter((i) => i.fixable).length;

  const copyText = async (value: string, key: string) => {
    const ok = await safeCopyText(value);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } else {
      onNotify('Không thể sao chép tự động.', 'warning');
    }
  };

  const requestShare = (subIdx: number | null = null) => {
    const label =
      subIdx !== null
        ? archive.subPacks[subIdx]?.plainName || archive.fileName
        : activeSub?.plainName || archive.fileName;
    setPendingAction({
      kind: 'share',
      subIdx,
      title: 'Xác nhận import',
      question: `Import "${label}"?`,
      cost: IMPORT_TOKEN_COST,
    });
  };

  const handleDownloadEdited = () => {
    const ok = downloadFile(archive.originalFile, archive.fileName);
    if (ok) {
      onRecordAction(
        'downloaded',
        0,
        activeSub?.plainName || archive.fileName,
        archive.fileName
      );
      onNotify(`Đã tải "${archive.fileName}".`, 'success');
    } else {
      onNotify('Lỗi tải tệp.', 'warning');
    }
  };

  const handleSafeCopyToMinecraft = async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      let targetBlob: Blob = archive.originalFile;
      let targetName = archive.fileName;

      // Normalize .zip packs to proper .mcpack before copying safely
      if (archive.extension === '.zip') {
        const built = await fixAndExportPack(archive, null, {
          flattenRoot: true,
          regenerateUuid: false,
          renameExtension: true,
          ensureIcon: false,
        });
        if (!built.blob || built.blob.size <= 0) {
          onNotify('Lỗi đóng gói.', 'warning');
          return;
        }
        targetBlob = built.blob;
        targetName = built.fileName;
      }

      const result = await safeCopyMcpackToMinecraft({
        file: targetBlob,
        fileName: targetName,
        category: archive.primaryCategory,
        device,
        overwrite: false,
      });

      if (result.ok) {
        onRecordAction(
          'downloaded',
          0,
          activeSub?.plainName || targetName,
          targetName
        );
        onNotify(result.message, 'success');
      } else if (result.errorCode === 'CANCELLED') {
        onNotify(result.message, 'info');
      } else {
        onNotify(result.message, 'warning');
      }
    } catch {
      onNotify('Lỗi sao chép.', 'warning');
    } finally {
      setIsBusy(false);
    }
  };

  const requestDownload = (subIdx: number | null = null) => {
    const label =
      subIdx !== null
        ? archive.subPacks[subIdx]?.plainName || archive.fileName
        : activeSub?.plainName || archive.fileName;
    setPendingAction({
      kind: 'download',
      subIdx,
      title: subIdx !== null ? 'Tách & tải gói' : 'Tải gói',
      question: `Tải "${label}"?`,
      cost: IMPORT_TOKEN_COST,
    });
  };

  const requestEdit = (overrides?: {
    regenerateUuid?: boolean;
    ensureIcon?: boolean;
    applyCustomMeta?: boolean;
  }) => {
    const label = activeSub?.plainName || archive.fileName;
    if (overrides?.applyCustomMeta) {
      setPendingAction({
        kind: 'edit',
        title: 'Lưu thay đổi',
        question: `Lưu "${label}"?`,
        cost: EDIT_TOKEN_COST,
        overrides,
      });
    } else if (overrides?.regenerateUuid) {
      setPendingAction({
        kind: 'edit',
        title: 'Tạo UUID mới',
        question: `Tạo UUID mới cho "${label}"?`,
        cost: EDIT_TOKEN_COST,
        overrides,
      });
    } else {
      setPendingAction({
        kind: 'edit',
        title: 'Sửa lỗi',
        question: `Sửa lỗi "${label}"?`,
        cost: EDIT_TOKEN_COST,
        overrides,
      });
    }
  };

  const executeShareDirect = async (subIdx: number | null, txId: string) => {
    let targetFile = archive.originalFile;
    let targetTitle = activeSub?.plainName || archive.fileName;

    if (subIdx !== null || archive.extension === '.zip') {
      const built = await fixAndExportPack(archive, subIdx, {
        flattenRoot: true,
        regenerateUuid: false,
        renameExtension: true,
        ensureIcon: false,
      });
      if (!built.blob || built.blob.size <= 0) {
        onNotify('Lỗi đóng gói.', 'warning');
        return;
      }
      targetFile = built.file;
      targetTitle = built.fileName;
    }

    const result = await shareOrImportFile(targetFile, targetTitle);
    if (result === 'shared') {
      const charged = onSpendTokens(IMPORT_TOKEN_COST, txId);
      if (charged) {
        onRecordAction('shared', 0, targetTitle, targetFile.name);
        onNotify(`Import thành công (-${IMPORT_TOKEN_COST} token).`, 'success');
      } else {
        onNotify('Lỗi trừ token.', 'warning');
      }
    } else if (result === 'cancelled') {
      onNotify('Đã hủy.', 'info');
    } else if (result === 'unsupported') {
      const downloaded = downloadFile(targetFile, targetFile.name);
      if (downloaded) {
        const charged = onSpendTokens(IMPORT_TOKEN_COST, txId);
        if (charged) {
          onRecordAction('downloaded', 0, targetTitle, targetFile.name);
          onNotify(`Đã tải (-${IMPORT_TOKEN_COST} token).`, 'info');
        }
      } else {
        onNotify('Lỗi tải tệp.', 'warning');
      }
    } else {
      onNotify('Lỗi chia sẻ.', 'warning');
    }
  };

  const executeDownloadClean = async (subIdx: number | null, txId: string) => {
    const built = await fixAndExportPack(archive, subIdx, {
      flattenRoot: true,
      regenerateUuid: false,
      renameExtension: true,
      ensureIcon: false,
    });
    if (!built.blob || built.blob.size <= 0) {
      onNotify('Lỗi đóng gói.', 'warning');
      return;
    }

    const downloaded = downloadFile(built.blob, built.fileName);
    if (!downloaded) {
      onNotify('Lỗi tải tệp.', 'warning');
      return;
    }

    const charged = onSpendTokens(IMPORT_TOKEN_COST, txId);
    if (charged) {
      onRecordAction(
        built.fixesApplied > 0 ? 'fixed' : 'downloaded',
        built.fixesApplied,
        subIdx !== null
          ? archive.subPacks[subIdx]?.plainName
          : activeSub?.plainName,
        built.fileName
      );
      onNotify(`Đã tải (-${IMPORT_TOKEN_COST} token).`, 'success');
    }
  };

  const executeEdit = async (
    txId: string,
    overrides?: {
      regenerateUuid?: boolean;
      ensureIcon?: boolean;
      applyCustomMeta?: boolean;
    }
  ) => {
    const built = await fixAndExportPack(archive, null, {
      flattenRoot: true,
      regenerateUuid: !!overrides?.regenerateUuid,
      renameExtension: true,
      ensureIcon: overrides?.ensureIcon ?? !activeSub?.iconDataUrl,
      customName: overrides?.applyCustomMeta ? customName : undefined,
      customDescription: overrides?.applyCustomMeta ? customDesc : undefined,
      customVersion: overrides?.applyCustomMeta ? customVersion : undefined,
    });

    if (!built.blob || built.blob.size <= 0) {
      onNotify('Lỗi đóng gói.', 'warning');
      return;
    }

    const commitMessage = overrides?.applyCustomMeta
      ? 'Sửa thông tin'
      : overrides?.regenerateUuid
        ? 'UUID mới'
        : 'Sửa lỗi';

    // Re-parse and verify the modified archive succeeds BEFORE deducting token
    await onArchiveUpdated(built.file, commitMessage);

    const charged = onSpendTokens(EDIT_TOKEN_COST, txId);
    if (!charged) {
      onNotify('Thiếu token.', 'warning');
      return;
    }

    onRecordAction(
      'fixed',
      Math.max(1, built.fixesApplied),
      overrides?.applyCustomMeta ? customName : activeSub?.plainName,
      built.fileName
    );
    setShowEditor(false);
    onNotify(`Đã lưu (-${EDIT_TOKEN_COST} token).`, 'success');
  };

  const handleConfirmPendingAction = async () => {
    if (!pendingAction || isBusy) return;
    const action = pendingAction;
    const txId = createTransactionId();

    if (credits < action.cost) {
      setPendingAction(null);
      onOpenRewardAd(`Cần ${action.cost} token.`);
      return;
    }

    setIsBusy(true);
    try {
      if (action.kind === 'share') {
        await executeShareDirect(action.subIdx, txId);
      } else if (action.kind === 'download') {
        await executeDownloadClean(action.subIdx, txId);
      } else {
        await executeEdit(txId, action.overrides);
      }
      setPendingAction(null);
    } catch {
      onNotify('Lỗi xử lý.', 'warning');
      setPendingAction(null);
    } finally {
      setIsBusy(false);
    }
  };

  const formattedJson = useMemo(() => {
    if (activeSub?.manifest) {
      return JSON.stringify(activeSub.manifest, null, 2);
    }
    return activeSub?.rawManifestText || 'Không có dữ liệu manifest.json';
  }, [activeSub]);

  return (
    <div className="animate-subtle-rise space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl px-2 text-sm font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenRewardAd()}
          className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer whitespace-nowrap"
        >
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          <span>
            Còn <strong className="font-mono tabular-nums text-[var(--text-main)]">{credits}</strong> token · Nhận +{AD_REWARD_CREDITS}
          </span>
        </button>
      </div>

      {/* Pack Card */}
      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          {activeSub?.iconDataUrl ? (
            <img
              src={activeSub.iconDataUrl}
              alt={`Biểu tượng ${activeSub.plainName}`}
              referrerPolicy="no-referrer"
              className="h-18 w-18 shrink-0 rounded-2xl border border-[var(--border-line)] object-cover sm:h-20 sm:w-20"
            />
          ) : (
            <div className="flex h-18 w-18 shrink-0 items-center justify-center rounded-2xl border border-[var(--border-line)] bg-[var(--bg-subtle)] text-[var(--text-muted)] sm:h-20 sm:w-20">
              <Package className="h-8 w-8" aria-hidden="true" />
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
              <span>
                {archive.isAddonBundle
                  ? `Addon (${archive.subPacks.length} gói)`
                  : getCategoryLabel(activeSub?.category ?? 'unknown')}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[var(--text-main)]">
                {archive.extension}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                v{activeSub?.versionText ?? '—'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {formatBytes(archive.fileSize)}
              </span>
              {activeSub?.minEngineText &&
                activeSub.minEngineText !== 'Chưa khai báo' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      MC {activeSub.minEngineText}+
                    </span>
                  </>
                )}
            </div>

            <h2 className="text-xl font-bold leading-tight text-[var(--text-main)] sm:text-2xl">
              <FormattedMcText text={activeSub?.name || archive.fileName} />
            </h2>

            {activeSub?.description && (
              <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">
                <FormattedMcText text={activeSub.description} />
              </p>
            )}

            <p className="truncate font-mono text-xs text-[var(--text-muted)]">
              {archive.relativePath}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-line)] pt-4 text-xs">
          {errorCount === 0 && warningCount === 0 ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Hợp lệ</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {errorCount > 0 ? `${errorCount} lỗi` : ''}
                {errorCount > 0 && warningCount > 0 ? ' · ' : ''}
                {warningCount > 0 ? `${warningCount} cảnh báo` : ''}
              </span>
            </span>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => requestShare(null)}
            className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60 whitespace-nowrap sm:flex-initial cursor-pointer"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            <span>Import vào Minecraft</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSafeCopyToMinecraft()}
            className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-5 text-sm font-semibold text-[var(--text-main)] transition-colors hover:opacity-85 disabled:opacity-60 whitespace-nowrap sm:flex-initial cursor-pointer"
          >
            <FolderInput className="h-4 w-4" aria-hidden="true" />
            <span>Chép vào Minecraft</span>
          </button>

          {hasBeenEdited && (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleDownloadEdited}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60 whitespace-nowrap sm:flex-initial cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Tải về bản đã chỉnh sửa</span>
            </button>
          )}
        </div>
      </section>

      {/* Multi-pack Addon Selector */}
      {archive.isAddonBundle && archive.subPacks.length > 1 && (
        <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5">
          <h3 className="text-sm font-semibold text-[var(--text-main)]">
            Gói con ({archive.subPacks.length})
          </h3>
          <div className="mt-3 divide-y divide-[var(--border-line)]">
            {archive.subPacks.map((sp, idx) => (
              <div
                key={sp.id}
                className="flex flex-col gap-2.5 py-3 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <button
                  type="button"
                  onClick={() => handleSelectSubPack(idx)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                >
                  {sp.iconDataUrl ? (
                    <img
                      src={sp.iconDataUrl}
                      alt={sp.plainName}
                      referrerPolicy="no-referrer"
                      className="h-10 w-10 shrink-0 rounded-lg border border-[var(--border-line)] object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                      <Package className="h-4 w-4" aria-hidden="true" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p
                      className={`truncate text-sm font-semibold ${
                        selectedSubIdx === idx
                          ? 'text-[var(--accent)]'
                          : 'text-[var(--text-main)]'
                      }`}
                    >
                      <FormattedMcText text={sp.name} />
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {getCategoryLabel(sp.category)} · v{sp.versionText} ·{' '}
                      <span className="tabular-nums">{sp.entryCount}</span> tệp
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => requestDownload(idx)}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] hover:opacity-85 whitespace-nowrap cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tách (-{IMPORT_TOKEN_COST} token)</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Diagnostics & Fixes (always free) */}
      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[var(--text-main)]">
            Kiểm tra & sửa lỗi
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {fixableCount > 0 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => requestEdit()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sửa nhanh ({fixableCount}) · -{EDIT_TOKEN_COST}</span>
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => requestEdit({ regenerateUuid: true })}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3.5 text-xs font-medium text-[var(--text-main)] hover:opacity-85 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>UUID mới (-{EDIT_TOKEN_COST})</span>
            </button>
            <button
              type="button"
              onClick={() => setShowEditor((v) => !v)}
              className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-main)] hover:bg-[var(--bg-subtle)] whitespace-nowrap cursor-pointer"
            >
              {showEditor ? 'Ẩn' : 'Sửa thông tin'}
            </button>
          </div>
        </div>

        {showEditor && activeSub?.manifest && (
          <div className="mt-4 space-y-3 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] p-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="edit-pack-name"
                  className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                >
                  Tên gói
                </label>
                <input
                  id="edit-pack-name"
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-main)]"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-pack-version"
                  className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
                >
                  Phiên bản
                </label>
                <input
                  id="edit-pack-version"
                  type="text"
                  value={customVersion}
                  onChange={(e) => setCustomVersion(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 font-mono text-sm text-[var(--text-main)]"
                />
              </div>
            </div>
            <div>
              <label
                htmlFor="edit-pack-desc"
                className="mb-1 block text-xs font-medium text-[var(--text-muted)]"
              >
                Mô tả
              </label>
              <input
                id="edit-pack-desc"
                type="text"
                value={customDesc}
                onChange={(e) => setCustomDesc(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-main)]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-4 text-xs font-medium text-[var(--text-main)] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => requestEdit({ applyCustomMeta: true })}
                className="inline-flex min-h-[38px] items-center rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer"
              >
                Lưu (-{EDIT_TOKEN_COST} token)
              </button>
            </div>
          </div>
        )}

        {allIssues.length === 0 ? (
          <p className="mt-3 rounded-xl bg-[var(--bg-subtle)] px-4 py-2.5 text-xs text-[var(--text-main)]">
            Không có lỗi
          </p>
        ) : (
          <div className="mt-4 divide-y divide-[var(--border-line)]">
            {allIssues.map((issue) => (
              <div
                key={issue.id}
                className="flex flex-col gap-2 py-3 first:pt-1 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex items-start gap-2.5">
                  {issue.severity === 'error' ? (
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
                      aria-hidden="true"
                    />
                  ) : issue.severity === 'warning' ? (
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <Info
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                  )}
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-[var(--text-main)]">
                      {issue.title}
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                      {issue.detail}
                    </p>
                  </div>
                </div>
                {issue.fixable && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      requestEdit({
                        regenerateUuid: issue.code === 'invalid_uuid',
                        ensureIcon: issue.code === 'missing_icon',
                      })
                    }
                    className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] hover:opacity-85 whitespace-nowrap cursor-pointer"
                  >
                    {issue.fixLabel || 'Sửa ngay'} (-{EDIT_TOKEN_COST} token)
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Details Tabs */}
      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <div className="flex w-fit max-w-full flex-wrap items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
          {(
            [
              { id: 'overview', label: 'Thông tin' },
              { id: 'explorer', label: 'Mổ xẻ' },
              { id: 'git', label: `Git (${gitCommits.length})` },
              { id: 'manifest', label: 'manifest.json' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDetailTab(tab.id)}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                detailTab === tab.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-main)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {detailTab === 'overview' && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <p className="text-xs text-[var(--text-muted)]">Header UUID</p>
              <div className="flex items-center gap-2">
                <span className="truncate font-mono text-xs text-[var(--text-main)]">
                  {activeSub?.uuid || 'Chưa có'}
                </span>
                {activeSub?.uuid && (
                  <button
                    type="button"
                    onClick={() => copyText(activeSub.uuid, 'header-uuid')}
                    className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    aria-label="Sao chép UUID"
                  >
                    {copiedKey === 'header-uuid' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-[var(--text-muted)]">Định dạng</p>
              <p className="font-mono text-xs text-[var(--text-main)] tabular-nums">
                format_version: {activeSub?.manifest?.format_version ?? '—'}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-[var(--text-muted)]">Dung lượng giải nén</p>
              <p className="font-mono text-xs text-[var(--text-main)] tabular-nums">
                {formatBytes(activeSub?.totalUncompressedSize ?? 0)} ({activeSub?.entryCount ?? 0} tệp)
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-[var(--text-muted)]">Minecraft tối thiểu</p>
              <p className="font-mono text-xs text-[var(--text-main)] tabular-nums">
                {activeSub?.minEngineText ?? '—'}
              </p>
            </div>
          </div>
        )}

        {(detailTab === 'explorer' || detailTab === 'git') && (
          <PackGitExplorer
            mode={detailTab}
            archive={archive}
            gitCommits={gitCommits}
            activeCommitId={activeCommitId}
            credits={credits}
            onSpendTokens={onSpendTokens}
            onOpenRewardAd={onOpenRewardAd}
            onCommitSaved={onCommitSaved}
            onRestoreCommit={onRestoreCommit}
            onNotify={onNotify}
          />
        )}

        {detailTab === 'manifest' && (
          <div className="mt-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{activeSub?.manifestPath || 'manifest.json'}</span>
              </span>
              <button
                type="button"
                onClick={() => copyText(formattedJson, 'manifest-json')}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] hover:opacity-85 cursor-pointer"
              >
                {copiedKey === 'manifest-json' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Sao chép</span>
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-80 overflow-auto rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] p-4 font-mono text-xs leading-relaxed text-[var(--text-main)]">
              {formattedJson}
            </pre>
          </div>
        )}
      </section>
      <ConfirmActionModal
        open={pendingAction !== null}
        title={pendingAction?.title ?? ''}
        question={pendingAction?.question ?? ''}
        cost={pendingAction?.cost ?? IMPORT_TOKEN_COST}
        currentTokens={credits}
        isBusy={isBusy}
        onCancel={() => {
          if (!isBusy) setPendingAction(null);
        }}
        onConfirm={() => void handleConfirmPendingAction()}
        onOpenRewardAd={onOpenRewardAd}
      />
    </div>
  );
};
