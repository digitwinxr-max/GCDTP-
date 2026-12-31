import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Layers,
  Maximize2,
  Navigation,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  getAssetTier,
  isRegionalAsset,
} from '../data/assetMetadata';
import { SECTOR_DOMAINS } from '../data/sectorIndicators';
import type {
  AssetIntelligencePayload,
  AssetScenarioAssumptionPayload,
  AssetSourceCoverageEntry,
  CoverageOverallStatus,
  DataClassification,
  SectorDomainId,
  SectorId,
} from '../types/gcdtp';

interface AssetIntelligenceWorkspaceProps {
  assetId: string;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onCloseModal?: () => void;
  onFlyToTarget?: (target: string) => void;
  onLaunchScenario?: (ctx: AssetScenarioAssumptionPayload) => void;
  onOpenSectorForAsset?: (sector: SectorId) => void;
}

const CLASSIFICATION_STYLES: Record<DataClassification, { label: string; className: string }> = {
  observed: {
    label: 'Observed',
    className: 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200',
  },
  forecast: {
    label: 'Forecast',
    className: 'border-sky-500/40 bg-sky-950/60 text-sky-200',
  },
  projected: {
    label: 'Projected',
    className: 'border-violet-500/40 bg-violet-950/60 text-violet-200',
  },
  simulated: {
    label: 'Simulated',
    className: 'border-amber-500/40 bg-amber-950/60 text-amber-200',
  },
  derived: {
    label: 'Derived / Modeled',
    className: 'border-indigo-500/40 bg-indigo-950/60 text-indigo-200',
  },
  unavailable: {
    label: 'Unavailable',
    className: 'border-slate-700 bg-slate-900 text-slate-400',
  },
};

const COVERAGE_STATUS_STYLES: Record<CoverageOverallStatus, { label: string; className: string }> = {
  available: {
    label: 'Available',
    className: 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300',
  },
  partial: {
    label: 'Partial',
    className: 'border-amber-500/40 bg-amber-950/50 text-amber-200',
  },
  unavailable: {
    label: 'Unavailable',
    className: 'border-slate-700 bg-slate-900 text-slate-400',
  },
  restricted: {
    label: 'Restricted',
    className: 'border-rose-500/40 bg-rose-950/50 text-rose-200',
  },
};

function fmtMetric(val: number | null | undefined, unit: string, digits = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Unavailable';
  return `${Number(val.toFixed(digits))} ${unit}`;
}

export const AssetIntelligenceWorkspace: React.FC<AssetIntelligenceWorkspaceProps> = ({
  assetId,
  expanded = false,
  onToggleExpand,
  onCloseModal,
  onFlyToTarget,
  onLaunchScenario,
  onOpenSectorForAsset,
}) => {
  const [payload, setPayload] = useState<AssetIntelligencePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDomain, setSelectedDomain] = useState<SectorDomainId>('climate-intelligence');
  const [expandedSourceKey, setExpandedSourceKey] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'md' | 'json' | 'csv' | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const loadIntelligence = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    setExportNotice(null);
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(assetId)}/intelligence`, {
        signal,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `Failed to load asset intelligence (HTTP ${res.status})`);
      }
      const data = (await res.json()) as AssetIntelligencePayload;
      setPayload(data);
      setSelectedDomain(data.defaultDomain);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Unable to load asset intelligence.');
      setPayload(null);
    } finally {
      setLoading(false);
    }
  }, [assetId]);

  useEffect(() => {
    const ctrl = new AbortController();
    void loadIntelligence(ctrl.signal);
    return () => ctrl.abort();
  }, [loadIntelligence]);

  const handleExportReport = useCallback(
    async (format: 'md' | 'json' | 'csv') => {
      if (!payload) return;
      setExportingFormat(format);
      setExportNotice(null);
      try {
        const url = `/api/assets/${encodeURIComponent(payload.asset.id)}/report?format=${format}`;
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Export failed (HTTP ${res.status})`);
        }
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = `gcdtp-asset-report-${payload.asset.id}.${format}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(objectUrl);
        setExportNotice(`Downloaded ${format.toUpperCase()} report for ${payload.asset.id}.`);
      } catch (err) {
        setExportNotice(err instanceof Error ? err.message : 'Report export failed.');
      } finally {
        setExportingFormat(null);
      }
    },
    [payload]
  );

  const activeIndicators = useMemo(() => {
    if (!payload) return [];
    return payload.indicatorsByDomain[selectedDomain] ?? [];
  }, [payload, selectedDomain]);

  const activeDomainMeta = useMemo(
    () => SECTOR_DOMAINS.find((d) => d.id === selectedDomain) ?? SECTOR_DOMAINS[0],
    [selectedDomain]
  );

  if (loading && !payload) {
    return (
      <div className="p-4 text-xs text-slate-300 flex items-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin text-teal-400 shrink-0" />
        <span>Loading verified asset intelligence for {assetId}...</span>
      </div>
    );
  }

  if (error || !payload) {
    return (
      <div className="p-4 space-y-3 text-xs">
        <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="font-semibold">Asset intelligence unavailable</div>
            <p className="mt-0.5 text-rose-200/90">{error ?? 'No data returned.'}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadIntelligence()}
          className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-teal-500 text-slate-200 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const regional = isRegionalAsset(payload.asset);
  const tier = getAssetTier(payload.asset);
  const obs = payload.observations;

  return (
    <div
      data-testid="asset-intelligence-workspace"
      className={`text-xs text-slate-200 min-w-0 ${expanded ? 'p-4 sm:p-5 space-y-5' : 'space-y-3.5'}`}
    >
      {/* 1. Identity & Actions Header */}
      <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-3.5 space-y-3 min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-teal-300 font-semibold">{payload.asset.id}</span>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                  regional
                    ? 'border-sky-500/40 bg-sky-950/60 text-sky-200'
                    : tier === 'secondary'
                    ? 'border-slate-700 bg-slate-900 text-slate-300'
                    : 'border-teal-500/40 bg-teal-950/50 text-teal-200'
                }`}
              >
                {regional
                  ? `Regional · ${payload.asset.country ?? 'SADC'}`
                  : tier === 'secondary'
                  ? 'Secondary reference'
                  : 'Priority'}
              </span>
              <span className="px-1.5 py-0.5 rounded border border-slate-700 bg-slate-950 text-[10px] text-slate-300">
                {payload.asset.coordApprox
                  ? 'Approx. coords'
                  : payload.asset.coordinateSourceAuthority === 'authoritative'
                  ? 'Authoritative ref.'
                  : payload.asset.coordinateSourceAuthority === 'secondary'
                  ? 'Secondary ref.'
                  : 'Unverified ref.'}
              </span>
            </div>
            <h3 className="font-display font-semibold text-base text-white mt-1 break-words">
              {payload.asset.name}
            </h3>
            <p className="text-slate-300 mt-0.5 break-words">
              {payload.asset.sector} · {payload.asset.location}
            </p>
            <p className="font-mono text-[11px] text-slate-400 mt-0.5 tabular-nums">
              {payload.asset.lat.toFixed(4)}°, {payload.asset.lon.toFixed(4)}°
              {payload.asset.country ? ` · ${payload.asset.country}` : ''}
            </p>
            {(payload.asset.operationalStatus || payload.asset.capacityLabel) && (
              <p className="font-mono text-[11px] text-teal-200/90 mt-1 break-words">
                {[payload.asset.operationalStatus, payload.asset.capacityLabel]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {payload.asset.coordinateSource && (
              <p className="text-[11px] text-slate-400 mt-0.5 break-words">
                Source: {payload.asset.coordinateSource}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadIntelligence()}
              title="Refresh asset intelligence"
              aria-label="Refresh asset intelligence"
              className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg bg-slate-950 border border-slate-700 hover:border-teal-500 text-slate-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {onToggleExpand && !expanded && (
              <button
                type="button"
                onClick={onToggleExpand}
                title="Expand full workspace"
                className="min-h-[32px] px-2.5 rounded-lg bg-slate-950 border border-slate-700 hover:border-sky-400 text-sky-200 hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Expand</span>
              </button>
            )}
            {onCloseModal && (
              <button
                type="button"
                onClick={onCloseModal}
                aria-label="Close expanded workspace"
                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-slate-950 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Action row */}
        <div className="flex flex-wrap gap-2 pt-1 border-t border-slate-800/80">
          {onFlyToTarget && (
            <button
              type="button"
              onClick={() => onFlyToTarget(payload.asset.id)}
              className="min-h-[34px] px-2.5 rounded-lg bg-slate-950 border border-slate-700 hover:border-teal-500 text-teal-200 hover:text-white flex items-center gap-1.5 cursor-pointer"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Fly to</span>
            </button>
          )}
          {onLaunchScenario && (
            <button
              type="button"
              onClick={() => onLaunchScenario(payload.scenarioContext)}
              disabled={!payload.exportEntitlement.canRunScenario}
              className="min-h-[34px] px-3 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/90 disabled:opacity-50 text-white font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <PlayCircle className="w-3.5 h-3.5" />
              <span>Run Scenario</span>
            </button>
          )}
          {onOpenSectorForAsset && (
            <button
              type="button"
              onClick={() => onOpenSectorForAsset(payload.scenarioContext.sector)}
              className="min-h-[34px] px-2.5 rounded-lg bg-slate-950 border border-slate-700 hover:border-sky-400 text-sky-200 hover:text-white flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Projections &amp; Terrain</span>
            </button>
          )}
          <div className="flex items-center gap-1 ml-auto">
            {(['md', 'json', 'csv'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => void handleExportReport(fmt)}
                disabled={exportingFormat !== null}
                className="min-h-[34px] px-2.5 rounded-lg bg-slate-950 border border-slate-700 hover:border-amber-400 text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer uppercase font-mono text-[11px]"
                title={`Download ${fmt.toUpperCase()} intelligence report`}
              >
                <Download className="w-3 h-3 text-amber-300" />
                <span>{exportingFormat === fmt ? '...' : fmt}</span>
              </button>
            ))}
          </div>
        </div>
        {exportNotice && (
          <p className="text-[11px] text-teal-300">{exportNotice}</p>
        )}
      </div>

      {/* 2. Risk & Observed vs Forecast Snapshot */}
      <div className={`grid gap-3 ${expanded ? 'lg:grid-cols-2' : 'grid-cols-1'}`}>
        {/* Latest Risk Score */}
        <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 space-y-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-white">Risk &amp; Exposure Baseline</span>
            {payload.latestScore ? (
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                  payload.latestScore.isForecast
                    ? CLASSIFICATION_STYLES.forecast.className
                    : CLASSIFICATION_STYLES.derived.className
                }`}
              >
                {payload.latestScore.isForecast ? 'Forecast' : 'Modeled'} · {payload.latestScore.date}
              </span>
            ) : (
              <span className={`px-1.5 py-0.5 rounded border text-[10px] ${CLASSIFICATION_STYLES.unavailable.className}`}>
                Unavailable
              </span>
            )}
          </div>

          {payload.latestScore ? (
            <div className="grid grid-cols-4 gap-2 text-center font-mono tabular-nums pt-1">
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg py-2 px-1">
                <span className="font-sans text-[10px] text-slate-400 block">Composite</span>
                <span
                  className={`text-sm font-semibold mt-0.5 block ${
                    payload.latestScore.compositeRisk >= 75
                      ? 'text-rose-400'
                      : payload.latestScore.compositeRisk >= 55
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                  }`}
                >
                  {payload.latestScore.compositeRisk}
                </span>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg py-2 px-1">
                <span className="font-sans text-[10px] text-slate-400 block">Flood</span>
                <span className="text-sm font-semibold text-sky-300 mt-0.5 block">
                  {payload.latestScore.floodIndex}
                </span>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg py-2 px-1">
                <span className="font-sans text-[10px] text-slate-400 block">Drought</span>
                <span className="text-sm font-semibold text-amber-300 mt-0.5 block">
                  {payload.latestScore.droughtIndex}
                </span>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg py-2 px-1">
                <span className="font-sans text-[10px] text-slate-400 block">Heat</span>
                <span className="text-sm font-semibold text-rose-300 mt-0.5 block">
                  {payload.latestScore.heatIndex}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-slate-400">No computed risk score is stored for this asset yet.</p>
          )}
          <div className="text-[11px] text-slate-400">
            Source: GCDTP Water-Balance Engine
            {payload.asset.sensitivityIsPlaceholder
              ? ' · placeholder sensitivity defaults'
              : ' · calibrated parameters'}
          </div>
        </div>

        {/* Observed vs Forecast Conditions */}
        <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 space-y-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-white">Observed vs Forecast Conditions</span>
            <span className="text-[10px] font-mono text-slate-400 tabular-nums">
              {obs.observedWindowDays}d obs · {obs.forecastWindowDays}d fcst
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="bg-slate-950/70 border border-emerald-500/25 rounded-lg p-2.5 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className={`px-1.5 py-0.5 rounded border text-[10px] ${CLASSIFICATION_STYLES.observed.className}`}>
                  Observed
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  {obs.latestObserved?.date ?? 'No data'}
                </span>
              </div>
              <div className="font-mono text-[11px] tabular-nums space-y-0.5 pt-0.5">
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Rain</span>
                  <span className="text-slate-100">{fmtMetric(obs.latestObserved?.precipMm, 'mm')}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Tmax / Tmin</span>
                  <span className="text-slate-100">
                    {obs.latestObserved?.tempMaxC ?? '—'} / {obs.latestObserved?.tempMinC ?? '—'} °C
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">ET₀</span>
                  <span className="text-slate-100">{fmtMetric(obs.latestObserved?.et0Mm, 'mm')}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Wind (10 m)</span>
                  <span className="text-slate-100">{fmtMetric(obs.latestObserved?.windMaxKmh, 'km/h')}</span>
                </div>
              </div>
            </div>

            <div className="bg-slate-950/70 border border-sky-500/25 rounded-lg p-2.5 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className={`px-1.5 py-0.5 rounded border text-[10px] ${CLASSIFICATION_STYLES.forecast.className}`}>
                  Forecast
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  {obs.latestForecast?.date ?? 'No data'}
                </span>
              </div>
              <div className="font-mono text-[11px] tabular-nums space-y-0.5 pt-0.5">
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Rain</span>
                  <span className="text-slate-100">{fmtMetric(obs.latestForecast?.precipMm, 'mm')}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Tmax / Tmin</span>
                  <span className="text-slate-100">
                    {obs.latestForecast?.tempMaxC ?? '—'} / {obs.latestForecast?.tempMinC ?? '—'} °C
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">ET₀</span>
                  <span className="text-slate-100">{fmtMetric(obs.latestForecast?.et0Mm, 'mm')}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Discharge</span>
                  <span className="text-slate-100">{fmtMetric(obs.latestForecast?.riverDischargeM3s, 'm³/s', 2)}</span>
                </div>
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-400">
            Source: Open-Meteo Weather Archive &amp; Forecast (+ GloFAS where hydro-eligible).
          </p>
        </div>
      </div>

      {/* 3. Sector-Specific Indicators (All 5 Domains) */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-white">
            <Layers className="w-4 h-4 text-teal-400 shrink-0" />
            <span>Sector Indicators</span>
          </div>
          <span className="text-[10px] text-slate-400">
            5 configurable domains · real values or explicit unavailable state
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Sector indicator domains"
          className="flex flex-wrap gap-1.5"
        >
          {SECTOR_DOMAINS.map((domain) => {
            const active = selectedDomain === domain.id;
            const list = payload.indicatorsByDomain[domain.id] ?? [];
            const availCount = list.filter((i) => i.status === 'available').length;
            return (
              <button
                key={domain.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedDomain(domain.id)}
                className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium cursor-pointer transition whitespace-nowrap ${
                  active
                    ? 'bg-teal-950/70 border-teal-500/60 text-teal-200'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                {domain.shortLabel}{' '}
                <span className="font-mono text-[10px] opacity-80">
                  {availCount}/{list.length}
                </span>
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-slate-400">{activeDomainMeta.description}</p>

        <div className={`grid gap-2 ${expanded ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
          {activeIndicators.map((ind) => {
            const badge = CLASSIFICATION_STYLES[ind.classification];
            return (
              <div
                key={ind.id}
                className={`rounded-lg border p-2.5 space-y-1 min-w-0 ${
                  ind.status === 'available'
                    ? 'bg-slate-950/75 border-slate-800'
                    : 'bg-slate-950/40 border-slate-800/70 border-dashed'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-medium text-slate-100 break-words">{ind.label}</span>
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${badge.className}`}>
                    {badge.label}
                  </span>
                </div>
                <div className="font-mono text-sm font-semibold tabular-nums text-white">
                  {ind.status === 'available' ? (
                    <>
                      <span>{ind.formattedValue}</span>
                      {ind.availabilityState === 'stale' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-950/60 text-amber-200 font-sans text-[10px] font-normal align-middle">
                          Stale
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-slate-400 font-sans text-xs font-normal">
                      {ind.availabilityState === 'outside-coverage'
                        ? 'Outside coverage'
                        : ind.availabilityState === 'restricted'
                        ? 'Restricted'
                        : 'Unavailable'}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400 space-y-0.5">
                  <div className="break-words">
                    {ind.source} · <span className="font-mono">{ind.variable}</span> ({ind.unit})
                  </div>
                  <div>
                    {ind.coverageLabel}
                    {ind.windowStart && ind.windowEnd
                      ? ` · ${ind.windowStart} → ${ind.windowEnd}`
                      : ind.timestamp
                      ? ` · ${ind.timestamp.slice(0, 10)}`
                      : ''}
                  </div>
                  {ind.status === 'unavailable' && ind.unavailableReason && (
                    <p className="text-amber-300/90 leading-snug pt-0.5">{ind.unavailableReason}</p>
                  )}
                  {ind.status === 'available' && ind.caveat && (
                    <p className="text-slate-400 italic leading-snug pt-0.5">{ind.caveat}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Verified Source Coverage Matrix (5 Dimensions) */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-white">
            <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
            <span>Verified Source Coverage</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
            <span className="text-emerald-300">{payload.coverage.summary.available} avail</span>
            <span className="text-slate-600">·</span>
            <span className="text-amber-200">{payload.coverage.summary.partial} partial</span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-400">{payload.coverage.summary.unavailable} unavail</span>
            {payload.coverage.summary.restricted > 0 && (
              <>
                <span className="text-slate-600">·</span>
                <span className="text-rose-300">{payload.coverage.summary.restricted} restricted</span>
              </>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          {payload.coverage.sources.map((src: AssetSourceCoverageEntry) => {
            const isOpen = expandedSourceKey === src.sourceKey;
            const style = COVERAGE_STATUS_STYLES[src.status];
            return (
              <div
                key={src.sourceKey}
                className="rounded-lg bg-slate-950/75 border border-slate-800 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedSourceKey(isOpen ? null : src.sourceKey)}
                  className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-900/70 cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {src.status === 'available' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : src.status === 'partial' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-slate-100 truncate">{src.label}</div>
                      <div className="text-[10px] text-slate-400 truncate">{src.reason}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] ${style.className}`}>
                      {style.label}
                    </span>
                    {isOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="px-3 pb-3 pt-2 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-slate-950">
                    <div>
                      <span className="text-slate-400 font-semibold block">1. Spatial Intersection</span>
                      <span className="text-slate-200">{src.spatialIntersection.status}</span> —{' '}
                      <span className="text-slate-400">{src.spatialIntersection.detail}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold block">2. Temporal Availability</span>
                      <span className="text-slate-200">{src.temporalAvailability.status}</span> —{' '}
                      <span className="text-slate-400">{src.temporalAvailability.detail}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold block">3. Variable Availability</span>
                      <span className="text-slate-200">{src.variableAvailability.status}</span> —{' '}
                      <span className="text-slate-400">{src.variableAvailability.detail}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold block">4. Access &amp; Entitlement</span>
                      <span className="text-slate-200">{src.accessAndEntitlement.status}</span>{' '}
                      ({src.accessAndEntitlement.role}) —{' '}
                      <span className="text-slate-400">{src.accessAndEntitlement.detail}</span>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-slate-400 font-semibold block">5. Quality &amp; Provenance</span>
                      <span className="text-slate-200">{src.qualityAndProvenance.status}</span> ·{' '}
                      <span className="text-slate-300">{src.qualityAndProvenance.attribution}</span>{' '}
                      ({src.qualityAndProvenance.licence}).{' '}
                      <span className="text-slate-400">{src.qualityAndProvenance.detail}</span>
                      {src.qualityAndProvenance.lastError && (
                        <div className="text-rose-300 mt-0.5">
                          Last error: {src.qualityAndProvenance.lastError}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 5. Scenario Simulation Integration */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 space-y-2.5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-white">
            <PlayCircle className="w-4 h-4 text-[#D9A441] shrink-0" />
            <span>Scenario Simulation</span>
          </div>
          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${CLASSIFICATION_STYLES.simulated.className}`}>
            Simulated
          </span>
        </div>

        <p className="text-[11px] text-slate-300 leading-relaxed">
          {payload.scenarioContext.methodology}
        </p>

        <div className="text-[11px] text-slate-400">
          <span className="text-slate-300 font-medium">Compatible variables:</span>{' '}
          <span className="font-mono">
            {payload.scenarioContext.compatibleVariables.length > 0
              ? payload.scenarioContext.compatibleVariables.join(', ')
              : 'None currently active'}
          </span>
        </div>

        {payload.simulationRuns.length > 0 ? (
          <div className="space-y-1.5 pt-1">
            {payload.simulationRuns.slice(0, 3).map((run) => {
              const pts = run.results.filter((pt) => pt.assetId === payload.asset.id);
              const peak =
                pts.length > 0
                  ? pts.reduce((best, cur) =>
                      cur.compositeRisk > best.compositeRisk ? cur : best
                    )
                  : null;
              return (
                <div
                  key={run.id}
                  className="bg-slate-950/75 border border-slate-800 rounded-lg px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="text-slate-100 font-medium truncate">{run.name}</div>
                    <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {run.params.rainMmPerDay} mm/d · {run.params.tempDeltaC >= 0 ? '+' : ''}
                      {run.params.tempDeltaC}°C · {run.params.durationDays}d · {run.createdAt.slice(0, 10)}
                    </div>
                  </div>
                  {peak && (
                    <span className="font-mono text-amber-200 font-semibold tabular-nums shrink-0">
                      Peak {peak.compositeRisk}/100 ({peak.riskLevel})
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[11px] text-slate-400">
            No persisted scenario runs include this asset yet. Launch the Simulation Lab below to
            propagate {payload.asset.id} coordinates, sector, and compatible variables.
          </p>
        )}

        {onLaunchScenario && (
          <button
            type="button"
            onClick={() => onLaunchScenario(payload.scenarioContext)}
            disabled={!payload.exportEntitlement.canRunScenario}
            className="w-full min-h-[36px] px-3 rounded-lg bg-[#1B7F79]/90 hover:bg-[#1B7F79] disabled:opacity-50 text-white font-medium flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <PlayCircle className="w-4 h-4" />
            <span>Open in Simulation Lab ({payload.scenarioContext.recommendedPreset.name})</span>
          </button>
        )}
      </div>

      {/* 6. Data Gaps & Scientific Limitations */}
      <div className="bg-slate-950/60 border border-amber-500/25 rounded-xl p-3.5 space-y-2.5 min-w-0">
        <div className="font-semibold text-amber-200 flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Data Gaps &amp; Scientific Limitations</span>
        </div>
        <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-300 leading-snug">
          {payload.scientificLimitations.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <div className="pt-2 border-t border-slate-800 text-[10px] text-slate-400 flex flex-wrap justify-between gap-2">
          <span>{payload.exportEntitlement.note}</span>
          <span className="font-mono">
            {payload.generatedBy.email} ({payload.generatedBy.role})
          </span>
        </div>
      </div>
    </div>
  );
};
