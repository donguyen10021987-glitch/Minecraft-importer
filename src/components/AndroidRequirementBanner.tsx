import React from 'react';
import { AlertTriangle, ArrowRight, RefreshCw } from 'lucide-react';
import type { AndroidDeviceInfo } from '../types/mcpack';

interface AndroidRequirementBannerProps {
  device: AndroidDeviceInfo;
  onOpenGuide: () => void;
  isPreview?: boolean;
  onClearPreview?: () => void;
}

export const AndroidRequirementBanner: React.FC<
  AndroidRequirementBannerProps
> = ({ device, onOpenGuide, isPreview = false, onClearPreview }) => {
  if (!device.isBelowMinimum) return null;

  return (
    <section
      role="alert"
      className="animate-subtle-rise rounded-2xl border border-amber-300 bg-amber-50 p-5 dark:border-amber-700/60 dark:bg-amber-950/40"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <h2 className="text-sm font-semibold text-amber-950 dark:text-amber-100">
              Cần Android 9+
            </h2>
            <p className="text-xs font-mono text-amber-900 dark:text-amber-300 tabular-nums">
              {device.androidVersionLabel}
              {device.apiLevel ? ` (API ${device.apiLevel})` : ''}
              {isPreview ? ' · Mô phỏng' : ''}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pl-3">
          {isPreview && onClearPreview && (
            <button
              type="button"
              onClick={onClearPreview}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Thiết bị thật</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-900 px-3.5 text-xs font-semibold text-white hover:bg-amber-950 dark:bg-amber-500 dark:text-amber-950 dark:hover:bg-amber-400 cursor-pointer whitespace-nowrap"
          >
            <span>Hướng dẫn</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
};
