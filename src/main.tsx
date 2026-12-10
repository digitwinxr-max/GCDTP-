import React, { Component } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

interface RouteErrorBoundaryProps {
  routeLabel: string;
  children: React.ReactNode;
}

interface RouteErrorBoundaryState {
  error: Error | null;
}

class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[${this.props.routeLabel}] Unhandled render error:`, error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <RouteErrorFallback
          title={`${this.props.routeLabel} failed to render`}
          message={this.state.error.message || 'An unexpected application error occurred.'}
          onRetry={() => {
            this.setState({ error: null });
          }}
        />
      );
    }

    return this.props.children;
  }
}

function RouteErrorFallback({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="min-h-screen w-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6 font-mono">
      <div className="max-w-lg w-full bg-slate-900/95 border border-rose-500/40 rounded-xl p-5 space-y-3 shadow-2xl">
        <div className="text-xs font-bold uppercase tracking-wide text-rose-300">{title}</div>
        <p className="text-xs text-slate-200 leading-relaxed break-words">{message}</p>
        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer transition"
            >
              Retry
            </button>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer transition"
          >
            Reload page
          </button>
          <a
            href="/"
            className="px-3 py-1.5 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 transition"
          >
            Back to GCDTP
          </a>
        </div>
      </div>
    </div>
  );
}

function RootEntry() {
  return (
    <RouteErrorBoundary routeLabel="GCDTP Application">
      <App />
    </RouteErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(<RootEntry />);
