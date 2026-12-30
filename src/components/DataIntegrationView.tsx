import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Building2,
  CheckCircle2,
  CloudRain,
  Database,
  Download,
  FileSpreadsheet,
  Flame,
  Lock,
  Map as MapIcon,
  Mountain,
  Radar,
  RefreshCw,
  Satellite,
  Save,
  ShieldCheck,
  Sprout,
  TrendingUp,
  Unlock,
  Upload,
  Waves,
} from 'lucide-react';
import { AOI_REGISTRY } from '../data/aoiRegistry';
import type {
  DestineCapabilityRegistryPayload,
  DestineEdhStatusPayload,
  DestineEra5ClimatePayload,
  DestineEra5GridPayload,
  FirmsDataAvailabilityItem,
  FirmsIngestSummary,
  FirmsKeyStatus,
  FirmsStudyArea,
  FirmsWmsLayerOption,
  Model3DRecord,
  OverviewPayload,
  ProviderSummarySnapshot,
  SectorId,
  TwinAsset,
} from '../types/gcdtp';
import type { ExternalLayerRequest } from './CesiumGlobe';
import { ChirpsPrecipitationCard } from './ChirpsPrecipitationCard';
import { DestineClimateChartCard } from './DestineClimateChartCard';
import { ModelsWorkspace } from './ModelsWorkspace';
import { SectionInfoButton } from './SectionInfoButton';
import type { SectorWorkspaceSection } from '../utils/sectorIntelligence';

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
  onRunDestineScenario?: (preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  }) => Promise<void> | void;
  onViewDestineHeatmap?: () => void;
  onActivateGlobeLayer?: (request: Omit<ExternalLayerRequest, 'nonce'>) => void;
  onOpenSectorIntelligence?: (sector: SectorId, section?: SectorWorkspaceSection) => void;
  onOpenSimulationCategory?: (categoryId: string) => void;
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
  onRunDestineScenario,
  onViewDestineHeatmap,
  onActivateGlobeLayer,
  onOpenSectorIntelligence,
  onOpenSimulationCategory,
  models = [],
  modelsLoading = false,
  modelsError = null,
  onRefreshModels,
  onFlyToModel,
  onOpenSplat,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<
    'capabilities' | 'provenance' | 'observations' | 'assets' | 'datasets' | 'models'
  >('capabilities');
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
        setFirmsStatusError(data?.error || `Thermal monitoring status check failed (HTTP ${res.status}).`);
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
      setFirmsStatusError(err instanceof Error ? err.message : 'Unable to reach thermal monitoring endpoint.');
    } finally {
      setFirmsStatusLoading(false);
    }
  }, []);

  const [destineStatus, setDestineStatus] = useState<DestineEdhStatusPayload | null>(null);
  const [destineLoading, setDestineLoading] = useState(false);
  const [destineError, setDestineError] = useState<string | null>(null);
  const [destineAssetId, setDestineAssetId] = useState<string>('WAT-002');
  const [destineClimate, setDestineClimate] = useState<DestineEra5ClimatePayload | null>(null);
  const [destineClimateLoading, setDestineClimateLoading] = useState(false);
  const [destineClimateError, setDestineClimateError] = useState<string | null>(null);
  const [destineGrid, setDestineGrid] = useState<DestineEra5GridPayload | null>(null);
  const [destineGridLoading, setDestineGridLoading] = useState(false);
  const [destineRegistry, setDestineRegistry] = useState<DestineCapabilityRegistryPayload | null>(null);
  const [destineRegistryLoading, setDestineRegistryLoading] = useState(false);
  const [destineRegistryError, setDestineRegistryError] = useState<string | null>(null);
  const [destineRegistryFilter, setDestineRegistryFilter] = useState<string>('all');

  const fetchDestineStatus = useCallback(async (forceRefresh = false) => {
    setDestineLoading(true);
    setDestineError(null);
    try {
      const res = await fetch(`/api/destine/status${forceRefresh ? '?refresh=1' : ''}`);
      const data = (await res.json().catch(() => null)) as
        | (DestineEdhStatusPayload & { error?: string })
        | null;
      if (!res.ok || !data?.collections) {
        setDestineError(data?.error || `Climate entitlements check failed (HTTP ${res.status}).`);
      } else {
        setDestineStatus(data);
      }
    } catch (err) {
      setDestineError(
        err instanceof Error ? err.message : 'Unable to reach climate capability service.'
      );
    } finally {
      setDestineLoading(false);
    }
  }, []);

  const fetchDestineGridSummary = useCallback(async (forceRefresh = false) => {
    setDestineGridLoading(true);
    try {
      const res = await fetch(`/api/destine/grid${forceRefresh ? '?refresh=1' : ''}`);
      const data = (await res.json().catch(() => null)) as
        | (DestineEra5GridPayload & { error?: string })
        | null;
      if (res.ok && data?.cells) {
        setDestineGrid(data);
      }
    } catch {
      // Non-fatal in capability summary
    } finally {
      setDestineGridLoading(false);
    }
  }, []);

  const handleExtractDestineClimate = useCallback(async (assetIdOverride?: string) => {
    const targetId = assetIdOverride ?? destineAssetId;
    setDestineClimateLoading(true);
    setDestineClimateError(null);
    try {
      const res = await fetch(`/api/destine/climate?assetId=${encodeURIComponent(targetId)}`);
      const data = (await res.json().catch(() => null)) as
        | (DestineEra5ClimatePayload & { error?: string })
        | null;
      if (!res.ok || !data?.months) {
        setDestineClimateError(data?.error || `Climate extraction failed (HTTP ${res.status}).`);
      } else {
        setDestineClimate(data);
      }
    } catch (err) {
      setDestineClimateError(
        err instanceof Error ? err.message : 'Climate extraction request failed.'
      );
    } finally {
      setDestineClimateLoading(false);
    }
  }, [destineAssetId]);

  const fetchDestineRegistry = useCallback(async (forceRefresh = false) => {
    setDestineRegistryLoading(true);
    setDestineRegistryError(null);
    try {
      const res = await fetch(`/api/destine/capabilities${forceRefresh ? '?refresh=1' : ''}`);
      const data = (await res.json().catch(() => null)) as
        | (DestineCapabilityRegistryPayload & { error?: string })
        | null;
      if (!res.ok || !data?.datasets) {
        setDestineRegistryError(
          data?.error || `Dataset capability registry failed (HTTP ${res.status}).`
        );
      } else {
        setDestineRegistry(data);
      }
    } catch (err) {
      setDestineRegistryError(
        err instanceof Error ? err.message : 'Unable to reach dataset capability registry.'
      );
    } finally {
      setDestineRegistryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeSubTab !== 'capabilities' && activeSubTab !== 'provenance') return;
    if (!firmsStatus && !firmsStatusLoading) void fetchFirmsStatus(false);
    if (!destineStatus && !destineLoading) void fetchDestineStatus(false);
    if (!destineGrid && !destineGridLoading) void fetchDestineGridSummary(false);
    if (!destineClimate && !destineClimateLoading) void handleExtractDestineClimate(destineAssetId);
    if (!destineRegistry && !destineRegistryLoading) void fetchDestineRegistry(false);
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
          data?.error || data?.errors?.join(' · ') || `Thermal ingest failed (HTTP ${res.status}).`
        );
      } else {
        setFirmsIngestResult(data);
        if (data.errors.length > 0 && !data.ok) {
          setFirmsIngestError(data.errors.join(' · '));
        }
      }
      await Promise.all([fetchFirmsStatus(false), onRefreshOverview?.()]);
    } catch (err) {
      setFirmsIngestError(err instanceof Error ? err.message : 'Thermal ingest request failed.');
    } finally {
      setFirmsIngesting(false);
    }
  };

  const verifiedAois = AOI_REGISTRY.filter(
    (a) => a.verificationStatus === 'verified' && a.geometry !== null
  );

  const dbConnectors = overview?.connectors ?? [];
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

  const findConnector = (key: string) => dbConnectors.find((c) => c.key === key) ?? null;
  const climateConnector = findConnector('destine-edh') ?? findConnector('open-meteo-era5');
  const forecastConnector = findConnector('open-meteo-forecast');
  const floodConnector = findConnector('open-meteo-flood');
  const wofsConnector = findConnector('dea-wofs');
  const chirpsConnector = findConnector('chirps-prelim');
  const s2Connector = findConnector('pc-sentinel2');
  const firmsConnector = findConnector('nasa-firms');
  const terrainConnector = findConnector('cesium-ion');
  const osmConnector = findConnector('osm-overpass');

  const ensembleConnector = findConnector('open-meteo-ensemble');
  const era5OmConnector = findConnector('open-meteo-era5');

  const cmip6Unlocked = Boolean(
    destineStatus?.collections.find((c) => c.collectionId === 'cmip6' && c.entitlement === 'unlocked')
  );
  const climateDtLocked = Boolean(
    destineStatus?.climateDtUpgradeRequired ||
      destineStatus?.collections.some(
        (c) => c.collectionId === 'climate-dt-2' && c.entitlement === 'locked-upgraded-access'
      )
  );
  const botswanaItemsCount = destineRegistry?.summary.accessibleBotswana ?? 0;

  interface CapabilityCategoryItem {
    id: string;
    title: string;
    icon: typeof CloudRain;
    accent: string;
    status: string;
    statusLabel?: string;
    summary: string;
    coverage: string;
    metrics: string;
    onGlobe?: () => void;
    onAnalyse?: () => void;
    onSimulate?: () => void;
  }

  const capabilityCategories: CapabilityCategoryItem[] = [
    {
      id: 'climate-reanalysis',
      title: 'Climate Reanalysis (ERA5-Land)',
      icon: CloudRain,
      accent: 'text-sky-400',
      status:
        climateConnector?.status === 'live' || era5OmConnector?.status === 'live'
          ? 'live'
          : destineStatus?.status ?? climateConnector?.status ?? 'configured',
      summary:
        'Monthly surface climate reanalysis (0.1° & 0.5° Botswana temperature, precipitation, soil moisture, and 30-yr DOY baselines).',
      coverage: destineGrid
        ? `${destineGrid.cellCount} Botswana cells · Latest ${destineGrid.latestMonth}`
        : 'Botswana & SADC grid',
      metrics: '9-variable Zarr + ERA5 baseline',
      onGlobe: onViewDestineHeatmap,
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('water', 'climate')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('climate-reanalysis')
        : undefined,
    },
    {
      id: 'climate-projections',
      title: 'Climate Projections (CMIP6)',
      icon: TrendingUp,
      accent: 'text-amber-400',
      status: cmip6Unlocked ? 'live' : destineStatus?.status ?? 'configured',
      statusLabel: cmip6Unlocked ? 'Operational (Coarse Grid)' : undefined,
      summary:
        'Multi-model CMIP6 SSP pathways (SSP1-2.6 to SSP5-8.5) across 6 GCMs covering near-term, mid-century, and end-century trajectories.',
      coverage: 'Global GCM ensemble (~78–185 km)',
      metrics: destineRegistry
        ? `${destineRegistry.datasets.filter((d) => d.collectionId === 'cmip6').length} projection items indexed`
        : '4 SSP pathways · 6 GCMs',
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('water', 'projections')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('cmip6-projections')
        : undefined,
    },
    {
      id: 'precipitation-intelligence',
      title: 'Precipitation Intelligence (CHIRPS v2.0)',
      icon: CloudRain,
      accent: 'text-cyan-400',
      status: chirpsConnector?.status === 'live' ? 'live' : chirpsConnector?.status ?? 'live',
      summary:
        'Daily & monthly 0.05° CHIRPS v2.0 COG precipitation over Botswana & catchments, with 2019–2024 baseline anomaly tracking.',
      coverage: 'Botswana national + 10 assets',
      metrics: 'DE Africa S3 COG · 0.05° native',
      onGlobe: onActivateGlobeLayer
        ? () => onActivateGlobeLayer({ layers: ['chirps-rainfall'], flyTo: 'botswana' })
        : undefined,
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('water', 'water')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('precipitation')
        : undefined,
    },
    {
      id: 'satellite-optical',
      title: 'Satellite Optical Imagery (Sentinel-2 L2A)',
      icon: Satellite,
      accent: 'text-cyan-300',
      status: s2Connector?.status === 'live' ? 'live' : 'on-demand',
      summary:
        'True-color and NDVI optical multispectral scenes over verified Botswana AOIs via Planetary Computer STAC & dynamic TiTiler.',
      coverage: `${verifiedAois.length} verified AOIs`,
      metrics: '10 m optical + NDVI ramp',
      onGlobe: onActivateGlobeLayer
        ? () =>
            onActivateGlobeLayer({
              layers: ['sentinel-2-l2a'],
              s2Mode: 'visual',
              flyTo: 'gaborone-dam',
            })
        : undefined,
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('agriculture', 'overview')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('agriculture')
        : undefined,
    },
    {
      id: 'satellite-radar',
      title: 'Satellite Radar (Sentinel-1 ARD)',
      icon: Radar,
      accent: 'text-rose-400',
      status: 'unavailable',
      statusLabel: 'Unavailable (0 BWA scenes)',
      summary:
        'STAC discovery confirms Sentinel-1 ARD contains European scenes only (0 Botswana footprints; GRD backscatter only, no InSAR).',
      coverage: '0 Botswana scenes found',
      metrics: 'Honest coverage gap flagged',
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('mining', 'overview')
        : undefined,
    },
    {
      id: 'surface-water',
      title: 'Surface Water (DE Africa WOfS)',
      icon: Waves,
      accent: 'text-teal-400',
      status: wofsConnector?.status === 'live' ? 'live' : 'on-demand',
      summary:
        'Landsat-derived Water Observations from Space (WOfS) annual summary WMS and HydroSHEDS catchment/river network vectors.',
      coverage: 'Gaborone Dam & Notwane basin',
      metrics: 'WMS + HydroBASINS L7',
      onGlobe: onActivateGlobeLayer
        ? () =>
            onActivateGlobeLayer({
              layers: ['wofs-observed-water', 'hydro-extent'],
              flyTo: 'gaborone-dam',
            })
        : undefined,
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('water', 'water')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('hydrology')
        : undefined,
    },
    {
      id: 'thermal-fire',
      title: 'Thermal Anomalies & Fire (NASA FIRMS)',
      icon: Flame,
      accent: 'text-orange-400',
      status:
        firmsConnector?.status === 'live' || firmsStatus?.keyStatus.status === 'connected'
          ? 'live'
          : 'configured',
      summary:
        'Near-real-time VIIRS/MODIS active thermal detections and NASA EONET natural fire events with 5-day national ingestion.',
      coverage: `${
        firmsStatus ? firmsStatus.storedCount.toLocaleString() : overview?.fireHotspots?.length ?? 0
      } stored detections`,
      metrics: 'FIRMS NRT + WMS overlay',
      onGlobe: onActivateGlobeLayer
        ? () => onActivateGlobeLayer({ layers: ['active-fires'], flyTo: 'botswana' })
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('wildfire')
        : undefined,
    },
    {
      id: 'terrain-elevation',
      title: 'Terrain & Elevation (Copernicus GLO-90)',
      icon: Mountain,
      accent: 'text-emerald-400',
      status:
        terrainConnector?.status === 'live' ||
        terrainConnector?.status === 'cached' ||
        terrainConnector?.status === 'authenticated'
          ? 'live'
          : terrainConnector?.status ?? 'configured',
      summary:
        'Cesium World Terrain quantized mesh plus 90 m Copernicus DEM (GLO-90 DSM) Horn slope, aspect, hillshade, and D8 flow accumulation.',
      coverage: 'UTM Zones 34S / 35S verified',
      metrics: '90 m DSM + 3D globe relief',
      onGlobe: onActivateGlobeLayer
        ? () => onActivateGlobeLayer({ layers: ['terrain-3d'], flyTo: 'WAT-002' })
        : undefined,
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('water', 'terrain')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('terrain')
        : undefined,
    },
    {
      id: 'weather-forecasts',
      title: 'Weather Forecasts & Ensembles',
      icon: CloudRain,
      accent: 'text-indigo-300',
      status:
        forecastConnector?.status === 'live' || floodConnector?.status === 'live'
          ? 'live'
          : 'configured',
      summary:
        '16-day Open-Meteo meteorological forecasts, 40-member ensemble spread, and GloFAS hydrological river discharge projections.',
      coverage: `${assets.length} twin assets + catchments`,
      metrics: `${
        [forecastConnector, floodConnector, ensembleConnector].filter(
          (c) => c && (c.status === 'live' || c.status === 'cached')
        ).length
      } forecast feeds active`,
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('energy', 'overview')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('ensemble-forecast')
        : undefined,
    },
    {
      id: 'vegetation-landcover',
      title: 'Vegetation & Land Cover',
      icon: Sprout,
      accent: 'text-lime-400',
      status: s2Connector?.status === 'live' || climateConnector?.status === 'live' ? 'live' : 'on-demand',
      summary:
        'Multispectral NDVI vegetation vigor overlays, volumetric topsoil moisture (0–7 cm), dry-month stress counts, and arable slope screening.',
      coverage: `${verifiedAois.length} verified vegetation AOIs`,
      metrics: 'NDVI + topsoil moisture active',
      onGlobe: onActivateGlobeLayer
        ? () =>
            onActivateGlobeLayer({
              layers: ['sentinel-2-l2a'],
              s2Mode: 'ndvi',
              flyTo: 'WAT-004',
            })
        : undefined,
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('agriculture', 'overview')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('agriculture')
        : undefined,
    },
    {
      id: 'infrastructure-assets',
      title: 'Infrastructure & 3D Assets',
      icon: Building2,
      accent: 'text-indigo-400',
      status: assets.length > 0 ? 'live' : 'configured',
      summary:
        'Georeferenced national asset portfolio, editable hazard sensitivities, geoBoundaries ADM1 districts, OSM vectors, and 3D models.',
      coverage: `${assets.length} twin assets · ${models.length} 3D models`,
      metrics: osmConnector?.status === 'live' ? 'OSM + geoBoundaries live' : 'Portfolio synced',
      onGlobe: onActivateGlobeLayer
        ? () => onActivateGlobeLayer({ layers: [], flyTo: 'WAT-002' })
        : undefined,
      onAnalyse: onOpenSectorIntelligence
        ? () => onOpenSectorIntelligence('mining', 'overview')
        : undefined,
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('infrastructure')
        : undefined,
    },
    {
      id: 'restricted-climate-dt',
      title: 'High-Resolution Climate Twin (Climate DT)',
      icon: Lock,
      accent: 'text-amber-300',
      status: climateDtLocked ? 'partial' : 'live',
      statusLabel: climateDtLocked ? 'Restricted (Upgraded Tier)' : 'Operational',
      summary:
        'Kilometre-scale Climate Adaptation Digital Twin collection (climate-dt-2). Current credentials hold standard tier; never simulated.',
      coverage: 'Entitlement gate enforced (HTTP 403)',
      metrics: 'Restricted · No synthetic data',
      onSimulate: onOpenSimulationCategory
        ? () => onOpenSimulationCategory('cmip6-projections')
        : undefined,
    },
  ];

  return (
    <div className="h-full w-full overflow-y-auto bg-slate-950 p-4 md:p-6 text-slate-100">
      <div className="max-w-7xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-[#1B7F79]" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-display font-bold text-white">Data Integration</h1>
                <SectionInfoButton guideId="data-integration" align="left" />
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                GCDTP spatial capabilities, climate &amp; thermal workflows, asset observations, validation, and audited provenance.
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
                { id: 'capabilities', label: 'Capabilities' },
                { id: 'provenance', label: 'Provenance & Registry' },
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

        {activeSubTab === 'capabilities' && (
          <div className="space-y-5">
            {/* Functional GCDTP Capability Matrix */}
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    GCDTP Spatial &amp; Analytical Capabilities ({capabilityCategories.length} domain categories)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Pipeline status: <span className="text-slate-200 font-medium">{overview?.syncMode ?? providers.weatherStatus}</span>
                    {botswanaItemsCount > 0 ? ` · ${botswanaItemsCount} Botswana datasets accessible` : ''}
                    {overview?.lastIngest?.error ? ` · ${overview.lastIngest.error}` : ''}
                    {activationNotice ? ` · ${activationNotice}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('provenance')}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-500/60 text-xs font-medium text-sky-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Provenance &amp; Registry</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleActivateAllSources()}
                    disabled={activatingAll || syncing}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] disabled:opacity-50 text-xs font-medium text-teal-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${activatingAll ? 'animate-spin' : ''}`} />
                    <span>{activatingAll ? 'Verifying...' : 'Verify pipelines'}</span>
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

              <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 text-xs">
                {capabilityCategories.map((cap) => {
                  const Icon = cap.icon;
                  const statusText =
                    cap.statusLabel ??
                    (cap.status === 'live'
                      ? 'Operational'
                      : cap.status === 'partial'
                      ? 'Partial (Tier Gate)'
                      : cap.status === 'on-demand'
                      ? 'On-demand'
                      : formatServiceStatusLabel(cap.status));
                  const badgeStyle =
                    cap.status === 'live'
                      ? getStatusBadgeStyle('live')
                      : cap.status === 'partial'
                      ? getStatusBadgeStyle('mixed')
                      : getStatusBadgeStyle(cap.status);
                  return (
                    <div
                      key={cap.id}
                      className="rounded-xl bg-slate-900/65 border border-slate-800 p-3.5 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Icon className={`w-4 h-4 ${cap.accent} shrink-0`} />
                            <h3 className="text-xs font-display font-semibold text-white">
                              {cap.title}
                            </h3>
                          </div>
                          <span className={`px-2 py-0.5 rounded border text-[11px] shrink-0 ${badgeStyle}`}>
                            {statusText}
                          </span>
                        </div>
                        <p className="text-slate-300 leading-relaxed">{cap.summary}</p>
                      </div>
                      <div className="space-y-2 pt-2 border-t border-slate-800/80 text-[11px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-400">{cap.coverage}</span>
                          <span className="font-mono text-teal-300">{cap.metrics}</span>
                        </div>
                        {(cap.onGlobe || cap.onAnalyse || cap.onSimulate) && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {cap.onGlobe && (
                              <button
                                type="button"
                                onClick={cap.onGlobe}
                                className="px-2 py-0.5 rounded bg-slate-950 border border-slate-700 hover:border-cyan-400 text-cyan-200 cursor-pointer"
                              >
                                Visualise
                              </button>
                            )}
                            {cap.onAnalyse && (
                              <button
                                type="button"
                                onClick={cap.onAnalyse}
                                className="px-2 py-0.5 rounded bg-slate-950 border border-slate-700 hover:border-[#1B7F79] text-teal-200 cursor-pointer"
                              >
                                Analyse
                              </button>
                            )}
                            {cap.onSimulate && (
                              <button
                                type="button"
                                onClick={cap.onSimulate}
                                className="px-2 py-0.5 rounded bg-slate-950 border border-slate-700 hover:border-amber-400 text-amber-200 cursor-pointer"
                              >
                                Simulate
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Interactive GCDTP Live Climate & Thermal Operations */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Climate Reanalysis Extraction & Globe Heatmap */}
              <div className="lg:col-span-7 bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CloudRain className="w-4 h-4 text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <h2 className="text-sm font-display font-semibold text-white">
                        GCDTP Climate Reanalysis &amp; Spatial Heatmap
                      </h2>
                      <p className="text-xs text-slate-300">
                        Site-level 0.1° climatology time-series and national 0.5° Botswana temperature &amp; rainfall anomaly grids.
                      </p>
                    </div>
                  </div>
                  {destineGrid && (
                    <span className="px-2 py-0.5 rounded border border-sky-500/40 bg-sky-950/60 font-mono text-[11px] text-sky-200 shrink-0">
                      {destineGrid.cellCount} Botswana cells · {destineGrid.summary.meanTempC}°C (
                      {destineGrid.summary.meanTempAnomalyC !== null
                        ? `${destineGrid.summary.meanTempAnomalyC >= 0 ? '+' : ''}${destineGrid.summary.meanTempAnomalyC}°C`
                        : ''}
                      )
                    </span>
                  )}
                </div>
                <div className="p-4 space-y-3 text-xs flex-1">
                  {destineClimateError && (
                    <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200">
                      {destineClimateError}
                    </div>
                  )}
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="flex-1 min-w-[200px] space-y-1">
                      <label htmlFor="destine-asset-select" className="text-slate-300 block">
                        Botswana twin asset
                      </label>
                      <select
                        id="destine-asset-select"
                        value={destineAssetId}
                        onChange={(e) => {
                          const next = e.target.value;
                          setDestineAssetId(next);
                          void handleExtractDestineClimate(next);
                        }}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 cursor-pointer"
                      >
                        {assets.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.id} — {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleExtractDestineClimate(destineAssetId)}
                      disabled={destineClimateLoading}
                      className="px-3 py-1.5 rounded-lg bg-sky-950/70 border border-sky-500/40 hover:bg-sky-900/70 disabled:opacity-50 text-xs font-medium text-sky-100 flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${destineClimateLoading ? 'animate-spin' : ''}`} />
                      <span>{destineClimateLoading ? 'Extracting...' : 'Refresh Climate Data'}</span>
                    </button>
                  </div>

                  <DestineClimateChartCard
                    assetId={destineAssetId}
                    externalData={destineClimate}
                    externalLoading={destineClimateLoading}
                    externalError={destineClimateError}
                    onRunScenario={onRunDestineScenario}
                    onViewOnGlobe={onViewDestineHeatmap}
                  />
                </div>
              </div>

              {/* Active Thermal & Fire Monitoring */}
              <div className="lg:col-span-5 bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Flame className="w-4 h-4 text-orange-400 shrink-0" />
                    <div className="min-w-0">
                      <h2 className="text-sm font-display font-semibold text-white">
                        Active Thermal &amp; Fire Monitoring
                      </h2>
                      <p className="text-xs text-slate-300">
                        Near-real-time thermal anomaly ingestion and regional raster overlay controls.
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
                      <span>{firmsStatusLoading ? 'Checking...' : 'Check feed'}</span>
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
                      <span className="font-sans text-slate-400 block">Query allowance</span>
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
                      Up to 5 days per regional thermal query; duplicates are deduplicated.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRunFirmsIngest()}
                      disabled={firmsIngesting}
                      className="px-3 py-1.5 rounded-lg bg-orange-950/70 border border-orange-500/40 hover:bg-orange-900/70 disabled:opacity-50 text-xs font-medium text-orange-100 flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${firmsIngesting ? 'animate-spin' : ''}`} />
                      <span>{firmsIngesting ? 'Ingesting...' : 'Run thermal ingest'}</span>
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
                        Thermal sensor archive coverage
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
                        Raster layers available: {firmsStatus.wmsLayers.length}
                      </span>
                      <a
                        href="/api/firms/hotspots?days=5&format=geojson"
                        download="gcdtp-thermal-hotspots-5d.geojson"
                        className="text-orange-300 hover:text-orange-200 underline underline-offset-2"
                      >
                        Download GeoJSON (5 d)
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Live CHIRPS v2.0 Botswana & Asset Precipitation Intelligence */}
            <ChirpsPrecipitationCard
              assetId={destineAssetId}
              assets={overview?.assets ?? []}
              onSelectAsset={(id) => {
                setDestineAssetId(id);
                setSelectedObsAssetId(id);
              }}
              onViewOnGlobe={
                onActivateGlobeLayer
                  ? () => onActivateGlobeLayer({ layers: ['chirps-rainfall'], flyTo: 'botswana' })
                  : undefined
              }
              onRunPrecipitationScenario={onRunDestineScenario}
            />
          </div>
        )}

        {activeSubTab === 'provenance' && (
          <div className="space-y-5">
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    Technical Pipeline Registry &amp; Upstream Sync ({dbConnectors.length} registered)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Audit view preserving actual dataset provenance, sync timestamps, latency, and licensing terms.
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
                    <span>{activatingAll ? 'Activating...' : 'Probe all sources'}</span>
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

            {/* Technical Entitlements & Itemized STAC Dataset Capability Registry */}
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0" />
                  <div className="min-w-0">
                    <h2 className="text-sm font-display font-semibold text-white">
                      Collection Entitlements &amp; Itemized Dataset Registry
                    </h2>
                    <p className="text-xs text-slate-300">
                      Technical audit log of upstream collection permissions, Botswana coverage verification, dataset versions, and export gates.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {destineStatus && (
                    <span
                      className={`px-2 py-0.5 rounded border text-xs ${getStatusBadgeStyle(
                        destineStatus.status
                      )}`}
                    >
                      {formatServiceStatusLabel(destineStatus.status)} · {destineStatus.unlockedCollections}/{destineStatus.totalCollections} unlocked
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => void fetchDestineStatus(true)}
                    disabled={destineLoading}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-400 disabled:opacity-50 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${destineLoading ? 'animate-spin' : ''}`} />
                    <span>{destineLoading ? 'Checking...' : 'Check entitlements'}</span>
                  </button>
                </div>
              </div>

              <div className="p-4 space-y-4 text-xs">
                {destineError && (
                  <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200">
                    {destineError}
                  </div>
                )}
                {destineStatus?.error && (
                  <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200">
                    {destineStatus.error}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-slate-300 font-medium flex flex-wrap items-center justify-between gap-2">
                    <span>STAC collection entitlements ({destineStatus?.apiDomain.replace('https://', '') ?? 'api.earthdatahub.destine.eu'})</span>
                    {destineStatus?.climateDtUpgradeRequired && (
                      <span className="text-amber-300 font-normal">ClimateDT requires Upgraded Access tier</span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {(destineStatus?.collections ?? []).map((col) => {
                      const unlocked = col.entitlement === 'unlocked';
                      const locked = col.entitlement === 'locked-upgraded-access';
                      return (
                        <div
                          key={col.collectionId}
                          className="px-3 py-2 border border-slate-800 rounded-lg bg-slate-900/60 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-slate-100 font-medium">
                              {unlocked ? (
                                <Unlock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              )}
                              <span className="truncate">{col.title}</span>
                              <span className="font-mono text-slate-400">({col.collectionId})</span>
                            </div>
                            <div className="text-slate-400 mt-0.5 truncate">{col.note}</div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded border font-mono shrink-0 ${
                              unlocked
                                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                                : locked
                                ? 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                                : 'bg-slate-900 border-slate-700 text-slate-300'
                            }`}
                          >
                            {unlocked
                              ? `Unlocked · ${col.httpStatus ?? 200}`
                              : locked
                              ? `Upgrade Req · ${col.httpStatus ?? 403}`
                              : col.entitlement}
                          </span>
                        </div>
                      );
                    })}
                    {!destineStatus && (
                      <div className="px-3 py-4 text-center text-slate-400 col-span-full border border-slate-800 rounded-lg">
                        Checking collection entitlements...
                      </div>
                    )}
                  </div>
                </div>

                {/* Itemized Dataset Capability Registry */}
                <div className="border-t border-slate-800 pt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-display font-semibold text-white">
                        Itemized Dataset Capability Registry &amp; EDEN/HDA Probe
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Dataset-level Botswana overlap, native resolution, variable units, last extraction, and licence publication gates.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Filter dataset capability registry"
                        value={destineRegistryFilter}
                        onChange={(e) => setDestineRegistryFilter(e.target.value)}
                        className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-200 cursor-pointer"
                      >
                        <option value="all">All collections</option>
                        <option value="botswana">Botswana accessible</option>
                        <option value="era5">ERA5</option>
                        <option value="cmip6">CMIP6</option>
                        <option value="copernicus-dem">Copernicus DEM</option>
                        <option value="sentinel-1-ard">Sentinel-1 ARD</option>
                        <option value="climate-dt-2">Climate DT (Restricted)</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void fetchDestineRegistry(true)}
                        disabled={destineRegistryLoading}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-teal-400 disabled:opacity-50 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${destineRegistryLoading ? 'animate-spin' : ''}`} />
                        <span>{destineRegistryLoading ? 'Discovering...' : 'Refresh Registry'}</span>
                      </button>
                    </div>
                  </div>

                  {destineRegistryError && (
                    <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200">
                      {destineRegistryError}
                    </div>
                  )}

                  {destineRegistry && (
                    <>
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                        <div className="lg:col-span-7 bg-slate-900/50 border border-slate-800 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 font-mono tabular-nums">
                          <div>
                            <div className="font-sans text-[11px] text-slate-400">Botswana Accessible</div>
                            <div className="text-sm font-semibold text-emerald-300">
                              {destineRegistry.summary.accessibleBotswana} / {destineRegistry.summary.totalDatasets} items
                            </div>
                          </div>
                          <div>
                            <div className="font-sans text-[11px] text-slate-400">Outside Botswana</div>
                            <div className="text-sm font-semibold text-amber-300">
                              {destineRegistry.summary.accessibleOutsideBotswana} items
                            </div>
                          </div>
                          <div>
                            <div className="font-sans text-[11px] text-slate-400">Upgraded Access Locked</div>
                            <div className="text-sm font-semibold text-rose-300">
                              {destineRegistry.summary.restrictedUpgradedAccess} items
                            </div>
                          </div>
                          <div>
                            <div className="font-sans text-[11px] text-slate-400">Requests / 429</div>
                            <div className="text-sm font-semibold text-slate-200">
                              {destineRegistry.requestMetrics.totalRequests} · {destineRegistry.requestMetrics.failedRequests} err ·{' '}
                              {destineRegistry.requestMetrics.rateLimited429} 429
                            </div>
                          </div>
                        </div>

                        <div className="lg:col-span-5 bg-slate-900/50 border border-slate-800 rounded-lg p-3 flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 text-slate-100 font-medium">
                              <Radar className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                              <span>Optional EDEN / HDA STAC v2 Probe</span>
                            </div>
                            <div className="font-mono text-[11px] text-slate-400 truncate">
                              {destineRegistry.edenProbe.endpointUrl}
                            </div>
                            <div className="text-[11px] text-slate-300 leading-snug">
                              {destineRegistry.edenProbe.authNote}
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div
                              className={
                                destineRegistry.edenProbe.reachable ? 'text-emerald-300' : 'text-amber-300'
                              }
                            >
                              {destineRegistry.edenProbe.reachable
                                ? `HTTP ${destineRegistry.edenProbe.httpStatus}`
                                : 'Unreachable'}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {destineRegistry.edenProbe.collectionsCount !== null
                                ? `${destineRegistry.edenProbe.collectionsCount} colls`
                                : '—'}{' '}
                              · {destineRegistry.edenProbe.latencyMs} ms
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="overflow-x-auto max-h-80 border border-slate-800 rounded-lg">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="bg-slate-900/95 border-b border-slate-800 text-slate-300 sticky top-0 z-10">
                            <tr>
                              <th className="py-2 px-3 font-medium">Collection / Dataset ID</th>
                              <th className="py-2 px-2.5 font-medium">Botswana &amp; Access</th>
                              <th className="py-2 px-2.5 font-medium">Resolution &amp; Window</th>
                              <th className="py-2 px-2.5 font-medium">Variables</th>
                              <th className="py-2 px-2.5 font-medium">Last Extraction</th>
                              <th className="py-2 px-2.5 font-medium">Licence &amp; Export</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70">
                            {destineRegistry.datasets
                              .filter((d) => {
                                if (destineRegistryFilter === 'all') return true;
                                if (destineRegistryFilter === 'botswana') return d.coversBotswana && d.accessStatus === 'accessible-botswana';
                                if (destineRegistryFilter === 'copernicus-dem') {
                                  return d.collectionId.startsWith('copernicus-dem');
                                }
                                return d.collectionId === destineRegistryFilter;
                              })
                              .map((d) => {
                                const statusColor =
                                  d.accessStatus === 'accessible-botswana'
                                    ? 'text-emerald-300'
                                    : d.accessStatus === 'accessible-no-botswana-coverage'
                                    ? 'text-amber-300'
                                    : 'text-rose-300';
                                return (
                                  <tr key={`${d.collectionId}:${d.datasetId}`} className="hover:bg-slate-900/40 align-top">
                                    <td className="py-2 px-3">
                                      <div className="font-mono text-slate-200">{d.collectionId}</div>
                                      <div className="text-white font-medium">{d.datasetId}</div>
                                      <div className="text-slate-400 truncate max-w-[220px]" title={d.title}>
                                        {d.title} · v{d.datasetVersion}
                                      </div>
                                    </td>
                                    <td className="py-2 px-2.5">
                                      <div className={`font-medium ${statusColor}`}>
                                        {d.accessStatus === 'accessible-botswana'
                                          ? 'Accessible · Botswana'
                                          : d.accessStatus === 'accessible-no-botswana-coverage'
                                          ? 'Accessible · Outside Botswana'
                                          : 'Restricted (Upgraded Access)'}
                                      </div>
                                      <div className="text-slate-400 max-w-[210px] leading-snug mt-0.5">
                                        {d.coverageNote}
                                      </div>
                                    </td>
                                    <td className="py-2 px-2.5 font-mono tabular-nums text-slate-300">
                                      <div>{d.spatialResolution}</div>
                                      <div className="text-slate-400 font-sans">{d.temporalResolution}</div>
                                      <div className="text-slate-400 text-[10px]">
                                        {d.temporalCoverage.start?.slice(0, 10) ?? 'static'} →{' '}
                                        {d.temporalCoverage.end?.slice(0, 10) ?? 'present'}
                                      </div>
                                    </td>
                                    <td className="py-2 px-2.5 text-slate-300 max-w-[200px]">
                                      {d.variables.length > 0 ? (
                                        <div className="font-mono text-[10px] leading-relaxed">
                                          {d.variables
                                            .slice(0, 6)
                                            .map((v) => `${v.name} (${v.units})`)
                                            .join(', ')}
                                          {d.variables.length > 6 ? ` +${d.variables.length - 6} more` : ''}
                                        </div>
                                      ) : (
                                        <span className="text-slate-500">Metadata locked / none</span>
                                      )}
                                    </td>
                                    <td className="py-2 px-2.5 font-mono tabular-nums text-slate-300">
                                      {d.lastSuccessfulExtraction
                                        ? d.lastSuccessfulExtraction.slice(0, 19).replace('T', ' ')
                                        : 'Not yet extracted'}
                                    </td>
                                    <td className="py-2 px-2.5">
                                      <div className="text-slate-200">{d.license}</div>
                                      <div
                                        className={
                                          d.externalPublicationAllowed ? 'text-emerald-300' : 'text-rose-300'
                                        }
                                      >
                                        {d.externalPublicationAllowed
                                          ? 'Export allowed (with attribution)'
                                          : 'Publication disabled'}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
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
