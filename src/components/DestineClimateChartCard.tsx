import React, { useEffect, useMemo, useState } from 'react';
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
import { Globe, Play, RefreshCw } from 'lucide-react';
import type { DestineEra5ClimatePayload } from '../types/gcdtp';

interface DestineClimateChartCardProps {
  assetId?: string;
  lat?: number;
  lon?: number;
  cellId?: string;
  title?: string;
  externalData?: DestineEra5ClimatePayload | null;
  externalLoading?: boolean;
  externalError?: string | null;
  compact?: boolean;
  onRunScenario?: (preset: DestineEra5ClimatePayload['recommendedScenario']) => Promise<void> | void;
  onViewOnGlobe?: () => void;
}

export const DestineClimateChartCard: React.FC<DestineClimateChartCardProps> = ({
  assetId = 'WAT-002',
  lat,
  lon,
  cellId,
  title,
  externalData,
  externalLoading,
  externalError,
  compact = false,
  onRunScenario,
  onViewOnGlobe,
}) => {
  const isControlled = externalData !== undefined;
  const [fetched, setFetched] = useState<DestineEra5ClimatePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const hasCoords = typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon);

  useEffect(() => {
    if (isControlled) return;
    let active = true;
    setLoading(true);
    setError(null);

    const qs = hasCoords
      ? `lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}${
          cellId ? `&cellId=${encodeURIComponent(cellId)}` : ''
        }${title ? `&name=${encodeURIComponent(title)}` : ''}`
      : `assetId=${encodeURIComponent(assetId)}`;

    fetch(`/api/destine/climate?${qs}`)
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as
          | (DestineEra5ClimatePayload & { error?: string })
          | null;
        if (!res.ok || !json?.months) {
          throw new Error(json?.error || `DestinE Zarr HTTP ${res.status}`);
        }
        return json;
      })
      .then((payload) => {
        if (active) {
          setFetched(payload);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setFetched(null);
          setError(err instanceof Error ? err.message : 'DestinE Zarr unavailable');
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [isControlled, hasCoords, lat, lon, cellId, title, assetId, retryNonce]);

  const data = isControlled ? externalData : fetched;
  const isLoading = isControlled ? Boolean(externalLoading) : loading;
  const errMsg = isControlled ? externalError : error;

  const chartPoints = useMemo(() => {
    if (!data?.months?.length) return [];
    return data.months.map((m) => ({
      month: m.month.slice(2),
      fullMonth: m.month,
      tempC: m.tempC,
      baselineTempC: m.baselineTempC,
      precipMm: m.precipMm,
      baselinePrecipMm: m.baselinePrecipMm,
    }));
  }, [data]);

  return (
    <div className="bg-slate-900/65 border border-sky-500/30 rounded-xl p-3.5 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sky-300 font-semibold">
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              DestinE ERA5-Land 12-Month Climate ({data?.assetId ?? cellId ?? assetId})
            </span>
          </div>
          <p className="text-slate-400 text-[11px] truncate mt-0.5">
            {data
              ? `${data.gridLat}°, ${data.gridLon}° · Baseline ${data.baselinePeriod}`
              : 'Streaming Zarr v3 reanalysis from api.earthdatahub.destine.eu'}
          </p>
        </div>
        {data && (
          <span className="px-2 py-0.5 rounded border border-sky-500/35 bg-sky-950/60 font-mono text-[11px] text-sky-200 shrink-0">
            {data.latestMonth}
          </span>
        )}
      </div>

      {isLoading && !data ? (
        <div className={`${compact ? 'h-36' : 'h-44'} flex items-center justify-center bg-slate-950/60 rounded-lg border border-slate-800 text-slate-300 gap-2`}>
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-400" />
          <span>Streaming DestinE ERA5-Land Zarr...</span>
        </div>
      ) : errMsg && !data ? (
        <div className="p-3 bg-rose-950/40 border border-rose-500/40 rounded-lg text-rose-200 flex items-center justify-between gap-2">
          <span className="truncate">{errMsg}</span>
          {!isControlled && (
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-xs text-slate-100 hover:text-white cursor-pointer shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      ) : data && chartPoints.length > 0 ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono tabular-nums">
            <div className="p-2 rounded bg-slate-950/75 border border-slate-800">
              <span className="font-sans text-[11px] text-slate-400 block">12-mo T2m</span>
              <span className="text-slate-100 font-semibold">{data.latest12MeanTempC} °C</span>
            </div>
            <div className="p-2 rounded bg-slate-950/75 border border-slate-800">
              <span className="font-sans text-[11px] text-slate-400 block">Temp Δ</span>
              <span className={`font-semibold ${(data.tempAnomalyC ?? 0) >= 0 ? 'text-amber-300' : 'text-sky-300'}`}>
                {data.tempAnomalyC !== null
                  ? `${data.tempAnomalyC >= 0 ? '+' : ''}${data.tempAnomalyC} °C`
                  : 'n/a'}
              </span>
            </div>
            <div className="p-2 rounded bg-slate-950/75 border border-slate-800">
              <span className="font-sans text-[11px] text-slate-400 block">Annual Rain</span>
              <span className="text-sky-200 font-semibold">{data.latest12TotalPrecipMm} mm</span>
            </div>
            <div className="p-2 rounded bg-slate-950/75 border border-slate-800">
              <span className="font-sans text-[11px] text-slate-400 block">Precip Δ</span>
              <span className={`font-semibold ${(data.precipAnomalyPct ?? 0) < 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
                {data.precipAnomalyPct !== null
                  ? `${data.precipAnomalyPct >= 0 ? '+' : ''}${data.precipAnomalyPct}%`
                  : 'n/a'}
              </span>
            </div>
          </div>

          <div className={`w-full ${compact ? 'h-40' : 'h-48'} select-none`}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartPoints} margin={{ top: 8, right: 2, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis dataKey="month" stroke="#94a3b8" fontSize={10} />
                <YAxis
                  yAxisId="precip"
                  orientation="left"
                  stroke="#38bdf8"
                  fontSize={10}
                  domain={[0, 'auto']}
                />
                <YAxis
                  yAxisId="temp"
                  orientation="right"
                  stroke="#fbbf24"
                  fontSize={10}
                  domain={['auto', 'auto']}
                />
                <Tooltip
                  contentStyle={{
                    background: '#080d19',
                    border: '1px solid rgba(56,189,248,0.35)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#f1f5f9',
                  }}
                />
                <Bar
                  yAxisId="precip"
                  dataKey="baselinePrecipMm"
                  name="Baseline rain (mm)"
                  fill="#0369a1"
                  fillOpacity={0.32}
                  barSize={7}
                />
                <Bar
                  yAxisId="precip"
                  dataKey="precipMm"
                  name="Observed rain (mm)"
                  fill="#38bdf8"
                  barSize={7}
                />
                <Line
                  yAxisId="temp"
                  type="monotone"
                  dataKey="baselineTempC"
                  stroke="#94a3b8"
                  strokeDasharray="4 4"
                  dot={false}
                  strokeWidth={1.6}
                  name="Baseline T2m (°C)"
                />
                <Line
                  yAxisId="temp"
                  type="monotone"
                  dataKey="tempC"
                  stroke="#f59e0b"
                  dot={{ r: 2 }}
                  strokeWidth={2}
                  name="Observed T2m (°C)"
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-300">
            <div className="flex flex-wrap gap-2.5">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" /> Precip (mm)
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-sky-700/60" /> Baseline mm
              </span>
              <span className="flex items-center gap-1">
                <span className="w-3 h-0.5 bg-amber-400" /> T2m (°C)
              </span>
              <span className="flex items-center gap-1">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-slate-400" /> Baseline °C
              </span>
            </div>

            {(onRunScenario || onViewOnGlobe) && (
              <div className="flex items-center gap-1.5">
                {onViewOnGlobe && (
                  <button
                    type="button"
                    onClick={onViewOnGlobe}
                    className="px-2.5 py-1 rounded-lg bg-slate-950 border border-sky-500/40 hover:border-sky-400 text-sky-200 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Globe className="w-3 h-3" />
                    <span>View Heatmap on Globe</span>
                  </button>
                )}
                {onRunScenario && (
                  <button
                    type="button"
                    onClick={() => void onRunScenario(data.recommendedScenario)}
                    className="px-2.5 py-1 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 text-white font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>Run Anomaly Scenario</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
};
