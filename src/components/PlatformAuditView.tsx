import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { ProviderSummarySnapshot, UnifiedAlert } from '../types/gcdtp';
import { SectionInfoButton } from './SectionInfoButton';

interface PlatformAuditViewProps {
  providers: ProviderSummarySnapshot;
  alerts: UnifiedAlert[];
  renderedLayerCount: number;
  legendCount: number;
}

interface AuditCheckResult {
  id: string;
  name: string;
  status: 'pass' | 'warn' | 'fail' | 'info';
  detail: string;
}

export const PlatformAuditView: React.FC<PlatformAuditViewProps> = ({
  renderedLayerCount,
  legendCount,
}) => {
  const [checks, setChecks] = useState<AuditCheckResult[]>([]);
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [probeUrl, setProbeUrl] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const fetchAudit = async (customProbeUrl?: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        renderedLayerCount: String(renderedLayerCount),
        legendCount: String(legendCount),
      });
      const trimmed = (customProbeUrl ?? probeUrl).trim();
      if (trimmed) {
        params.set('probeUrl', trimmed);
      }
      const res = await fetch(`/api/audit?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`Audit endpoint returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        checkedAt?: string;
        checks?: AuditCheckResult[];
      };
      setChecks(Array.isArray(data.checks) ? data.checks : []);
      setCheckedAt(data.checkedAt || new Date().toISOString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run audit checks.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderedLayerCount, legendCount]);

  return (
    <div className="h-full w-full overflow-y-auto bg-slate-950 p-4 md:p-6 text-slate-100">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#1B7F79]" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-display font-bold text-white">Platform Audit</h1>
                <SectionInfoButton guideId="platform-audit" align="left" />
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Live SQLite integrity, ingest freshness, endpoint probes, and UI layer parity checks.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs text-slate-300 tabular-nums">
              {checkedAt ? checkedAt.slice(0, 19).replace('T', ' ') + ' UTC' : 'Checking...'}
            </span>
            <button
              id="rerun-audit-btn"
              type="button"
              disabled={loading}
              onClick={() => void fetchAudit()}
              className="px-3 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Re-run</span>
            </button>
          </div>
        </div>

        {/* Custom Upstream Endpoint Probe Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchAudit(probeUrl);
          }}
          className="bg-[#040e1a] border border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-2 text-xs"
        >
          <label htmlFor="audit-probe-url" className="text-slate-200 font-medium shrink-0">
            Endpoint probe URL (optional):
          </label>
          <input
            id="audit-probe-url"
            type="text"
            value={probeUrl}
            onChange={(e) => setProbeUrl(e.target.value)}
            placeholder="https://api.open-meteo.com/v1/forecast?..."
            className="flex-1 min-w-[240px] bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-xs font-medium text-slate-100 cursor-pointer"
          >
            Test probe
          </button>
        </form>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="bg-[#040e1a] border border-slate-800 rounded-xl divide-y divide-slate-800">
          {checks.map((check) => (
            <div
              key={check.id}
              className="p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  {check.status === 'pass' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : check.status === 'info' ? (
                    <Info className="w-4 h-4 text-sky-400 shrink-0" />
                  ) : (
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 ${
                        check.status === 'fail' ? 'text-rose-400' : 'text-amber-400'
                      }`}
                    />
                  )}
                  <span className="text-xs font-semibold text-white">{check.name}</span>
                </div>
                <p className="text-xs text-slate-300 pl-6 break-all">{check.detail}</p>
              </div>
              <span
                className={`px-2.5 py-1 rounded border text-xs font-medium shrink-0 ${
                  check.status === 'pass'
                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                    : check.status === 'warn'
                    ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                    : check.status === 'fail'
                    ? 'bg-rose-950/60 border-rose-500/40 text-rose-300'
                    : 'bg-slate-900 border-slate-700 text-slate-300'
                }`}
              >
                {check.status === 'pass'
                  ? 'PASS'
                  : check.status === 'warn'
                  ? 'WARN'
                  : check.status === 'fail'
                  ? 'FAIL'
                  : 'INFO'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
