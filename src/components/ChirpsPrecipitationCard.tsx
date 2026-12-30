import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, CloudRain, Globe, Play, RefreshCw } from 'lucide-react';
import { CHIRPS_RAINFALL_RAMP, getChirpsColorCss } from '../data/chirpsConfig';
import type { ChirpsRainfallAnalyticsPayload, TwinAsset } from '../types/gcdtp';

interface ChirpsPrecipitationCardProps {
  assetId: string;
  assets?: TwinAsset[];
  compact?: boolean;
  onSelectAsset?: (assetId: string) => void;
  onViewOnGlobe?: () => void;
  onRunPrecipitationScenario?: (preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  }) => void;
}

type ChirpsChartTab = 'daily' | 'monthly' | 'grid' | 'assets';

export const ChirpsPrecipitationCard: React.FC<ChirpsPrecipitationCardProps> = ({
  assetId,
  assets = [],
  compact = false,
  onSelectAsset,
  onViewOnGlobe,
  onRunPrecipitationScenario,
}) => {
  const [data, setData] = useState<ChirpsRainfallAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ChirpsChartTab>('daily');
  const [daysWindow, setDaysWindow] = useState<number>(14);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const loadChirps = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          assetId,
          days: String(daysWindow),
          months: '12',
        });
        if (forceRefresh) qs.set('refresh', '1');
        const res = await fetch(`/api/chirps/rainfall?${qs.toString()}`);
        const json = (await res.json().catch(() => null)) as ChirpsRainfallAnalyticsPayload | null;
        if (!res.ok || !json || json.status === 'unavailable') {
          throw new Error(json?.error || `Precipitation retrieval failed (HTTP ${res.status}).`);
        }
        setData(json);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to retrieve precipitation observations.');
      } finally {
        setLoading(false);
      }
    },
    [assetId, daysWindow]
  );

  useEffect(() => {
    void loadChirps(false);
  }, [loadChirps]);

  // Render Botswana 0.25-deg cos(lat)-weighted ADM0-masked precipitation grid when Grid view is active
  useEffect(() => {
    if (activeTab !== 'grid' || !data?.regionalCells?.length || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    ctx.fillStyle = '#020817';
    ctx.fillRect(0, 0, width, height);

    const west = 19.5;
    const east = 29.8;
    const south = -27.5;
    const north = -17.5;

    const toX = (lon: number) => ((lon - west) / (east - west)) * width;
    const toY = (lat: number) => ((north - lat) / (north - south)) * height;

    for (const cell of data.regionalCells) {
      const x1 = toX(cell.west);
      const x2 = toX(cell.east);
      const y1 = toY(cell.north);
      const y2 = toY(cell.south);
      ctx.fillStyle = cell.valueMm < 0.1 ? 'rgba(15, 23, 42, 0.7)' : getChirpsColorCss(cell.valueMm);
      ctx.fillRect(x1, y1, Math.max(1.5, x2 - x1), Math.max(1.5, y2 - y1));
    }

    // Subtle lat/lon graticule
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    for (let lon = 20; lon <= 29; lon += 2) {
      const gx = toX(lon);
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    for (let lat = -27; lat <= -18; lat += 2) {
      const gy = toY(lat);
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }

    // Overlay portfolio assets
    for (const a of assets) {
      const ax = toX(a.lon);
      const ay = toY(a.lat);
      const selected = a.id === assetId;
      ctx.beginPath();
      ctx.arc(ax, ay, selected ? 5.5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = selected ? '#f59e0b' : '#2dd4bf';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#020617';
      ctx.stroke();

      if (selected || assets.length <= 10) {
        ctx.font = selected ? '600 10px "JetBrains Mono", monospace' : '500 9px "JetBrains Mono", monospace';
        ctx.fillStyle = selected ? '#fef08a' : '#cbd5e1';
        ctx.fillText(a.id, Math.min(width - 44, ax + 6), Math.max(11, ay + 3));
      }
    }
  }, [activeTab, data, assets, assetId]);

  // Preserve null observations rather than substituting zero in charts
  const dailyChartData = useMemo(() => {
    if (!data?.dailySeries?.length) return [];
    return data.dailySeries.map((pt) => ({
      date: pt.date.slice(5),
      assetMm: pt.assetMm,
      botswanaMeanMm: pt.botswanaMeanMm,
      cumulativeAssetMm: pt.cumulativeAssetMm,
    }));
  }, [data?.dailySeries]);

  const monthlyChartData = useMemo(() => {
    if (!data?.monthlySeries?.length) return [];
    return data.monthlySeries.map((pt) => ({
      month: pt.month.slice(2),
      assetMm: pt.assetMm,
      baselineAssetMm: pt.baselineAssetMm,
      botswanaMeanMm: pt.botswanaMeanMm,
      anomalyPct: pt.anomalyPct,
      incomplete: Boolean(pt.isIncompleteMonth),
    }));
  }, [data?.monthlySeries]);

  const suggestedDailyRain = useMemo(() => {
    const peak = data?.dailySummary.botswanaPeakMm;
    if (peak === null || peak === undefined) return 40;
    return Math.min(120, Math.max(20, Math.round(peak * 1.4)));
  }, [data?.dailySummary.botswanaPeakMm]);

  const versionTag = data?.datasetVersion ?? 'v2.0';
  const nativeResLabel = data?.nativeResolution ?? '0.05° (~5.5 km)';
  const analysisResLabel = data?.analysisResolution ?? '0.25° (~27.7 km) cos(lat)-weighted';

  return (
    <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <CloudRain className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-display font-semibold text-white truncate">
              Precipitation Observations · {data?.assetName ?? assetId}
            </h3>
            <p className="text-[11px] text-slate-400 truncate">
              {data
                ? `CHIRPS ${versionTag} · Native ${nativeResLabel} · Analysis ${analysisResLabel} · Through ${data.latestDailyDate ?? data.latestMonth}`
                : 'CHIRPS satellite-gauge rainfall product · Botswana ADM0 masked'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          {data && (
            <span className="text-sky-300 tabular-nums">
              {data.cached ? 'Cached' : 'Live'} · {data.publicationStatus ?? versionTag} · {data.latestDailyDate ?? '—'}
            </span>
          )}
          <select
            aria-label="CHIRPS daily window"
            value={daysWindow}
            onChange={(e) => setDaysWindow(Number(e.target.value))}
            className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
          >
            <option value={14}>14 days</option>
            <option value={21}>21 days</option>
            <option value={30}>30 days</option>
          </select>
          <button
            type="button"
            onClick={() => void loadChirps(true)}
            disabled={loading}
            className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-400 disabled:opacity-50 text-slate-200 flex items-center gap-1 cursor-pointer font-sans"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Loading...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {error && !data && (
        <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 flex items-center justify-between gap-2">
          <span className="break-words">{error}</span>
          <button
            type="button"
            onClick={() => void loadChirps(true)}
            className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 text-xs text-slate-100 cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !data && (
        <div className={`${compact ? 'h-36' : 'h-44'} flex items-center justify-center rounded-lg bg-slate-950/60 border border-slate-800 text-slate-300 gap-2`}>
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-400" />
          <span>Extracting CHIRPS Botswana precipitation grid...</span>
        </div>
      )}

      {data && (
        <>
          {/* Data-quality & baseline caution notices */}
          {(data.insufficientBaseline || (data.incompleteMonths?.length ?? 0) > 0) && (
            <div className="p-2 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px] flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                {data.incompleteMonths && data.incompleteMonths.length > 0 && (
                  <div>
                    Incomplete calendar month(s) flagged: <span className="font-mono">{data.incompleteMonths.join(', ')}</span>.
                  </div>
                )}
                {data.insufficientBaseline && (
                  <div>
                    Insufficient matched-month baseline observations ({data.monthlySummary.baselineMatchedMonths ?? 0} matched). Anomaly may be unavailable or provisional.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
            <div className="p-2 rounded-lg bg-slate-950/80 border border-slate-800">
              <div className="font-sans text-[11px] text-slate-400">{daysWindow}d Site Depth</div>
              <div className="text-sm font-semibold text-sky-300">
                {data.dailySummary.assetTotalMm ?? '—'}{' '}
                <span className="text-[11px] font-normal text-slate-400">mm</span>
              </div>
              <div className="text-[10px] text-slate-400">
                Latest {data.dailySummary.assetLatestMm ?? '—'} mm/d
                {data.dailySummary.assetValidDays !== undefined ? ` · ${data.dailySummary.assetValidDays}d valid` : ''}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-slate-950/80 border border-slate-800">
              <div className="font-sans text-[11px] text-slate-400">Botswana {daysWindow}d Mean</div>
              <div className="text-sm font-semibold text-slate-100">
                {data.dailySummary.botswanaMeanTotalMm ?? '—'}{' '}
                <span className="text-[11px] font-normal text-slate-400">mm</span>
              </div>
              <div className="text-[10px] text-slate-400">
                Peak {data.dailySummary.botswanaPeakMm ?? '—'} mm/d (ADM0)
              </div>
            </div>
            <div className="p-2 rounded-lg bg-slate-950/80 border border-slate-800">
              <div className="font-sans text-[11px] text-slate-400">12-Mo Total</div>
              <div className="text-sm font-semibold text-teal-300">
                {data.monthlySummary.asset12MoTotalMm ?? '—'}{' '}
                <span className="text-[11px] font-normal text-slate-400">mm</span>
              </div>
              <div className="text-[10px] text-slate-400">
                Matched base {data.monthlySummary.baseline12MoMeanMm ?? '—'} mm
              </div>
            </div>
            <div className="p-2 rounded-lg bg-slate-950/80 border border-slate-800">
              <div className="font-sans text-[11px] text-slate-400">Baseline Anomaly</div>
              <div
                className={`text-sm font-semibold ${
                  data.monthlySummary.anomalyPct === null
                    ? 'text-slate-400'
                    : data.monthlySummary.anomalyPct < 0
                    ? 'text-amber-300'
                    : 'text-emerald-300'
                }`}
              >
                {data.monthlySummary.anomalyPct !== null
                  ? `${data.monthlySummary.anomalyPct >= 0 ? '+' : ''}${data.monthlySummary.anomalyPct}%`
                  : 'n/a'}
              </div>
              <div className="text-[10px] text-slate-400">
                {data.baselineYearsLabel ? `vs ${data.baselineYearsLabel}` : 'Matched climatology'}
              </div>
            </div>
          </div>

          {/* Sub-view Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-lg p-1">
              {(
                [
                  { id: 'daily', label: 'Daily & Accumulation' },
                  { id: 'monthly', label: '12-Mo vs Baseline' },
                  { id: 'grid', label: 'Botswana 0.25° Grid' },
                  { id: 'assets', label: `Portfolio (${data.assetExposure.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer transition ${
                    activeTab === tab.id
                      ? 'bg-[#1B7F79] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {(onViewOnGlobe || onRunPrecipitationScenario) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {onViewOnGlobe && (
                  <button
                    type="button"
                    onClick={onViewOnGlobe}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 border border-sky-500/40 hover:border-sky-400 text-sky-200 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Globe className="w-3 h-3" />
                    <span>View on Globe</span>
                  </button>
                )}
                {onRunPrecipitationScenario && (
                  <button
                    type="button"
                    onClick={() =>
                      onRunPrecipitationScenario({
                        name: `Precipitation Stress (${data.assetId} · ${suggestedDailyRain} mm/d)`,
                        rainMmPerDay: suggestedDailyRain,
                        tempDeltaC: 1,
                        durationDays: 5,
                        horizonDays: 14,
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 text-white font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>Simulate Rainfall</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {activeTab === 'daily' && dailyChartData.length > 0 && (
            <div className="space-y-1.5">
              <div className={`w-full ${compact ? 'h-40' : 'h-48'} select-none`}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={dailyChartData} margin={{ top: 6, right: 4, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis dataKey="date" stroke="#94a3b8" fontSize={10} />
                    <YAxis yAxisId="day" orientation="left" stroke="#38bdf8" fontSize={10} domain={[0, 'auto']} />
                    <YAxis yAxisId="cum" orientation="right" stroke="#2dd4bf" fontSize={10} domain={[0, 'auto']} />
                    <Tooltip
                      contentStyle={{
                        background: '#080d19',
                        border: '1px solid rgba(56,189,248,0.35)',
                        borderRadius: '8px',
                        fontSize: '11px',
                        color: '#f1f5f9',
                      }}
                    />
                    <Bar yAxisId="day" dataKey="assetMm" name="Asset daily depth (mm)" fill="#38bdf8" barSize={8} />
                    <Bar yAxisId="day" dataKey="botswanaMeanMm" name="Botswana ADM0 mean (mm)" fill="#0284c7" fillOpacity={0.55} barSize={5} />
                    <Line
                      yAxisId="cum"
                      type="monotone"
                      dataKey="cumulativeAssetMm"
                      name="Cumulative valid asset depth (mm)"
                      stroke="#2dd4bf"
                      strokeWidth={2}
                      dot={false}
                      connectNulls={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" /> Site daily depth (mm)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-sky-700" /> National cos(lat)-weighted mean (mm)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-3 h-0.5 bg-teal-400" /> Cumulative valid depth (mm)
                </span>
              </div>
            </div>
          )}

          {activeTab === 'monthly' && monthlyChartData.length > 0 && (
            <div className="space-y-1.5">
              <div className={`w-full ${compact ? 'h-40' : 'h-48'} select-none`}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={monthlyChartData} margin={{ top: 6, right: 4, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis dataKey="month" stroke="#94a3b8" fontSize={10} />
                    <YAxis stroke="#38bdf8" fontSize={10} domain={[0, 'auto']} />
                    <Tooltip
                      contentStyle={{
                        background: '#080d19',
                        border: '1px solid rgba(56,189,248,0.35)',
                        borderRadius: '8px',
                        fontSize: '11px',
                        color: '#f1f5f9',
                      }}
                    />
                    <Bar dataKey="assetMm" name="Observed month (mm)" fill="#38bdf8" barSize={10} />
                    <Bar dataKey="botswanaMeanMm" name="Botswana ADM0 mean (mm)" fill="#0369a1" fillOpacity={0.6} barSize={7} />
                    <Line
                      type="monotone"
                      dataKey="baselineAssetMm"
                      name={`Climatology ${data.baselineYearsLabel ?? ''} (mm)`}
                      stroke="#fbbf24"
                      strokeDasharray="4 4"
                      strokeWidth={1.8}
                      dot={{ r: 2 }}
                      connectNulls={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" /> Observed monthly (mm)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-3 h-0.5 border-t-2 border-dashed border-amber-400" /> {data.baselineYearsLabel ?? 'Matched'} climatology (mm)
                </span>
              </div>
            </div>
          )}

          {activeTab === 'grid' && (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-3 items-start">
                <canvas
                  ref={canvasRef}
                  width={360}
                  height={240}
                  aria-label="Botswana precipitation grid"
                  className="w-full max-w-[360px] rounded-lg border border-slate-800 bg-slate-950"
                />
                <div className="flex-1 space-y-2 text-[11px]">
                  <div className="font-medium text-slate-200">
                    Latest pass ({data.latestDailyDate}) · mm/day
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {CHIRPS_RAINFALL_RAMP.map((bin) => (
                      <div key={bin.label} className="flex items-center gap-1.5">
                        <span
                          className="w-3 h-3 rounded-sm border border-white/20 shrink-0"
                          style={{ backgroundColor: bin.swatch }}
                        />
                        <span className="text-slate-300">{bin.label}</span>
                      </div>
                    ))}
                  </div>
                  <p className="text-slate-400 leading-snug">
                    19.5°E–29.8°E, 27.5°S–17.5°S · {data.regionalCells.length} aggregated {analysisResLabel} cells from native {nativeResLabel} COGs
                    {data.boundaryMaskSource ? ' · Botswana ADM0 masked' : ''}.
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'assets' && (
            <div className="overflow-x-auto max-h-56 border border-slate-800 rounded-lg">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="bg-slate-900/90 border-b border-slate-800 text-slate-300 sticky top-0">
                  <tr>
                    <th className="py-1.5 px-2.5 font-medium">Asset</th>
                    <th className="py-1.5 px-2 font-medium">Latest (mm/d)</th>
                    <th className="py-1.5 px-2 font-medium">{daysWindow}d Total</th>
                    <th className="py-1.5 px-2 font-medium">12-Mo Total</th>
                    <th className="py-1.5 px-2 font-medium">Anomaly</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                  {data.assetExposure.map((row) => {
                    const isSelected = row.assetId === data.assetId;
                    return (
                      <tr
                        key={row.assetId}
                        onClick={() => onSelectAsset?.(row.assetId)}
                        className={`${
                          onSelectAsset ? 'cursor-pointer' : ''
                        } ${isSelected ? 'bg-[#1B7F79]/20 text-white' : 'hover:bg-slate-900/40 text-slate-300'}`}
                      >
                        <td className="py-1.5 px-2.5 font-sans">
                          <span className="font-mono text-teal-300 mr-1.5">{row.assetId}</span>
                          <span>{row.assetName}</span>
                        </td>
                        <td className="py-1.5 px-2">{row.latestDailyMm ?? '—'}</td>
                        <td className="py-1.5 px-2 text-sky-300">{row.accumulationDailyMm ?? '—'}</td>
                        <td className="py-1.5 px-2">{row.annualTotalMm !== null ? `${row.annualTotalMm} mm` : '—'}</td>
                        <td
                          className={`py-1.5 px-2 ${
                            row.anomalyPct === null
                              ? 'text-slate-400'
                              : row.anomalyPct < 0
                              ? 'text-amber-300'
                              : 'text-emerald-300'
                          }`}
                        >
                          {row.anomalyPct !== null
                            ? `${row.anomalyPct >= 0 ? '+' : ''}${row.anomalyPct}%`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Technical Provenance, Methodology & Raster Metadata Footer */}
          <div className="pt-1.5 border-t border-slate-800 text-[10px] text-slate-400 leading-relaxed space-y-0.5">
            <div>
              <span className="text-slate-300 font-medium">Source &amp; Licence:</span> {data.attribution}
            </div>
            <div>
              <span className="text-slate-300 font-medium">Methodology:</span>{' '}
              Native {nativeResLabel} → analysis {analysisResLabel}
              {data.boundaryMaskSource ? ` · Mask: ${data.boundaryMaskSource}` : ''}
              {data.baselineMethodology ? ` · ${data.baselineMethodology}` : ''}
            </div>
            {data.rasterMetadata && (
              <div className="font-mono text-[10px] text-slate-500">
                COG: {data.rasterMetadata.width}×{data.rasterMetadata.height} float32 ({data.rasterMetadata.crs}) ·
                nodata={data.rasterMetadata.nodataValue} · comp={data.rasterMetadata.compression} ·
                pred={data.rasterMetadata.predictor} · scale={data.rasterMetadata.scaleXDeg.toFixed(5)}° ·
                tiles={data.rasterMetadata.tilesLoaded} ({data.rasterMetadata.tileSize})
              </div>
            )}
            <div>
              {data.limitationNote}
              {data.migrationStatus
                ? ` Active: ${data.migrationStatus.activeVersion}. ${data.migrationStatus.v2RetirementNote} Verified v3.0 daily mirror: ${data.migrationStatus.v3EndpointVerified ? 'yes' : 'no'} (monthly mirror: ${data.migrationStatus.v3MonthlyMirrorAvailable ? 'yes' : 'no'}).`
                : ''}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
