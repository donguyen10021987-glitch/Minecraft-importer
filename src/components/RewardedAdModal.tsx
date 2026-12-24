import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { AD_REWARD_CREDITS } from '../utils/creditsStore';

interface RewardedAdModalProps {
  open: boolean;
  currentCredits: number;
  reasonMessage?: string;
  onClose: () => void;
  onClaimReward: () => void;
}

const AD_DURATION_SECONDS = 5;
const AD_DURATION_MS = AD_DURATION_SECONDS * 1000;

export const RewardedAdModal: React.FC<RewardedAdModalProps> = ({
  open,
  currentCredits,
  reasonMessage,
  onClose,
  onClaimReward,
}) => {
  const [stage, setStage] = useState<'playing' | 'done'>('playing');
  const [secondsLeft, setSecondsLeft] = useState(AD_DURATION_SECONDS);
  const [isPaused, setIsPaused] = useState(false);

  const accumulatedMsRef = useRef(0);
  const lastTickRef = useRef<number | null>(null);
  const claimedRef = useRef(false);

  useEffect(() => {
    setStage('playing');
    setSecondsLeft(AD_DURATION_SECONDS);
    setIsPaused(false);
    accumulatedMsRef.current = 0;
    lastTickRef.current = null;
    claimedRef.current = false;
  }, [open]);

  useEffect(() => {
    if (!open || stage !== 'playing') return;

    const getNow = () =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    lastTickRef.current = getNow();

    const handleVisibility = () => {
      if (document.hidden) {
        if (lastTickRef.current !== null) {
          accumulatedMsRef.current += Math.max(0, getNow() - lastTickRef.current);
          lastTickRef.current = null;
        }
        setIsPaused(true);
      } else {
        lastTickRef.current = getNow();
        setIsPaused(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const now = getNow();
      if (lastTickRef.current !== null) {
        accumulatedMsRef.current += Math.max(0, Math.min(500, now - lastTickRef.current));
      }
      lastTickRef.current = now;

      const remainingMs = Math.max(0, AD_DURATION_MS - accumulatedMsRef.current);
      setSecondsLeft(Math.ceil(remainingMs / 1000));

      if (remainingMs <= 0) {
        window.clearInterval(timer);
        setStage('done');
      }
    }, 200);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [open, stage]);

  if (!open) return null;

  const progressPct = Math.min(
    100,
    Math.round(((AD_DURATION_SECONDS - secondsLeft) / AD_DURATION_SECONDS) * 100)
  );

  const handleClaimOnce = () => {
    if (claimedRef.current) return;
    if (accumulatedMsRef.current < AD_DURATION_MS - 100) return;
    claimedRef.current = true;
    onClaimReward();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-xs sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reward-ad-title"
    >
      <div className="animate-subtle-rise w-full max-w-md rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Hiện có:{' '}
              <span className="font-mono tabular-nums text-[var(--text-main)]">
                {currentCredits}
              </span>
            </p>
            <h2
              id="reward-ad-title"
              className="text-lg font-semibold text-[var(--text-main)]"
            >
              +{AD_REWARD_CREDITS} token
            </h2>
          </div>
          {stage !== 'playing' && (
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)] cursor-pointer"
              aria-label="Đóng"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {stage === 'playing' && (
          <div className="mt-5 space-y-4">
            {reasonMessage && (
              <p className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2 text-xs text-[var(--text-main)]">
                {reasonMessage}
              </p>
            )}
            <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-6 py-10 text-center">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Quảng cáo
              </p>
              <p className="mt-2 font-mono text-3xl font-bold text-[var(--text-main)] tabular-nums">
                {secondsLeft}s
              </p>
              {isPaused && (
                <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400">
                  Tạm dừng
                </p>
              )}
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {stage === 'done' && (
          <div className="mt-5 space-y-5">
            <div className="flex flex-col items-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-6 py-7 text-center">
              <CheckCircle2
                className="h-9 w-9 text-[var(--accent)]"
                aria-hidden="true"
              />
              <p className="mt-3 text-base font-semibold text-[var(--text-main)]">
                Hoàn thành
              </p>
            </div>

            <button
              type="button"
              onClick={handleClaimOnce}
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              Nhận +{AD_REWARD_CREDITS} token
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
