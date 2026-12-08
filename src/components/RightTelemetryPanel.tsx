import React from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { AlertTriangle, Check, CheckCircle2, MapPin, Sparkles, X } from 'lucide-react';
import type {
  AlertStatus,
  AssetRecord,
  OverviewPayload,
  UnifiedAlert,
} from '../types/gcdtp';

interface RightTelemetryPanelProps {
  selectedAsset: AssetRecord | null;
  overview: OverviewPayload | null;
  alerts: UnifiedAlert[];
  onUpdateAlertStatus: (id: string, status: AlertStatus) => void;
  onClearAsset: () => void;
  onSelectAssetById?: (assetId: string) => void;
  onClose?: () => void;
}

export const RightTelemetryPanel: React.FC<RightTelemetryPanelProps> = ({
  selectedAsset,
  overview,
  alerts,
  onUpdateAlertStatus,
  onClearAsset,
  onSelectAssetById,
  onClose,
}) => {
  const activeAlerts = alerts.filter((a) => a.status !== 'resolved');
  const todayStr = new Date().toISOString().slice(0, 10);

  // Pick selected asset or highest-risk asset from live DB for the 14d history + 7d outlook chart
  const chartAssetId = React.useMemo(() => {
    if (selectedAsset) return selectedAsset.asset_id;
    if (!overview?.assets?.length) return 'WAT-002';
    const sorted = [...overview.assets].sort(
      (a, b) =>
        (overview.latestScores[b.id]?.compositeRisk ?? 0) -
        (overview.latestScores[a.id]?.compositeRisk ?? 0)
    );
    return sorted[0]?.id ?? 'WAT-002';
  }, [selectedAsset, overview]);

  const twinAsset = overview?.assets?.find((a) => a.id === chartAssetId) ?? null;
  const latestScore = overview?.latestScores?.[chartAssetId] ?? null;
  const obsSeries = overview?.observationsByAsset?.[chartAssetId] ?? [];
  const scoreSeries = overview?.scoresByAsset?.[chartAssetId] ?? [];

  const latestObs =
    obsSeries.find((o) => o.date === todayStr) ??
    obsSeries.filter((o) => !o.isForecast).slice(-1)[0] ??
    obsSeries[0] ??
    null;

  const chartData = React.useMemo(() => {
    const scoreByDate = new Map(scoreSeries.map((s) => [s.date, s]));
    return obsSeries.map((obs) => {
      const sc = scoreByDate.get(obs.date);
      return {
        date: obs.date.slice(5), // MM-DD
        fullDate: obs.date,
        isForecast: obs.isForecast,
        precipMm: obs.precipMm ?? 0,
        floodIndex: sc?.floodIndex ?? 0,
        droughtIndex: sc?.droughtIndex ?? 0,
        heatIndex: sc?.heatIndex ?? 0,
        waterStoreMm: sc?.waterStoreMm ?? 0,
      };
    });
  }, [obsSeries, scoreSeries]);

  const todayTick =
    chartData.find((d) => d.fullDate === todayStr)?.date ??
    chartData.filter((d) => !d.isForecast).slice(-1)[0]?.date;

  return (
    <div className="flex flex-col w-full h-full bg-[#040e1a]/96 backdrop-blur-md border border-slate-800 rounded-xl max-md:rounded-none overflow-hidden shadow-2xl text-slate-200">
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#D9A441] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-display font-semibold text-white truncate">
              Telemetry &amp; Insights
            </h2>
            <p className="text-xs text-slate-300 truncate">
              {latestObs
                ? `Source: ${latestObs.source} · ${latestObs.fetchedAt.slice(0, 16).replace('T', ' ')}`
                : 'Awaiting synced observations'}
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Telemetry Panel"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* Selected or Lead Asset Live Risk Summary */}
        <div className="bg-slate-900/70 border border-slate-800 p-4 rounded-xl space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-sky-300 font-semibold shrink-0">
                {selectedAsset ? 'Selected asset' : 'Highest-risk focus'}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-slate-300 shrink-0">{chartAssetId}</span>
            </div>
            {selectedAsset && (
              <button
                type="button"
                onClick={onClearAsset}
                className="text-slate-200 hover:text-white text-xs hover:bg-slate-800 border border-slate-700 px-2.5 py-1 rounded-lg transition cursor-pointer shrink-0"
              >
                Clear focus
              </button>
            )}
          </div>

          <div>
            <h3 className="font-display font-semibold text-slate-100 text-base leading-tight">
              {twinAsset?.name ?? selectedAsset?.name ?? chartAssetId}
            </h3>
            <p className="text-slate-300 text-xs mt-1">
              {twinAsset?.sector ?? selectedAsset?.category} ·{' '}
              {twinAsset?.location ?? selectedAsset?.location}
              {twinAsset?.coordApprox ? ' (approx. coords)' : ''}
            </p>
          </div>

          {latestScore ? (
            <div className="grid grid-cols-4 gap-2 border-y border-slate-800 py-3 font-mono text-center tabular-nums">
              <div>
                <div className="font-sans text-xs text-slate-300">Composite</div>
                <div
                  className={`text-sm font-semibold mt-1 ${
                    latestScore.compositeRisk >= 75
                      ? 'text-rose-400'
                      : latestScore.compositeRisk >= 55
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {latestScore.compositeRisk}/100
                </div>
              </div>
              <div className="border-l border-slate-800">
                <div className="font-sans text-xs text-slate-300">Flood</div>
                <div className="text-sm font-semibold text-sky-300 mt-1">
                  {latestScore.floodIndex}
                </div>
              </div>
              <div className="border-l border-slate-800">
                <div className="font-sans text-xs text-slate-300">Drought</div>
                <div className="text-sm font-semibold text-amber-300 mt-1">
                  {latestScore.droughtIndex}
                </div>
              </div>
              <div className="border-l border-slate-800">
                <div className="font-sans text-xs text-slate-300">Heat</div>
                <div className="text-sm font-semibold text-rose-300 mt-1">
                  {latestScore.heatIndex}
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-slate-300">
              No computed risk scores in database yet.
            </div>
          )}

          {latestObs && (
            <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums bg-slate-950/60 border border-slate-800 rounded-lg p-2.5">
              <div>
                <span className="font-sans text-slate-400 block">Rain ({latestObs.date.slice(5)})</span>
                <span className="text-slate-100">{latestObs.precipMm ?? 'n/a'} mm</span>
              </div>
              <div>
                <span className="font-sans text-slate-400 block">Max temp</span>
                <span className="text-slate-100">{latestObs.tempMaxC ?? 'n/a'} °C</span>
              </div>
              <div>
                <span className="font-sans text-slate-400 block">Water store</span>
                <span className="text-slate-100">{latestScore?.waterStoreMm ?? 'n/a'} mm</span>
              </div>
            </div>
          )}
        </div>

        {/* Live 14-day History + 7-day Forecast Chart */}
        <div className="bg-slate-900/60 border border-slate-800 p-3.5 rounded-xl space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-semibold text-slate-100 text-xs">
                14-day observed &amp; 7-day outlook ({chartAssetId})
              </h3>
              <p className="text-slate-300 text-xs mt-0.5">
                Rainfall bars, hazard indices, and dashed water store (mm)
              </p>
            </div>
          </div>

          {chartData.length === 0 ? (
            <div className="h-36 flex items-center justify-center bg-slate-950/60 rounded-lg border border-slate-800 text-slate-400">
              Unavailable — sync Open-Meteo data to plot history and outlook.
            </div>
          ) : (
            <>
              <div className="w-full h-44 select-none">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={chartData}
                    margin={{ top: 8, right: 6, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.12)" />
                    <XAxis dataKey="date" stroke="#94a3b8" fontSize={12} />
                    <YAxis stroke="#94a3b8" fontSize={12} domain={[0, 'auto']} />
                    <Tooltip
                      contentStyle={{
                        background: '#080d19',
                        border: '1px solid rgba(148,163,184,0.25)',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#f1f5f9',
                      }}
                    />
                    {todayTick && (
                      <ReferenceLine
                        x={todayTick}
                        stroke="#D9A441"
                        strokeDasharray="3 3"
                        label={{ value: 'Today', fill: '#D9A441', fontSize: 12, position: 'top' }}
                      />
                    )}
                    <Bar dataKey="precipMm" name="Rain (mm)" fill="#38bdf8" barSize={8} />
                    <Line
                      type="monotone"
                      dataKey="floodIndex"
                      stroke="#60a5fa"
                      dot={false}
                      strokeWidth={1.8}
                      name="Flood index"
                    />
                    <Line
                      type="monotone"
                      dataKey="droughtIndex"
                      stroke="#f59e0b"
                      dot={false}
                      strokeWidth={1.8}
                      name="Drought index"
                    />
                    <Line
                      type="monotone"
                      dataKey="heatIndex"
                      stroke="#fb7185"
                      dot={false}
                      strokeWidth={1.8}
                      name="Heat index"
                    />
                    <Line
                      type="monotone"
                      dataKey="waterStoreMm"
                      stroke="#2dd4bf"
                      strokeDasharray="4 4"
                      dot={false}
                      strokeWidth={1.8}
                      name="Water store (mm)"
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-300 pt-1">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" /> Rain (mm)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-blue-400" /> Flood
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-amber-400" /> Drought
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-rose-400" /> Heat
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-0.5 border-t-2 border-dashed border-teal-400" /> Water store
                </span>
              </div>
            </>
          )}
        </div>

        {/* Unified Active Alerts (single entity shared with header Bell panel) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-[#D9A441]" />
              <span>Active alerts</span>
            </span>
            <span className="font-mono text-xs text-[#D9A441] tabular-nums">
              {activeAlerts.length} open
            </span>
          </div>

          {activeAlerts.length === 0 ? (
            <div className="p-3 bg-slate-900/60 border border-slate-800 rounded-xl text-xs text-slate-300">
              No active threshold alerts across the 7-day window.
            </div>
          ) : (
            activeAlerts.map((alert) => (
              <div
                key={alert.id}
                className="p-3 bg-slate-900/60 border border-slate-800 rounded-xl space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded border capitalize ${
                        alert.severity === 'critical'
                          ? 'bg-red-500/10 text-red-300 border-red-500/30'
                          : alert.severity === 'high'
                          ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                          : 'bg-sky-500/10 text-sky-300 border-sky-500/30'
                      }`}
                    >
                      {alert.severity}
                    </span>
                    <span className="font-medium text-slate-100 truncate">
                      {alert.assetName}
                    </span>
                  </div>
                  <span className="font-mono text-xs text-slate-300 shrink-0">
                    {alert.assetId}
                  </span>
                </div>

                <p className="text-xs text-slate-200 leading-relaxed">{alert.message}</p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-slate-300">
                    Risk <span className="font-mono tabular-nums">{alert.riskIndex}/100</span> ·{' '}
                    <span className="capitalize">{alert.status}</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectAssetById?.(alert.assetId)}
                      className="px-2.5 py-1 bg-slate-950 border border-slate-700 hover:border-[#1B7F79] rounded-lg text-xs font-medium text-teal-300 hover:text-white flex items-center gap-1 cursor-pointer transition"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Focus</span>
                    </button>
                    {alert.status === 'open' && (
                      <button
                        type="button"
                        onClick={() => onUpdateAlertStatus(alert.id, 'acknowledged')}
                        className="px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer"
                        title="Acknowledge alert"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Ack</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onUpdateAlertStatus(alert.id, 'resolved')}
                      className="px-2 py-1 bg-emerald-950/60 border border-emerald-500/35 rounded-lg text-xs text-emerald-300 hover:text-white flex items-center gap-1 cursor-pointer"
                      title="Resolve alert"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Resolve</span>
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
