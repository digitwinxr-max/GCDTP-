import React, { Component, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

const XDWORLD_IMPORT_TIMEOUT_MS = 15000;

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

function XdWorldPocRoute() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    status: 'loading' | 'ready' | 'error';
    Component: React.ComponentType | null;
    error: string | null;
  }>({
    status: 'loading',
    Component: null,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading', Component: null, error: null });

    const timeoutId = window.setTimeout(() => {
      if (cancelled) return;
      cancelled = true;
      setState({
        status: 'error',
        Component: null,
        error:
          'Timed out waiting for the /xdworld-poc module to load. Check network/proxy responses and retry.',
      });
    }, XDWORLD_IMPORT_TIMEOUT_MS);

    import('./components/XdWorldPocPage')
      .then((mod) => {
        if (cancelled) return;
        window.clearTimeout(timeoutId);
        if (!mod || typeof mod.XdWorldPocPage !== 'function') {
          setState({
            status: 'error',
            Component: null,
            error: 'Module /src/components/XdWorldPocPage.tsx did not export XdWorldPocPage.',
          });
          return;
        }
        setState({
          status: 'ready',
          Component: mod.XdWorldPocPage,
          error: null,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        window.clearTimeout(timeoutId);
        const message =
          err instanceof Error
            ? err.message
            : typeof err === 'string'
            ? err
            : 'Failed to import /src/components/XdWorldPocPage.tsx.';
        setState({
          status: 'error',
          Component: null,
          error: message,
        });
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [attempt]);

  if (state.status === 'error') {
    return (
      <RouteErrorFallback
        title="Unable to load XDWorld PoC (/xdworld-poc)"
        message={state.error || 'Dynamic import of XdWorldPocPage failed.'}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  }

  if (state.status === 'loading' || !state.Component) {
    return (
      <div className="min-h-screen w-screen bg-slate-950 text-slate-300 flex flex-col items-center justify-center gap-3 font-mono text-xs p-6">
        <div>Loading XDWorld PoC...</div>
        <a
          href="/"
          className="px-2.5 py-1 rounded border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200 transition"
        >
          Back to GCDTP
        </a>
      </div>
    );
  }

  const LoadedComponent = state.Component;
  return <LoadedComponent />;
}

function RootEntry() {
  const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
  const isXdWorldPoc = normalizedPath === '/xdworld-poc';

  if (isXdWorldPoc) {
    return (
      <RouteErrorBoundary routeLabel="XDWorld PoC (/xdworld-poc)">
        <XdWorldPocRoute />
      </RouteErrorBoundary>
    );
  }

  return (
    <RouteErrorBoundary routeLabel="GCDTP Application">
      <App />
    </RouteErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(<RootEntry />);
