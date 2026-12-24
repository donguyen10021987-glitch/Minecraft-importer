import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  FolderCheck,
  FolderLock,
  RotateCcw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { AndroidDeviceInfo } from '../types/mcpack';
import {
  ACCENT_PRESETS,
  DEFAULT_THEME,
  type ThemeMode,
  type ThemePreferences,
} from '../utils/themeStore';
import {
  checkAndroidStoragePermission,
  clearGrantedDirectoryHandle,
  requestAndroidStoragePermission,
  type StoragePermissionReport,
} from '../utils/androidStoragePermissions';

interface SettingsViewProps {
  themePrefs: ThemePreferences;
  onThemeChange: (next: ThemePreferences) => void;
  device: AndroidDeviceInfo;
  realDevice: AndroidDeviceInfo;
  previewAndroidVersion: number | null;
  onSelectPreviewAndroid: (major: number | null) => void;
  onOpenGuide: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  themePrefs,
  onThemeChange,
  device,
  realDevice,
  previewAndroidVersion,
  onSelectPreviewAndroid,
  onOpenGuide,
}) => {
  const isCustomHex = !ACCENT_PRESETS.some(
    (p) => p.hex.toLowerCase() === themePrefs.accentHex.toLowerCase()
  );

  const [permReport, setPermReport] = useState<StoragePermissionReport | null>(null);
  const [checkingPerm, setCheckingPerm] = useState(false);

  useEffect(() => {
    let active = true;
    void checkAndroidStoragePermission(device).then((report) => {
      if (active) setPermReport(report);
    });
    return () => {
      active = false;
    };
  }, [device]);

  const handleCheckPermission = async () => {
    setCheckingPerm(true);
    try {
      const report = await checkAndroidStoragePermission(device);
      setPermReport(report);
    } finally {
      setCheckingPerm(false);
    }
  };

  const handleRequestPermission = async () => {
    setCheckingPerm(true);
    try {
      const report = await requestAndroidStoragePermission(device);
      setPermReport(report);
    } finally {
      setCheckingPerm(false);
    }
  };

  const handleRevokePermission = async () => {
    clearGrantedDirectoryHandle();
    await handleCheckPermission();
  };

  const setMode = (mode: ThemeMode) => {
    onThemeChange({ ...themePrefs, mode });
  };

  const setAccent = (accentHex: string) => {
    onThemeChange({ ...themePrefs, accentHex });
  };

  return (
    <div className="animate-subtle-rise space-y-5">
      <h2 className="text-2xl font-bold tracking-tight text-[var(--text-main)]">
        Cài đặt
      </h2>

      {/* Appearance & Theme Color */}
      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-[var(--text-main)]">
            Giao diện
          </h3>
          {(themePrefs.mode !== DEFAULT_THEME.mode ||
            themePrefs.accentHex.toLowerCase() !==
              DEFAULT_THEME.accentHex.toLowerCase()) && (
            <button
              type="button"
              onClick={() => onThemeChange(DEFAULT_THEME)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] hover:opacity-85 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Đặt lại</span>
            </button>
          )}
        </div>

        {/* Light / Dark / System segmented selector */}
        <div className="mt-5 space-y-2">
          <p className="text-xs font-medium text-[var(--text-muted)]">
            Chế độ nền
          </p>
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
            {(
              [
                { id: 'light', label: 'Sáng' },
                { id: 'dark', label: 'Tối' },
                { id: 'system', label: 'Theo hệ thống' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  themePrefs.mode === opt.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-main)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Accent Color Swatches + Custom Color Picker */}
        <div className="mt-6 space-y-3 border-t border-[var(--border-line)] pt-5">
          <p className="text-xs font-medium text-[var(--text-muted)]">
            Màu chủ đạo
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            {ACCENT_PRESETS.map((preset) => {
              const isSelected =
                themePrefs.accentHex.toLowerCase() === preset.hex.toLowerCase();
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setAccent(preset.hex)}
                  aria-label={`Chọn màu ${preset.label}`}
                  title={preset.label}
                  className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-xs font-medium transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-main)]'
                      : 'border-[var(--border-line)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
                  }`}
                >
                  <span
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-black/10"
                    style={{ backgroundColor: preset.hex }}
                  >
                    {isSelected && (
                      <Check
                        className="h-3 w-3 text-white"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <span className="whitespace-nowrap">{preset.label}</span>
                </button>
              );
            })}

            <label
              className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-xs font-medium transition-colors cursor-pointer ${
                isCustomHex
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-main)]'
                  : 'border-[var(--border-line)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              <input
                type="color"
                value={themePrefs.accentHex}
                onChange={(e) => setAccent(e.target.value)}
                aria-label="Chọn màu tùy chỉnh"
                className="h-5 w-5 shrink-0 cursor-pointer overflow-hidden rounded border-0 bg-transparent p-0"
              />
              <span className="whitespace-nowrap">Tùy chỉnh</span>
            </label>
          </div>
        </div>
      </section>

      {/* Device Check */}
      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                device.isBelowMinimum
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-main)]'
              }`}
            >
              {device.isBelowMinimum ? (
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Smartphone className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-[var(--text-main)]">
                Hệ thống
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                <span className="font-mono text-[var(--text-main)]">
                  {realDevice.androidVersionLabel}
                </span>
                {realDevice.apiLevel ? ` (API ${realDevice.apiLevel})` : ''} ·{' '}
                {realDevice.browserName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-4 text-xs font-semibold text-[var(--text-main)] hover:opacity-85 whitespace-nowrap cursor-pointer"
          >
            <span>Hướng dẫn</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {import.meta.env.DEV && (
          <div className="mt-4 flex flex-col gap-2 border-t border-[var(--border-line)] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <label
              htmlFor="settings-android-preview"
              className="text-xs text-[var(--text-muted)]"
            >
              Kiểm thử thông báo theo phiên bản Android
            </label>
            <select
              id="settings-android-preview"
              value={
                previewAndroidVersion === null
                  ? 'real'
                  : String(previewAndroidVersion)
              }
              onChange={(e) => {
                const v = e.target.value;
                onSelectPreviewAndroid(v === 'real' ? null : parseInt(v, 10));
              }}
              className="min-h-[40px] rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)]"
            >
              <option value="real">Dùng thiết bị thực tế</option>
              <option value="8">Mô phỏng Android 8.1 (cảnh báo &lt; 9)</option>
              <option value="9">Mô phỏng Android 9 (Pie · API 28)</option>
              <option value="13">Mô phỏng Android 13 (Scoped Storage)</option>
            </select>
          </div>
        )}
      </section>

      {/* Android 9+ Storage Permission Check & Grant */}
      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                permReport?.state === 'granted'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : permReport?.state === 'denied' ||
                      permReport?.state === 'unsupported_os'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-main)]'
              }`}
            >
              {permReport?.state === 'granted' ? (
                <FolderCheck className="h-5 w-5" aria-hidden="true" />
              ) : permReport?.state === 'unsupported_os' ||
                permReport?.state === 'denied' ? (
                <FolderLock className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <h3 className="text-base font-semibold text-[var(--text-main)]">
                Quyền lưu trữ
              </h3>
              <p className="text-xs font-medium text-[var(--text-main)]">
                {permReport ? permReport.label : '...'}
              </p>
              {permReport && (
                <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                  {permReport.targetRoot}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <button
              type="button"
              disabled={checkingPerm}
              onClick={() => void handleCheckPermission()}
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--text-main)] hover:opacity-85 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              Kiểm tra
            </button>

            {permReport?.state !== 'unsupported_os' &&
              permReport?.mode !== 'web_fallback' && (
                <button
                  type="button"
                  disabled={checkingPerm}
                  onClick={() => void handleRequestPermission()}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {permReport?.state === 'granted' ? 'Đổi' : 'Cấp quyền'}
                </button>
              )}

            {permReport?.source === 'browser_fsa' &&
              permReport.state === 'granted' && (
                <button
                  type="button"
                  disabled={checkingPerm}
                  onClick={() => void handleRevokePermission()}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-main)] whitespace-nowrap cursor-pointer"
                >
                  Gỡ
                </button>
              )}
          </div>
        </div>
      </section>
    </div>
  );
};
