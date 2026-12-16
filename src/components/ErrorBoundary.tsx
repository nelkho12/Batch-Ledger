import { Component, type ErrorInfo, type ReactNode } from 'react';
import type { FirestoreErrorInfo } from '../firebase';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
  firestoreInfo: FirestoreErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
    firestoreInfo: null
  };

  public static getDerivedStateFromError(error: Error): State {
    let parsed: FirestoreErrorInfo | null = null;
    try {
      const candidate = JSON.parse(error.message) as FirestoreErrorInfo;
      if (candidate && typeof candidate.error === 'string' && 'operationType' in candidate) {
        parsed = candidate;
      }
    } catch {
      parsed = null;
    }

    return {
      hasError: true,
      message: parsed ? parsed.error : error.message || 'Unexpected application error.',
      firestoreInfo: parsed
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('BatchLedger ErrorBoundary caught error:', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex items-center justify-center p-6">
          <div className="w-full max-w-lg border border-red-300 bg-white shadow-sm p-6 space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <div className="font-display text-lg font-bold text-[#0047B3]">BatchLedger</div>
              <div className="text-xs font-semibold text-red-700 mt-1">
                Cloud Storage / Application Error
              </div>
            </div>
            <div className="text-sm text-slate-800 bg-red-50 border border-red-200 p-3 rounded">
              {this.state.message}
            </div>
            {this.state.firestoreInfo && (
              <div className="text-xs font-mono text-slate-600 space-y-1 bg-slate-50 border border-slate-200 p-3 rounded">
                <div>Operation: {this.state.firestoreInfo.operationType}</div>
                {this.state.firestoreInfo.path && <div>Path: {this.state.firestoreInfo.path}</div>}
                {this.state.firestoreInfo.authInfo?.email && (
                  <div>Account: {this.state.firestoreInfo.authInfo.email}</div>
                )}
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={this.handleReload}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003380] rounded"
              >
                Reload Terminal
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
