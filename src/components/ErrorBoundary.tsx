import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { isChunkLoadError } from '../utils/safeBrowser';

interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: string;
  compact?: boolean;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  isChunkError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
    isChunkError: false,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Something went wrong while drawing this panel.',
      isChunkError: isChunkLoadError(error),
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Kept strictly local; zero remote telemetry sent.
  }

  handleRecover = () => {
    if (this.state.isChunkError && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, message: '', isChunkError: false });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="bg-[#0c1422] border border-[#f87171]/40 rounded-xs p-4 text-[12px] text-[#e6edf7] flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-medium">
                {this.props.scope ? `${this.props.scope} couldn’t load` : 'This panel hit an unexpected error'}
              </p>
              <p className="text-[11px] text-[#8fa3bf] mt-0.5 break-words">
                {this.state.isChunkError
                  ? 'A newer version of GhostClock was deployed. Reload to refresh.'
                  : 'The rest of your scan is safe. Try resetting this panel.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={this.handleRecover}
            className="px-2.5 py-1.5 text-[11px] font-medium bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs text-[#e6edf7] flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            {this.state.isChunkError ? 'Reload page' : 'Try again'}
          </button>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[#060b14] text-[#e6edf7] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#0c1422] border border-[#1e2d44] rounded-xs p-6 space-y-3">
          <div className="flex items-center gap-2 text-[#f87171]">
            <AlertTriangle className="w-5 h-5" />
            <h1 className="text-[16px] font-semibold">GhostClock paused safely</h1>
          </div>
          <p className="text-[13px] text-[#c5d4e8] leading-relaxed">
            {this.state.isChunkError
              ? 'An updated version of GhostClock is available. Click below to reload the page.'
              : 'An unexpected browser error happened while rendering this view. Your code never left your computer.'}
          </p>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRecover}
              className="px-3.5 py-1.5 text-[12px] font-medium bg-[#60a5fa] hover:bg-[#93c5fd] text-[#060b14] rounded-xs cursor-pointer"
            >
              {this.state.isChunkError ? 'Reload GhostClock' : 'Recover & continue'}
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3.5 py-1.5 text-[12px] font-medium bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] text-[#e6edf7] rounded-xs cursor-pointer"
            >
              Refresh page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
