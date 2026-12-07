import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

const App = lazy(() => import('./App.tsx'));
const XdWorldPocPage = lazy(() =>
  import('./components/XdWorldPocPage.tsx').then((m) => ({ default: m.XdWorldPocPage }))
);

function RootEntry() {
  const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
  const isXdWorldPoc = normalizedPath === '/xdworld-poc';

  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-screen bg-slate-950 text-slate-300 flex items-center justify-center font-mono text-xs">
          Loading {isXdWorldPoc ? 'XDWorld PoC' : 'GCDTP'}...
        </div>
      }
    >
      {isXdWorldPoc ? <XdWorldPocPage /> : <App />}
    </Suspense>
  );
}

createRoot(document.getElementById('root')!).render(<RootEntry />);

