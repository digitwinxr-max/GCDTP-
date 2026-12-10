import React, { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Map as MapIcon,
  RefreshCw,
  Save,
  Upload,
} from 'lucide-react';
import { AOI_REGISTRY } from '../data/aoiRegistry';
import type {
  OverviewPayload,
  ProviderSummarySnapshot,
  TwinAsset,
} from '../types/gcdtp';

interface DataIntegrationViewProps {
  providers: ProviderSummarySnapshot;
  overview: OverviewPayload | null;
  syncing?: boolean;
  onSyncNow?: () => void;
  onUpdateAssetSensitivity?: (
    assetId: string,
    patch: Partial<TwinAsset>
  ) => Promise<TwinAsset | null>;
  onFocusAssetOnGlobe: (assetId: string) => void;
  onOpenSourcesModal?: () => void;
}

export const DataIntegrationView: React.FC<DataIntegrationViewProps> = ({
  providers,
  overview,
  syncing = false,
  onSyncNow,
  onUpdateAssetSensitivity,
  onFocusAssetOnGlobe,
  onOpenSourcesModal,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<
    'connectors' | 'observations' | 'assets' | 'datasets'
  >('connectors');
  const [selectedObsAssetId, setSelectedObsAssetId] = useState<string>('WAT-002');
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<{
    floodSensitivity: number;
    droughtSensitivity: number;
    heatSensitivity: number;
  }>({ floodSensitivity: 1, droughtSensitivity: 1, heatSensitivity: 1 });
  const [savingId, setSavingId] = useState<string | null>(null);

  const [uploadResult, setUploadResult] = useState<{
    valid: boolean;
    filename: string;
    message: string;
  } | null>(null);
  const [validatingUpload, setValidatingUpload] = useState(false);

  const verifiedAois = AOI_REGISTRY.filter((a) => a.verificationStatus === 'verified');

  const dbConnectors = overview?.connectors ?? [
    {
      id: 'open-meteo-forecast',
      name: 'Open-Meteo Weather Forecast',
      category: 'Weather & ET₀',
      status: providers.weatherStatus === 'synced' ? 'live' : 'unavailable',
      lastSync: providers.weatherUpdatedAt,
      url: 'https://api.open-meteo.com/v1/forecast',
      detail: '14-day observed history + 8-day forecast across 10 assets.',
    },
    {
      id: 'open-meteo-flood',
      name: 'Open-Meteo GloFAS Flood API',
      category: 'River Discharge',
      status: 'unavailable',
      lastSync: null,
      url: 'https://flood-api.open-meteo.com/v1/flood',
      detail: 'Daily modelled river discharge (m³/s).',
    },
    {
      id: 'pc-sentinel2',
      name: 'Planetary Computer Sentinel-2 L2A',
      category: 'Earth Observation',
      status: 'planned',
      lastSync: null,
      url: 'https://planetarycomputer.microsoft.com/api/stac/v1/search',
      detail: 'On-demand AOI optical & NDVI map layer; planned for automated ingestion.',
    },
    {
      id: 'dea-wofs',
      name: 'Digital Earth Africa WOfS',
      category: 'Surface Water',
      status: 'planned',
      lastSync: null,
      url: 'https://explorer.digitalearth.africa/stac/search',
      detail: 'On-demand Gaborone Dam & Notwane water tiles; planned for automated ingestion.',
    },
    {
      id: 'nasa-firms',
      name: 'NASA FIRMS Active Fire',
      category: 'Thermal / Wildfire',
      status: 'planned',
      lastSync: null,
      url: 'https://firms.modaps.eosdis.nasa.gov/api/',
      detail: 'Planned thermal anomaly hotspot connector.',
    },
    {
      id: 'dem-elevation',
      name: 'Copernicus / SRTM DEM',
      category: 'Terrain / Elevation',
      status: 'planned',
      lastSync: null,
      url: 'https://portal.opentopography.org/',
      detail: 'Not connected; 3D viewer operates on WGS84 Ellipsoid (No DEM).',
    },
  ];

  const assets = overview?.assets ?? [];
  const selectedObsList = overview?.observationsByAsset?.[selectedObsAssetId] ?? [];
  const selectedScoresMap = new Map(
    (overview?.scoresByAsset?.[selectedObsAssetId] ?? []).map((s) => [s.date, s])
  );

  const getStatusBadgeStyle = (status: string) => {
    switch (status) {
      case 'live':
        return 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300';
      case 'mixed':
      case 'synthetic':
        return 'bg-amber-950/60 border-amber-500/40 text-amber-300';
      case 'planned':
        return 'bg-slate-900 border-slate-700 text-slate-300';
      default:
        return 'bg-rose-950/60 border-rose-500/40 text-rose-300';
    }
  };

  const handleStartEdit = (asset: TwinAsset) => {
    setEditingAssetId(asset.id);
    setEditValues({
      floodSensitivity: asset.floodSensitivity,
      droughtSensitivity: asset.droughtSensitivity,
      heatSensitivity: asset.heatSensitivity,
    });
  };

  const handleSaveEdit = async (assetId: string) => {
    if (!onUpdateAssetSensitivity) return;
    setSavingId(assetId);
    await onUpdateAssetSensitivity(assetId, editValues);
    setSavingId(null);
    setEditingAssetId(null);
  };

  const handleFileValidate = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setValidatingUpload(true);
    try {
      const content = await file.text();
      const format =
        file.name.endsWith('.geojson') || file.name.endsWith('.json')
          ? 'geojson'
          : 'csv';
      const res = await fetch('/api/datasets/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name, format, content }),
      });
      const data = (await res.json()) as {
        valid?: boolean;
        summary?: string;
        errors?: string[];
      };
      setUploadResult({
        valid: Boolean(data.valid),
        filename: file.name,
        message: data.valid
          ? data.summary || 'Schema verified.'
          : (data.errors || ['Validation failed.']).join(' '),
      });
    } catch (err) {
      setUploadResult({
        valid: false,
        filename: file.name,
        message: err instanceof Error ? err.message : 'Validation request failed.',
      });
    } finally {
      setValidatingUpload(false);
    }
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-slate-950 p-4 md:p-6 text-slate-100">
      <div className="max-w-7xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-[#1B7F79]" />
            <div>
              <h1 className="text-lg font-display font-bold text-white">Data Integration</h1>
              <p className="text-xs text-slate-300 mt-0.5">
                Live connector status, per-asset observations, SQLite asset sensitivities, and dataset validation.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenSourcesModal && (
              <button
                type="button"
                onClick={onOpenSourcesModal}
                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-[#1B7F79] text-xs font-medium text-teal-300 hover:text-white flex items-center gap-1.5 cursor-pointer transition"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Sources &amp; Licences</span>
              </button>
            )}
            <a
              href="/api/export"
              download="gcdtp-export-portfolio.csv"
              className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-[#1B7F79] text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 cursor-pointer transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </a>

            {(
              [
                { id: 'connectors', label: 'Connectors' },
                { id: 'observations', label: 'Observations' },
                { id: 'assets', label: 'Asset registry' },
                { id: 'datasets', label: 'CSV & GeoJSON' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                  activeSubTab === tab.id
                    ? 'bg-[#1B7F79] text-white'
                    : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {activeSubTab === 'connectors' && (
          <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-semibold text-white">
                  Data connectors &amp; pipeline sync
                </h2>
                <p className="text-xs text-slate-400">
                  Mode: <span className="text-slate-200 font-medium">{overview?.syncMode ?? 'loading'}</span>
                  {overview?.lastIngest?.error ? ` · ${overview.lastIngest.error}` : ''}
                </p>
              </div>
              {onSyncNow && (
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={syncing}
                  className="px-3 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>{syncing ? 'Syncing...' : 'Sync now'}</span>
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-300">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Connector</th>
                    <th className="py-2.5 px-4 font-medium">Category</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Last sync</th>
                    <th className="py-2.5 px-4 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {dbConnectors.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-900/40">
                      <td className="py-3 px-4 font-medium text-white">{c.name}</td>
                      <td className="py-3 px-4 text-slate-300">{c.category}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded border text-xs capitalize ${getStatusBadgeStyle(
                            c.status
                          )}`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-300 tabular-nums">
                        {c.lastSync ? c.lastSync.slice(0, 19).replace('T', ' ') : '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-300">{c.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeSubTab === 'observations' && (
          <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-display font-semibold text-white">
                  Per-asset daily observations &amp; forecast
                </h2>
                <p className="text-xs text-slate-400">
                  Forecast rows are explicitly tagged; every value carries its source and fetch timestamp.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Select asset observations"
                  value={selectedObsAssetId}
                  onChange={(e) => setSelectedObsAssetId(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100 cursor-pointer"
                >
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id} — {a.name}
                    </option>
                  ))}
                </select>
                <a
                  href={`/api/export?assetId=${encodeURIComponent(selectedObsAssetId)}`}
                  download={`gcdtp-export-${selectedObsAssetId}.csv`}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-xs font-medium text-teal-300 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Asset CSV</span>
                </a>
              </div>
            </div>
            <div className="overflow-x-auto max-h-[540px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-900/90 border-b border-slate-800 text-slate-300 sticky top-0">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium">Rain (mm)</th>
                    <th className="py-2.5 px-3 font-medium">Tmax (°C)</th>
                    <th className="py-2.5 px-3 font-medium">ET₀ (mm)</th>
                    <th className="py-2.5 px-3 font-medium">Discharge (m³/s)</th>
                    <th className="py-2.5 px-3 font-medium">Risk score</th>
                    <th className="py-2.5 px-3 font-medium">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {selectedObsList.map((obs) => {
                    const sc = selectedScoresMap.get(obs.date);
                    return (
                      <tr key={`${obs.assetId}-${obs.date}`} className="hover:bg-slate-900/40">
                        <td className="py-2 px-3 font-mono text-slate-200 tabular-nums">{obs.date}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded border text-xs ${
                              obs.isForecast
                                ? 'bg-sky-950/60 border-sky-500/40 text-sky-300'
                                : 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                            }`}
                          >
                            {obs.isForecast ? 'Forecast' : 'Observed'}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-200 tabular-nums">
                          {obs.precipMm ?? '—'}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-200 tabular-nums">
                          {obs.tempMaxC ?? '—'}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-200 tabular-nums">
                          {obs.et0Mm ?? '—'}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-200 tabular-nums">
                          {obs.riverDischargeM3s ?? '—'}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-200 tabular-nums">
                          {sc ? `${sc.compositeRisk}/100 (${sc.riskLevel})` : '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-300">{obs.source}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeSubTab === 'assets' && (
          <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-semibold text-white">
                  Persisted asset registry ({assets.length} assets)
                </h2>
                <p className="text-xs text-slate-400">
                  Coordinates are flagged approximate. Sensitivity multipliers are editable and persisted in SQLite.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-300">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">ID</th>
                    <th className="py-2.5 px-4 font-medium">Asset</th>
                    <th className="py-2.5 px-4 font-medium">Coordinates</th>
                    <th className="py-2.5 px-4 font-medium">Risk</th>
                    <th className="py-2.5 px-4 font-medium">Flood / Drought / Heat sens.</th>
                    <th className="py-2.5 px-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {assets.map((asset) => {
                    const score = overview?.latestScores[asset.id];
                    const isEditing = editingAssetId === asset.id;
                    return (
                      <tr key={asset.id} className="hover:bg-slate-900/40">
                        <td className="py-2.5 px-4 font-mono text-teal-300">{asset.id}</td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-white">{asset.name}</div>
                          <div className="text-xs text-slate-400">{asset.sector}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-300 tabular-nums">
                          {asset.lat.toFixed(2)}, {asset.lon.toFixed(2)}{' '}
                          <span className="font-sans text-slate-400">
                            {asset.coordApprox ? '(approx)' : ''}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-200 tabular-nums">
                          {score ? `${score.compositeRisk}/100 (${score.riskLevel})` : 'Pending'}
                        </td>
                        <td className="py-2.5 px-4">
                          {isEditing ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                step="0.05"
                                min="0.2"
                                max="2.5"
                                value={editValues.floodSensitivity}
                                onChange={(e) =>
                                  setEditValues((v) => ({
                                    ...v,
                                    floodSensitivity: Number(e.target.value),
                                  }))
                                }
                                className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 font-mono text-xs text-white"
                              />
                              <input
                                type="number"
                                step="0.05"
                                min="0.2"
                                max="2.5"
                                value={editValues.droughtSensitivity}
                                onChange={(e) =>
                                  setEditValues((v) => ({
                                    ...v,
                                    droughtSensitivity: Number(e.target.value),
                                  }))
                                }
                                className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 font-mono text-xs text-white"
                              />
                              <input
                                type="number"
                                step="0.05"
                                min="0.2"
                                max="2.5"
                                value={editValues.heatSensitivity}
                                onChange={(e) =>
                                  setEditValues((v) => ({
                                    ...v,
                                    heatSensitivity: Number(e.target.value),
                                  }))
                                }
                                className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 font-mono text-xs text-white"
                              />
                            </div>
                          ) : (
                            <div className="font-mono text-slate-200 tabular-nums">
                              {asset.floodSensitivity.toFixed(2)} / {asset.droughtSensitivity.toFixed(2)} /{' '}
                              {asset.heatSensitivity.toFixed(2)}
                              {asset.sensitivityIsPlaceholder && (
                                <span className="font-sans text-xs text-amber-300 ml-1.5">
                                  (placeholder)
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onFocusAssetOnGlobe(asset.id)}
                            className="text-xs text-teal-300 hover:text-white underline cursor-pointer"
                          >
                            Focus
                          </button>
                          {isEditing ? (
                            <button
                              type="button"
                              disabled={savingId === asset.id}
                              onClick={() => void handleSaveEdit(asset.id)}
                              className="px-2 py-1 rounded bg-[#1B7F79] text-white text-xs flex items-center gap-1 cursor-pointer"
                            >
                              <Save className="w-3 h-3" />
                              <span>Save</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStartEdit(asset)}
                              className="text-xs text-slate-300 hover:text-white underline cursor-pointer"
                            >
                              Edit
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeSubTab === 'datasets' && (
          <div className="space-y-4">
            {/* Upload & Schema Validation */}
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    Upload &amp; validate CSV / GeoJSON dataset
                  </h2>
                  <p className="text-xs text-slate-400">
                    Validates CSV headers/row column parity and GeoJSON FeatureCollection geometries on the server.
                  </p>
                </div>
                <label className="px-3 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{validatingUpload ? 'Validating...' : 'Select CSV or GeoJSON'}</span>
                  <input
                    type="file"
                    accept=".csv,.json,.geojson"
                    onChange={(e) => void handleFileValidate(e)}
                    className="hidden"
                  />
                </label>
              </div>
              {uploadResult && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    uploadResult.valid
                      ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                      : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    <strong className="font-mono">{uploadResult.filename}:</strong> {uploadResult.message}
                  </span>
                </div>
              )}
            </div>

            <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    Live SQLite asset risk export preview
                  </h2>
                  <p className="text-xs text-slate-400">
                    Source: SQLite Twin DB + {overview?.syncMode === 'live' ? 'Open-Meteo' : overview?.syncMode ?? 'pending'}
                    {overview?.lastIngest?.finishedAt
                      ? ` · Synced ${overview.lastIngest.finishedAt.slice(0, 16).replace('T', ' ')} UTC`
                      : ''}
                  </p>
                </div>
                <a
                  href="/api/export"
                  download="gcdtp-export-portfolio.csv"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Download portfolio CSV</span>
                </a>
              </div>
              <div className="overflow-x-auto border border-slate-800 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-900 border-b border-slate-800 text-slate-300">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Asset ID</th>
                      <th className="py-2.5 px-3 font-medium">Name</th>
                      <th className="py-2.5 px-3 font-medium">Category</th>
                      <th className="py-2.5 px-3 font-medium">Latitude</th>
                      <th className="py-2.5 px-3 font-medium">Longitude</th>
                      <th className="py-2.5 px-3 font-medium">Latest Risk</th>
                      <th className="py-2.5 px-3 font-medium">Level</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {assets.map((asset) => {
                      const score = overview?.latestScores?.[asset.id];
                      return (
                        <tr key={asset.id} className="hover:bg-slate-900/50">
                          <td className="py-2 px-3 font-mono text-teal-300">{asset.id}</td>
                          <td className="py-2 px-3 text-white font-medium">{asset.name}</td>
                          <td className="py-2 px-3 text-slate-300">{asset.sector}</td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-200">
                            {asset.lat.toFixed(4)}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-200">
                            {asset.lon.toFixed(4)}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-100">
                            {score ? `${score.compositeRisk}/100` : 'Unavailable'}
                          </td>
                          <td className="py-2 px-3 text-slate-200">
                            {score ? score.riskLevel : 'Unavailable'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {verifiedAois.map((aoi) => (
                <div
                  key={aoi.id}
                  className="bg-[#040e1a] border border-slate-800 rounded-xl p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MapIcon className="w-4 h-4 text-emerald-400" />
                      <h3 className="text-xs font-semibold text-white">{aoi.name}</h3>
                    </div>
                    <span className="text-xs text-emerald-300">{aoi.license}</span>
                  </div>
                  <p className="text-xs text-slate-300">{aoi.verificationNotes}</p>
                  <div className="text-xs text-slate-400">
                    Source: <span className="text-slate-200">{aoi.source}</span>
                  </div>
                  {aoi.bbox && (
                    <div className="font-mono text-xs text-slate-300 tabular-nums">
                      BBox: [{aoi.bbox.map((v) => v.toFixed(4)).join(', ')}]
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
