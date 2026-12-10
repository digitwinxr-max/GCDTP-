import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Compass,
  Database,
  Layers,
  PlayCircle,
  X,
} from 'lucide-react';
import type {
  AlertLogRecord,
  AlertStatus,
  AssetRecord,
  InspectedPolygonInfo,
  OverviewPayload,
  UnifiedAlert,
} from '../types/gcdtp';
import { RightTelemetryPanel } from './RightTelemetryPanel';

export type ContextPanelTab = 'overview' | 'timeline' | 'lineage' | 'actions';

interface ContextPanelProps {
  selectedAsset: AssetRecord | null;
  inspectedPolygon: InspectedPolygonInfo | null;
  overview: OverviewPayload | null;
  alerts: UnifiedAlert[];
  alertLogs: AlertLogRecord[];
  onUpdateAlertStatus: (id: string, status: AlertStatus, actor?: string, note?: string) => void;
  onClearSelection: () => void;
  onSelectAssetById: (assetId: string) => void;
  onOpenAdvisor: () => void;
  onOpenSimulationLab: () => void;
  onOpenSourcesModal: () => void;
  onClose: () => void;
  activeTab?: ContextPanelTab;
  onChangeTab?: (tab: ContextPanelTab) => void;
}

function formatSyncAge(lastSyncAt: string | null | undefined): string {
  if (!lastSyncAt) return 'not yet synced';
  const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(lastSyncAt)) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin === 1) return '1 min ago';
  if (diffMin < 60) return `${diffMin} min ago`;
  const hrs = Math.round(diffMin / 60);
  return `${hrs}h ago`;
}

export const ContextPanel: React.FC<ContextPanelProps> = ({
  selectedAsset,
  inspectedPolygon,
  overview,
  alerts,
  alertLogs,
  onUpdateAlertStatus,
  onClearSelection,
  onSelectAssetById,
  onOpenAdvisor,
  onOpenSimulationLab,
  onOpenSourcesModal,
  onClose,
  activeTab: controlledTab,
  onChangeTab,
}) => {
  const [localTab, setLocalTab] = useState<ContextPanelTab>('overview');
  const activeTab = controlledTab ?? localTab;
  const setActiveTab = onChangeTab ?? setLocalTab;

  const portfolioSummary = useMemo(() => {
    const assets = overview?.assets ?? [];
    const latestScores = overview?.latestScores ?? {};
    const counts = { critical: 0, high: 0, moderate: 0, low: 0 };
    const ranked = assets
      .map((asset) => {
        const sc = latestScores[asset.id];
        const level = sc?.riskLevel ?? 'low';
        counts[level]++;
        return { asset, score: sc };
      })
      .sort((a, b) => (b.score?.compositeRisk ?? 0) - (a.score?.compositeRisk ?? 0));

    const openAlerts = alerts.filter((a) => a.status === 'open').length;
    return {
      totalAssets: assets.length,
      counts,
      openAlerts,
      topAssets: ranked.slice(0, 3),
    };
  }, [overview, alerts]);

  const headerTitle = selectedAsset
    ? selectedAsset.asset.name
    : inspectedPolygon
    ? inspectedPolygon.title
    : 'Portfolio Context';

  const headerSubtitle = selectedAsset
    ? `${selectedAsset.asset.id} · ${selectedAsset.asset.sector}`
    : inspectedPolygon
    ? `${inspectedPolygon.polygonId} · ${inspectedPolygon.layer}`
    : `${portfolioSummary.totalAssets} assets · ${overview?.syncMode ?? 'no-data'} (${formatSyncAge(overview?.lastSyncAt)})`;

  const selectedLatestObs = useMemo(() => {
    if (!selectedAsset || !overview?.observationsByAsset) return null;
    const rows = overview.observationsByAsset[selectedAsset.asset.id] ?? [];
    const todayStr = new Date().toISOString().slice(0, 10);
    return (
      rows.find((o) => o.date === todayStr) ??
      rows.filter((o) => !o.isForecast).slice(-1)[0] ??
      rows[0] ??
      null
    );
  }, [selectedAsset, overview]);

  const tabs: Array<{ id: ContextPanelTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'lineage', label: 'Lineage' },
    { id: 'actions', label: 'Actions' },
  ];

  return (
    <aside
      id="context-panel"
      aria-label="Context inspector"
      className="flex flex-col w-full h-full bg-[#040e1a]/98 border-l border-slate-800 text-slate-200 overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/75 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-4 h-4 text-[#1B7F79] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-display font-semibold text-white truncate">
              {headerTitle}
            </h2>
            <p className="text-xs text-slate-300 truncate">{headerSubtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {(selectedAsset || inspectedPolygon) && (
            <button
              type="button"
              onClick={onClearSelection}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:text-white cursor-pointer whitespace-nowrap"
            >
              Portfolio
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Context Panel"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 4 Panel Tabs */}
      <div
        role="tablist"
        aria-label="Context panel sections"
        className="grid grid-cols-4 border-b border-slate-800 bg-slate-950/50 shrink-0"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`context-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] px-2 text-xs font-medium border-b-2 transition cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-[#1B7F79] text-teal-200 bg-slate-900/70'
                  : 'border-transparent text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto text-xs">
        {activeTab === 'overview' && (
          <div className="p-4 space-y-4">
            {selectedAsset ? (
              <>
                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs text-sky-300 font-semibold">Selected asset</div>
                      <h3 className="font-display font-semibold text-base text-white mt-0.5">
                        {selectedAsset.asset.name}
                      </h3>
                      <p className="text-xs text-slate-300 mt-0.5">
                        {selectedAsset.asset.location} ({selectedAsset.asset.lat.toFixed(3)}°,{' '}
                        {selectedAsset.asset.lon.toFixed(3)}°)
                      </p>
                    </div>
                  </div>

                  {selectedAsset.score ? (
                    <div className="grid grid-cols-4 gap-2 border-y border-slate-800 py-3 font-mono text-center tabular-nums">
                      <div>
                        <span className="font-sans text-xs text-slate-300 block">Composite</span>
                        <span
                          className={`text-sm font-semibold mt-1 block ${
                            selectedAsset.score.compositeRisk >= 75
                              ? 'text-rose-400'
                              : selectedAsset.score.compositeRisk >= 55
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {selectedAsset.score.compositeRisk}/100
                        </span>
                      </div>
                      <div className="border-l border-slate-800">
                        <span className="font-sans text-xs text-slate-300 block">Flood</span>
                        <span className="text-sm font-semibold text-sky-300 mt-1 block">
                          {selectedAsset.score.floodIndex}
                        </span>
                      </div>
                      <div className="border-l border-slate-800">
                        <span className="font-sans text-xs text-slate-300 block">Drought</span>
                        <span className="text-sm font-semibold text-amber-300 mt-1 block">
                          {selectedAsset.score.droughtIndex}
                        </span>
                      </div>
                      <div className="border-l border-slate-800">
                        <span className="font-sans text-xs text-slate-300 block">Heat</span>
                        <span className="text-sm font-semibold text-rose-300 mt-1 block">
                          {selectedAsset.score.heatIndex}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-slate-300">
                      No risk score computed for this asset yet.
                    </div>
                  )}

                  {selectedLatestObs && (
                    <div className="grid grid-cols-3 gap-2 font-mono tabular-nums bg-slate-950/60 border border-slate-800 rounded-lg p-2.5">
                      <div>
                        <span className="font-sans text-slate-400 block">
                          Rain ({selectedLatestObs.date.slice(5)})
                        </span>
                        <span className="text-slate-100">
                          {selectedLatestObs.precipMm ?? 'n/a'} mm
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-400 block">Max temp</span>
                        <span className="text-slate-100">
                          {selectedLatestObs.tempMaxC ?? 'n/a'} °C
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-400 block">Water store</span>
                        <span className="text-slate-100">
                          {selectedAsset.score?.waterStoreMm ?? 'n/a'} mm
                        </span>
                      </div>
                    </div>
                  )}

                  {selectedAsset.asset.notes && (
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {selectedAsset.asset.notes}
                    </p>
                  )}
                </div>
              </>
            ) : inspectedPolygon ? (
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                <div>
                  <div className="font-mono text-xs text-teal-300">
                    {inspectedPolygon.polygonId} · {inspectedPolygon.layer}
                  </div>
                  <h3 className="font-display font-semibold text-base text-white mt-0.5">
                    {inspectedPolygon.title}
                  </h3>
                  {(inspectedPolygon.subtitle || inspectedPolygon.areaKm2) && (
                    <p className="text-xs text-slate-300 mt-0.5">
                      {inspectedPolygon.subtitle}
                      {inspectedPolygon.subtitle && inspectedPolygon.areaKm2 ? ' · ' : ''}
                      {inspectedPolygon.areaKm2
                        ? `${Math.round(inspectedPolygon.areaKm2).toLocaleString()} km²`
                        : ''}
                    </p>
                  )}
                </div>

                {inspectedPolygon.record ? (
                  <div className="space-y-2.5 font-mono tabular-nums">
                    <div className="grid grid-cols-4 gap-1.5 text-center bg-slate-950/70 border border-slate-800 rounded-lg p-2.5">
                      <div>
                        <span className="font-sans text-slate-400 block">Comp</span>
                        <span className="text-white font-semibold">
                          {inspectedPolygon.record.composite}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-400 block">Flood</span>
                        <span className="text-sky-300 font-semibold">
                          {inspectedPolygon.record.flood}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-400 block">Drought</span>
                        <span className="text-amber-300 font-semibold">
                          {inspectedPolygon.record.drought}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-400 block">Heat</span>
                        <span className="text-rose-300 font-semibold">
                          {inspectedPolygon.record.heat}
                        </span>
                      </div>
                    </div>

                    <div className="bg-slate-950/60 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
                      <div className="flex justify-between text-slate-300">
                        <span className="font-sans">Rain / Tmax</span>
                        <span>
                          {inspectedPolygon.record.precipMm ?? '—'} mm ·{' '}
                          {inspectedPolygon.record.tempMaxC ?? '—'} °C
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-300">
                        <span className="font-sans">ERA5 Δ / Inflow</span>
                        <span>
                          {inspectedPolygon.record.anomalyC !== null
                            ? `${inspectedPolygon.record.anomalyC >= 0 ? '+' : ''}${inspectedPolygon.record.anomalyC}°C`
                            : '—'}{' '}
                          · {inspectedPolygon.record.inflowM3s ?? '—'} m³/s
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-300">
                        <span className="font-sans">SPI / Water store</span>
                        <span>
                          {inspectedPolygon.record.spi ?? '—'} ·{' '}
                          {inspectedPolygon.record.waterStoreMm ?? '—'} mm
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-slate-400 font-sans">
                      Source: {inspectedPolygon.record.source} ·{' '}
                      {inspectedPolygon.record.fetchedAt.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-300">
                    No stored DB observation row for this footprint.
                  </p>
                )}

                {inspectedPolygon.isOkavango && (
                  <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/35 text-xs text-amber-200 leading-snug">
                    Okavango seasonal flood pulse — tracked separately from convective flash-flood alerts.
                  </div>
                )}
              </div>
            ) : (
              /* Portfolio Empty Selection Summary */
              <div className="space-y-4">
                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Portfolio risk summary</span>
                    <span className="font-mono text-xs text-teal-300 capitalize">
                      {overview?.syncMode ?? 'no-data'} · {formatSyncAge(overview?.lastSyncAt)}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-center font-mono tabular-nums">
                    <div className="bg-slate-950/80 border border-rose-500/30 rounded-lg p-2">
                      <span className="font-sans text-xs text-rose-300 block">Critical</span>
                      <span className="text-sm font-semibold text-white">
                        {portfolioSummary.counts.critical}
                      </span>
                    </div>
                    <div className="bg-slate-950/80 border border-amber-500/30 rounded-lg p-2">
                      <span className="font-sans text-xs text-amber-300 block">High</span>
                      <span className="text-sm font-semibold text-white">
                        {portfolioSummary.counts.high}
                      </span>
                    </div>
                    <div className="bg-slate-950/80 border border-sky-500/30 rounded-lg p-2">
                      <span className="font-sans text-xs text-sky-300 block">Moderate</span>
                      <span className="text-sm font-semibold text-white">
                        {portfolioSummary.counts.moderate}
                      </span>
                    </div>
                    <div className="bg-slate-950/80 border border-emerald-500/30 rounded-lg p-2">
                      <span className="font-sans text-xs text-emerald-300 block">Low</span>
                      <span className="text-sm font-semibold text-white">
                        {portfolioSummary.counts.low}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-950/70 border border-slate-800">
                    <span className="flex items-center gap-1.5 text-slate-200">
                      <AlertTriangle className="w-4 h-4 text-[#D9A441]" />
                      <span>Open alerts</span>
                    </span>
                    <span className="font-mono font-semibold text-[#D9A441] tabular-nums">
                      {portfolioSummary.openAlerts}
                    </span>
                  </div>
                </div>

                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-white">Top 3 highest-risk assets</h3>
                    <span className="text-xs text-slate-400">Click to inspect</span>
                  </div>
                  {portfolioSummary.topAssets.length === 0 ? (
                    <p className="text-slate-400">Loading portfolio scores...</p>
                  ) : (
                    <div className="space-y-2">
                      {portfolioSummary.topAssets.map(({ asset, score }) => {
                        const risk = score?.compositeRisk ?? 0;
                        return (
                          <button
                            key={asset.id}
                            type="button"
                            onClick={() => onSelectAssetById(asset.id)}
                            className="w-full text-left p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 hover:border-[#1B7F79] transition cursor-pointer flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-slate-100 truncate">{asset.name}</div>
                              <div className="text-xs text-slate-400 truncate">
                                {asset.id} · {asset.sector}
                              </div>
                            </div>
                            <span
                              className={`font-mono font-semibold tabular-nums px-2 py-0.5 rounded text-xs shrink-0 ${
                                risk >= 75
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : risk >= 55
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : risk >= 30
                                  ? 'bg-sky-500/15 text-sky-300'
                                  : 'bg-emerald-500/15 text-emerald-300'
                              }`}
                            >
                              {risk}/100
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'timeline' && (
          <RightTelemetryPanel
            sectionMode="timeline"
            selectedAsset={selectedAsset}
            overview={overview}
            alerts={alerts}
            alertLogs={alertLogs}
            onUpdateAlertStatus={onUpdateAlertStatus}
            onClearAsset={onClearSelection}
            onSelectAssetById={onSelectAssetById}
          />
        )}

        {activeTab === 'lineage' && (
          <div className="p-4 space-y-3">
            <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-teal-300 font-semibold">
                <Database className="w-4 h-4 shrink-0" />
                <span>Data Lineage &amp; Provenance</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Full interactive provenance graph and upstream sensor lineage view is scheduled for Sprint 5. Current selection provenance is read directly from SQLite records below:
              </p>
              <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 space-y-1.5 text-xs font-mono">
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Sync mode</span>
                  <span className="text-slate-100">{overview?.syncMode ?? 'no-data'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-sans text-slate-400">Last ingest</span>
                  <span className="text-slate-100 tabular-nums">
                    {overview?.lastSyncAt
                      ? overview.lastSyncAt.slice(0, 16).replace('T', ' ')
                      : 'none'}
                  </span>
                </div>
                {inspectedPolygon?.record && (
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Polygon source</span>
                    <span className="text-teal-300 truncate">{inspectedPolygon.record.source}</span>
                  </div>
                )}
                {selectedLatestObs && (
                  <div className="flex justify-between gap-2">
                    <span className="font-sans text-slate-400">Asset feed</span>
                    <span className="text-teal-300 truncate">{selectedLatestObs.source}</span>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={onOpenSourcesModal}
                className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 hover:border-[#1B7F79] text-teal-200 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <BookOpen className="w-4 h-4" />
                <span>Inspect Sources &amp; Licences</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'actions' && (
          <div className="space-y-2">
            <div className="px-4 pt-4 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onOpenAdvisor}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/90 text-white font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Compass className="w-4 h-4" />
                  <span>Ask AI Advisor</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenSimulationLab}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-slate-100 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <PlayCircle className="w-4 h-4 text-[#D9A441]" />
                  <span>Simulate</span>
                </button>
              </div>
              {(selectedAsset || inspectedPolygon) && (
                <button
                  type="button"
                  onClick={onClearSelection}
                  className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Layers className="w-4 h-4" />
                  <span>Return to portfolio summary</span>
                </button>
              )}
            </div>

            <RightTelemetryPanel
              sectionMode="actions"
              selectedAsset={selectedAsset}
              overview={overview}
              alerts={alerts}
              alertLogs={alertLogs}
              onUpdateAlertStatus={onUpdateAlertStatus}
              onClearAsset={onClearSelection}
              onSelectAssetById={onSelectAssetById}
            />
          </div>
        )}
      </div>
    </aside>
  );
};
