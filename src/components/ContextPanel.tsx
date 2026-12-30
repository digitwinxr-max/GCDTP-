import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Compass,
  Database,
  Flame,
  Layers,
  Navigation,
  PlayCircle,
  RefreshCw,
  Satellite,
  X,
} from 'lucide-react';
import type {
  AlertLogRecord,
  AlertStatus,
  AssetFootprintRecord,
  AssetLinkRecord,
  AssetRecord,
  DataSourceRecord,
  FireHotspotRecord,
  InspectedPolygonInfo,
  OverviewPayload,
  UnifiedAlert,
} from '../types/gcdtp';
import {
  formatFireConfidenceLabel,
  formatFireProductLabel,
  formatObservationAge,
  formatSatelliteName,
  normalizeFireConfidence,
} from '../globe/fires';
import {
  getAssetCoverageLimitations,
  getAssetTier,
  isRegionalAsset,
} from '../data/assetMetadata';
import { ChirpsPrecipitationCard } from './ChirpsPrecipitationCard';
import { DestineClimateChartCard } from './DestineClimateChartCard';
import { RightTelemetryPanel } from './RightTelemetryPanel';
import { SectionInfoButton } from './SectionInfoButton';

interface AssetLineageResponse {
  link: AssetLinkRecord | null;
  footprint: AssetFootprintRecord | null;
  boundaryRecord: {
    id: string;
    name: string;
    placeType: string;
    source: string;
    license: string;
    verificationStatus: string;
    bbox: [number, number, number, number] | null;
    neededBoundarySource: string | null;
  } | null;
  sources: DataSourceRecord[];
}

export type ContextPanelTab = 'overview' | 'timeline' | 'lineage' | 'actions';

interface ContextPanelProps {
  selectedAsset: AssetRecord | null;
  selectedFire?: FireHotspotRecord | null;
  onFlyToFire?: (fire: FireHotspotRecord) => void;
  inspectedPolygon: InspectedPolygonInfo | null;
  overview: OverviewPayload | null;
  alerts: UnifiedAlert[];
  alertLogs: AlertLogRecord[];
  onUpdateAlertStatus: (id: string, status: AlertStatus, actor?: string, note?: string) => void;
  onClearSelection: () => void;
  onSelectAssetById: (assetId: string) => void;
  onOpenAdvisor: () => void;
  onOpenSectorIntelligence?: () => void;
  onOpenSimulationLab: () => void;
  onOpenSourcesModal: () => void;
  onRefreshOverview?: () => Promise<void> | void;
  onFlyToTarget?: (target: string) => void;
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
  selectedFire = null,
  onFlyToFire,
  inspectedPolygon,
  overview,
  alerts,
  alertLogs,
  onUpdateAlertStatus,
  onClearSelection,
  onSelectAssetById,
  onOpenAdvisor,
  onOpenSectorIntelligence,
  onOpenSimulationLab,
  onOpenSourcesModal,
  onRefreshOverview,
  onFlyToTarget,
  onClose,
  activeTab: controlledTab,
  onChangeTab,
}) => {
  const [localTab, setLocalTab] = useState<ContextPanelTab>('overview');
  const activeTab = controlledTab ?? localTab;
  const setActiveTab = onChangeTab ?? setLocalTab;
  const [lineageData, setLineageData] = useState<AssetLineageResponse | null>(null);
  const [lineageLoading, setLineageLoading] = useState(false);
  const [eoQuerying, setEoQuerying] = useState(false);
  const [eoQueryNotice, setEoQueryNotice] = useState<string | null>(null);

  useEffect(() => {
    if (selectedFire?.id) {
      setActiveTab('overview');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFire?.id]);

  const selectedAssetIdForLineage = selectedAsset?.asset.id ?? null;

  const handleQueryAssetEo = async (assetId: string) => {
    setEoQuerying(true);
    setEoQueryNotice(null);
    try {
      const res = await fetch(`/api/lineage/${encodeURIComponent(assetId)}/query-eo`, {
        method: 'POST',
      });
      const data = (await res.json()) as AssetLineageResponse & {
        error?: string;
        queryResult?: {
          s2Scenes?: unknown[];
          wofsScenes?: unknown[];
          errors?: string[];
        };
      };
      if (!res.ok) {
        setEoQueryNotice(data.error || `EO query failed (HTTP ${res.status})`);
      } else {
        setLineageData({
          link: data.link,
          footprint: data.footprint,
          boundaryRecord: data.boundaryRecord,
          sources: data.sources,
        });
        const s2Count = data.queryResult?.s2Scenes?.length ?? 0;
        const wofsCount = data.queryResult?.wofsScenes?.length ?? 0;
        const errList = data.queryResult?.errors ?? [];
        setEoQueryNotice(
          errList.length > 0
            ? errList.join(' · ')
            : `Synced ${s2Count} Sentinel-2 and ${wofsCount} WOfS scenes.`
        );
        await onRefreshOverview?.();
      }
    } catch (err) {
      setEoQueryNotice(err instanceof Error ? err.message : 'EO STAC query failed.');
    } finally {
      setEoQuerying(false);
    }
  };

  useEffect(() => {
    setEoQueryNotice(null);
    if (activeTab !== 'lineage' || !selectedAssetIdForLineage) {
      setLineageData(null);
      return;
    }
    let active = true;
    setLineageLoading(true);
    fetch(`/api/lineage/${encodeURIComponent(selectedAssetIdForLineage)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AssetLineageResponse | null) => {
        if (active && data) {
          setLineageData(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLineageLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, selectedAssetIdForLineage]);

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
    : selectedFire
    ? 'Fire observation'
    : 'Portfolio Context';

  const headerSubtitle = selectedAsset
    ? `${selectedAsset.asset.id} · ${selectedAsset.asset.sector}`
    : inspectedPolygon
    ? `${inspectedPolygon.polygonId} · ${inspectedPolygon.layer}`
    : selectedFire
    ? `${formatFireProductLabel(selectedFire.source, selectedFire.provider)} · ${selectedFire.detectedAt.slice(0, 10)}`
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
          {selectedFire && !selectedAsset && !inspectedPolygon ? (
            <Flame className="w-4 h-4 text-orange-400 shrink-0" />
          ) : (
            <Activity className="w-4 h-4 text-[#1B7F79] shrink-0" />
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-display font-semibold text-white truncate">
              {headerTitle}
            </h2>
            <p className="text-xs text-slate-300 truncate">{headerSubtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {(selectedAsset || inspectedPolygon || selectedFire) && (
            <button
              type="button"
              onClick={onClearSelection}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:text-white cursor-pointer whitespace-nowrap"
            >
              Portfolio
            </button>
          )}
          <SectionInfoButton guideId="context" align="right" />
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
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-sky-300 font-semibold">Selected asset</span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                            isRegionalAsset(selectedAsset.asset)
                              ? 'border-sky-500/40 bg-sky-950/60 text-sky-200'
                              : getAssetTier(selectedAsset.asset) === 'secondary'
                              ? 'border-slate-700 bg-slate-900 text-slate-300'
                              : 'border-teal-500/40 bg-teal-950/50 text-teal-200'
                          }`}
                        >
                          {isRegionalAsset(selectedAsset.asset)
                            ? `Regional · ${selectedAsset.asset.country ?? 'SADC'}`
                            : getAssetTier(selectedAsset.asset) === 'secondary'
                            ? 'Secondary reference'
                            : 'Priority'}
                        </span>
                      </div>
                      <h3 className="font-display font-semibold text-base text-white mt-0.5">
                        {selectedAsset.asset.name}
                      </h3>
                      <p className="text-xs text-slate-300 mt-0.5">
                        {selectedAsset.asset.location} ({selectedAsset.asset.lat.toFixed(4)}°,{' '}
                        {selectedAsset.asset.lon.toFixed(4)}°)
                      </p>
                      {(selectedAsset.asset.operationalStatus || selectedAsset.asset.capacityLabel) && (
                        <p className="text-[11px] text-teal-200/90 mt-1 font-mono">
                          {[selectedAsset.asset.operationalStatus, selectedAsset.asset.capacityLabel]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      {selectedAsset.asset.coordinateSource && (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Coords: {selectedAsset.asset.coordinateSource}
                        </p>
                      )}
                    </div>
                  </div>
                  {(() => {
                    const limitations = getAssetCoverageLimitations(selectedAsset.asset);
                    if (limitations.length === 0) return null;
                    return (
                      <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-500/35 text-[11px] text-amber-200 space-y-1">
                        <div className="font-semibold">Regional data-coverage limitations</div>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {limitations.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })()}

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

                <DestineClimateChartCard assetId={selectedAsset.asset.id} compact />
              </>
            ) : inspectedPolygon ? (
              <div className="space-y-3">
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

                  {inspectedPolygon.destineCell ? (
                    <div className="space-y-2.5 font-mono tabular-nums">
                      <div className="grid grid-cols-2 gap-2 bg-slate-950/70 border border-sky-500/30 rounded-lg p-2.5">
                        <div>
                          <span className="font-sans text-slate-400 block">12-mo Mean T2m</span>
                          <span className="text-white font-semibold">
                            {inspectedPolygon.destineCell.tempC} °C
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-slate-400 block">Temp Anomaly</span>
                          <span
                            className={`font-semibold ${
                              (inspectedPolygon.destineCell.tempAnomalyC ?? 0) >= 0
                                ? 'text-amber-300'
                                : 'text-sky-300'
                            }`}
                          >
                            {inspectedPolygon.destineCell.tempAnomalyC !== null
                              ? `${inspectedPolygon.destineCell.tempAnomalyC >= 0 ? '+' : ''}${
                                  inspectedPolygon.destineCell.tempAnomalyC
                                } °C`
                              : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-slate-400 block">Annual Precip</span>
                          <span className="text-sky-200 font-semibold">
                            {inspectedPolygon.destineCell.precipMm} mm
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-slate-400 block">Precip Anomaly</span>
                          <span
                            className={`font-semibold ${
                              (inspectedPolygon.destineCell.precipAnomalyPct ?? 0) < 0
                                ? 'text-amber-300'
                                : 'text-emerald-300'
                            }`}
                          >
                            {inspectedPolygon.destineCell.precipAnomalyPct !== null
                              ? `${
                                  inspectedPolygon.destineCell.precipAnomalyPct >= 0 ? '+' : ''
                                }${inspectedPolygon.destineCell.precipAnomalyPct}%`
                              : '—'}
                          </span>
                        </div>
                      </div>
                      <div className="text-xs text-slate-400 font-sans">
                        Source: GCDTP Climate Reanalysis · era5-land-monthly-v0 (0.5° Botswana tile)
                      </div>
                    </div>
                  ) : inspectedPolygon.chirpsCell ? (
                    <div className="space-y-2.5 font-mono tabular-nums">
                      <div className="grid grid-cols-2 gap-2 bg-slate-950/70 border border-cyan-500/30 rounded-lg p-2.5">
                        <div>
                          <span className="font-sans text-slate-400 block">CHIRPS Rainfall</span>
                          <span className="text-cyan-200 font-semibold">
                            {inspectedPolygon.chirpsCell.valueMm.toFixed(1)} mm
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-slate-400 block">Observation</span>
                          <span className="text-slate-100 font-semibold">
                            {inspectedPolygon.chirpsCell.timestamp}
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-slate-400 block">Coordinates</span>
                          <span className="text-slate-200">
                            {inspectedPolygon.chirpsCell.lat.toFixed(2)}°, {inspectedPolygon.chirpsCell.lon.toFixed(2)}°
                          </span>
                        </div>
                        <div>
                          <span className="font-sans text-slate-400 block">Resolution</span>
                          <span className="text-slate-200 capitalize">
                            {inspectedPolygon.chirpsCell.scope === 'regional' ? '0.25° regional' : '0.05° catchment'}
                          </span>
                        </div>
                      </div>
                      <div className="text-xs text-slate-400 font-sans">
                        Source: UCSB CHC CHIRPS v2.0 via DE Africa S3 COG (CC BY 4.0)
                      </div>
                    </div>
                  ) : inspectedPolygon.record ? (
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

                {inspectedPolygon.destineCell && (
                  <DestineClimateChartCard
                    lat={inspectedPolygon.destineCell.lat}
                    lon={inspectedPolygon.destineCell.lon}
                    cellId={inspectedPolygon.destineCell.cellId}
                    title={inspectedPolygon.title}
                    compact
                  />
                )}
                {inspectedPolygon.chirpsCell && (
                  <ChirpsPrecipitationCard
                    assetId={overview?.assets?.[0]?.id || 'WAT-002'}
                    assets={overview?.assets ?? []}
                    compact
                  />
                )}
              </div>
            ) : selectedFire ? (() => {
              const age = formatObservationAge(selectedFire.detectedAt);
              const confNorm = normalizeFireConfidence(selectedFire.confidence);
              const confTone =
                confNorm === 'high'
                  ? 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                  : confNorm === 'nominal'
                  ? 'bg-orange-950/60 border-orange-500/40 text-orange-200'
                  : confNorm === 'low'
                  ? 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                  : 'bg-slate-900 border-slate-700 text-slate-300';
              const dayNightLabel =
                selectedFire.daynight === 'D'
                  ? 'Day (D)'
                  : selectedFire.daynight === 'N'
                  ? 'Night (N)'
                  : 'n/a';
              const scanTrackLabel =
                selectedFire.scan !== null &&
                selectedFire.scan !== undefined &&
                selectedFire.track !== null &&
                selectedFire.track !== undefined
                  ? `${selectedFire.scan} × ${selectedFire.track} km`
                  : 'Not reported';

              return (
                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 text-orange-300 font-semibold">
                        <Flame className="w-4 h-4 shrink-0" />
                        <span>Satellite thermal detection</span>
                      </div>
                      <h3 className="font-display font-semibold text-sm text-white break-words">
                        {selectedFire.title}
                      </h3>
                    </div>
                    {onFlyToFire && (
                      <button
                        type="button"
                        onClick={() => onFlyToFire(selectedFire)}
                        className="px-2.5 py-1 rounded-md bg-slate-950 border border-slate-700 hover:border-orange-400 text-xs text-orange-200 hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Navigation className="w-3 h-3" />
                        <span>Fly to</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded border text-xs ${
                        age.isRecent
                          ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                          : 'bg-slate-950 border-slate-700 text-slate-300'
                      }`}
                    >
                      {age.isRecent ? 'Recent (≤24 h)' : 'Historical (>24 h)'}
                    </span>
                    <span className={`px-2 py-0.5 rounded border text-xs ${confTone}`}>
                      {formatFireConfidenceLabel(selectedFire.confidence)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-center bg-slate-950/70 border border-slate-800 rounded-lg p-2.5">
                    <div>
                      <span className="font-sans text-xs text-slate-400 block">FRP</span>
                      <span className="text-sm font-semibold text-orange-200 mt-0.5 block">
                        {selectedFire.frp !== null && selectedFire.frp !== undefined
                          ? `${selectedFire.frp} MW`
                          : 'n/a'}
                      </span>
                    </div>
                    <div className="border-l border-slate-800">
                      <span className="font-sans text-xs text-slate-400 block">Brightness</span>
                      <span className="text-sm font-semibold text-white mt-0.5 block">
                        {selectedFire.brightness !== null && selectedFire.brightness !== undefined
                          ? `${selectedFire.brightness} K`
                          : 'n/a'}
                      </span>
                    </div>
                    <div className="border-l border-slate-800">
                      <span className="font-sans text-xs text-slate-400 block">Day / night</span>
                      <span className="text-sm font-semibold text-slate-100 mt-0.5 block">
                        {dayNightLabel}
                      </span>
                    </div>
                  </div>

                  <div className="bg-slate-950/60 border border-slate-800 rounded-lg p-2.5 space-y-1.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Acquisition (UTC)</span>
                      <span className="font-mono text-slate-100 text-right tabular-nums">
                        {selectedFire.detectedAt.replace('T', ' ').replace('Z', ' UTC')}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Observation age</span>
                      <span className="font-mono text-slate-200 text-right tabular-nums">
                        {age.label}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Satellite</span>
                      <span className="text-slate-100 text-right">
                        {formatSatelliteName(selectedFire.satellite)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Instrument</span>
                      <span className="text-slate-100 text-right">
                        {selectedFire.instrument ?? 'Not reported'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Product / source</span>
                      <span className="text-slate-100 text-right">
                        {formatFireProductLabel(selectedFire.source, selectedFire.provider)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Version</span>
                      <span className="font-mono text-slate-200 text-right">
                        {selectedFire.version ?? 'Not reported'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Brightness (TI5/T31)</span>
                      <span className="font-mono text-slate-200 text-right tabular-nums">
                        {selectedFire.brightness2 !== null && selectedFire.brightness2 !== undefined
                          ? `${selectedFire.brightness2} K`
                          : 'Not reported'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Scan / track</span>
                      <span className="font-mono text-slate-200 text-right tabular-nums">
                        {scanTrackLabel}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Coordinates (WGS84)</span>
                      <span className="font-mono text-slate-100 text-right tabular-nums">
                        {selectedFire.lat.toFixed(5)}°, {selectedFire.lon.toFixed(5)}°
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Attribution</span>
                      <span className="text-slate-200 text-right">
                        {selectedFire.attribution ?? 'NASA FIRMS'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400 shrink-0">Ingested (UTC)</span>
                      <span className="font-mono text-slate-200 text-right tabular-nums">
                        {selectedFire.fetchedAt.replace('T', ' ').slice(0, 19)} UTC
                      </span>
                    </div>
                    <div className="pt-1 border-t border-slate-800/80 space-y-0.5">
                      <span className="text-slate-400 block">Record ID</span>
                      <span className="font-mono text-slate-300 break-all block">
                        {selectedFire.id}
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/35 text-xs text-amber-200 leading-snug">
                    Satellite-derived thermal anomaly / fire observation only. This does not confirm
                    an active wildfire or verified emergency without local validation.
                  </div>
                </div>
              );
            })() : (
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

                <DestineClimateChartCard
                  assetId={portfolioSummary.topAssets[0]?.asset.id || 'WAT-002'}
                  compact
                />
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
            <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-teal-300 font-semibold">
                  <Database className="w-4 h-4 shrink-0" />
                  <span>Data Lineage &amp; Provenance</span>
                </div>
                {selectedAsset && onFlyToTarget && (
                  <button
                    type="button"
                    onClick={() => onFlyToTarget(selectedAsset.asset.id)}
                    className="px-2.5 py-1 rounded-md bg-slate-950 border border-slate-700 hover:border-[#1B7F79] text-xs text-teal-300 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Navigation className="w-3 h-3" />
                    <span>Fly to</span>
                  </button>
                )}
              </div>

              {selectedAsset ? (
                lineageLoading && !lineageData ? (
                  <p className="text-xs text-slate-300">Loading lineage from SQLite...</p>
                ) : (
                  (() => {
                    const link =
                      lineageData?.link ??
                      overview?.assetLinks?.find((l) => l.assetId === selectedAsset.asset.id) ??
                      null;
                    const boundary = lineageData?.boundaryRecord ?? null;
                    const fp = lineageData?.footprint ?? null;
                    return (
                      <div className="space-y-2.5 text-xs">
                        <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 space-y-1.5 font-mono">
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">H3 Res-4 / Res-5</span>
                            <span className="text-slate-100 truncate">
                              {link?.h3Res4 ?? '—'} · {link?.h3Res5 ?? '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">Catchment</span>
                            <span className="text-slate-100 truncate">{link?.catchmentId ?? '—'}</span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">ADM1 District</span>
                            <span className="text-slate-100 truncate">{link?.adm1Id ?? '—'}</span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">ADM2 Sub-district</span>
                            <span className="text-slate-100 truncate">{link?.adm2Id ?? '—'}</span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">Open-Meteo Grid</span>
                            <span className="text-slate-100 tabular-nums">
                              {link
                                ? `${link.openMeteoLat.toFixed(3)}, ${link.openMeteoLon.toFixed(3)}`
                                : '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">GloFAS Grid</span>
                            <span className="text-slate-100 tabular-nums">
                              {link?.glofasLat !== null && link?.glofasLon !== null && link
                                ? `${link.glofasLat.toFixed(3)}, ${link.glofasLon.toFixed(3)}`
                                : 'N/A (non-hydro)'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">ERA5 Zone</span>
                            <span className="text-slate-100">{link?.era5Zone ?? '—'}</span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">Latest Sentinel-2</span>
                            <span className="text-teal-300 truncate">
                              {eoQuerying
                                ? 'Querying...'
                                : link?.latestS2SceneId ?? 'No scene in lookback'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="font-sans text-slate-400">Latest WOfS</span>
                            <span className="text-teal-300 truncate">
                              {eoQuerying
                                ? 'Querying...'
                                : link?.latestWofsSceneId ?? 'No scene in lookback'}
                            </span>
                          </div>
                          <div className="pt-1.5 border-t border-slate-800/80 flex items-center justify-between gap-2 font-sans">
                            <span className="text-slate-400 truncate">
                              {eoQueryNotice ?? 'Planetary Computer S2 + DE Africa WOfS'}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleQueryAssetEo(selectedAsset.asset.id)}
                              disabled={eoQuerying}
                              className="px-2.5 py-1 rounded-md bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-xs text-teal-200 hover:text-white flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              {eoQuerying ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                <Satellite className="w-3 h-3" />
                              )}
                              <span>{eoQuerying ? 'Querying...' : 'Query EO'}</span>
                            </button>
                          </div>
                        </div>

                        <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-200">Boundary / Footprint</span>
                            <span
                              className={`px-2 py-0.5 rounded border text-xs ${
                                link?.aoiStatus === 'verified'
                                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                                  : link?.aoiStatus === 'osm-unofficial'
                                  ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                                  : 'bg-slate-900 border-slate-700 text-slate-300'
                              }`}
                            >
                              {link?.aoiStatus ?? 'pending'}
                            </span>
                          </div>
                          {fp && (
                            <div className="text-xs text-amber-200">
                              OSM Footprint: <span className="font-mono">{fp.osmId}</span> (ODbL · unofficial, synced{' '}
                              {fp.fetchedAt.slice(0, 16).replace('T', ' ')})
                            </div>
                          )}
                          {boundary && boundary.verificationStatus === 'verified' && (
                            <div className="text-xs text-emerald-200">
                              Verified AOI: <span className="font-mono">{boundary.id}</span> ({boundary.source})
                            </div>
                          )}
                          {link?.neededBoundarySource && (
                            <div className="text-xs text-slate-400 leading-snug">
                              Needed official polygon: {link.neededBoundarySource}
                            </div>
                          )}
                        </div>

                        {lineageData?.sources && lineageData.sources.length > 0 && (
                          <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 space-y-1.5">
                            <div className="font-semibold text-slate-200">Linked feeds ({lineageData.sources.length})</div>
                            {lineageData.sources.map((src) => (
                              <div key={src.key} className="flex items-center justify-between gap-2 text-xs">
                                <span className="text-slate-300 truncate">{src.name}</span>
                                <span className="font-mono text-teal-300 shrink-0">
                                  {src.status} · {src.lastSyncAt ? src.lastSyncAt.slice(11, 16) : '—'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()
                )
              ) : (
                <div className="space-y-2.5">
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
                  </div>

                  {overview?.assetLinks && overview.assetLinks.length > 0 && (
                    <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 space-y-1.5">
                      <div className="font-semibold text-slate-200 text-xs">
                        Portfolio AOI &amp; Footprint Lineage ({overview.assetLinks.length})
                      </div>
                      <div className="space-y-1 max-h-48 overflow-y-auto">
                        {overview.assetLinks.map((lnk) => (
                          <div key={lnk.assetId} className="flex items-center justify-between gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => onSelectAssetById(lnk.assetId)}
                              className="font-mono text-teal-300 hover:underline cursor-pointer"
                            >
                              {lnk.assetId}
                            </button>
                            <span className="text-slate-400 truncate flex-1">{lnk.catchmentId ?? lnk.h3Res4 ?? '—'}</span>
                            <span className="font-mono text-slate-200 shrink-0">{lnk.aoiStatus}</span>
                            {onFlyToTarget && (
                              <button
                                type="button"
                                onClick={() => onFlyToTarget(lnk.assetId)}
                                className="text-teal-300 hover:text-white cursor-pointer"
                                title={`Fly to ${lnk.assetId}`}
                              >
                                <Navigation className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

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
              {onOpenSectorIntelligence && (
                <button
                  type="button"
                  onClick={onOpenSectorIntelligence}
                  className="w-full min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-400 text-sky-200 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Analyse in Sector Intelligence</span>
                </button>
              )}
              {(selectedAsset || inspectedPolygon || selectedFire) && (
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
