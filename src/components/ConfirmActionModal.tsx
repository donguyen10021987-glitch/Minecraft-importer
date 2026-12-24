import React, { useEffect, useRef } from 'react';
import { AlertTriangle, Play, X } from 'lucide-react';
import { AD_REWARD_CREDITS } from '../utils/creditsStore';

interface ConfirmActionModalProps {
  open: boolean;
  title: string;
  question: string;
  cost: number;
  currentTokens: number;
  isBusy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onOpenRewardAd: (reason?: string) => void;
}

export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  open,
  title,
  question,
  cost,
  currentTokens,
  isBusy = false,
  onCancel,
  onConfirm,
  onOpenRewardAd,
}) => {
  const confirmLockRef = useRef(false);

  useEffect(() => {
    if (!open) {
      confirmLockRef.current = false;
      return;
    }
    if (!isBusy) {
      confirmLockRef.current = false;
    }
  }, [open, isBusy]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, isBusy, onCancel]);

  if (!open) return null;

  const hasEnough = currentTokens >= cost;
  const remaining = Math.max(0, currentTokens - cost);

  const handleConfirmClick = () => {
    if (isBusy || confirmLockRef.current || !hasEnough) return;
    confirmLockRef.current = true;
    onConfirm();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-xs sm:items-center"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-action-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) {
          onCancel();
        }
      }}
    >
      <div className="animate-subtle-rise w-full max-w-sm rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2
            id="confirm-action-title"
            className="text-base font-semibold text-[var(--text-main)]"
          >
            {title}
          </h2>
          {!isBusy && (
            <button
              type="button"
              onClick={onCancel}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)] cursor-pointer"
              aria-label="Đóng"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-main)]">
          {question}
        </p>

        <div className="mt-4 space-y-1.5 rounded-xl bg-[var(--bg-subtle)] px-4 py-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">Chi phí</span>
            <span className="font-mono font-semibold text-[var(--text-main)] tabular-nums">
              {cost} token
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">Hiện có</span>
            <span className="font-mono font-semibold text-[var(--text-main)] tabular-nums">
              {currentTokens} token
            </span>
          </div>
          {hasEnough && (
            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-line)] pt-1.5">
              <span className="text-[var(--text-muted)]">Còn lại</span>
              <span className="font-mono font-semibold text-[var(--text-main)] tabular-nums">
                {remaining} token
              </span>
            </div>
          )}
        </div>

        {!hasEnough && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Thiếu token (cần {cost}).</span>
          </div>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-surface)] px-4 text-xs font-semibold text-[var(--text-main)] hover:bg-[var(--bg-subtle)] disabled:opacity-60 cursor-pointer"
          >
            Hủy
          </button>

          {hasEnough ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleConfirmClick}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer"
            >
              {isBusy ? (
                <>
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  <span>Đang xử lý...</span>
                </>
              ) : (
                <span>Xác nhận (-{cost} token)</span>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onCancel();
                onOpenRewardAd(`Cần ${cost} token.`);
              }}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>Nhận +{AD_REWARD_CREDITS} token</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
