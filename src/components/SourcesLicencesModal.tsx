import React, { useEffect, useState } from 'react';
import { BookOpen, ExternalLink, ShieldCheck, X } from 'lucide-react';
import type { ConnectorStatusItem, DataSourceRecord } from '../types/gcdtp';

interface SourcesLicencesModalProps {
  isOpen: boolean;
  onClose: () => void;
  sources?: ConnectorStatusItem[];
}

export const SourcesLicencesModal: React.FC<SourcesLicencesModalProps> = ({
  isOpen,
  onClose,
  sources: propSources,
}) => {
  const [fetchedSources, setFetchedSources] = useState<DataSourceRecord[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    fetch('/api/sources')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { sources?: DataSourceRecord[] } | null) => {
        if (!active || !data?.sources) return;
        setFetchedSources(data.sources);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const list =
    fetchedSources.length > 0
      ? fetchedSources.map((s) => ({
          key: s.key,
          name: s.name,
          licence: s.licence,
          status: s.status,
          mode: s.mode,
          scope: s.detail || s.attribution,
          url: s.url,
          lastSyncAt: s.lastSyncAt,
          recordCount: s.recordCount,
        }))
      : (propSources ?? []).map((s) => ({
          key: s.key || s.id,
          name: s.name,
          licence: s.licence || 'Open Data / Source Terms',
          status: s.status,
          mode: s.mode || 'scheduled',
          scope: s.detail,
          url: s.url,
          lastSyncAt: s.lastSyncAt ?? s.lastSync,
          recordCount: s.recordCount ?? 0,
        }));

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        id="sources-licences-modal"
        className="w-full max-w-3xl max-h-[85dvh] bg-[#040e1a] border border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-200"
      >
        <div className="px-5 py-3.5 border-b border-slate-800 bg-slate-950/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-5 h-5 text-[#1B7F79] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-display font-semibold text-white truncate">
                Sources, Attribution &amp; Open Data Licences
              </h2>
              <p className="text-xs text-slate-300 truncate">
                Read directly from the SQLite data_sources registry ({list.length} configured source(s)).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Sources & Licences"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3 text-xs">
          <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-500/35 text-amber-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
            <div>
              <strong>Commercial Use Notice:</strong> Open-Meteo APIs (Forecast, Archive/ERA5, Ensemble, Flood) are provided under <strong>CC BY 4.0</strong> and their <strong>free tier is non-commercial</strong>. Commercial deployments require an Open-Meteo commercial API plan.
            </div>
          </div>

          {loading && list.length === 0 ? (
            <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-slate-300">
              Loading source registry from /api/sources...
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {list.map((src) => (
                <div
                  key={src.key}
                  className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold text-white text-xs leading-snug">{src.name}</h3>
                    {src.url && (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-teal-300 hover:text-white shrink-0"
                        title="Open source documentation"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span className="font-mono text-[#D9A441]">{src.licence}</span>
                    <span className="font-mono text-slate-400">
                      {src.mode} · {src.status} · {src.recordCount} rec
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{src.scope}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
