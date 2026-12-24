/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Settings,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AndroidDeviceInfo,
  HistoryRecord,
  InspectedArchive,
  ScannedPackItem,
} from './types/mcpack';
import {
  createSimulatedAndroidInfo,
  detectDeviceAsync,
  detectDeviceSync,
} from './utils/androidDetect';
import { inspectPackFile } from './utils/mcpackEngine';
import {
  createCommitHash,
  type GitCommit,
} from './utils/archiveEditor';
import {
  appendHistoryRecord,
  clearAllHistory,
  loadHistory,
  removeHistoryRecord,
} from './utils/historyStore';
import {
  applyThemeToDocument,
  loadThemePreferences,
  saveThemePreferences,
  type ThemePreferences,
} from './utils/themeStore';
import {
  AD_REWARD_CREDITS,
  consumeTokens,
  grantAdReward,
  loadCreditsState,
  type CreditsState,
} from './utils/creditsStore';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { AndroidRequirementBanner } from './components/AndroidRequirementBanner';
import { PackInspector } from './components/PackInspector';
import { ScannerView } from './components/ScannerView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { AndroidGuideView } from './components/AndroidGuideView';
import { RewardedAdModal } from './components/RewardedAdModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  MinecraftWorkspaceView,
  type MinecraftWorkspaceState,
} from './components/MinecraftWorkspaceView';

type AppTab = 'home' | 'history' | 'settings' | 'guide';
type HomeMode = 'import' | 'workspace';

interface ToastState {
  message: string;
  tone: 'success' | 'info' | 'warning';
}

const MAX_GIT_COMMITS = 20;

const EMPTY_WORKSPACE: MinecraftWorkspaceState = {
  baseEntries: [],
  archiveFiles: {},
  commits: [],
  activeCommitId: '',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [homeMode, setHomeMode] = useState<HomeMode>('import');
  const [guideReturnTab, setGuideReturnTab] = useState<AppTab>('settings');
  const [workspace, setWorkspace] =
    useState<MinecraftWorkspaceState>(EMPTY_WORKSPACE);
  const [realDevice, setRealDevice] = useState<AndroidDeviceInfo>(() =>
    detectDeviceSync()
  );
  const [previewAndroidVersion, setPreviewAndroidVersion] = useState<
    number | null
  >(null);

  const [themePrefs, setThemePrefs] = useState<ThemePreferences>(() =>
    loadThemePreferences()
  );
  const [creditsState, setCreditsState] = useState<CreditsState>(() =>
    loadCreditsState()
  );
  const [adModalOpen, setAdModalOpen] = useState(false);
  const [adModalReason, setAdModalReason] = useState<string | undefined>(
    undefined
  );

  const [archive, setArchive] = useState<InspectedArchive | null>(null);
  const [packSessionId, setPackSessionId] = useState('');
  const [hasEditedArchive, setHasEditedArchive] = useState(false);
  const [gitCommits, setGitCommits] = useState<GitCommit[]>([]);
  const [activeCommitId, setActiveCommitId] = useState('');
  const [scannedItems, setScannedItems] = useState<ScannedPackItem[]>([]);
  const [history, setHistory] = useState<HistoryRecord[]>(() => loadHistory());
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const isOnline = useOnlineStatus();

  // Apply theme & listen to system color scheme changes
  useEffect(() => {
    applyThemeToDocument(themePrefs);
    saveThemePreferences(themePrefs);

    if (themePrefs.mode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => applyThemeToDocument(themePrefs);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, [themePrefs]);

  useEffect(() => {
    let active = true;
    detectDeviceAsync().then((info) => {
      if (active) setRealDevice(info);
    });
    return () => {
      active = false;
    };
  }, []);

  // Re-verify persisted token ledger when modified from another tab
  useEffect(() => {
    const handleStorage = () => {
      setCreditsState(loadCreditsState());
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const device = useMemo(() => {
    if (import.meta.env.DEV && previewAndroidVersion !== null) {
      return createSimulatedAndroidInfo(previewAndroidVersion);
    }
    return realDevice;
  }, [previewAndroidVersion, realDevice]);

  const notify = useCallback(
    (message: string, tone: 'success' | 'info' | 'warning' = 'info') => {
      setToast({ message, tone });
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 4200);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const openGuide = (from: AppTab) => {
    setGuideReturnTab(from);
    setActiveTab('guide');
  };

  const openRewardAd = useCallback((reason?: string) => {
    setAdModalReason(reason);
    setAdModalOpen(true);
  }, []);

  const handleSpendTokens = useCallback((amount: number, txId: string): boolean => {
    const res = consumeTokens(amount, txId);
    setCreditsState(res.next);
    return res.charged;
  }, []);

  const handleClaimAdReward = useCallback(() => {
    const res = grantAdReward(loadCreditsState());
    setCreditsState(res.next);
    setAdModalOpen(false);
    setAdModalReason(undefined);
    if (res.granted) {
      setHistory((prev) =>
        appendHistoryRecord(prev, {
          name: `Xem quảng cáo (+${AD_REWARD_CREDITS} token)`,
          fileName: '',
          category: 'unknown',
          versionText: '—',
          uuid: '',
          fileSize: 0,
          action: 'ad_watched',
          fixesApplied: 0,
          note: `+${AD_REWARD_CREDITS} token`,
        })
      );
      notify(`+${AD_REWARD_CREDITS} token.`, 'success');
    }
  }, [notify]);

  const clearOpenedArchive = useCallback(() => {
    setArchive(null);
    setPackSessionId('');
    setHasEditedArchive(false);
    setGitCommits([]);
    setActiveCommitId('');
  }, []);

  const appendGitCommit = useCallback((commit: GitCommit) => {
    setGitCommits((prev) => {
      const next = [...prev, commit];
      if (next.length <= MAX_GIT_COMMITS) return next;
      const original = next.find((c) => c.isOriginal);
      const rest = next.filter((c) => !c.isOriginal).slice(-(MAX_GIT_COMMITS - (original ? 1 : 0)));
      return original ? [original, ...rest] : rest;
    });
    setActiveCommitId(commit.id);
  }, []);

  const handleOpenFile = useCallback(
    async (file: File, relativePath = '') => {
      setIsLoadingFile(true);
      try {
        const parsed = await inspectPackFile(file, relativePath);
        const now = Date.now();
        const initialCommit: GitCommit = {
          id: `git-${now}-init`,
          hash: createCommitHash(),
          message: 'Bản gốc',
          timestamp: now,
          file,
          changedPaths: [],
          isOriginal: true,
        };
        setArchive(parsed);
        setPackSessionId(`session-${now}-${Math.random().toString(36).slice(2, 7)}`);
        setHasEditedArchive(false);
        setGitCommits([initialCommit]);
        setActiveCommitId(initialCommit.id);

        const first = parsed.subPacks[0];
        setHistory((prev) =>
          appendHistoryRecord(prev, {
            name: first?.plainName || file.name,
            fileName: file.name,
            category: parsed.primaryCategory,
            versionText: first?.versionText || '—',
            uuid: first?.uuid || '',
            fileSize: file.size,
            action: 'inspected',
            fixesApplied: 0,
          })
        );
      } catch {
        notify('Lỗi đọc tệp.', 'warning');
      } finally {
        setIsLoadingFile(false);
      }
    },
    [notify]
  );

  const handleInspectScannedItem = (item: ScannedPackItem) => {
    void handleOpenFile(item.file, item.relativePath);
  };

  const handleRecordInspectorAction = (
    action: 'shared' | 'downloaded' | 'fixed',
    fixesApplied: number,
    overrideName?: string,
    overrideFileName?: string
  ) => {
    if (!archive) return;
    const first = archive.subPacks[0];
    setHistory((prev) =>
      appendHistoryRecord(prev, {
        name: overrideName || first?.plainName || archive.fileName,
        fileName: overrideFileName || archive.fileName,
        category: archive.primaryCategory,
        versionText: first?.versionText || '—',
        uuid: first?.uuid || '',
        fileSize: archive.fileSize,
        action,
        fixesApplied,
      })
    );
  };

  const handleRecordScannerAction = (
    item: ScannedPackItem,
    action: 'shared' | 'downloaded' | 'scanned'
  ) => {
    setHistory((prev) =>
      appendHistoryRecord(prev, {
        name: item.plainName || item.fileName,
        fileName: item.fileName,
        category: item.category,
        versionText: item.versionText,
        uuid: item.uuid,
        fileSize: item.fileSize,
        action,
        fixesApplied: 0,
      })
    );
  };

  const handleCommitSaved = async (
    commitData: Omit<GitCommit, 'id' | 'hash' | 'timestamp'>
  ) => {
    const parsed = await inspectPackFile(commitData.file, commitData.file.name);
    const commit: GitCommit = {
      ...commitData,
      id: `git-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      hash: createCommitHash(),
      timestamp: Date.now(),
    };
    setArchive(parsed);
    setHasEditedArchive(true);
    appendGitCommit(commit);

    const first = parsed.subPacks[0];
    setHistory((prev) =>
      appendHistoryRecord(prev, {
        name: first?.plainName || commitData.file.name,
        fileName: commitData.file.name,
        category: parsed.primaryCategory,
        versionText: first?.versionText || '—',
        uuid: first?.uuid || '',
        fileSize: commitData.file.size,
        action: 'fixed',
        fixesApplied: Math.max(1, commitData.changedPaths.length),
        note: commitData.message,
      })
    );
  };

  const handleArchiveUpdated = async (nextFile: File, message = 'Chỉnh sửa gói') => {
    const parsed = await inspectPackFile(nextFile, nextFile.name);
    const commit: GitCommit = {
      id: `git-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      hash: createCommitHash(),
      message,
      timestamp: Date.now(),
      file: nextFile,
      changedPaths: [],
      isOriginal: false,
    };
    setArchive(parsed);
    setHasEditedArchive(true);
    appendGitCommit(commit);
  };

  const handleRestoreCommit = async (commit: GitCommit) => {
    const parsed = await inspectPackFile(commit.file, commit.file.name);
    setArchive(parsed);
    setActiveCommitId(commit.id);
    setHasEditedArchive(!commit.isOriginal);
  };

  const isSettingsActive = activeTab === 'settings' || activeTab === 'guide';

  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-main)]">
      {/* Minimalist Top Bar with History & Settings corner icons */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-line)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex h-[54px] max-w-4xl items-center justify-between gap-3 px-4 sm:px-6 md:h-15">
          <button
            type="button"
            onClick={() => {
              setActiveTab('home');
              clearOpenedArchive();
            }}
            className="font-display text-base font-bold tracking-tight text-[var(--text-main)] whitespace-nowrap shrink-0 cursor-pointer md:text-lg"
          >
            MCPack Importer
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton compact />

            <button
              type="button"
              onClick={() => {
                clearOpenedArchive();
                setActiveTab((prev) => (prev === 'history' ? 'home' : 'history'));
              }}
              aria-label="Lịch sử"
              title="Lịch sử"
              aria-pressed={activeTab === 'history' && !archive}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                activeTab === 'history' && !archive
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)]'
              }`}
            >
              <History className="h-5 w-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                clearOpenedArchive();
                setActiveTab((prev) =>
                  prev === 'settings' || prev === 'guide' ? 'home' : 'settings'
                );
              }}
              aria-label="Cài đặt"
              title="Cài đặt"
              aria-pressed={isSettingsActive && !archive}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                isSettingsActive && !archive
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)]'
              }`}
            >
              <Settings className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-4xl px-4 pb-6 pt-4 sm:px-6 md:pt-6">
        <div className="space-y-4">
          {device.isBelowMinimum && (
            <AndroidRequirementBanner
              device={device}
              onOpenGuide={() => openGuide(activeTab)}
              isPreview={import.meta.env.DEV && previewAndroidVersion !== null}
              onClearPreview={() => setPreviewAndroidVersion(null)}
            />
          )}

          {/* Pack Loading / Inspector Overlay from any tab */}
          {isLoadingFile ? (
            <div className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-12 text-center">
              <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[var(--border-line)] border-t-[var(--accent)]" />
              <p className="mt-4 text-sm font-medium text-[var(--text-main)]">
                Đang đọc...
              </p>
            </div>
          ) : archive ? (
            <PackInspector
              key={packSessionId || archive.id}
              archive={archive}
              device={device}
              hasBeenEdited={hasEditedArchive}
              gitCommits={gitCommits}
              activeCommitId={activeCommitId}
              onClose={clearOpenedArchive}
              onArchiveUpdated={handleArchiveUpdated}
              onCommitSaved={handleCommitSaved}
              onRestoreCommit={handleRestoreCommit}
              onRecordAction={handleRecordInspectorAction}
              onNotify={notify}
              credits={creditsState.credits}
              onSpendTokens={handleSpendTokens}
              onOpenRewardAd={openRewardAd}
            />
          ) : (
            <>
              {/* Unified Home Screen (Import + Experimental Dissect/Code Editor) */}
              {activeTab === 'home' && (
                <div className="space-y-4">
                  <div className="flex w-fit max-w-full flex-wrap items-center gap-1 rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-1">
                    <button
                      type="button"
                      onClick={() => setHomeMode('import')}
                      className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        homeMode === 'import'
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      Import gói
                    </button>
                    <button
                      type="button"
                      onClick={() => setHomeMode('workspace')}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        homeMode === 'workspace'
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      <span>Mổ xẻ Minecraft</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          homeMode === 'workspace'
                            ? 'bg-white/20 text-current'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        Thử nghiệm
                      </span>
                    </button>
                  </div>

                  {homeMode === 'import' ? (
                    <ScannerView
                      device={device}
                      scannedItems={scannedItems}
                      onScannedItemsChange={setScannedItems}
                      onInspectItem={handleInspectScannedItem}
                      onNotify={notify}
                      onRecordAction={handleRecordScannerAction}
                      credits={creditsState.credits}
                      adRewardCredits={AD_REWARD_CREDITS}
                      onSpendTokens={handleSpendTokens}
                      onOpenRewardAd={openRewardAd}
                      onOpenFile={(file) => void handleOpenFile(file)}
                    />
                  ) : (
                    <MinecraftWorkspaceView
                      workspace={workspace}
                      onWorkspaceChange={setWorkspace}
                      credits={creditsState.credits}
                      onSpendTokens={handleSpendTokens}
                      onOpenRewardAd={openRewardAd}
                      onNotify={notify}
                      onOpenGuide={() => openGuide('home')}
                    />
                  )}
                </div>
              )}
            </>
          )}

          {/* Tab 3: History */}
          {activeTab === 'history' && (
            <HistoryView
              records={history}
              onRemove={(id) =>
                setHistory((prev) => removeHistoryRecord(prev, id))
              }
              onClearAll={() => {
                setHistory(clearAllHistory());
                notify('Đã xóa lịch sử.', 'info');
              }}
              onNotify={notify}
            />
          )}

          {/* Tab 4: Settings (Theme color, Dark/Light mode, Credits/Ads, Android check) */}
          {activeTab === 'settings' && (
            <SettingsView
              themePrefs={themePrefs}
              onThemeChange={setThemePrefs}
              device={device}
              realDevice={realDevice}
              previewAndroidVersion={previewAndroidVersion}
              onSelectPreviewAndroid={setPreviewAndroidVersion}
              onOpenGuide={() => openGuide('settings')}
            />
          )}

          {/* Secondary View: Android 9+ Guide */}
          {activeTab === 'guide' && (
            <AndroidGuideView
              device={device}
              onBack={() => setActiveTab(guideReturnTab)}
              onNotify={notify}
            />
          )}
        </div>
      </main>

      {/* Offline Indicator */}
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-5 left-4 right-4 z-40 flex items-center justify-center gap-2 rounded-xl bg-amber-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg md:left-5 md:right-auto"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Ngoại tuyến</span>
        </div>
      )}

      {/* Ephemeral Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-4 right-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border border-[var(--border-line)] bg-[var(--text-main)] px-4 py-3 text-xs text-[var(--bg-canvas)] shadow-lg md:bottom-6 md:left-auto md:right-6"
        >
          <div className="flex items-center gap-2">
            {toast.tone === 'warning' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            )}
            <span className="leading-snug">{toast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="flex min-h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-lg opacity-75 hover:opacity-100 cursor-pointer"
            aria-label="Đóng thông báo"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Rewarded Ad Modal (+3 import credits) */}
      <RewardedAdModal
        open={adModalOpen}
        currentCredits={creditsState.credits}
        reasonMessage={adModalReason}
        onClose={() => {
          setAdModalOpen(false);
          setAdModalReason(undefined);
        }}
        onClaimReward={handleClaimAdReward}
      />
    </div>
  );
}
