import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  GitBranch,
  History,
  Image as ImageIcon,
  Package,
  Pencil,
  RotateCcw,
  Save,
  ScanSearch,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import {
  buildFolderTree,
  createOriginalWorkspaceCommit,
  exportEditedArchive,
  exportWorkspaceChangesZip,
  materializeEntries,
  readWorkspaceImagePreview,
  readWorkspaceTextFile,
  type WorkspaceCommit,
  type WorkspaceFileEntry,
  type WorkspaceFolderNode,
  type WorkspaceScanProgress,
} from '../utils/mcWorkspace';
import {
  getNativeMinecraftBridge,
  hasNativeMinecraftAccess,
} from '../utils/androidMinecraftBridge';
import { computeSimpleDiff, sanitizeArchivePath } from '../utils/archiveEditor';
import { downloadFile } from '../utils/mcpackEngine';
import { formatBytes, formatDateTimeVi } from '../utils/mcText';
import {
  AD_REWARD_CREDITS,
  createTransactionId,
  EDIT_TOKEN_COST,
} from '../utils/creditsStore';
import { ConfirmActionModal } from './ConfirmActionModal';
import { CodeLineEditor } from './CodeLineEditor';

export interface MinecraftWorkspaceState {
  baseEntries: WorkspaceFileEntry[];
  archiveFiles: Record<string, File>;
  commits: WorkspaceCommit[];
  activeCommitId: string;
}

interface MinecraftWorkspaceViewProps {
  workspace: MinecraftWorkspaceState;
  onWorkspaceChange: (next: MinecraftWorkspaceState) => void;
  credits: number;
  onSpendTokens: (amount: number, txId: string) => boolean;
  onOpenRewardAd: (reason?: string) => void;
  onNotify: (message: string, tone?: 'success' | 'info' | 'warning') => void;
  onOpenGuide: () => void;
}

type PendingWorkspaceAction =
  | {
      kind: 'save_file';
      path: string;
      content: string;
      originalContent: string;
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

export const MinecraftWorkspaceView: React.FC<MinecraftWorkspaceViewProps> = ({
  workspace,
  onWorkspaceChange,
  credits,
  onSpendTokens,
  onOpenRewardAd,
  onNotify,
  onOpenGuide,
}) => {
  const [viewMode, setViewMode] = useState<'tree' | 'git'>('tree');
  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<WorkspaceScanProgress | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    () => new Set()
  );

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

  const [pendingAction, setPendingAction] =
    useState<PendingWorkspaceAction | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<WorkspaceCommit | null>(
    null
  );

  const [nativeMissingNotice, setNativeMissingNotice] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const nativeAvailable = hasNativeMinecraftAccess();

  const activeCommit = useMemo(
    () =>
      workspace.commits.find((c) => c.id === workspace.activeCommitId) ??
      workspace.commits[workspace.commits.length - 1] ??
      null,
    [workspace.commits, workspace.activeCommitId]
  );

  const visibleEntries = useMemo(
    () => materializeEntries(workspace.baseEntries, activeCommit),
    [workspace.baseEntries, activeCommit]
  );

  const modifiedSet = useMemo(() => {
    const s = new Set<string>();
    if (!activeCommit) return s;
    Object.keys(activeCommit.textOverrides).forEach((p) => s.add(p));
    activeCommit.createdPaths.forEach((p) => s.add(p));
    Object.keys(activeCommit.renameMap).forEach((p) => s.add(p));
    return s;
  }, [activeCommit]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return visibleEntries;
    return visibleEntries.filter((e) => e.path.toLowerCase().includes(q));
  }, [visibleEntries, searchQuery]);

  const folderTree = useMemo(
    () => buildFolderTree(filteredEntries),
    [filteredEntries]
  );

  const selectedEntry = useMemo(
    () => visibleEntries.find((e) => e.path === selectedPath) ?? null,
    [visibleEntries, selectedPath]
  );

  const isDirty = isNewFile || editorText !== originalText;
  const hasAnyChanges =
    !!activeCommit &&
    !activeCommit.isOriginal &&
    (modifiedSet.size > 0 || activeCommit.deletedPaths.length > 0);

  const handleDirectScan = async () => {
    const bridge = getNativeMinecraftBridge();
    if (!bridge) {
      setNativeMissingNotice(true);
      onNotify('Cần APK Android.', 'warning');
      return;
    }

    setNativeMissingNotice(false);
    setIsScanning(true);
    setProgress({
      scannedFiles: 0,
      archivesUnpacked: 0,
      currentPath: 'com.mojang.minecraftpe',
    });

    try {
      const pkg = await bridge.detectMinecraftPackage();
      if (!pkg.installed) {
        onNotify('Không tìm thấy ứng dụng Minecraft trên máy.', 'warning');
        return;
      }

      const scanRes = await bridge.scanMinecraftApp(pkg.packageName);
      const entries: WorkspaceFileEntry[] = scanRes.files
        .map((f) => {
          const safe = sanitizeArchivePath(f.path);
          if (!safe) return null;
          const idx = safe.lastIndexOf('/');
          const folderPath = idx < 0 ? '' : safe.slice(0, idx);
          const name = idx < 0 ? safe : safe.slice(idx + 1);
          const item: WorkspaceFileEntry = {
            path: safe,
            name,
            folderPath,
            size: Math.max(0, f.size || 0),
            lastModified: f.lastModified || Date.now(),
            isText: f.isText,
            isImage: f.isImage,
            source: 'native',
            nativeRoot: f.root,
          };
          return item;
        })
        .filter((item): item is WorkspaceFileEntry => item !== null)
        .sort((a, b) => a.path.localeCompare(b.path, 'vi'));

      const originalCommit = createOriginalWorkspaceCommit();
      const topFolders = new Set<string>();
      for (const entry of entries) {
        const firstSlash = entry.path.indexOf('/');
        if (firstSlash > 0) {
          topFolders.add(entry.path.slice(0, firstSlash));
        }
      }

      onWorkspaceChange({
        baseEntries: entries,
        archiveFiles: {},
        commits: [originalCommit],
        activeCommitId: originalCommit.id,
      });

      setExpandedFolders(topFolders);
      setSelectedPath(null);
      setEditorText('');
      setOriginalText('');
      setImagePreview(null);
      setIsNewFile(false);
      setViewMode('tree');

      onNotify(
        `Đã quét trực tiếp ${entries.length} tệp từ ${scanRes.packageName}.`,
        entries.length > 0 ? 'success' : 'info'
      );
    } catch {
      onNotify('Lỗi đọc Minecraft.', 'warning');
    } finally {
      setIsScanning(false);
    }
  };

  const toggleFolder = (path: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const openEntry = async (entry: WorkspaceFileEntry) => {
    setSelectedPath(entry.path);
    setIsNewFile(false);
    setShowRenameInput(false);
    setImagePreview(null);
    setEditorText('');
    setOriginalText('');

    if (entry.isText) {
      setLoadingEntry(true);
      try {
        const text = await readWorkspaceTextFile(
          entry,
          workspace.archiveFiles,
          activeCommit
        );
        setEditorText(text);
        setOriginalText(text);
      } catch (err) {
        onNotify(
          err instanceof Error && err.message === 'FILE_TOO_LARGE'
            ? 'Tệp vượt quá 2 MB.'
            : 'Lỗi đọc tệp.',
          'warning'
        );
      } finally {
        setLoadingEntry(false);
      }
    } else if (entry.isImage) {
      setLoadingEntry(true);
      try {
        const url = await readWorkspaceImagePreview(
          entry,
          workspace.archiveFiles
        );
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
    setEditorText(safe.toLowerCase().endsWith('.json') ? '{\n  \n}\n' : '');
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

  const appendCommit = (nextCommit: WorkspaceCommit) => {
    const MAX_COMMITS = 25;
    let nextList = [...workspace.commits, nextCommit];
    if (nextList.length > MAX_COMMITS) {
      const orig = nextList.find((c) => c.isOriginal);
      const rest = nextList
        .filter((c) => !c.isOriginal)
        .slice(-(MAX_COMMITS - (orig ? 1 : 0)));
      nextList = orig ? [orig, ...rest] : rest;
    }
    onWorkspaceChange({
      ...workspace,
      commits: nextList,
      activeCommitId: nextCommit.id,
    });
  };

  const makeHash = () => {
    const chars = '0123456789abcdef';
    let h = '';
    for (let i = 0; i < 7; i++) {
      h += chars[Math.floor(Math.random() * chars.length)];
    }
    return h;
  };

  const executePendingAction = async () => {
    if (!pendingAction || !activeCommit || isBusy) return;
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
      const nextOverrides = { ...activeCommit.textOverrides };
      const nextDeleted = new Set(activeCommit.deletedPaths);
      const nextCreated = new Set(activeCommit.createdPaths);
      const nextRenames = { ...activeCommit.renameMap };

      let message = '';
      let changedPaths: string[] = [];
      let diffs: { path: string; before: string; after: string }[] = [];

      const bridge = getNativeMinecraftBridge();
      if (action.kind === 'save_file') {
        if (bridge) {
          const ok = await bridge.writeFileText(action.path, action.content);
          if (!ok) throw new Error('Native write failed');
        }
        nextOverrides[action.path] = action.content;
        nextDeleted.delete(action.path);
        const existsInBase = workspace.baseEntries.some(
          (e) => e.path === action.path
        );
        if (action.isNew && !existsInBase && !nextRenames[action.path]) {
          nextCreated.add(action.path);
        }
        message = action.isNew ? `Thêm ${action.path}` : `Sửa ${action.path}`;
        changedPaths = [action.path];
        diffs = [
          {
            path: action.path,
            before: action.originalContent,
            after: action.content,
          },
        ];
      } else if (action.kind === 'delete_file') {
        if (bridge?.deleteFile) {
          const ok = await bridge.deleteFile(action.path);
          if (!ok) throw new Error('Native delete failed');
        }
        nextDeleted.add(action.path);
        delete nextOverrides[action.path];
        nextCreated.delete(action.path);
        message = `Xóa ${action.path}`;
        changedPaths = [action.path];
      } else if (action.kind === 'rename_file') {
        if (bridge?.renameFile) {
          const ok = await bridge.renameFile(action.from, action.to);
          if (!ok) throw new Error('Native rename failed');
        }
        const origSource = nextRenames[action.from] ?? action.from;
        nextRenames[action.to] = origSource;
        delete nextRenames[action.from];
        if (
          Object.prototype.hasOwnProperty.call(nextOverrides, action.from)
        ) {
          nextOverrides[action.to] = nextOverrides[action.from];
          delete nextOverrides[action.from];
        }
        if (nextCreated.has(action.from)) {
          nextCreated.delete(action.from);
          nextCreated.add(action.to);
        }
        nextDeleted.delete(action.to);
        message = `Đổi tên ${action.from} → ${action.to}`;
        changedPaths = [`${action.from} → ${action.to}`];
      }

      const nextCommit: WorkspaceCommit = {
        id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        hash: makeHash(),
        message,
        timestamp: Date.now(),
        isOriginal: false,
        changedPaths,
        diffs,
        textOverrides: nextOverrides,
        deletedPaths: Array.from(nextDeleted),
        createdPaths: Array.from(nextCreated),
        renameMap: nextRenames,
      };

      const charged = onSpendTokens(EDIT_TOKEN_COST, txId);
      if (!charged) {
        onNotify('Không đủ token để hoàn tất giao dịch.', 'warning');
        setPendingAction(null);
        return;
      }

      appendCommit(nextCommit);

      if (action.kind === 'save_file') {
        setOriginalText(action.content);
        setIsNewFile(false);
        const slashIdx = action.path.lastIndexOf('/');
        if (slashIdx > 0) {
          const parent = action.path.slice(0, slashIdx);
          setExpandedFolders((prev) => {
            const next = new Set(prev);
            const parts = parent.split('/');
            let acc = '';
            for (const p of parts) {
              acc = acc ? `${acc}/${p}` : p;
              next.add(acc);
            }
            return next;
          });
        }
      } else if (action.kind === 'delete_file') {
        setSelectedPath(null);
        setEditorText('');
        setOriginalText('');
      } else if (action.kind === 'rename_file') {
        setSelectedPath(action.to);
        setShowRenameInput(false);
      }

      setPendingAction(null);
      onNotify(`Đã lưu (-${EDIT_TOKEN_COST} token).`, 'success');
    } catch {
      onNotify('Lỗi lưu tệp.', 'warning');
      setPendingAction(null);
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    const bridge = getNativeMinecraftBridge();
    if (bridge && activeCommit) {
      setIsBusy(true);
      try {
        // Compute earliest known original content for modified paths
        const earliestOriginal = new Map<string, string>();
        for (const c of workspace.commits) {
          if (!c.diffs) continue;
          for (const d of c.diffs) {
            if (!earliestOriginal.has(d.path)) {
              earliestOriginal.set(d.path, d.before);
            }
          }
        }

        // Write overridden files in target commit
        for (const [path, content] of Object.entries(restoreTarget.textOverrides)) {
          await bridge.writeFileText(path, content);
        }

        // Revert files that were modified in current HEAD but untouched in target commit
        for (const path of Object.keys(activeCommit.textOverrides)) {
          if (
            Object.prototype.hasOwnProperty.call(
              restoreTarget.textOverrides,
              path
            )
          ) {
            continue;
          }
          if (
            activeCommit.createdPaths.includes(path) &&
            !restoreTarget.createdPaths.includes(path)
          ) {
            if (bridge.deleteFile) {
              await bridge.deleteFile(path);
            }
          } else {
            const orig = earliestOriginal.get(path);
            if (orig !== undefined) {
              await bridge.writeFileText(path, orig);
            }
          }
        }
      } catch {
        onNotify('Lỗi khôi phục.', 'warning');
        setIsBusy(false);
        return;
      } finally {
        setIsBusy(false);
      }
    }

    onWorkspaceChange({
      ...workspace,
      activeCommitId: restoreTarget.id,
    });
    setSelectedPath(null);
    setEditorText('');
    setOriginalText('');
    setIsNewFile(false);
    setRestoreTarget(null);
    onNotify(
      restoreTarget.isOriginal
        ? 'Đã khôi phục bản gốc.'
        : `Đã khôi phục ${restoreTarget.hash}.`,
      'success'
    );
  };

  const handleDownloadCurrentFile = () => {
    if (!selectedPath) return;
    const content = editorText;
    const fileName = selectedPath.split('/').pop() || 'file.txt';
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    if (downloadFile(blob, fileName)) {
      onNotify(`Đã tải "${fileName}".`, 'success');
    }
  };

  const handleDownloadEditedArchive = async () => {
    if (!selectedEntry?.archivePath || !activeCommit) return;
    setIsBusy(true);
    try {
      const rebuilt = await exportEditedArchive(
        selectedEntry.archivePath,
        workspace.archiveFiles,
        activeCommit
      );
      if (rebuilt && downloadFile(rebuilt, rebuilt.name)) {
        onNotify(`Đã tải "${rebuilt.name}".`, 'success');
      } else {
        onNotify('Lỗi xuất gói.', 'warning');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportAllChanges = async () => {
    if (!activeCommit) return;
    setIsBusy(true);
    try {
      const blob = await exportWorkspaceChangesZip(
        visibleEntries,
        workspace.archiveFiles,
        activeCommit
      );
      if (downloadFile(blob, 'minecraft-edited-files.zip')) {
        onNotify('Đã tải bản đã chỉnh sửa.', 'success');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const renderFolderNode = (node: WorkspaceFolderNode, depth: number) => {
    const isSearching = searchQuery.trim().length > 0;
    const isOpen =
      depth === 0 || isSearching || expandedFolders.has(node.path);

    return (
      <div key={node.path || 'root'}>
        {depth > 0 && (
          <button
            type="button"
            onClick={() => toggleFolder(node.path)}
            style={{ paddingLeft: `${(depth - 1) * 14 + 10}px` }}
            className="flex w-full items-center justify-between gap-2 py-2 pr-3 text-left text-xs font-medium text-[var(--text-main)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {isOpen ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              )}
              {isOpen ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              )}
              <span className="truncate font-mono">{node.name}</span>
            </span>
            <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
              {node.totalFileCount}
            </span>
          </button>
        )}

        {isOpen && (
          <>
            {node.folders.map((sub) => renderFolderNode(sub, depth + 1))}
            {node.files.map((entry) => {
              const active = entry.path === selectedPath;
              const modified = modifiedSet.has(entry.path);
              return (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => void openEntry(entry)}
                  style={{ paddingLeft: `${depth * 14 + 12}px` }}
                  className={`flex w-full items-center justify-between gap-2 py-2 pr-3 text-left text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                      : 'text-[var(--text-main)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {entry.isImage ? (
                      <ImageIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    ) : entry.source === 'disk' &&
                      /\.(mcpack|mcaddon|mcworld|mctemplate|zip)$/i.test(
                        entry.name
                      ) ? (
                      <Package className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    ) : entry.isText ? (
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    ) : (
                      <Folder className="h-3.5 w-3.5 shrink-0 opacity-40" />
                    )}
                    <span className="truncate font-mono">{entry.name}</span>
                    {modified && (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                    {formatBytes(entry.size)}
                  </span>
                </button>
              );
            })}
          </>
        )}
      </div>
    );
  };

  const originalCommit = workspace.commits.find((c) => c.isOriginal) ?? null;
  const isAtOriginal = workspace.activeCommitId === originalCommit?.id;
  const hasWorkspaceFiles = workspace.baseEntries.length > 0;

  return (
    <div className="animate-subtle-rise space-y-4">
      {/* Direct Scanner Header Card */}
      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold tracking-tight text-[var(--text-main)]">
              Mổ xẻ Minecraft
            </h2>
            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
              Tính năng thử nghiệm
            </span>
          </div>

          {hasWorkspaceFiles && (
            <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
              <button
                type="button"
                onClick={() => setViewMode('tree')}
                className={`min-h-[32px] rounded-lg px-3 text-xs font-medium cursor-pointer ${
                  viewMode === 'tree'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-main)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                Tệp ({visibleEntries.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('git')}
                className={`min-h-[32px] inline-flex items-center gap-1 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                  viewMode === 'git'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-main)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Git ({workspace.commits.length})</span>
              </button>
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {isScanning ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-red-700 px-5 text-sm font-semibold text-white hover:bg-red-800 cursor-pointer sm:flex-initial"
            >
              <Square className="h-4 w-4 fill-current" aria-hidden="true" />
              <span>Dừng quét</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleDirectScan()}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] whitespace-nowrap cursor-pointer sm:flex-initial"
            >
              <ScanSearch className="h-4 w-4" aria-hidden="true" />
              <span>Quét trực tiếp</span>
            </button>
          )}

          {hasAnyChanges && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleExportAllChanges()}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] whitespace-nowrap cursor-pointer sm:flex-initial"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Tải về bản đã chỉnh sửa</span>
            </button>
          )}
        </div>

        {(nativeMissingNotice || (!nativeAvailable && !hasWorkspaceFiles)) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-line)] pt-3 text-xs text-[var(--text-muted)]">
            <span>Cần APK Android</span>
            <button
              type="button"
              onClick={onOpenGuide}
              className="font-semibold text-[var(--accent)] hover:underline cursor-pointer"
            >
              Hướng dẫn Android
            </button>
          </div>
        )}

        {isScanning && progress && (
          <div className="mt-3 border-t border-[var(--border-line)] pt-3">
            <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <span className="truncate font-mono">{progress.currentPath}</span>
              <span className="shrink-0 font-mono tabular-nums">
                {progress.scannedFiles} tệp
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Workspace Body */}
      {hasWorkspaceFiles && viewMode === 'git' && (
        <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-main)]">
              <GitBranch className="h-4 w-4 text-[var(--text-muted)]" />
              <span>Git · {workspace.commits.length} phiên bản</span>
            </div>

            {originalCommit && !isAtOriginal && (
              <button
                type="button"
                onClick={() => setRestoreTarget(originalCommit)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Khôi phục bản gốc</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-[var(--border-line)] rounded-xl border border-[var(--border-line)]">
            {[...workspace.commits].reverse().map((commit) => {
              const isHead = commit.id === workspace.activeCommitId;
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
                        {formatDateTimeVi(commit.timestamp)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 sm:shrink-0">
                      {commit.diffs && commit.diffs.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDiffId(isExpanded ? null : commit.id)
                          }
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] cursor-pointer"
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
                        return (
                          <div
                            key={d.path}
                            className="overflow-hidden rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)]"
                          >
                            <div className="border-b border-[var(--border-line)] px-3 py-1.5 font-mono text-[11px] font-medium text-[var(--text-main)]">
                              {d.path}
                            </div>
                            <pre className="max-h-56 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed">
                              {lines.map((line, i) => (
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
                              ))}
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
        </section>
      )}

      {hasWorkspaceFiles && viewMode === 'tree' && (
        <section className="grid gap-3 lg:grid-cols-12">
          {/* Exact Folder Tree Panel */}
          <div className="flex flex-col rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-3 lg:col-span-5">
            <div className="mb-2.5 flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm tệp..."
                  className="min-h-[38px] w-full rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] pl-8 pr-2.5 text-xs text-[var(--text-main)]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const base = selectedEntry?.folderPath
                    ? `${selectedEntry.folderPath}/`
                    : '';
                  setNewPathInput(base);
                  setShowNewInput((v) => !v);
                }}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-[var(--text-main)] cursor-pointer"
              >
                <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tệp mới</span>
              </button>
            </div>

            {showNewInput && (
              <div className="mb-2.5 flex flex-col gap-1.5 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] p-2.5">
                <input
                  type="text"
                  value={newPathInput}
                  onChange={(e) => setNewPathInput(e.target.value)}
                  placeholder="folder/file.json"
                  className="min-h-[34px] rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2.5 font-mono text-xs text-[var(--text-main)]"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowNewInput(false)}
                    className="h-8 rounded-lg border border-[var(--border-line)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-main)] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateNewDraft}
                    className="h-8 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] cursor-pointer"
                  >
                    Tạo
                  </button>
                </div>
              </div>
            )}

            <div className="max-h-80 overflow-y-auto rounded-xl border border-[var(--border-line)] divide-y divide-[var(--border-line)]/50 lg:max-h-[540px]">
              {filteredEntries.length === 0 ? (
                <p className="p-4 text-center text-xs text-[var(--text-muted)]">
                  Không tìm thấy tệp.
                </p>
              ) : (
                renderFolderNode(folderTree, 0)
              )}
            </div>
          </div>

          {/* Code Editor / Preview Panel */}
          <div className="flex min-h-[360px] flex-col gap-2.5 rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-3.5 lg:col-span-7">
            {!selectedPath ? (
              <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
                Chọn một tệp
              </div>
            ) : loadingEntry ? (
              <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
                Đang đọc tệp...
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-mono text-xs font-semibold text-[var(--text-main)]">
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
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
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
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-medium text-red-600 dark:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          <span>Xóa</span>
                        </button>
                      </>
                    )}
                    {(isNewFile || selectedEntry?.isText) && (
                      <button
                        type="button"
                        onClick={handleDownloadCurrentFile}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        <span>Tải tệp</span>
                      </button>
                    )}
                    {selectedEntry?.archivePath && hasAnyChanges && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDownloadEditedArchive()}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
                      >
                        <Package className="h-3 w-3" aria-hidden="true" />
                        <span>Xuất gói</span>
                      </button>
                    )}
                  </div>
                </div>

                {showRenameInput && (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={renameInput}
                      onChange={(e) => setRenameInput(e.target.value)}
                      className="min-h-[34px] flex-1 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-2.5 font-mono text-xs text-[var(--text-main)]"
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
                      className="inline-flex min-h-[34px] items-center justify-center rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] cursor-pointer"
                    >
                      Xác nhận
                    </button>
                  </div>
                )}

                {selectedEntry?.isImage && imagePreview ? (
                  <div className="flex flex-1 items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] p-4">
                    <img
                      src={imagePreview}
                      alt={selectedPath}
                      className="max-h-96 max-w-full rounded object-contain"
                    />
                  </div>
                ) : isNewFile || selectedEntry?.isText ? (
                  <>
                    <CodeLineEditor
                      value={editorText}
                      onChange={setEditorText}
                      minHeightClass="min-h-[340px]"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {selectedPath.toLowerCase().endsWith('.json') && (
                          <button
                            type="button"
                            onClick={handleFormatJson}
                            className="inline-flex min-h-[34px] items-center rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] cursor-pointer"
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
                            className="inline-flex min-h-[34px] items-center rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] cursor-pointer"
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
                            originalContent: originalText,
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
                  <div className="flex flex-1 items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] p-6 text-xs text-[var(--text-muted)]">
                    Tệp nhị phân · {formatBytes(selectedEntry?.size ?? 0)}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {/* Confirm Save/Rename/Delete */}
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

      {/* Restore Confirmation Modal */}
      {restoreTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-xs sm:items-center"
          role="alertdialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRestoreTarget(null);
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
                onClick={() => setRestoreTarget(null)}
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-4 text-xs font-semibold text-[var(--text-main)] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleConfirmRestore()}
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-60"
              >
                Xác nhận
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
