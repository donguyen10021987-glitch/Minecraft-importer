import React from 'react';
import { RefreshCw } from 'lucide-react';
import { safeRemoveItem } from '../utils/safeStorage';

interface ErrorBoundaryState {
  hasError: boolean;
  recoverAttempted: boolean;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, recoverAttempted: false };
  }

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Intentionally swallow raw runtime details from user-facing UI
  }

  handleSoftRetry = () => {
    this.setState({ hasError: false, recoverAttempted: true });
  };

  handleResetAndReload = () => {
    safeRemoveItem('mcpack_importer_history_v1');
    safeRemoveItem('mcpack_theme_prefs_v1');
    try {
      window.location.reload();
    } catch {
      this.setState({ hasError: false, recoverAttempted: true });
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-main)]">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-6 text-center">
            <h1 className="text-lg font-semibold">
              Ứng dụng vừa tự phục hồi
            </h1>
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              Một thành phần gặp sự cố bất ngờ. Dữ liệu tệp trên thiết bị của bạn vẫn an toàn.
            </p>
            <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-center">
              <button
                type="button"
                onClick={this.handleSoftRetry}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Tiếp tục dùng</span>
              </button>
              <button
                type="button"
                onClick={this.handleResetAndReload}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--border-line)] bg-[var(--bg-subtle)] px-4 text-sm font-medium text-[var(--text-main)] hover:opacity-85 cursor-pointer"
              >
                Tải lại trang
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
