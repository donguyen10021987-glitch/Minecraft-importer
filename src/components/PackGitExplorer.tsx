import React, { useEffect, useMemo, useState } from 'react';
import {
  FileCode2,
  FilePlus2,
  FolderOpen,
  GitBranch,
  History,
  Image as ImageIcon,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import type { InspectedArchive } from '../types/mcpack';
import {
  applyArchivePatch,
  computeSimpleDiff,
  loadArchiveFileList,
  readArchiveImagePreview,
  readArchiveTextFile,
  sanitizeArchivePath,
  type ArchiveFileEntry,
  type GitCommit,
} from '../utils/archiveEditor';
import { formatBytes, formatDateTimeVi } from '../utils/mcText';
import {
  AD_REWARD_CREDITS,
  createTransactionId,
  EDIT_TOKEN_COST,
} from '../utils/creditsStore';
import { ConfirmActionModal } from './ConfirmActionModal';
import { CodeLineEditor } from './CodeLineEditor';

interface PackGitExplorerProps {
  mode: 'explorer' | 'git';
  archive: InspectedArchive;
  gitCommits: GitCommit[];
  activeCommitId: string;
  credits: number;
  onSpendTokens: (amount: number, txId: string) => boolean;
  onOpenRewardAd: (reason?: string) => void;
  onCommitSaved: (commit: Omit<GitCommit, 'id' | 'hash' | 'timestamp'>) => Promise<void>;
  onRestoreCommit: (commit: GitCommit) => Promise<void>;
  onNotify: (message: string, tone?: 'success' | 'info' | 'warning') => void;
}

type PendingEditorAction =
  | {
      kind: 'save_file';
      path: string;
      content: string;
      isNew: boolean;
      title: string;
      question: string;
    }
  | {
      kind: 'delete_file';
      path: string;
      title: string;
      question: string;
    }
  | {
      kind: 'rename_file';
      from: string;
      to: string;
      title: string;
      question: string;
    };

export const PackGitExplorer: React.FC<PackGitExplorerProps> = ({
  mode,
  archive,
  gitCommits,
  activeCommitId,
  credits,
  onSpendTokens,
  onOpenRewardAd,
  onCommitSaved,
  onRestoreCommit,
  onNotify,
}) => {
  const [files, setFiles] = useState<ArchiveFileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [filter, setFilter] = useState('');

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [editorText, setEditorText] = useState('');
  const [originalText, setOriginalText] = useState('');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [loadingEntry, setLoadingEntry] = useState(false);
  const [isNewFile, setIsNewFile] = useState(false);

  const [showNewInput, setShowNewInput] = useState(false);
  const [newPathInput, setNewPathInput] = useState('');

  const [showRenameInput, setShowRenameInput] = useState(false);
  const [renameInput, setRenameInput] = useState('');

  const [pendingAction, setPendingAction] = useState<PendingEditorAction | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<GitCommit | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingFiles(true);
    loadArchiveFileList(archive.originalFile)
      .then((list) => {
        if (active) setFiles(list);
      })
      .catch(() => {
        if (active) setFiles([]);
      })
      .finally(() => {
        if (active) setLoadingFiles(false);
      });
    return () => {
      active = false;
    };
  }, [archive.id, archive.originalFile]);

  const filteredFiles = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return files.slice(0, 300);
    return files.filter((f) => f.path.toLowerCase().includes(q)).slice(0, 300);
  }, [files, filter]);

  const selectedEntry = useMemo(
    () => files.find((f) => f.path === selectedPath) ?? null,
    [files, selectedPath]
  );

  const isDirty = isNewFile || editorText !== originalText;

  const openEntry = async (entry: ArchiveFileEntry) => {
    setSelectedPath(entry.path);
    setIsNewFile(false);
    setShowRenameInput(false);
    setImagePreview(null);
    setEditorText('');
    setOriginalText('');

    if (entry.isText) {
      setLoadingEntry(true);
      try {
        const text = await readArchiveTextFile(archive.originalFile, entry.path);
        setEditorText(text);
        setOriginalText(text);
      } catch (err) {
        const msg =
          err instanceof Error && err.message === 'FILE_TOO_LARGE'
            ? 'Tệp vượt quá 2 MB.'
            : 'Lỗi đọc tệp.';
        onNotify(msg, 'warning');
      } finally {
        setLoadingEntry(false);
      }
    } else if (entry.isImage) {
      setLoadingEntry(true);
      try {
        const url = await readArchiveImagePreview(archive.originalFile, entry.path);
        setImagePreview(url);
      } finally {
        setLoadingEntry(false);
      }
    }
  };

  const handleCreateNewDraft = () => {
    const safe = sanitizeArchivePath(newPathInput);
    if (!safe) {
      onNotify('Đường dẫn tệp không hợp lệ.', 'warning');
      return;
    }
    setSelectedPath(safe);
    setIsNewFile(true);
    setShowNewInput(false);
    setNewPathInput('');
    setImagePreview(null);
    setShowRenameInput(false);
    const starter = safe.toLowerCase().endsWith('.json') ? '{\n  \n}\n' : '';
    setEditorText(starter);
    setOriginalText('');
  };

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(editorText);
      setEditorText(JSON.stringify(parsed, null, 2));
    } catch {
      onNotify('JSON không hợp lệ.', 'warning');
    }
  };

  const executePendingAction = async () => {
    if (!pendingAction || isBusy) return;
    const action = pendingAction;
    const txId = createTransactionId();

    if (credits < EDIT_TOKEN_COST) {
      setPendingAction(null);
      onOpenRewardAd(
        `Cần ${EDIT_TOKEN_COST} token để thực hiện. Xem 1 quảng cáo để nhận ngay +${AD_REWARD_CREDITS} token.`
      );
      return;
    }

    setIsBusy(true);
    try {
      if (action.kind === 'save_file') {
        const patched = await applyArchivePatch(archive.originalFile, {
          upsertText: { [action.path]: action.content },
        });
        await onCommitSaved({
          message: action.isNew ? `Thêm ${action.path}` : `Sửa ${action.path}`,
          file: patched.file,
          changedPaths: patched.changedPaths,
          isOriginal: false,
          diffs: patched.diffs,
        });
        const charged = onSpendTokens(EDIT_TOKEN_COST, txId);
        if (charged) {
          setOriginalText(action.content);
          setIsNewFile(false);
          onNotify(`Đã lưu "${action.path}" (-${EDIT_TOKEN_COST} token).`, 'success');
        }
      } else if (action.kind === 'delete_file') {
        const patched = await applyArchivePatch(archive.originalFile, {
          deletePaths: [action.path],
        });
        await onCommitSaved({
          message: `Xóa ${action.path}`,
          file: patched.file,
          changedPaths: patched.changedPaths,
          isOriginal: false,
          diffs: patched.diffs,
        });
        const charged = onSpendTokens(EDIT_TOKEN_COST, txId);
        if (charged) {
          setSelectedPath(null);
          setEditorText('');
          setOriginalText('');
          onNotify(`Đã xóa "${action.path}" (-${EDIT_TOKEN_COST} token).`, 'success');
        }
      } else if (action.kind === 'rename_file') {
        const patched = await applyArchivePatch(archive.originalFile, {
          rename: { from: action.from, to: action.to },
        });
        await onCommitSaved({
          message: `Đổi tên ${action.from} → ${action.to}`,
          file: patched.file,
          changedPaths: patched.changedPaths,
          isOriginal: false,
          diffs: patched.diffs,
        });
        const charged = onSpendTokens(EDIT_TOKEN_COST, txId);
        if (charged) {
          setSelectedPath(action.to);
          setShowRenameInput(false);
          onNotify(`Đã đổi tên thành "${action.to}" (-${EDIT_TOKEN_COST} token).`, 'success');
        }
      }
      setPendingAction(null);
    } catch {
      onNotify('Lỗi lưu tệp.', 'warning');
      setPendingAction(null);
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget || isBusy) return;
    setIsBusy(true);
    try {
      await onRestoreCommit(restoreTarget);
      setRestoreTarget(null);
      setSelectedPath(null);
      setEditorText('');
      setOriginalText('');
      onNotify(
        restoreTarget.isOriginal
          ? 'Đã khôi phục bản gốc.'
          : `Đã khôi phục ${restoreTarget.hash}.`,
        'success'
      );
    } catch {
      onNotify('Lỗi khôi phục.', 'warning');
      setRestoreTarget(null);
    } finally {
      setIsBusy(false);
    }
  };

  const originalCommit = gitCommits.find((c) => c.isOriginal) ?? null;
  const isAtOriginal = activeCommitId === originalCommit?.id;

  if (mode === 'git') {
    const ordered = [...gitCommits].reverse();
    return (
      <div className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-main)]">
            <GitBranch className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
            <span>Git · {gitCommits.length} phiên bản</span>
          </div>

          {originalCommit && !isAtOriginal && (
            <button
              type="button"
              onClick={() => setRestoreTarget(originalCommit)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Khôi phục bản gốc</span>
            </button>
          )}
        </div>

        <div className="divide-y divide-[var(--border-line)] rounded-xl border border-[var(--border-line)]">
          {ordered.map((commit) => {
            const isHead = commit.id === activeCommitId;
            const isExpanded = expandedDiffId === commit.id;
            return (
              <div key={commit.id} className="p-3.5 sm:p-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[var(--text-main)]">
                        {commit.hash}
                      </span>
                      {commit.isOriginal && (
                        <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                          Original
                        </span>
                      )}
                      {isHead && (
                        <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                          HEAD
                        </span>
                      )}
                    </div>
                    <p className="truncate text-sm font-medium text-[var(--text-main)]">
                      {commit.message}
                    </p>
                    <p className="text-xs text-[var(--text-muted)] tabular-nums">
                      {formatDateTimeVi(commit.timestamp)} · {formatBytes(commit.file.size)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 sm:shrink-0">
                    {commit.diffs && commit.diffs.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDiffId(isExpanded ? null : commit.id)
                        }
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] hover:opacity-85 cursor-pointer"
                      >
                        <History className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isExpanded ? 'Ẩn diff' : 'Diff'}</span>
                      </button>
                    )}

                    {!isHead && (
                      <button
                        type="button"
                        onClick={() => setRestoreTarget(commit)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-main)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Khôi phục</span>
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && commit.diffs && commit.diffs.length > 0 && (
                  <div className="mt-3 space-y-2 border-t border-[var(--border-line)] pt-3">
                    {commit.diffs.map((d) => {
                      const lines = computeSimpleDiff(d.before, d.after);
                      const changed = lines.filter((l) => l.type !== 'same');
                      return (
                        <div
                          key={d.path}
                          className="overflow-hidden rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)]"
                        >
                          <div className="border-b border-[var(--border-line)] px-3 py-1.5 font-mono text-[11px] font-medium text-[var(--text-main)]">
                            {d.path}
                          </div>
                          <pre className="max-h-56 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed">
                            {(changed.length > 0 ? lines : lines.slice(0, 20)).map(
                              (line, i) => (
                                <div
                                  key={i}
                                  className={
                                    line.type === 'add'
                                      ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                      : line.type === 'remove'
                                        ? 'bg-red-500/15 text-red-800 dark:text-red-300'
                                        : 'text-[var(--text-muted)]'
                                  }
                                >
                                  {line.type === 'add'
                                    ? '+ '
                                    : line.type === 'remove'
                                      ? '- '
                                      : '  '}
                                  {line.text}
                                </div>
                              )
                            )}
                          </pre>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Restore Confirmation Modal */}
        {restoreTarget && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-xs sm:items-center"
            role="alertdialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isBusy) {
                setRestoreTarget(null);
              }
            }}
          >
            <div className="animate-subtle-rise w-full max-w-sm rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 shadow-xl sm:p-6">
              <h3 className="text-base font-semibold text-[var(--text-main)]">
                {restoreTarget.isOriginal
                  ? 'Khôi phục bản gốc'
                  : `Khôi phục ${restoreTarget.hash}`}
              </h3>
              <p className="mt-2 text-sm text-[var(--text-main)]">
                Khôi phục “{restoreTarget.message}”?
              </p>
              <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setRestoreTarget(null)}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-4 text-xs font-semibold text-[var(--text-main)] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleConfirmRestore()}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  Xác nhận
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3">
      {/* Toolbar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <FolderOpen
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Tìm tệp..."
            className="min-h-[40px] w-full rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] pl-9 pr-3 text-sm text-[var(--text-main)]"
          />
        </div>

        <button
          type="button"
          onClick={() => setShowNewInput((v) => !v)}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--text-main)] hover:opacity-85 whitespace-nowrap cursor-pointer"
        >
          <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Tệp mới</span>
        </button>
      </div>

      {showNewInput && (
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] p-3 sm:flex-row">
          <input
            type="text"
            value={newPathInput}
            onChange={(e) => setNewPathInput(e.target.value)}
            placeholder="vd: texts/vi_VN.lang"
            className="min-h-[38px] flex-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-main)]"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleCreateNewDraft}
              className="inline-flex min-h-[38px] items-center rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] cursor-pointer"
            >
              Tạo
            </button>
            <button
              type="button"
              onClick={() => setShowNewInput(false)}
              className="inline-flex min-h-[38px] items-center rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-main)] cursor-pointer"
            >
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* Split Explorer & Editor */}
      <div className="grid gap-3 lg:grid-cols-12">
        <div className="max-h-80 overflow-y-auto rounded-xl border border-[var(--border-line)] divide-y divide-[var(--border-line)] lg:col-span-5 lg:max-h-[420px]">
          {loadingFiles ? (
            <p className="p-4 text-center text-xs text-[var(--text-muted)]">
              Đang tải...
            </p>
          ) : filteredFiles.length === 0 ? (
            <p className="p-4 text-center text-xs text-[var(--text-muted)]">
              Không tìm thấy tệp.
            </p>
          ) : (
            filteredFiles.map((entry) => {
              const active = entry.path === selectedPath;
              return (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => void openEntry(entry)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                      : 'text-[var(--text-main)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {entry.isImage ? (
                      <ImageIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    ) : entry.isText ? (
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-50" />
                    )}
                    <span className="truncate font-mono">{entry.path}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                    {formatBytes(entry.size)}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex min-h-[260px] flex-col rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] p-3 lg:col-span-7">
          {!selectedPath ? (
            <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
              Chọn một tệp để xem hoặc chỉnh sửa
            </div>
          ) : loadingEntry ? (
            <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
              Đang đọc tệp...
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-2.5">
              {/* Active File Header */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="truncate font-mono text-xs font-semibold text-[var(--text-main)]">
                  {selectedPath}
                  {isDirty ? ' *' : ''}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!isNewFile && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setRenameInput(selectedPath);
                          setShowRenameInput((v) => !v);
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-main)] hover:opacity-85 cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        <span>Đổi tên</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            kind: 'delete_file',
                            path: selectedPath,
                            title: 'Xóa tệp',
                            question: `Xóa "${selectedPath}"?`,
                          })
                        }
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>Xóa</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {showRenameInput && (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={renameInput}
                    onChange={(e) => setRenameInput(e.target.value)}
                    className="min-h-[34px] flex-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2.5 font-mono text-xs text-[var(--text-main)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const toSafe = sanitizeArchivePath(renameInput);
                      if (!toSafe || toSafe === selectedPath) {
                        onNotify('Tên tệp không hợp lệ.', 'warning');
                        return;
                      }
                      setPendingAction({
                        kind: 'rename_file',
                        from: selectedPath,
                        to: toSafe,
                        title: 'Đổi tên',
                        question: `"${selectedPath}" → "${toSafe}"?`,
                      });
                    }}
                    className="inline-flex min-h-[34px] items-center rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] cursor-pointer"
                  >
                    Xác nhận
                  </button>
                </div>
              )}

              {selectedEntry?.isImage && imagePreview ? (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] p-4">
                  <img
                    src={imagePreview}
                    alt={selectedPath}
                    className="max-h-72 max-w-full rounded object-contain"
                  />
                </div>
              ) : isNewFile || selectedEntry?.isText ? (
                <>
                  <CodeLineEditor
                    value={editorText}
                    onChange={setEditorText}
                    minHeightClass="min-h-[280px]"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {selectedPath.toLowerCase().endsWith('.json') && (
                        <button
                          type="button"
                          onClick={handleFormatJson}
                          className="inline-flex min-h-[34px] items-center rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-main)] hover:opacity-85 cursor-pointer"
                        >
                          Định dạng JSON
                        </button>
                      )}
                      {isDirty && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isNewFile) {
                              setSelectedPath(null);
                              setIsNewFile(false);
                            } else {
                              setEditorText(originalText);
                            }
                          }}
                          className="inline-flex min-h-[34px] items-center rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-main)] cursor-pointer"
                        >
                          Hủy
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={!isDirty || isBusy}
                      onClick={() =>
                        setPendingAction({
                          kind: 'save_file',
                          path: selectedPath,
                          content: editorText,
                          isNew: isNewFile,
                          title: 'Lưu tệp',
                          question: `Lưu "${selectedPath}"?`,
                        })
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Lưu (-{EDIT_TOKEN_COST} token)</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] p-6 text-xs text-[var(--text-muted)]">
                  Tệp nhị phân · {formatBytes(selectedEntry?.size ?? 0)}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <ConfirmActionModal
        open={pendingAction !== null}
        title={pendingAction?.title ?? ''}
        question={pendingAction?.question ?? ''}
        cost={EDIT_TOKEN_COST}
        currentTokens={credits}
        isBusy={isBusy}
        onCancel={() => {
          if (!isBusy) setPendingAction(null);
        }}
        onConfirm={() => void executePendingAction()}
        onOpenRewardAd={onOpenRewardAd}
      />
    </div>
  );
};
