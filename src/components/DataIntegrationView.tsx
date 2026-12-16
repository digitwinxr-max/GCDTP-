import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Flame,
  Globe2,
  Map as MapIcon,
  Mountain,
  Play,
  RefreshCw,
  Save,
  Upload,
} from 'lucide-react';
import { AOI_REGISTRY } from '../data/aoiRegistry';
import type {
  CesiumServiceStatus,
  DynamicWorldAnalysisResult,
  FirmsDataAvailabilityItem,
  FirmsIngestSummary,
  FirmsKeyStatus,
  FirmsStudyArea,
  FirmsWmsLayerOption,
  Model3DRecord,
  OverviewPayload,
  ProviderSummarySnapshot,
  TwinAsset,
} from '../types/gcdtp';
import { ModelsWorkspace } from './ModelsWorkspace';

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
  onRefreshOverview?: () => Promise<void> | void;
  models?: Model3DRecord[];
  modelsLoading?: boolean;
  modelsError?: string | null;
  onRefreshModels?: () => Promise<void> | void;
  onFlyToModel?: (model: Model3DRecord) => void;
  onOpenSplat?: (model: Model3DRecord) => void;
}

export const DataIntegrationView: React.FC<DataIntegrationViewProps> = ({
  providers,
  overview,
  syncing = false,
  onSyncNow,
  onUpdateAssetSensitivity,
  onFocusAssetOnGlobe,
  onOpenSourcesModal,
  onRefreshOverview,
  models = [],
  modelsLoading = false,
  modelsError = null,
  onRefreshModels,
  onFlyToModel,
  onOpenSplat,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<
    'connectors' | 'observations' | 'assets' | 'datasets' | 'models'
  >('connectors');
  const [activatingAll, setActivatingAll] = useState(false);
  const [activationNotice, setActivationNotice] = useState<string | null>(null);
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

  const handleActivateAllSources = async () => {
    setActivatingAll(true);
    setActivationNotice(null);
    try {
      const res = await fetch('/api/connectors/activate', { method: 'POST' });
      const data = (await res.json()) as {
        results?: Array<{ key: string; ok: boolean; status: string; recordCount: number }>;
      };
      await onRefreshOverview?.();
      const summary = Array.isArray(data.results)
        ? data.results.map((r) => `${r.key}: ${r.status} (${r.recordCount})`).join(' · ')
        : 'All connectors probed.';
      setActivationNotice(summary);
    } catch (err) {
      setActivationNotice(err instanceof Error ? err.message : 'Activation request failed.');
    } finally {
      setActivatingAll(false);
    }
  };

  const [cesiumStatus, setCesiumStatus] = useState<CesiumServiceStatus | null>(null);
  const [cesiumLoading, setCesiumLoading] = useState(false);
  const [cesiumError, setCesiumError] = useState<string | null>(null);

  const [firmsStatus, setFirmsStatus] = useState<{
    keyStatus: FirmsKeyStatus;
    studyAreas: FirmsStudyArea[];
    dataAvailability: FirmsDataAvailabilityItem[];
    wmsLayers: FirmsWmsLayerOption[];
    storedCount: number;
    checkedAt: string;
  } | null>(null);
  const [firmsStatusLoading, setFirmsStatusLoading] = useState(false);
  const [firmsStatusError, setFirmsStatusError] = useState<string | null>(null);
  const [firmsAreaId, setFirmsAreaId] = useState<string>('botswana');
  const [firmsDayRange, setFirmsDayRange] = useState<number>(5);
  const [firmsIngesting, setFirmsIngesting] = useState(false);
  const [firmsIngestResult, setFirmsIngestResult] = useState<FirmsIngestSummary | null>(null);
  const [firmsIngestError, setFirmsIngestError] = useState<string | null>(null);

  const fetchCesiumStatus = useCallback(
    async (forceRefresh = false) => {
      setCesiumLoading(true);
      setCesiumError(null);
      try {
        const res = await fetch(`/api/cesium/status${forceRefresh ? '?refresh=1' : ''}`);
        const data = (await res.json().catch(() => null)) as
          | (CesiumServiceStatus & { error?: string })
          | null;
        if (!res.ok || !data || !('auth' in data)) {
          setCesiumError(data?.error || `Cesium ion status check failed (HTTP ${res.status}).`);
        } else {
          setCesiumStatus(data);
        }
        if (forceRefresh) await onRefreshOverview?.();
      } catch (err) {
        setCesiumError(err instanceof Error ? err.message : 'Unable to reach Cesium ion status endpoint.');
      } finally {
        setCesiumLoading(false);
      }
    },
    [onRefreshOverview]
  );

  const fetchFirmsStatus = useCallback(async (forceRefresh = false) => {
    setFirmsStatusLoading(true);
    setFirmsStatusError(null);
    try {
      const res = await fetch(`/api/firms/status${forceRefresh ? '?refresh=1' : ''}`);
      const data = (await res.json().catch(() => null)) as
        | {
            keyStatus?: FirmsKeyStatus;
            studyAreas?: FirmsStudyArea[];
            dataAvailability?: FirmsDataAvailabilityItem[];
            wmsLayers?: FirmsWmsLayerOption[];
            storedCount?: number;
            checkedAt?: string;
            error?: string;
          }
        | null;
      if (!res.ok || !data?.keyStatus) {
        setFirmsStatusError(data?.error || `NASA FIRMS status check failed (HTTP ${res.status}).`);
      } else {
        setFirmsStatus({
          keyStatus: data.keyStatus,
          studyAreas: Array.isArray(data.studyAreas) ? data.studyAreas : [],
          dataAvailability: Array.isArray(data.dataAvailability) ? data.dataAvailability : [],
          wmsLayers: Array.isArray(data.wmsLayers) ? data.wmsLayers : [],
          storedCount: typeof data.storedCount === 'number' ? data.storedCount : 0,
          checkedAt: data.checkedAt ?? new Date().toISOString(),
        });
      }
    } catch (err) {
      setFirmsStatusError(err instanceof Error ? err.message : 'Unable to reach NASA FIRMS status endpoint.');
    } finally {
      setFirmsStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeSubTab !== 'connectors') return;
    if (!cesiumStatus && !cesiumLoading) void fetchCesiumStatus(false);
    if (!firmsStatus && !firmsStatusLoading) void fetchFirmsStatus(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubTab]);

  const handleRunFirmsIngest = async () => {
    setFirmsIngesting(true);
    setFirmsIngestError(null);
    try {
      const res = await fetch('/api/firms/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ areaId: firmsAreaId, dayRange: firmsDayRange }),
      });
      const data = (await res.json().catch(() => null)) as
        | (FirmsIngestSummary & { error?: string })
        | null;
      if (!res.ok || !data) {
        setFirmsIngestError(
          data?.error || data?.errors?.join(' · ') || `FIRMS ingest failed (HTTP ${res.status}).`
        );
      } else {
        setFirmsIngestResult(data);
        if (data.errors.length > 0 && !data.ok) {
          setFirmsIngestError(data.errors.join(' · '));
        }
      }
      await Promise.all([fetchFirmsStatus(false), onRefreshOverview?.()]);
    } catch (err) {
      setFirmsIngestError(err instanceof Error ? err.message : 'NASA FIRMS ingest request failed.');
    } finally {
      setFirmsIngesting(false);
    }
  };

  const verifiedAois = AOI_REGISTRY.filter(
    (a) => a.verificationStatus === 'verified' && a.geometry !== null
  );

  const defaultEndIso = new Date().toISOString().slice(0, 10);
  const defaultStartIso = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const [dwAoiId, setDwAoiId] = useState<string>(() => verifiedAois[0]?.id ?? 'dea-wb-ked7m5wwuf');
  const [dwStartDate, setDwStartDate] = useState<string>(defaultStartIso);
  const [dwEndDate, setDwEndDate] = useState<string>(defaultEndIso);
  const [dwConfidence, setDwConfidence] = useState<number>(0.5);
  const [dwLoading, setDwLoading] = useState<boolean>(false);
  const [dwError, setDwError] = useState<string | null>(null);
  const [dwResult, setDwResult] = useState<DynamicWorldAnalysisResult | null>(null);

  const handleRunDynamicWorld = async () => {
    setDwLoading(true);
    setDwError(null);
    try {
      const res = await fetch('/api/google/dynamic-world/analyse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aoiId: dwAoiId,
          startDate: dwStartDate,
          endDate: dwEndDate,
          confidenceThreshold: dwConfidence,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | (DynamicWorldAnalysisResult & { error?: string })
        | null;

      if (!res.ok) {
        setDwResult(null);
        if (res.status === 403) {
          setDwError(
            data?.error ||
              'Operator or admin role is required to run on-demand Google Dynamic World queries.'
          );
        } else {
          setDwError(data?.error || `Dynamic World request failed (HTTP ${res.status}).`);
        }
        await onRefreshOverview?.();
        return;
      }

      setDwResult(data as DynamicWorldAnalysisResult);
      await onRefreshOverview?.();
    } catch (err) {
      setDwResult(null);
      setDwError(err instanceof Error ? err.message : 'Dynamic World request failed.');
    } finally {
      setDwLoading(false);
    }
  };

  const dbConnectors = overview?.connectors ?? [];
  const googleConnectors = dbConnectors.filter((c) =>
    [
      'google-earth-engine',
      'google-dynamic-world',
      'google-alphaearth',
      'google-weathernext3',
    ].includes(c.id)
  );
  const assets = overview?.assets ?? [];
  const selectedObsList = overview?.observationsByAsset?.[selectedObsAssetId] ?? [];
  const selectedScoresMap = new Map(
    (overview?.scoresByAsset?.[selectedObsAssetId] ?? []).map((s) => [s.date, s])
  );

  const getStatusBadgeStyle = (status: string) => {
    switch (status) {
      case 'live':
      case 'connected':
        return 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300';
      case 'authenticated':
        return 'bg-teal-950/60 border-teal-500/40 text-teal-200';
      case 'configured':
        return 'bg-indigo-950/60 border-indigo-500/40 text-indigo-200';
      case 'on-demand':
      case 'cached':
        return 'bg-sky-950/60 border-sky-500/40 text-sky-300';
      case 'mixed':
      case 'synthetic':
      case 'stale':
        return 'bg-amber-950/60 border-amber-500/40 text-amber-300';
      case 'planned':
      case 'unconfigured':
        return 'bg-slate-900 border-slate-700 text-slate-300';
      case 'auth-failed':
      default:
        return 'bg-rose-950/60 border-rose-500/40 text-rose-300';
    }
  };

  const formatServiceStatusLabel = (status: string) => {
    switch (status) {
      case 'connected':
        return 'Connected';
      case 'configured':
        return 'Configured (not tested)';
      case 'unconfigured':
        return 'Unconfigured';
      case 'auth-failed':
        return 'Authentication failed';
      case 'unavailable':
        return 'Unavailable';
      default:
        return status;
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
                { id: 'models', label: `3D Models (${models.length})` },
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
          <div className="space-y-5">
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    Data connectors &amp; pipeline sync ({dbConnectors.length} registered)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Sync mode: <span className="text-slate-200 font-medium">{overview?.syncMode ?? providers.weatherStatus}</span>
                    {overview?.lastIngest?.error ? ` · ${overview.lastIngest.error}` : ''}
                    {activationNotice ? ` · ${activationNotice}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleActivateAllSources()}
                    disabled={activatingAll || syncing}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] disabled:opacity-50 text-xs font-medium text-teal-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${activatingAll ? 'animate-spin' : ''}`} />
                    <span>{activatingAll ? 'Activating...' : 'Activate all sources'}</span>
                  </button>
                  {onSyncNow && (
                    <button
                      type="button"
                      onClick={onSyncNow}
                      disabled={syncing || activatingAll}
                      className="px-3 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                      <span>{syncing ? 'Syncing...' : 'Sync now'}</span>
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-300">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Connector</th>
                      <th className="py-2.5 px-4 font-medium">Mode</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium">Records</th>
                      <th className="py-2.5 px-4 font-medium">Latency</th>
                      <th className="py-2.5 px-4 font-medium">Last sync</th>
                      <th className="py-2.5 px-4 font-medium">Notes &amp; Licence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {dbConnectors.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 px-4 text-center text-slate-400">
                          Loading registered data sources from SQLite...
                        </td>
                      </tr>
                    ) : (
                      dbConnectors.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-900/40">
                          <td className="py-3 px-4">
                            <div className="font-medium text-white">{c.name}</div>
                            <div className="text-xs text-slate-400">{c.category}</div>
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-300">{c.mode ?? 'scheduled'}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded border text-xs capitalize ${getStatusBadgeStyle(
                                c.status
                              )}`}
                            >
                              {c.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-200 tabular-nums">
                            {typeof c.recordCount === 'number' ? c.recordCount.toLocaleString() : '0'}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-300 tabular-nums">
                            {typeof c.latencyMs === 'number' ? `${c.latencyMs} ms` : '—'}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-300 tabular-nums">
                            {c.lastSync ? c.lastSync.slice(0, 19).replace('T', ' ') : '—'}
                          </td>
                          <td className="py-3 px-4 text-slate-300 max-w-xs">
                            <div>{c.detail}</div>
                            {c.lastError && (
                              <div className="text-xs text-rose-300 mt-0.5 break-words">
                                {c.lastError}
                              </div>
                            )}
                            {c.licence && <div className="text-xs text-[#D9A441] mt-0.5">{c.licence}</div>}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Cesium ion 3D services */}
              <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Mountain className="w-4 h-4 text-teal-400 shrink-0" />
                    <div className="min-w-0">
                      <h2 className="text-sm font-display font-semibold text-white">
                        Cesium ion 3D services
                      </h2>
                      <p className="text-xs text-slate-300">
                        Independent verification of auth, terrain, imagery, and 3D tiles.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {cesiumStatus && (
                      <span
                        className={`px-2 py-0.5 rounded border text-xs ${getStatusBadgeStyle(
                          cesiumStatus.status
                        )}`}
                      >
                        {formatServiceStatusLabel(cesiumStatus.status)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void fetchCesiumStatus(true)}
                      disabled={cesiumLoading}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] disabled:opacity-50 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${cesiumLoading ? 'animate-spin' : ''}`} />
                      <span>{cesiumLoading ? 'Checking...' : 'Re-verify'}</span>
                    </button>
                  </div>
                </div>
                <div className="p-4 space-y-3 text-xs flex-1">
                  {cesiumError && (
                    <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 flex items-start gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{cesiumError}</span>
                    </div>
                  )}
                  {cesiumStatus ? (
                    <>
                      <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-slate-900/60">
                        {[
                          {
                            key: 'auth',
                            label: 'Account authentication',
                            check: cesiumStatus.auth,
                            extra:
                              cesiumStatus.accountAssetCount !== null
                                ? `${cesiumStatus.accountAssetCount} assets`
                                : null,
                          },
                          {
                            key: 'terrain',
                            label: 'Cesium World Terrain (asset 1)',
                            check: cesiumStatus.terrain,
                            extra: null,
                          },
                          {
                            key: 'imagery',
                            label: 'Bing Maps Aerial (asset 2)',
                            check: cesiumStatus.imagery,
                            extra: null,
                          },
                          ...(cesiumStatus.buildings3d
                            ? [
                                {
                                  key: 'buildings3d',
                                  label: 'Cesium OSM Buildings (asset 96188)',
                                  check: cesiumStatus.buildings3d,
                                  extra: null,
                                },
                              ]
                            : []),
                        ].map((row) => (
                          <div
                            key={row.key}
                            className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-slate-100 font-medium">{row.label}</div>
                              {row.check.error && (
                                <div className="text-rose-300 mt-0.5 break-words">
                                  {row.check.error}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                              {row.extra && <span className="text-slate-300">{row.extra}</span>}
                              {row.check.httpStatus !== null && (
                                <span className="text-slate-400">HTTP {row.check.httpStatus}</span>
                              )}
                              <span className="text-slate-300">{row.check.latencyMs} ms</span>
                              <span
                                className={`font-sans px-2 py-0.5 rounded border text-xs ${getStatusBadgeStyle(
                                  row.check.status
                                )}`}
                              >
                                {formatServiceStatusLabel(row.check.status)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                      {cesiumStatus.commercialNotice && (
                        <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-500/35 text-amber-200 leading-snug">
                          {cesiumStatus.commercialNotice}
                        </div>
                      )}
                      <div className="text-slate-400 font-mono tabular-nums">
                        Checked: {cesiumStatus.checkedAt.slice(0, 19).replace('T', ' ')} UTC
                      </div>
                    </>
                  ) : (
                    !cesiumError && (
                      <p className="text-slate-400">
                        {cesiumLoading
                          ? 'Verifying Cesium ion services...'
                          : 'Click Re-verify to test Cesium ion endpoints.'}
                      </p>
                    )
                  )}
                </div>
              </div>

              {/* NASA FIRMS active-fire feed */}
              <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Flame className="w-4 h-4 text-orange-400 shrink-0" />
                    <div className="min-w-0">
                      <h2 className="text-sm font-display font-semibold text-white">
                        NASA FIRMS active-fire feed
                      </h2>
                      <p className="text-xs text-slate-300">
                        Server-side VIIRS/MODIS ingestion, WMS raster proxy &amp; GeoJSON feed (key
                        kept server-side).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {firmsStatus && (
                      <span
                        className={`px-2 py-0.5 rounded border text-xs ${getStatusBadgeStyle(
                          firmsStatus.keyStatus.status
                        )}`}
                      >
                        {formatServiceStatusLabel(firmsStatus.keyStatus.status)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void fetchFirmsStatus(true)}
                      disabled={firmsStatusLoading}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-orange-400 disabled:opacity-50 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${firmsStatusLoading ? 'animate-spin' : ''}`}
                      />
                      <span>{firmsStatusLoading ? 'Checking...' : 'Check key'}</span>
                    </button>
                  </div>
                </div>
                <div className="p-4 space-y-3 text-xs flex-1">
                  {firmsStatusError && (
                    <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200">
                      {firmsStatusError}
                    </div>
                  )}
                  {firmsStatus?.keyStatus.error && (
                    <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200">
                      {firmsStatus.keyStatus.error}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                    <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800">
                      <span className="font-sans text-slate-400 block">Transaction allowance</span>
                      <span className="text-slate-100 mt-0.5 block">
                        {firmsStatus && firmsStatus.keyStatus.transactionLimit !== null
                          ? `${firmsStatus.keyStatus.currentTransactions ?? 0} / ${firmsStatus.keyStatus.transactionLimit.toLocaleString()} per ${firmsStatus.keyStatus.transactionInterval ?? '10 min'}`
                          : 'n/a'}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800">
                      <span className="font-sans text-slate-400 block">Stored observations</span>
                      <span className="text-slate-100 mt-0.5 block">
                        {firmsStatus
                          ? firmsStatus.storedCount.toLocaleString()
                          : (overview?.fireHotspots?.length ?? 0).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="sm:col-span-2 space-y-1">
                      <label htmlFor="firms-area-select" className="text-slate-300 block">
                        Study area
                      </label>
                      <select
                        id="firms-area-select"
                        value={firmsAreaId}
                        onChange={(e) => setFirmsAreaId(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 cursor-pointer"
                      >
                        {(firmsStatus?.studyAreas.length
                          ? firmsStatus.studyAreas
                          : [
                              { id: 'botswana', name: 'Botswana (BWA ADM0 bounding box)' },
                              { id: 'bwa-adm2-gaborone', name: 'Gaborone' },
                              { id: 'hydrosheds-notwane-catchment', name: 'Notwane catchment' },
                              { id: 'dea-wb-ked7m5wwuf', name: 'Gaborone Dam' },
                            ]
                        ).map((area) => (
                          <option key={area.id} value={area.id}>
                            {area.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="firms-days-select" className="text-slate-300 block">
                        Day range
                      </label>
                      <select
                        id="firms-days-select"
                        value={firmsDayRange}
                        onChange={(e) => setFirmsDayRange(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 cursor-pointer"
                      >
                        {[1, 2, 3, 4, 5].map((d) => (
                          <option key={d} value={d}>
                            {d} {d === 1 ? 'day' : 'days'}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">
                      Max 5 days per NASA FIRMS area query; duplicates are skipped.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRunFirmsIngest()}
                      disabled={firmsIngesting}
                      className="px-3 py-1.5 rounded-lg bg-orange-950/70 border border-orange-500/40 hover:bg-orange-900/70 disabled:opacity-50 text-xs font-medium text-orange-100 flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${firmsIngesting ? 'animate-spin' : ''}`} />
                      <span>{firmsIngesting ? 'Ingesting...' : 'Run FIRMS ingest'}</span>
                    </button>
                  </div>

                  {firmsIngestError && (
                    <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 break-words">
                      {firmsIngestError}
                    </div>
                  )}

                  {firmsIngestResult && (
                    <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-slate-200">
                        <span>
                          Retrieved {firmsIngestResult.retrieved} · Accepted{' '}
                          {firmsIngestResult.accepted} · Rejected {firmsIngestResult.rejected}
                        </span>
                        <span className="text-emerald-300">
                          +{firmsIngestResult.inserted} new · {firmsIngestResult.updated} updated ·{' '}
                          {firmsIngestResult.totalStored} stored
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {firmsIngestResult.perProduct.map((p) => (
                          <span
                            key={p.product}
                            className={`px-2 py-0.5 rounded border font-mono text-xs tabular-nums ${
                              p.ok
                                ? 'bg-slate-950 border-slate-700 text-slate-200'
                                : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                            }`}
                            title={p.error || `${p.latencyMs} ms`}
                          >
                            {p.product}: {p.ok ? `${p.accepted}` : 'err'}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {firmsStatus && firmsStatus.dataAvailability.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800 space-y-1.5">
                      <div className="text-slate-300 font-medium">
                        NASA FIRMS NRT archive availability
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono tabular-nums">
                        {['VIIRS_NOAA20_NRT', 'VIIRS_NOAA21_NRT', 'MODIS_NRT', 'VIIRS_SNPP_NRT', 'LANDSAT_NRT']
                          .map((id) => firmsStatus.dataAvailability.find((item) => item.dataId === id))
                          .filter((item): item is FirmsDataAvailabilityItem => Boolean(item))
                          .map((item) => {
                            const ageDays = Math.floor(
                              (Date.now() - Date.parse(`${item.maxDate}T00:00:00Z`)) / 86400000
                            );
                            const isLagging = Number.isFinite(ageDays) && ageDays > 7;
                            return (
                              <div
                                key={item.dataId}
                                className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-950/70 border border-slate-800"
                              >
                                <span className="text-slate-200 truncate">{item.dataId}</span>
                                <span
                                  className={
                                    isLagging ? 'text-amber-300 shrink-0' : 'text-emerald-300 shrink-0'
                                  }
                                >
                                  to {item.maxDate}
                                </span>
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {firmsStatus && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                      <span className="font-mono tabular-nums">
                        WMS proxy: /api/firms/wms ({firmsStatus.wmsLayers.length} layers)
                      </span>
                      <a
                        href="/api/firms/hotspots?days=5&format=geojson"
                        download="gcdtp-firms-hotspots-5d.geojson"
                        className="text-orange-300 hover:text-orange-200 underline underline-offset-2"
                      >
                        Download GeoJSON (5 d)
                      </a>
                    </div>
                  )}

                  {firmsStatus && (
                    <div className="text-slate-400 font-mono tabular-nums">
                      Checked: {firmsStatus.checkedAt.slice(0, 19).replace('T', ' ')} UTC
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe2 className="w-4 h-4 text-[#1B7F79] shrink-0" />
                  <div>
                    <h2 className="text-sm font-display font-semibold text-white">
                      Google Earth Engine &amp; Dynamic World PoC (Stage 1)
                    </h2>
                    <p className="text-xs text-slate-300">
                      On-demand 10 m land-cover probability summary over verified AOIs. AlphaEarth Foundations and WeatherNext 3 are registered for catalog access checks only.
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-4 space-y-4 text-xs">
                {googleConnectors.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                    {googleConnectors.map((gc) => {
                      const isFoundationStub =
                        gc.id === 'google-alphaearth' || gc.id === 'google-weathernext3';
                      return (
                        <div
                          key={gc.id}
                          className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-white truncate">{gc.name}</span>
                            <span
                              className={`px-2 py-0.5 rounded border text-xs capitalize shrink-0 ${getStatusBadgeStyle(
                                gc.status
                              )}`}
                            >
                              {gc.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 leading-snug">{gc.detail}</p>
                          {isFoundationStub && (
                            <div className="text-xs text-amber-300">
                              Catalog check only (processing out of scope)
                            </div>
                          )}
                          {gc.lastError && !isFoundationStub && (
                            <div className="text-xs text-rose-300 break-words">{gc.lastError}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="p-3.5 rounded-lg bg-slate-950/80 border border-slate-800 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                    <div className="lg:col-span-2 space-y-1">
                      <label htmlFor="dw-aoi-select" className="block text-xs font-medium text-slate-200">
                        Verified AOI boundary
                      </label>
                      <select
                        id="dw-aoi-select"
                        value={dwAoiId}
                        onChange={(e) => setDwAoiId(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 cursor-pointer"
                      >
                        {verifiedAois.map((aoi) => (
                          <option key={aoi.id} value={aoi.id}>
                            {aoi.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="dw-start-date" className="block text-xs font-medium text-slate-200">
                        Start date
                      </label>
                      <input
                        id="dw-start-date"
                        type="date"
                        value={dwStartDate}
                        onChange={(e) => setDwStartDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="dw-end-date" className="block text-xs font-medium text-slate-200">
                        End date
                      </label>
                      <input
                        id="dw-end-date"
                        type="date"
                        value={dwEndDate}
                        onChange={(e) => setDwEndDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="dw-confidence" className="block text-xs font-medium text-slate-200">
                        Confidence threshold ({dwConfidence.toFixed(2)})
                      </label>
                      <input
                        id="dw-confidence"
                        type="number"
                        min={0.05}
                        max={0.99}
                        step={0.05}
                        value={dwConfidence}
                        onChange={(e) => setDwConfidence(Number(e.target.value))}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-slate-300">
                      Protected on-demand query (operator/admin role required · max 366 days · dataset{' '}
                      <span className="font-mono text-teal-300">GOOGLE/DYNAMICWORLD/V1</span>)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRunDynamicWorld()}
                      disabled={dwLoading}
                      className="px-3.5 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{dwLoading ? 'Analysing in Earth Engine...' : 'Run Dynamic World analysis'}</span>
                    </button>
                  </div>
                </div>

                {dwError && (
                  <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/40 text-rose-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                    <span>{dwError}</span>
                  </div>
                )}

                {dwResult && (
                  <div className="p-4 rounded-lg bg-slate-900/70 border border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                      <div>
                        <div className="font-semibold text-white">{dwResult.aoiName}</div>
                        <div className="text-xs text-slate-300">{dwResult.message}</div>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded border text-xs capitalize ${
                          dwResult.status === 'ok'
                            ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                            : 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                        }`}
                      >
                        {dwResult.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                        <div className="text-xs text-slate-400">Available scenes</div>
                        <div className="font-mono text-sm font-semibold text-white tabular-nums">
                          {dwResult.availableImageCount}
                        </div>
                        <div className="text-xs text-slate-300">
                          Latest: {dwResult.latestObservationDate ?? 'None'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                        <div className="text-xs text-slate-400">Confident classified area</div>
                        <div className="font-mono text-sm font-semibold text-teal-300 tabular-nums">
                          {dwResult.confidentClassifiedAreaKm2.toFixed(2)} km²
                        </div>
                        <div className="text-xs text-slate-300">
                          Total AOI: {dwResult.totalAoiAreaKm2.toFixed(2)} km²
                        </div>
                      </div>
                      <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                        <div className="text-xs text-slate-400">Low-confidence / masked</div>
                        <div className="font-mono text-sm font-semibold text-amber-300 tabular-nums">
                          {dwResult.lowConfidenceOrMaskedAreaKm2.toFixed(2)} km²
                        </div>
                        <div className="text-xs text-slate-300">
                          {dwResult.lowConfidenceOrMaskedPct.toFixed(1)}% of AOI
                        </div>
                      </div>
                      <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                        <div className="text-xs text-slate-400">Pixel confidence</div>
                        <div className="font-mono text-sm font-semibold text-white tabular-nums">
                          {dwResult.confidenceStats.mean !== null
                            ? `${(dwResult.confidenceStats.mean * 100).toFixed(1)}% mean`
                            : 'Unavailable'}
                        </div>
                        <div className="text-xs text-slate-300 font-mono tabular-nums">
                          {dwResult.confidenceStats.min !== null &&
                          dwResult.confidenceStats.max !== null
                            ? `Min ${dwResult.confidenceStats.min.toFixed(2)} · Max ${dwResult.confidenceStats.max.toFixed(2)}`
                            : `Threshold >= ${dwResult.confidenceThreshold}`}
                        </div>
                      </div>
                    </div>

                    {dwResult.status === 'ok' && (
                      <div className="overflow-x-auto border border-slate-800 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="bg-slate-950 border-b border-slate-800 text-slate-300">
                            <tr>
                              <th className="py-2 px-3 font-medium">Land cover class</th>
                              <th className="py-2 px-3 font-medium text-right">Area (km²)</th>
                              <th className="py-2 px-3 font-medium text-right">Area (ha)</th>
                              <th className="py-2 px-3 font-medium text-right">% Confident</th>
                              <th className="py-2 px-3 font-medium text-right">% Total AOI</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70">
                            {dwResult.classes.map((cls) => (
                              <tr key={cls.code} className="hover:bg-slate-950/60">
                                <td className="py-2 px-3 flex items-center gap-2 text-slate-100">
                                  <span
                                    className="w-3 h-3 rounded-sm border border-white/20 shrink-0"
                                    style={{ backgroundColor: cls.color }}
                                  />
                                  <span>{cls.label}</span>
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                                  {cls.areaKm2.toFixed(4)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                                  {cls.areaHa.toFixed(2)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-teal-300">
                                  {cls.percentageOfConfident.toFixed(2)}%
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                                  {cls.percentageOfTotalAoi.toFixed(2)}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div className="p-3 rounded bg-slate-950/90 border border-slate-800 space-y-1 text-xs text-slate-300">
                      <div>
                        <strong className="text-slate-100">Provenance:</strong>{' '}
                        {dwResult.provenance.attribution} · {dwResult.provenance.spatialResolutionM} m ·{' '}
                        {dwResult.provenance.licence} · Queried{' '}
                        {dwResult.provenance.queriedAt.slice(0, 19).replace('T', ' ')} UTC
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-slate-300">
                        {dwResult.provenance.caveats.map((cav) => (
                          <li key={cav}>{cav}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {assets.length > 0 && dbConnectors.length > 0 && (
              <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-display font-semibold text-white">
                      Asset × Source coverage matrix
                    </h2>
                    <p className="text-xs text-slate-400">
                      ✓ live/cached feed · ○ configured on-demand or unavailable · — not applicable to asset
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-300">
                      <tr>
                        <th className="py-2 px-3 font-medium sticky left-0 bg-slate-900/95">Asset</th>
                        {dbConnectors.map((c) => (
                          <th key={c.id} className="py-2 px-2.5 font-medium text-center whitespace-nowrap" title={c.name}>
                            {c.id.replace('open-meteo-', 'om-')}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {assets.map((asset) => (
                        <tr key={asset.id} className="hover:bg-slate-900/40">
                          <td className="py-2 px-3 font-mono text-teal-300 whitespace-nowrap sticky left-0 bg-[#040e1a]">
                            <button
                              type="button"
                              onClick={() => onFocusAssetOnGlobe(asset.id)}
                              className="hover:underline cursor-pointer text-left"
                            >
                              {asset.id}
                            </button>
                          </td>
                          {dbConnectors.map((c) => {
                            const feeds = c.feedsAssets?.includes(asset.id) ?? false;
                            const isLive = c.status === 'live' || c.status === 'cached';
                            const symbol = !feeds ? '—' : isLive ? '✓' : '○';
                            const color = !feeds
                              ? 'text-slate-600'
                              : isLive
                              ? 'text-emerald-300 font-semibold'
                              : 'text-amber-300';
                            return (
                              <td
                                key={`${asset.id}-${c.id}`}
                                className={`py-2 px-2.5 text-center font-mono ${color}`}
                                title={`${asset.name} ← ${c.name} (${c.status})`}
                              >
                                {symbol}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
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

        {activeSubTab === 'models' && (
          <ModelsWorkspace
            models={models}
            assets={assets}
            loading={modelsLoading}
            error={modelsError}
            onRefreshModels={onRefreshModels ?? (() => {})}
            onFlyToModel={(model) => onFlyToModel?.(model)}
            onOpenSplat={(model) => onOpenSplat?.(model)}
          />
        )}
      </div>
    </div>
  );
};
