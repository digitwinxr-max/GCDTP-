import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bell, HelpCircle, Menu, RefreshCw, X } from 'lucide-react';
import { useTwinOverview } from './hooks/useTwinOverview';
import {
  AlertStatus,
  AssetRecord,
  AssetRiskScore,
  AssetScenarioAssumptionPayload,
  DemoModeId,
  DestineGridMetric,
  FireHotspotRecord,
  GlobeScope,
  InspectedPolygonInfo,
  Model3DRecord,
  ProviderSummarySnapshot,
  RenderedLayerItem,
  SectorId,
  SectorPresetId,
  SimulationRunRecord,
  TopLevelTab,
  TwinAsset,
  UnifiedAlert,
} from './types/gcdtp';
import { resolveSectorPresetPlan } from './data/sectorPresets';
import {
  DEFAULT_SECTOR_SECTION,
  TOP_LEVEL_TABS,
  buildWorkspaceQuery,
  parseSectorSection,
  parseWorkspaceUrl,
  type SectorWorkspaceSection,
} from './utils/sectorIntelligence';

const SplatViewerLazy = lazy(() => import('./components/SplatViewer'));
import {
  BriefingSource,
  BriefingToolAction,
  requestGroundedBriefing,
} from './utils/recommendationsApi';
import { DigiTwinLogo } from './components/DigiTwinLogo';
import { CesiumGlobe, type ExternalLayerRequest } from './components/CesiumGlobe';
import { AiAdvisorPanel } from './components/AiAdvisorPanel';
import { NotificationPopover } from './components/NotificationPopover';
import { GuidedTourModal } from './components/GuidedTourModal';
import { SectionInfoButton } from './components/SectionInfoButton';
import {
  SimulationLabView,
  type SimulationWorkspaceMode,
  type StressPresetRequest,
} from './components/SimulationLabView';
import { SectorIntelligenceLanding } from './components/SectorIntelligenceLanding';
import { SectorIntelligenceView } from './components/SectorIntelligenceView';
import { DataIntegrationView } from './components/DataIntegrationView';
import { PlatformAuditView } from './components/PlatformAuditView';
import { SourcesLicencesModal } from './components/SourcesLicencesModal';
import { ContextPanel } from './components/ContextPanel';
import { ModelsWorkspace } from './components/ModelsWorkspace';
import {
  WorkflowPipelineBar,
  type WorkflowStageId,
} from './components/WorkflowPipelineBar';
import { SCENARIO_CATEGORIES, type ScenarioCategoryId } from './data/simulationScenarios';
import type { ActiveLeftDrawer, StoryStopItem } from './components/IconRail';
import type { TimelineMode } from './components/TimelineBar';

const STORY_TOUR_STOPS: StoryStopItem[] = [
  {
    title: '1. Botswana National Drought Hex Grid',
    caption: '322 H3 resolution-4 hexagons colored by calibrated drought stress (res-5 below 450 km).',
    demoMode: 'drought-hex',
    flyTarget: 'botswana',
  },
  {
    title: '2. Notwane & Gaborone Dam Catchment Flood',
    caption: '150 HydroBASINS Level-7 catchments + 3,000 HydroRIVERS stream reaches fed by GloFAS discharge.',
    demoMode: 'catchment-flood',
    flyTarget: 'WAT-002',
  },
  {
    title: '3. Morupule B Thermal Anomaly & Derating',
    caption: '30-year ERA5 DOY baseline anomaly with 3D hex extrusion (> +5 °C) and generation derating estimate.',
    demoMode: 'heat-anomaly',
    flyTarget: 'ENG-001',
  },
  {
    title: '4. Okavango Delta Seasonal Pulse Guardrail',
    caption: 'Seasonal flood pulse is explicitly distinguished from rapid convective flash-flood alerts.',
    demoMode: 'catchment-flood',
    flyTarget: 'ECO-008',
  },
];

const DEFAULT_ACTIVE_LAYERS = ['destine-era5-grid'];

function parseInitialUrlParams(): {
  tab: TopLevelTab;
  assetId: string | null;
  sector: SectorId | null;
  section: SectorWorkspaceSection;
  layers: string[];
  demo: DemoModeId;
  date: string | null;
} {
  if (typeof window === 'undefined') {
    return {
      tab: 'command-centre',
      assetId: null,
      sector: null,
      section: DEFAULT_SECTOR_SECTION,
      layers: DEFAULT_ACTIVE_LAYERS,
      demo: 'none',
      date: null,
    };
  }
  const q = new URLSearchParams(window.location.search);
  const workspaceUrl = parseWorkspaceUrl(window.location.search);
  const { tab } = workspaceUrl;
  const rawDemo = q.get('demo');
  const demo: DemoModeId =
    rawDemo === 'drought-hex' || rawDemo === 'catchment-flood' || rawDemo === 'heat-anomaly'
      ? rawDemo
      : 'none';
  const rawLayers = q.get('layers');
  const layers =
    rawLayers === null
      ? DEFAULT_ACTIVE_LAYERS
      : rawLayers === 'none'
      ? []
      : rawLayers.split(',').filter(Boolean);
  return {
    tab,
    assetId: workspaceUrl.assetId,
    sector: workspaceUrl.sector,
    section: workspaceUrl.section,
    layers,
    demo,
    date: q.get('date') || null,
  };
}

function twinAssetToRecord(asset: TwinAsset, score?: AssetRiskScore): AssetRecord {
  return { asset, score };
}

function formatSyncAge(lastSyncAt: string | null): string {
  if (!lastSyncAt) return 'not yet synced';
  const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(lastSyncAt)) / 60000));
  if (diffMin < 1) return 'synced just now';
  if (diffMin === 1) return 'synced 1 min ago';
  if (diffMin < 60) return `synced ${diffMin} min ago`;
  const hrs = Math.round(diffMin / 60);
  return `synced ${hrs}h ago`;
}

export function App() {
  const initialUrl = useMemo(() => parseInitialUrlParams(), []);
  const {
    overview,
    alertLogs,
    syncing,
    refreshOverview,
    triggerSyncNow,
    updateAlertStatus,
    updateAssetSensitivity,
  } = useTwinOverview();

  const [activeTab, setActiveTab] = useState<TopLevelTab>(initialUrl.tab);
  const [activeSector, setActiveSector] = useState<SectorId | null>(initialUrl.sector);
  const [sectorSection, setSectorSection] = useState<SectorWorkspaceSection>(initialUrl.section);
  const [stressPresetRequest, setStressPresetRequest] = useState<StressPresetRequest | null>(null);
  const [activeLayers, setActiveLayers] = useState<string[]>(initialUrl.layers);
  const [renderedLayers, setRenderedLayers] = useState<RenderedLayerItem[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(initialUrl.assetId);
  const [assetFocusNonce, setAssetFocusNonce] = useState(0);
  const [selectedFire, setSelectedFire] = useState<FireHotspotRecord | null>(null);
  const [flyToFireRequest, setFlyToFireRequest] = useState<{
    fire: FireHotspotRecord;
    nonce: number;
  } | null>(null);
  const [inspectedPolygon, setInspectedPolygon] = useState<InspectedPolygonInfo | null>(null);
  const [demoMode, setDemoMode] = useState<DemoModeId>(initialUrl.demo);
  const [selectedDate, setSelectedDate] = useState<string | null>(initialUrl.date);
  const [extrudePolygons, setExtrudePolygons] = useState(false);
  const [globeScope, setGlobeScope] = useState<GlobeScope>('botswana');
  const [showSadcBoundary, setShowSadcBoundary] = useState<boolean>(true);
  const [activePresetId, setActivePresetId] = useState<SectorPresetId | null>(null);

  const [activeLeftDrawer, setActiveLeftDrawer] = useState<ActiveLeftDrawer>(null);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [splitCompare, setSplitCompare] = useState(false);
  const [storyStopIdx, setStoryStopIdx] = useState(0);
  const [externalFlyRequest, setExternalFlyRequest] = useState<{
    target: string;
    nonce: number;
  } | null>(null);

  const [activeSimRun, setActiveSimRun] = useState<SimulationRunRecord | null>(null);
  const [simDayIndex, setSimDayIndex] = useState<number>(0);
  const [timelineMode, setTimelineMode] = useState<TimelineMode>('observed');
  const [simWorkspaceMode, setSimWorkspaceMode] = useState<SimulationWorkspaceMode>('stress');
  const [activeSimCategoryLabel, setActiveSimCategoryLabel] = useState<string>(
    SCENARIO_CATEGORIES[0].shortLabel
  );
  const [externalSimCategoryRequest, setExternalSimCategoryRequest] = useState<{
    categoryId: ScenarioCategoryId;
    nonce: number;
  } | null>(null);
  const [externalLayerRequest, setExternalLayerRequest] = useState<ExternalLayerRequest | null>(null);
  const [highlightedGridBox, setHighlightedGridBox] = useState<{
    bounds: [number, number, number, number];
    label: string;
    subtitle?: string;
    nonce: number;
  } | null>(null);

  const [aiReport, setAiReport] = useState<string | null>(null);
  const [aiSource, setAiSource] = useState<BriefingSource | null>(null);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [aiFacts, setAiFacts] = useState<string[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [providerSnapshot, setProviderSnapshot] = useState<ProviderSummarySnapshot>({
    weatherStatus: 'loading',
    weatherUpdatedAt: null,
    s2Status: 'idle',
    s2Scene: null,
    hydroStatus: null,
    hydroLoading: false,
    osmStatus: 'idle',
    osmData: null,
  });

  const [authMe, setAuthMe] = useState<{ email: string; role: 'viewer' | 'operator' | 'admin' }>({
    email: 'anonymous@local',
    role: 'viewer',
  });

  const [models, setModels] = useState<Model3DRecord[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [activeSplatModel, setActiveSplatModel] = useState<Model3DRecord | null>(null);
  const [flyToModelRequest, setFlyToModelRequest] = useState<{
    lon: number;
    lat: number;
    heightOffsetM: number;
    nonce: number;
  } | null>(null);

  const refreshModels = useCallback(async () => {
    setModelsLoading(true);
    setModelsError(null);
    try {
      const res = await fetch('/api/models');
      if (!res.ok) throw new Error(`Failed to load 3D models (${res.status})`);
      const data = (await res.json()) as { models?: Model3DRecord[] };
      setModels(Array.isArray(data.models) ? data.models : []);
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : 'Unable to fetch 3D models.');
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  const handleFlyToModel = useCallback((model: Model3DRecord) => {
    setActiveTab((prev) => (prev === 'simulation-lab' ? prev : 'command-centre'));
    setFlyToModelRequest({
      lon: model.lon,
      lat: model.lat,
      heightOffsetM: model.heightOffsetM,
      nonce: Date.now(),
    });
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/me')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { email?: string; role?: 'viewer' | 'operator' | 'admin' } | null) => {
        if (!active || !data?.email || !data?.role) return;
        setAuthMe({ email: data.email, role: data.role });
      })
      .catch(() => {
        // Keep default viewer identity on transient error
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const qs = buildWorkspaceQuery({
      tab: activeTab,
      assetId: selectedAssetId,
      sector: activeSector,
      section: sectorSection,
      layers: activeLayers,
      demo: demoMode,
      date: selectedDate,
    });
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, '', nextUrl);
  }, [activeTab, activeSector, sectorSection, selectedAssetId, activeLayers, demoMode, selectedDate]);

  useEffect(() => {
    try {
      if (!window.localStorage.getItem('gcdtp-tour-seen')) {
        window.localStorage.setItem('gcdtp-tour-seen', '1');
      }
    } catch {
      // Ignore storage failures
    }
  }, []);

  const assetRecords: AssetRecord[] = useMemo(() => {
    if (!overview?.assets) return [];
    return overview.assets.map((a) => twinAssetToRecord(a, overview.latestScores[a.id]));
  }, [overview]);

  const selectedAsset: AssetRecord | null = useMemo(() => {
    if (!selectedAssetId) return null;
    return assetRecords.find((a) => a.asset.id === selectedAssetId) ?? null;
  }, [assetRecords, selectedAssetId]);

  const simulationOverlay = useMemo(() => {
    if (!activeSimRun) return null;
    const scoresByAsset: Record<string, number> = {};
    activeSimRun.results
      .filter((pt) => pt.day === simDayIndex)
      .forEach((pt) => {
        scoresByAsset[pt.assetId] = pt.compositeRisk;
      });
    return {
      runName: activeSimRun.name,
      dayNumber: simDayIndex + 1,
      scoresByAsset,
    };
  }, [activeSimRun, simDayIndex]);

  const alerts: UnifiedAlert[] = overview?.alerts ?? [];

  const handleProviderSnapshot = useCallback(
    (snapshot: ProviderSummarySnapshot, _refreshWeather: () => void) => {
      setProviderSnapshot(snapshot);
    },
    []
  );

  const isCompactViewport = () =>
    typeof window !== 'undefined' && window.innerWidth < 1024;

  const handleChangeDemoMode = useCallback((mode: DemoModeId) => {
    setDemoMode(mode);
    const demoManagedIds = [
      'h3-drought',
      'adm1-choropleth',
      'catchments-flood',
      'rivers-hydrorivers',
      'asset-footprints',
      'h3-heat-anomaly',
    ];
    if (mode === 'none') {
      setActiveLayers((prev) => prev.filter((id) => !demoManagedIds.includes(id)));
      return;
    }
    if (mode === 'drought-hex') {
      setActiveLayers((prev) => [
        ...prev.filter((id) => !demoManagedIds.includes(id)),
        'h3-drought',
        'adm1-choropleth',
      ]);
      setExternalFlyRequest({ target: 'botswana', nonce: Date.now() });
    } else if (mode === 'catchment-flood') {
      setActiveLayers((prev) => [
        ...prev.filter((id) => !demoManagedIds.includes(id)),
        'catchments-flood',
        'rivers-hydrorivers',
        'asset-footprints',
      ]);
      setExternalFlyRequest({ target: 'WAT-002', nonce: Date.now() });
    } else if (mode === 'heat-anomaly') {
      setActiveLayers((prev) => [
        ...prev.filter((id) => !demoManagedIds.includes(id)),
        'h3-heat-anomaly',
      ]);
      setExternalFlyRequest({ target: 'ENG-001', nonce: Date.now() });
    }
  }, []);

  const handleSelectLeftDrawer = (drawer: Exclude<ActiveLeftDrawer, null>) => {
    setActiveLeftDrawer((prev) => {
      const next = prev === drawer ? null : drawer;
      if (next && isCompactViewport()) {
        setRightDrawerOpen(false);
      }
      if (next === 'story') {
        const stop = STORY_TOUR_STOPS[storyStopIdx] ?? STORY_TOUR_STOPS[0];
        handleChangeDemoMode(stop.demoMode);
        setExternalFlyRequest({ target: stop.flyTarget, nonce: Date.now() });
      }
      return next;
    });
  };

  const handleSelectAsset = (record: AssetRecord | null) => {
    setSelectedAssetId(record ? record.asset.id : null);
    if (record) {
      setAssetFocusNonce((n) => n + 1);
      setSelectedFire(null);
      setInspectedPolygon(null);
      setRightDrawerOpen(true);
      if (isCompactViewport()) {
        setActiveLeftDrawer(null);
      }
    }
  };

  const handleSelectFire = (fire: FireHotspotRecord | null) => {
    setSelectedFire(fire);
    if (fire) {
      setSelectedAssetId(null);
      setInspectedPolygon(null);
      setRightDrawerOpen(true);
      if (isCompactViewport()) {
        setActiveLeftDrawer(null);
      }
    }
  };

  const handleInspectedPolygonChange = (info: InspectedPolygonInfo | null) => {
    setInspectedPolygon(info);
    if (info) {
      setSelectedFire(null);
      setRightDrawerOpen(true);
      if (isCompactViewport()) {
        setActiveLeftDrawer(null);
      }
    }
  };

  const handleSelectAssetById = (assetId: string) => {
    const found = assetRecords.find((a) => a.asset.id === assetId) ?? null;
    if (found) {
      if (activeTab === 'simulation-lab' || activeTab === 'sector-intelligence') {
        setSelectedAssetId(found.asset.id);
        setAssetFocusNonce((n) => n + 1);
        setSelectedFire(null);
        setInspectedPolygon(null);
        if (typeof window !== 'undefined' && window.innerWidth >= 1440) {
          setRightDrawerOpen(true);
        }
        return;
      }
      setActiveTab('command-centre');
      handleSelectAsset(found);
    }
  };

  const handleOpenSector = useCallback((sector: SectorId) => {
    setActiveSector(sector);
    setSectorSection(DEFAULT_SECTOR_SECTION);
    setActiveTab('sector-intelligence');
    setActiveLeftDrawer(null);
    if (typeof window !== 'undefined' && window.innerWidth < 1440) {
      setRightDrawerOpen(false);
    }
  }, []);

  const handleOpenSectorLanding = useCallback(() => {
    setActiveSector(null);
    setSectorSection(DEFAULT_SECTOR_SECTION);
    setActiveTab('sector-intelligence');
  }, []);

  const handleSectorSectionChange = useCallback(
    (next: SectorWorkspaceSection) => {
      setSectorSection(parseSectorSection(next, activeSector));
    },
    [activeSector]
  );

  const handleSectorAssetChange = useCallback((assetId: string) => {
    setSelectedAssetId(assetId);
  }, []);

  const handleReturnToCommandCentre = useCallback(() => {
    setActiveTab('command-centre');
    if (selectedAssetId) {
      setAssetFocusNonce((n) => n + 1);
    }
  }, [selectedAssetId]);

  const handleSectorApplyStressPreset = useCallback(
    async (preset: {
      name: string;
      rainMmPerDay: number;
      tempDeltaC: number;
      durationDays: number;
      horizonDays: number;
    }) => {
      setStressPresetRequest({ nonce: Date.now(), source: 'Sector Intelligence', preset });
      setSimWorkspaceMode('stress');
      setActiveTab('simulation-lab');
    },
    []
  );

  const handleLaunchAssetScenario = useCallback((ctx: AssetScenarioAssumptionPayload) => {
    setSelectedAssetId(ctx.targetAssetId);
    setStressPresetRequest({
      nonce: Date.now(),
      source: 'Asset Intelligence Workspace',
      scope: 'asset',
      targetAssetId: ctx.targetAssetId,
      sector: ctx.sector,
      lat: ctx.lat,
      lon: ctx.lon,
      compatibleVariables: ctx.compatibleVariables,
      baseline: ctx.baseline,
      methodology: ctx.methodology,
      limitations: ctx.limitations,
      preset: ctx.recommendedPreset,
    });
    setSimWorkspaceMode('stress');
    setActiveTab('simulation-lab');
  }, []);

  const handleSelectTab = (tab: TopLevelTab) => {
    setActiveTab(tab);
    if (tab === 'simulation-lab') {
      setActiveLeftDrawer(null);
      if (typeof window !== 'undefined' && window.innerWidth < 1440) {
        setRightDrawerOpen(false);
      }
    }
  };

  const handleActivateGlobeLayer = useCallback((req: Omit<ExternalLayerRequest, 'nonce'>) => {
    setExternalLayerRequest({ ...req, nonce: Date.now() });
    setActiveTab((prev) => (prev === 'simulation-lab' ? prev : 'command-centre'));
  }, []);

  const handleSelectWorkflowStage = useCallback(
    (stage: WorkflowStageId) => {
      if (stage === 'data') {
        setActiveTab('data-integration');
      } else if (stage === 'visualisation') {
        setActiveTab('command-centre');
        setActiveLeftDrawer((prev) => (prev === 'advisor' ? null : prev));
      } else if (stage === 'analysis') {
        setActiveTab('sector-intelligence');
        if (!activeSector) setActiveSector('water');
      } else if (stage === 'simulation') {
        setActiveTab('simulation-lab');
        setActiveLeftDrawer(null);
      } else if (stage === 'decision') {
        setActiveTab('command-centre');
        setActiveLeftDrawer('advisor');
      }
    },
    [activeSector]
  );

  const handleToggleLayer = (layerId: string) => {
    setActivePresetId(null);
    setActiveLayers((prev) => {
      if (prev.includes(layerId)) {
        return prev.filter((id) => id !== layerId);
      }
      if (layerId === 'h3-drought') {
        return [...prev.filter((id) => id !== 'h3-heat-anomaly'), 'h3-drought'];
      }
      if (layerId === 'h3-heat-anomaly') {
        return [...prev.filter((id) => id !== 'h3-drought'), 'h3-heat-anomaly'];
      }
      return [...prev, layerId];
    });
  };

  const handleSelectClimateVariable = useCallback(
    (opts: {
      layerId?: string;
      destineMetric?: DestineGridMetric;
      enableChirps?: boolean;
      clearAllClimate?: boolean;
    }) => {
      setActivePresetId(null);
      const climateLayerIds = ['destine-era5-grid', 'h3-drought', 'h3-heat-anomaly'];
      if (opts.clearAllClimate) {
        setActiveLayers((prev) => prev.filter((id) => !climateLayerIds.includes(id)));
        return;
      }
      if (opts.enableChirps) {
        setActiveLayers((prev) => prev.filter((id) => !climateLayerIds.includes(id)));
        return;
      }
      if (opts.layerId) {
        const nextId = opts.layerId;
        setActiveLayers((prev) => [
          ...prev.filter((id) => !climateLayerIds.includes(id)),
          nextId,
        ]);
      }
    },
    []
  );

  const handleApplySectorPreset = useCallback(
    (presetId: SectorPresetId) => {
      const plan = resolveSectorPresetPlan(presetId, globeScope, selectedAsset?.asset);
      const presetManagedIds = [
        'destine-era5-grid',
        'h3-drought',
        'h3-heat-anomaly',
        'catchments-flood',
        'rivers-hydrorivers',
        'asset-footprints',
        'adm1-choropleth',
      ];
      setActivePresetId(presetId);
      setActiveLayers((prev) => [
        ...prev.filter((id) => !presetManagedIds.includes(id)),
        ...plan.layersToActivate,
      ]);
      if (plan.preset.enableSadcBoundary) {
        setShowSadcBoundary(true);
      }
    },
    [globeScope, selectedAsset?.asset]
  );

  const handleSetActiveSimRun = useCallback((run: SimulationRunRecord | null) => {
    setActiveSimRun(run);
    setTimelineMode(run ? 'scenario' : 'observed');
    if (run) {
      setActiveLayers((prev) => {
        const hasSimPolygon =
          prev.includes('h3-drought') ||
          prev.includes('h3-heat-anomaly') ||
          prev.includes('catchments-flood');
        if (hasSimPolygon) return prev;
        const rain = run.params.rainMmPerDay ?? 0;
        const temp = run.params.tempDeltaC ?? 0;
        if (rain >= 20) return [...prev, 'catchments-flood'];
        if (temp >= 4 && rain < 10) return [...prev, 'h3-heat-anomaly'];
        return [...prev, 'h3-drought'];
      });
    }
  }, []);

  const handleRunDemoPreset = useCallback(
    async (preset: {
      name: string;
      rainMmPerDay: number;
      tempDeltaC: number;
      durationDays: number;
      horizonDays: number;
    }) => {
      const res = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: preset.name,
          scope: 'portfolio',
          rainMmPerDay: preset.rainMmPerDay,
          tempDeltaC: preset.tempDeltaC,
          durationDays: preset.durationDays,
          horizonDays: preset.horizonDays,
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { run?: SimulationRunRecord };
      if (data.run) {
        handleSetActiveSimRun(data.run);
        setSimDayIndex(Math.min(Math.max(0, preset.durationDays - 1), data.run.params.horizonDays - 1));
      }
    },
    [handleSetActiveSimRun]
  );

  const executeAdvisorToolActions = useCallback(
    async (actions?: BriefingToolAction[]) => {
      if (!actions || actions.length === 0) return;
      for (const act of actions) {
        if (act.name === 'flyTo' && typeof act.args?.target === 'string') {
          setActiveTab('command-centre');
          setExternalFlyRequest({ target: act.args.target, nonce: Date.now() });
        } else if (act.name === 'setDemoMode' && typeof act.args?.mode === 'string') {
          const m = act.args.mode as DemoModeId;
          if (m === 'none' || m === 'drought-hex' || m === 'catchment-flood' || m === 'heat-anomaly') {
            setActiveTab('command-centre');
            handleChangeDemoMode(m);
          }
        } else if (act.name === 'toggleLayers') {
          const enable = Array.isArray(act.args?.enable) ? (act.args.enable as string[]) : [];
          const disable = Array.isArray(act.args?.disable) ? (act.args.disable as string[]) : [];
          setActiveLayers((prev) => {
            const next = new Set(prev.filter((id) => !disable.includes(id)));
            enable.forEach((id) => next.add(id));
            return Array.from(next);
          });
        } else if (act.name === 'runSimulation') {
          await handleRunDemoPreset({
            name: String(act.args?.name || 'AI Advisor Scenario'),
            rainMmPerDay: Number(act.args?.rainMmPerDay ?? 0),
            tempDeltaC: Number(act.args?.tempDeltaC ?? 2),
            durationDays: Number(act.args?.durationDays ?? 7),
            horizonDays: Number(act.args?.horizonDays ?? 14),
          });
        }
      }
    },
    [handleChangeDemoMode, handleRunDemoPreset]
  );

  const handleSelectStoryStop = (idx: number) => {
    const safeIdx = ((idx % STORY_TOUR_STOPS.length) + STORY_TOUR_STOPS.length) % STORY_TOUR_STOPS.length;
    setStoryStopIdx(safeIdx);
    const stop = STORY_TOUR_STOPS[safeIdx];
    handleChangeDemoMode(stop.demoMode);
    setExternalFlyRequest({ target: stop.flyTarget, nonce: Date.now() });
  };

  const handleStoryStep = (delta: number) => {
    handleSelectStoryStop(storyStopIdx + delta);
  };

  const handleUpdateAlertStatus = (
    id: string,
    status: AlertStatus,
    actor?: string,
    note?: string
  ) => {
    void updateAlertStatus(id, status, actor, note);
  };

  const handleTriggerBriefing = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const data = await requestGroundedBriefing({
        selectedAssetId: selectedAsset?.asset.id,
        polygon:
          !selectedAsset && inspectedPolygon
            ? {
                layer: inspectedPolygon.layer,
                polygonId: inspectedPolygon.polygonId,
                title: inspectedPolygon.title,
                date: selectedDate ?? undefined,
              }
            : undefined,
        activeLayers: renderedLayers.map((l) => l.name),
      });
      setAiReport(data.report);
      setAiSource(data.source);
      setAiModel(data.model);
      setAiFacts(data.facts);
      await executeAdvisorToolActions(data.toolActions);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to compile advisor briefing.');
    } finally {
      setAiLoading(false);
    }
  };

  const openAlertCount = alerts.filter((a) => a.status === 'open').length;
  const syncMode = overview?.syncMode ?? 'no-data';
  const syncAgeLabel = formatSyncAge(overview?.lastSyncAt ?? null);

  const syncPillText =
    syncMode === 'live'
      ? `LIVE · ${syncAgeLabel}`
      : syncMode === 'mixed'
      ? `MIXED · ${syncAgeLabel}`
      : syncMode === 'synthetic'
      ? `SYNTHETIC · ${syncAgeLabel}`
      : 'NO DATA';

  const syncDotClass =
    syncMode === 'live'
      ? 'bg-emerald-400'
      : syncMode === 'mixed'
      ? 'bg-amber-400'
      : syncMode === 'synthetic'
      ? 'bg-amber-500'
      : 'bg-rose-400';

  return (
    <div
      className={`h-dvh w-full bg-slate-950 text-slate-200 flex flex-col overflow-hidden font-sans selection:bg-blue-500/10 ${
        activeSimRun && timelineMode === 'scenario' ? 'ring-2 ring-inset ring-amber-400/90' : ''
      }`}
    >
      {/* Compact Header with 4 Top-Level Tabs */}
      <header className="h-14 shrink-0 border-b border-slate-800/80 bg-[#001220]/95 backdrop-blur-md px-3 md:px-5 flex items-center justify-between gap-3 z-40 relative">
        <div id="gcdtp-logo" className="flex items-center min-w-0 shrink-0">
          <DigiTwinLogo layout="horizontal" size={32} className="max-md:scale-95 origin-left" />
        </div>

        <nav
          id="gcdtp-top-nav"
          aria-label="Primary sections"
          className="hidden lg:flex items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-xl p-1"
        >
          {TOP_LEVEL_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#1B7F79] text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg p-0.5">
            <button
              id="sync-status-pill"
              type="button"
              onClick={() => setActiveTab('data-integration')}
              className="flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-slate-800/70 text-xs text-slate-200 cursor-pointer whitespace-nowrap"
              title="Inspect data connectors and sync history"
            >
              <span className={`w-2 h-2 rounded-full ${syncDotClass}`} />
              <span>{syncPillText}</span>
            </button>
            <button
              id="header-sync-now-btn"
              type="button"
              onClick={() => void triggerSyncNow()}
              disabled={syncing}
              aria-label="Sync live weather and flood observations"
              className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              title="Sync live Open-Meteo data now"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div
            id="header-user-chip"
            title={`Signed in as ${authMe.email} (${authMe.role})`}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-800 bg-slate-900 text-xs text-slate-200 max-w-[230px]"
          >
            <span className="truncate max-w-[140px]">{authMe.email}</span>
            <span className="text-slate-500">·</span>
            <span
              className={`font-medium shrink-0 ${
                authMe.role === 'admin'
                  ? 'text-amber-300'
                  : authMe.role === 'operator'
                  ? 'text-emerald-300'
                  : 'text-slate-400'
              }`}
            >
              {authMe.role}
            </span>
          </div>

          <button
            id="notification-bell-btn"
            type="button"
            onClick={() => setNotificationsOpen((v) => !v)}
            aria-label="Open notifications and alerts"
            className={`relative px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition ${
              notificationsOpen
                ? 'bg-[#0B2545] border-[#1B7F79] text-white'
                : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-slate-700'
            }`}
          >
            <Bell className="w-4 h-4 text-[#D9A441]" />
            <span className="font-mono text-xs tabular-nums">{openAlertCount}</span>
          </button>

          <SectionInfoButton
            guideId={activeTab}
            onStartTour={() => setHelpModalOpen(true)}
            align="right"
            size="md"
          />

          <button
            id="help-tour-btn"
            type="button"
            onClick={() => setHelpModalOpen(true)}
            aria-label="Open platform guide and tour"
            className="px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-900 text-slate-200 hover:text-white hover:border-slate-700 flex items-center gap-1.5 text-xs font-medium cursor-pointer transition"
          >
            <HelpCircle className="w-4 h-4 text-[#1B7F79]" />
            <span className="hidden md:inline">Help</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="lg:hidden min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-200 cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <WorkflowPipelineBar
        activeTab={activeTab}
        advisorOpen={activeLeftDrawer === 'advisor'}
        selectedAsset={selectedAsset?.asset ?? null}
        activeSector={activeSector}
        activeLayerCount={renderedLayers.length}
        selectedSimCategoryLabel={activeTab === 'simulation-lab' ? activeSimCategoryLabel : null}
        onSelectStage={handleSelectWorkflowStage}
      />

      {/* Scenario Safety Banner when Scenario Timeline is Active */}
      {activeSimRun && timelineMode === 'scenario' && (
        <div
          id="scenario-not-live-banner"
          className="shrink-0 bg-amber-500/20 border-b border-amber-400/60 px-4 py-1.5 text-xs text-amber-100 flex items-center justify-between gap-2 z-30"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="font-semibold tracking-wide text-amber-200 shrink-0">
              SCENARIO — NOT LIVE
            </span>
            <span className="truncate text-amber-100">
              {activeSimRun.name} · Day {simDayIndex + 1}/{activeSimRun.params.horizonDays}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleSetActiveSimRun(null)}
            className="px-2.5 py-0.5 rounded bg-amber-950/80 border border-amber-400/50 text-amber-100 hover:text-white text-xs font-medium cursor-pointer shrink-0"
          >
            Exit scenario
          </button>
        </div>
      )}

      {/* Synthetic Baseline Banner */}
      {syncMode === 'synthetic' && (
        <div className="shrink-0 bg-amber-950/80 border-b border-amber-500/40 px-4 py-1.5 text-xs text-amber-200 flex items-center justify-between gap-2">
          <span>
            SYNTHETIC BASELINE ACTIVE — Displayed metrics use labeled synthetic fallback series rather than live Open-Meteo observations.
          </span>
          <button
            type="button"
            onClick={() => void triggerSyncNow()}
            disabled={syncing}
            className="px-2.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-100 hover:bg-amber-500/30 text-xs font-medium cursor-pointer shrink-0"
          >
            Retry live sync
          </button>
        </div>
      )}

      {mobileMenuOpen && (
        <div className="lg:hidden bg-[#020a14] border-b border-slate-800 px-3 py-2.5 flex flex-wrap gap-2 z-30 shrink-0">
          {TOP_LEVEL_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  handleSelectTab(tab.id);
                  setMobileMenuOpen(false);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                  active
                    ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Active Workspace — CesiumJS 3D/2D globe remains mounted as the live visualization & simulation layer */}
      <main className="flex-1 min-h-0 relative bg-slate-950">
        <div
          className={
            activeTab === 'command-centre' ||
            activeTab === 'simulation-lab' ||
            activeTab === 'sector-intelligence'
              ? 'flex flex-col lg:flex-row w-full h-full min-h-0'
              : 'hidden'
          }
        >
          {activeTab === 'simulation-lab' && (
            <div
              className={`w-full shrink-0 h-[52%] lg:h-full border-b lg:border-b-0 lg:border-r border-slate-800 min-h-0 transition-all ${
                simWorkspaceMode === 'stress'
                  ? 'lg:w-[560px] xl:w-[660px]'
                  : 'lg:w-[680px] xl:w-[780px]'
              }`}
            >
              <SimulationLabView
                docked
                stressPresetRequest={stressPresetRequest}
                externalCategoryRequest={externalSimCategoryRequest}
                assets={overview?.assets ?? []}
                overview={overview}
                selectedAsset={selectedAsset}
                activeRun={activeSimRun}
                dayIndex={simDayIndex}
                onChangeActiveRun={handleSetActiveSimRun}
                onChangeDayIndex={setSimDayIndex}
                onFocusAssetOnGlobe={handleSelectAssetById}
                onActivateGlobeLayer={handleActivateGlobeLayer}
                onOpenSectorIntelligence={(sector) => handleOpenSector(sector)}
                onModeChange={setSimWorkspaceMode}
                onCategoryChange={(cat) => setActiveSimCategoryLabel(cat.shortLabel)}
                onAssetChange={handleSectorAssetChange}
                onHighlightNativeGridCell={(bounds, label, subtitle) => {
                  setHighlightedGridBox({
                    bounds,
                    label,
                    subtitle,
                    nonce: Date.now(),
                  });
                }}
              />
            </div>
          )}
          {activeTab === 'sector-intelligence' && (
            <div className="w-full shrink-0 h-[52%] lg:h-full border-b lg:border-b-0 lg:border-r border-slate-800 min-h-0 overflow-y-auto lg:w-[720px] xl:w-[820px]">
              <div className="p-3.5 space-y-3">
                <div className="flex items-center gap-2">
                  <h1 className="text-base font-display font-bold text-white">
                    Sector Intelligence
                  </h1>
                  <SectionInfoButton guideId="sector-intelligence" align="left" />
                </div>
                {activeSector ? (
                  <SectorIntelligenceView
                    sector={activeSector}
                    section={sectorSection}
                    assets={overview?.assets ?? []}
                    selectedAssetId={selectedAssetId}
                    onSectionChange={handleSectorSectionChange}
                    onAssetChange={handleSectorAssetChange}
                    onOpenLanding={handleOpenSectorLanding}
                    onReturnToCommandCentre={handleReturnToCommandCentre}
                    onFocusAssetOnGlobe={handleSelectAssetById}
                    onActivateGlobeLayer={handleActivateGlobeLayer}
                    onHighlightNativeGridCell={(bounds, label, subtitle) => {
                      setHighlightedGridBox({ bounds, label, subtitle, nonce: Date.now() });
                    }}
                    onApplyStressPreset={handleSectorApplyStressPreset}
                  />
                ) : (
                  <SectorIntelligenceLanding
                    overview={overview}
                    assets={overview?.assets ?? []}
                    selectedAssetId={selectedAssetId}
                    onOpenSector={handleOpenSector}
                    onOpenCommandCentre={handleReturnToCommandCentre}
                  />
                )}
              </div>
            </div>
          )}
          <div className="flex-1 min-w-0 min-h-0 h-full">
            <CesiumGlobe
              isVisible={
                activeTab === 'command-centre' ||
                activeTab === 'simulation-lab' ||
                activeTab === 'sector-intelligence'
              }
              highlightedGridBox={highlightedGridBox}
              externalLayerRequest={externalLayerRequest}
              globeScope={globeScope}
              onChangeGlobeScope={setGlobeScope}
              showSadcBoundary={showSadcBoundary}
              onToggleSadcBoundary={() => setShowSadcBoundary((v) => !v)}
              activePresetId={activePresetId}
              onApplySectorPreset={handleApplySectorPreset}
              onSelectClimateVariable={handleSelectClimateVariable}
              onOpenSectorIntelligence={(sec) => handleOpenSector(sec)}
              onOpenSimulationLab={() => handleSelectTab('simulation-lab')}
            assets={assetRecords}
            overview={overview}
            activeLayers={activeLayers}
            onToggleLayer={handleToggleLayer}
            selectedAsset={selectedAsset}
            assetFocusNonce={assetFocusNonce}
            onSelectAsset={handleSelectAsset}
            selectedFire={selectedFire}
            onSelectFire={handleSelectFire}
            flyToFireRequest={flyToFireRequest}
            onRefreshOverview={refreshOverview}
            inspectedPolygon={inspectedPolygon}
            onInspectedPolygonChange={handleInspectedPolygonChange}
            activeLeftDrawer={activeLeftDrawer}
            onSelectLeftDrawer={handleSelectLeftDrawer}
            onCloseLeftDrawer={() => setActiveLeftDrawer(null)}
            rightDrawerOpen={rightDrawerOpen}
            onOpenRightDrawer={() => {
              setRightDrawerOpen(true);
              if (isCompactViewport()) setActiveLeftDrawer(null);
            }}
            onCloseRightDrawer={() => setRightDrawerOpen(false)}
            simulationOverlay={simulationOverlay}
            activeSimRun={activeSimRun}
            simDayIndex={simDayIndex}
            onChangeSimDayIndex={setSimDayIndex}
            onClearSimulationOverlay={() => handleSetActiveSimRun(null)}
            timelineMode={timelineMode}
            onChangeTimelineMode={setTimelineMode}
            demoMode={demoMode}
            onChangeDemoMode={handleChangeDemoMode}
            selectedDate={selectedDate}
            onChangeSelectedDate={setSelectedDate}
            onRunDemoPreset={handleRunDemoPreset}
            extrudePolygons={extrudePolygons}
            onToggleExtrudePolygons={() => setExtrudePolygons((v) => !v)}
            splitCompare={splitCompare}
            onToggleSplitCompare={() => setSplitCompare((v) => !v)}
            storyStops={STORY_TOUR_STOPS}
            storyTourActive={activeLeftDrawer === 'story'}
            storyStopIdx={storyStopIdx}
            onSelectStoryStop={handleSelectStoryStop}
            onStepStoryTour={handleStoryStep}
            externalFlyRequest={externalFlyRequest}
            models={models}
            onOpenSplat={(m) => setActiveSplatModel(m)}
            flyToModelRequest={flyToModelRequest}
            modelsDrawerContent={
              <ModelsWorkspace
                compact
                models={models}
                assets={overview?.assets ?? []}
                loading={modelsLoading}
                error={modelsError}
                onRefreshModels={async () => {
                  await refreshModels();
                  await refreshOverview();
                }}
                onFlyToModel={handleFlyToModel}
                onOpenSplat={(m) => setActiveSplatModel(m)}
                onClose={() => setActiveLeftDrawer(null)}
              />
            }
            advisorDrawerContent={
              <AiAdvisorPanel
                selectedAsset={selectedAsset}
                inspectedPolygon={inspectedPolygon}
                activeDate={selectedDate ?? undefined}
                activeLayerNames={renderedLayers.map((l) => l.name)}
                aiReport={aiReport}
                aiSource={aiSource}
                aiModel={aiModel}
                aiFacts={aiFacts}
                aiLoading={aiLoading}
                aiError={aiError}
                onRunBriefing={handleTriggerBriefing}
                onBriefingResponse={(res) => {
                  setAiReport(res.report);
                  setAiSource(res.source);
                  setAiModel(res.model);
                  setAiFacts(res.facts);
                  void executeAdvisorToolActions(res.toolActions);
                }}
                onClose={() => setActiveLeftDrawer(null)}
              />
            }
            rightDrawerContent={
              <ContextPanel
                selectedAsset={selectedAsset}
                selectedFire={selectedFire}
                onFlyToFire={(fire) => {
                  setActiveTab('command-centre');
                  setFlyToFireRequest({ fire, nonce: Date.now() });
                }}
                inspectedPolygon={inspectedPolygon}
                overview={overview}
                alerts={alerts}
                alertLogs={alertLogs}
                onUpdateAlertStatus={handleUpdateAlertStatus}
                onClearSelection={() => {
                  setSelectedAssetId(null);
                  setSelectedFire(null);
                  setInspectedPolygon(null);
                }}
                onSelectAssetById={handleSelectAssetById}
                onOpenAdvisor={() => handleSelectLeftDrawer('advisor')}
                onOpenSectorIntelligence={() => {
                  setActiveTab('sector-intelligence');
                  if (!activeSector) setActiveSector('water');
                }}
                onOpenSectorForAsset={(sector) => {
                  handleOpenSector(sector);
                }}
                onLaunchAssetScenario={handleLaunchAssetScenario}
                onOpenSimulationLab={() => handleSelectTab('simulation-lab')}
                onOpenSourcesModal={() => setSourcesModalOpen(true)}
                onRefreshOverview={refreshOverview}
                onFlyToTarget={(target) => {
                  setActiveTab('command-centre');
                  setExternalFlyRequest({ target, nonce: Date.now() });
                }}
                onClose={() => setRightDrawerOpen(false)}
              />
            }
            onProviderSnapshot={handleProviderSnapshot}
            onRenderedLayersChange={setRenderedLayers}
          />
          </div>
        </div>

        {activeTab === 'data-integration' && (
          <DataIntegrationView
            providers={providerSnapshot}
            overview={overview}
            syncing={syncing}
            onSyncNow={() => void triggerSyncNow()}
            onRefreshOverview={refreshOverview}
            onUpdateAssetSensitivity={updateAssetSensitivity}
            onFocusAssetOnGlobe={handleSelectAssetById}
            onOpenSourcesModal={() => setSourcesModalOpen(true)}
            onRunDestineScenario={async (preset) => {
              await handleRunDemoPreset(preset);
              handleSelectTab('simulation-lab');
            }}
            onViewDestineHeatmap={() => {
              setActiveLayers((prev) =>
                prev.includes('destine-era5-grid') ? prev : ['destine-era5-grid', ...prev]
              );
              setExternalFlyRequest({ target: 'botswana', nonce: Date.now() });
              handleSelectTab('command-centre');
            }}
            onActivateGlobeLayer={handleActivateGlobeLayer}
            onOpenSectorIntelligence={(sector, section) => {
              setActiveSector(sector);
              setSectorSection(section ?? DEFAULT_SECTOR_SECTION);
              setActiveTab('sector-intelligence');
            }}
            onOpenSimulationCategory={(categoryId) => {
              setExternalSimCategoryRequest({
                categoryId: categoryId as ScenarioCategoryId,
                nonce: Date.now(),
              });
              handleSelectTab('simulation-lab');
            }}
            models={models}
            modelsLoading={modelsLoading}
            modelsError={modelsError}
            onRefreshModels={async () => {
              await refreshModels();
              await refreshOverview();
            }}
            onFlyToModel={handleFlyToModel}
            onOpenSplat={(m) => setActiveSplatModel(m)}
          />
        )}

        {activeTab === 'platform-audit' && (
          <PlatformAuditView
            providers={providerSnapshot}
            alerts={alerts}
            renderedLayerCount={renderedLayers.length}
            legendCount={renderedLayers.length}
          />
        )}
      </main>

      <NotificationPopover
        isOpen={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        alerts={alerts}
        alertLogs={alertLogs}
        onFocusAsset={handleSelectAssetById}
        onUpdateAlertStatus={handleUpdateAlertStatus}
      />

      <GuidedTourModal
        isOpen={helpModalOpen}
        onClose={() => setHelpModalOpen(false)}
        tourStep={tourStep}
        onTourStepChange={setTourStep}
      />

      <SourcesLicencesModal
        isOpen={sourcesModalOpen}
        onClose={() => setSourcesModalOpen(false)}
        sources={overview?.connectors ?? []}
      />

      {activeSplatModel && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center text-xs text-slate-200">
              Loading Gaussian Splat viewer...
            </div>
          }
        >
          <SplatViewerLazy
            model={activeSplatModel}
            onClose={() => setActiveSplatModel(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
