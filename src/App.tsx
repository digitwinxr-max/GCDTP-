import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  Menu,
  RefreshCw,
  X,
} from 'lucide-react';
import { SADC_ASSETS, WORKFLOW_STAGES } from './data/gcdtpData';
import { useTwinOverview } from './hooks/useTwinOverview';
import {
  AlertStatus,
  AssetRecord,
  DemoModeId,
  ProviderSummarySnapshot,
  RenderedLayerItem,
  SimulationRunRecord,
  TopLevelTab,
  TwinAsset,
  UnifiedAlert,
} from './types/gcdtp';
import {
  BriefingSource,
  BriefingToolAction,
  requestGroundedBriefing,
} from './utils/recommendationsApi';
import { DigiTwinLogo } from './components/DigiTwinLogo';
import { CesiumGlobe } from './components/CesiumGlobe';
import { RightTelemetryPanel } from './components/RightTelemetryPanel';
import { AiAdvisorPanel } from './components/AiAdvisorPanel';
import { NotificationPopover } from './components/NotificationPopover';
import { GuidedTourModal } from './components/GuidedTourModal';
import { SimulationLabView } from './components/SimulationLabView';
import { DataIntegrationView } from './components/DataIntegrationView';
import { PlatformAuditView } from './components/PlatformAuditView';
import { SourcesLicencesModal } from './components/SourcesLicencesModal';

const TOP_TABS: { id: TopLevelTab; label: string }[] = [
  { id: 'command-centre', label: 'Command Centre' },
  { id: 'simulation-lab', label: 'Simulation Lab' },
  { id: 'data-integration', label: 'Data Integration' },
  { id: 'platform-audit', label: 'Platform Audit' },
];

const STORY_TOUR_STOPS: Array<{
  title: string;
  caption: string;
  demoMode: DemoModeId;
  flyTarget: string;
}> = [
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

function parseInitialUrlParams(): {
  tab: TopLevelTab;
  assetId: string | null;
  layers: string[];
  demo: DemoModeId;
  date: string | null;
} {
  if (typeof window === 'undefined') {
    return { tab: 'command-centre', assetId: null, layers: [], demo: 'none', date: null };
  }
  const q = new URLSearchParams(window.location.search);
  const rawTab = q.get('tab');
  const tab: TopLevelTab =
    rawTab === 'simulation-lab' ||
    rawTab === 'data-integration' ||
    rawTab === 'platform-audit'
      ? rawTab
      : 'command-centre';
  const rawDemo = q.get('demo');
  const demo: DemoModeId =
    rawDemo === 'drought-hex' || rawDemo === 'catchment-flood' || rawDemo === 'heat-anomaly'
      ? rawDemo
      : 'none';
  const rawLayers = q.get('layers');
  const layers = rawLayers ? rawLayers.split(',').filter(Boolean) : [];
  return {
    tab,
    assetId: q.get('asset') || null,
    layers,
    demo,
    date: q.get('date') || null,
  };
}

function twinAssetToRecord(
  asset: TwinAsset,
  compositeRisk?: number
): AssetRecord {
  const health =
    typeof compositeRisk === 'number'
      ? Math.max(5, Math.min(99, 100 - compositeRisk))
      : 82;
  return {
    asset_id: asset.id,
    name: asset.name,
    type: asset.type,
    category: asset.sector,
    location: asset.location,
    latitude: asset.lat,
    longitude: asset.lon,
    health,
    criticality: (compositeRisk ?? 0) >= 55 ? 'High' : 'Medium',
    climate_exposure: compositeRisk ?? 45,
    failure_probability: Math.max(2, Math.round((compositeRisk ?? 30) * 0.25)),
    investment_capex: 85,
    esg_score: 88,
    funding_readiness: 76,
    status:
      (compositeRisk ?? 0) >= 75
        ? 'Critical'
        : (compositeRisk ?? 0) >= 55
        ? 'Elevated'
        : 'Operational',
    avg_ndvi: 0.35,
    grid_renewable_pct: 45,
    water_scarcity_vulnerability: 65,
  };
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
    triggerSyncNow,
    updateAlertStatus,
    updateAssetSensitivity,
  } = useTwinOverview();

  const [activeTab, setActiveTab] = useState<TopLevelTab>(initialUrl.tab);
  const [activeLayers, setActiveLayers] = useState<string[]>(initialUrl.layers);
  const [renderedLayers, setRenderedLayers] = useState<RenderedLayerItem[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(initialUrl.assetId);
  const [currentStepId, setCurrentStepId] = useState<string>('STEP-001');
  const [currentYear] = useState<number>(2026);
  const [demoMode, setDemoMode] = useState<DemoModeId>(initialUrl.demo);
  const [selectedDate, setSelectedDate] = useState<string | null>(initialUrl.date);
  const [extrudePolygons, setExtrudePolygons] = useState(false);

  // Slide-out drawer state (closed by default for map-first startup)
  const [activeLeftDrawer, setActiveLeftDrawer] = useState<'layers' | 'advisor' | null>(null);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [splitCompare, setSplitCompare] = useState(false);
  const [storyTourActive, setStoryTourActive] = useState(false);
  const [storyStopIdx, setStoryStopIdx] = useState(0);
  const [externalFlyRequest, setExternalFlyRequest] = useState<{
    target: string;
    nonce: number;
  } | null>(null);

  const [activeSimRun, setActiveSimRun] = useState<SimulationRunRecord | null>(null);
  const [simDayIndex, setSimDayIndex] = useState<number>(0);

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

  // Sync URL query parameters
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (activeTab !== 'command-centre') params.set('tab', activeTab);
    if (selectedAssetId) params.set('asset', selectedAssetId);
    if (activeLayers.length > 0) params.set('layers', activeLayers.join(','));
    if (demoMode !== 'none') params.set('demo', demoMode);
    if (selectedDate) params.set('date', selectedDate);
    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, '', nextUrl);
  }, [activeTab, selectedAssetId, activeLayers, demoMode, selectedDate]);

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
    if (!overview?.assets || overview.assets.length === 0) return SADC_ASSETS;
    return overview.assets.map((a) =>
      twinAssetToRecord(a, overview.latestScores[a.id]?.compositeRisk)
    );
  }, [overview]);

  const selectedAsset: AssetRecord | null = useMemo(() => {
    if (!selectedAssetId) return null;
    return assetRecords.find((a) => a.asset_id === selectedAssetId) ?? null;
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

  const handleToggleLeftDrawer = (drawer: 'layers' | 'advisor') => {
    setActiveLeftDrawer((prev) => {
      const next = prev === drawer ? null : drawer;
      if (next && isCompactViewport()) {
        setRightDrawerOpen(false);
      }
      return next;
    });
  };

  const handleToggleRightDrawer = () => {
    setRightDrawerOpen((prev) => {
      const next = !prev;
      if (next && isCompactViewport()) {
        setActiveLeftDrawer(null);
      }
      return next;
    });
  };

  const handleSelectAsset = (asset: AssetRecord | null) => {
    setSelectedAssetId(asset ? asset.asset_id : null);
    if (asset) {
      setRightDrawerOpen(true);
      if (isCompactViewport()) {
        setActiveLeftDrawer(null);
      }
    }
  };

  const handleSelectAssetById = (assetId: string) => {
    const found = assetRecords.find((a) => a.asset_id === assetId) ?? null;
    if (found) {
      setActiveTab('command-centre');
      handleSelectAsset(found);
    }
  };

  const handleToggleLayer = (layerId: string) => {
    setActiveLayers((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId]
    );
  };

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
        setActiveSimRun(data.run);
        setSimDayIndex(Math.min(Math.max(0, preset.durationDays - 1), data.run.params.horizonDays - 1));
      }
    },
    []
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

  const handleStepChange = (stepId: string) => {
    setCurrentStepId(stepId);
    if (stepId === 'STEP-001') {
      setSelectedAssetId(null);
      handleChangeDemoMode('drought-hex');
    } else if (stepId === 'STEP-002') {
      handleChangeDemoMode('catchment-flood');
      handleSelectAssetById('WAT-002');
    } else if (stepId === 'STEP-003') {
      handleChangeDemoMode('heat-anomaly');
      handleSelectAssetById('ENG-001');
    } else if (stepId === 'STEP-004') {
      handleChangeDemoMode('catchment-flood');
      handleSelectAssetById('TRN-010');
    } else if (stepId === 'STEP-005') {
      setActiveLayers((prev) => Array.from(new Set([...prev, 'gee-bbox'])));
      handleSelectAssetById('URB-003');
    } else if (stepId === 'STEP-006') {
      handleSelectAssetById('WAT-004');
    } else if (stepId === 'STEP-007') {
      handleSelectAssetById('WAT-002');
    }
  };

  const handleToggleStoryTour = () => {
    if (storyTourActive) {
      setStoryTourActive(false);
      return;
    }
    setStoryTourActive(true);
    setStoryStopIdx(0);
    const stop = STORY_TOUR_STOPS[0];
    handleChangeDemoMode(stop.demoMode);
    setExternalFlyRequest({ target: stop.flyTarget, nonce: Date.now() });
  };

  const handleStoryStep = (delta: number) => {
    const nextIdx = (storyStopIdx + delta + STORY_TOUR_STOPS.length) % STORY_TOUR_STOPS.length;
    setStoryStopIdx(nextIdx);
    const stop = STORY_TOUR_STOPS[nextIdx];
    handleChangeDemoMode(stop.demoMode);
    setExternalFlyRequest({ target: stop.flyTarget, nonce: Date.now() });
  };

  const handleUpdateAlertStatus = (
    id: string,
    status: AlertStatus,
    actor?: string,
    note?: string
  ) => {
    void updateAlertStatus(id, status, actor, note);
  };

  const handleTriggerStageBriefing = async () => {
    setAiLoading(true);
    setAiError(null);
    const activeStage = WORKFLOW_STAGES.find((s) => s.id === currentStepId) ?? WORKFLOW_STAGES[0];
    try {
      const data = await requestGroundedBriefing({
        stageId: activeStage.id,
        stageName: activeStage.title,
        selectedAssetId: selectedAsset?.asset_id,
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
        activeSimRun ? 'ring-2 ring-inset ring-amber-400/90' : ''
      }`}
    >
      {/* Compact Header with 4 Top-Level Tabs */}
      <header className="h-14 shrink-0 border-b border-slate-800/80 bg-[#001220]/95 backdrop-blur-md px-3 md:px-5 flex items-center justify-between gap-3 z-40 relative">
        <div id="gcdtp-logo" className="flex items-center min-w-0 shrink-0">
          <DigiTwinLogo layout="horizontal" size={32} className="max-md:scale-95 origin-left" />
        </div>

        {/* Exact 4 Top-Level Navigation Tabs */}
        <nav
          id="gcdtp-top-nav"
          aria-label="Primary sections"
          className="hidden lg:flex items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-xl p-1"
        >
          {TOP_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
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

        {/* Right Header Utilities */}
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

      {/* Phase 13.2 Scenario Safety Banner when Simulation Run is Active */}
      {activeSimRun && (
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
            onClick={() => setActiveSimRun(null)}
            className="px-2.5 py-0.5 rounded bg-amber-950/80 border border-amber-400/50 text-amber-100 hover:text-white text-xs font-medium cursor-pointer shrink-0"
          >
            Exit scenario
          </button>
        </div>
      )}

      {/* Honest Synthetic Banner if synthetic mode is active */}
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

      {/* Mobile / Tablet Navigation Bar */}
      {mobileMenuOpen && (
        <div className="lg:hidden bg-[#020a14] border-b border-slate-800 px-3 py-2.5 flex flex-wrap gap-2 z-30 shrink-0">
          {TOP_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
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

      {/* Main Active Workspace */}
      <main className="flex-1 min-h-0 relative bg-slate-950">
        {activeTab === 'command-centre' && (
          <CesiumGlobe
            assets={assetRecords}
            activeLayers={activeLayers}
            onToggleLayer={handleToggleLayer}
            selectedAsset={selectedAsset}
            onSelectAsset={handleSelectAsset}
            currentStepId={currentStepId}
            currentYear={currentYear}
            activeLeftDrawer={activeLeftDrawer}
            onToggleLeftDrawer={handleToggleLeftDrawer}
            onCloseLeftDrawer={() => setActiveLeftDrawer(null)}
            rightDrawerOpen={rightDrawerOpen}
            onToggleRightDrawer={handleToggleRightDrawer}
            simulationOverlay={simulationOverlay}
            activeSimRun={activeSimRun}
            simDayIndex={simDayIndex}
            onChangeSimDayIndex={setSimDayIndex}
            onClearSimulationOverlay={() => setActiveSimRun(null)}
            demoMode={demoMode}
            onChangeDemoMode={handleChangeDemoMode}
            selectedDate={selectedDate}
            onChangeSelectedDate={setSelectedDate}
            onRunDemoPreset={handleRunDemoPreset}
            extrudePolygons={extrudePolygons}
            onToggleExtrudePolygons={() => setExtrudePolygons((v) => !v)}
            splitCompare={splitCompare}
            onToggleSplitCompare={() => setSplitCompare((v) => !v)}
            storyTourActive={storyTourActive}
            onToggleStoryTour={handleToggleStoryTour}
            onOpenSourcesModal={() => setSourcesModalOpen(true)}
            externalFlyRequest={externalFlyRequest}
            leftDrawerContent={
              <AiAdvisorPanel
                currentStepId={currentStepId}
                onStepChange={handleStepChange}
                selectedAsset={selectedAsset}
                activeLayerNames={renderedLayers.map((l) => l.name)}
                aiReport={aiReport}
                aiSource={aiSource}
                aiModel={aiModel}
                aiFacts={aiFacts}
                aiLoading={aiLoading}
                aiError={aiError}
                onRunStageBriefing={handleTriggerStageBriefing}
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
              <RightTelemetryPanel
                selectedAsset={selectedAsset}
                overview={overview}
                alerts={alerts}
                alertLogs={alertLogs}
                onUpdateAlertStatus={handleUpdateAlertStatus}
                onClearAsset={() => setSelectedAssetId(null)}
                onSelectAssetById={handleSelectAssetById}
                onClose={() => setRightDrawerOpen(false)}
              />
            }
            onProviderSnapshot={handleProviderSnapshot}
            onRenderedLayersChange={setRenderedLayers}
          />
        )}

        {/* Story-Mode Camera Tour Card */}
        {activeTab === 'command-centre' && storyTourActive && (
          <div className="absolute bottom-16 right-3 z-30 w-80 max-w-[calc(100vw-24px)] bg-[#040e1a]/95 border border-[#D9A441]/60 rounded-xl p-3.5 shadow-2xl text-xs space-y-2">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <span className="font-semibold text-[#D9A441]">
                Story Tour ({storyStopIdx + 1}/{STORY_TOUR_STOPS.length})
              </span>
              <button
                type="button"
                onClick={() => setStoryTourActive(false)}
                className="text-slate-300 hover:text-white cursor-pointer"
                aria-label="Close Story Tour"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <h4 className="font-display font-semibold text-white text-sm">
              {STORY_TOUR_STOPS[storyStopIdx].title}
            </h4>
            <p className="text-slate-300 leading-relaxed">
              {STORY_TOUR_STOPS[storyStopIdx].caption}
            </p>
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => handleStoryStep(-1)}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                onClick={() => handleStoryStep(1)}
                className="px-2.5 py-1 rounded-lg bg-[#1B7F79] text-white flex items-center gap-1 cursor-pointer"
              >
                <span>Next stop</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {activeTab === 'simulation-lab' && (
          <SimulationLabView
            assets={overview?.assets ?? []}
            selectedAsset={selectedAsset}
            activeRun={activeSimRun}
            dayIndex={simDayIndex}
            onChangeActiveRun={setActiveSimRun}
            onChangeDayIndex={setSimDayIndex}
            onFocusAssetOnGlobe={handleSelectAssetById}
          />
        )}

        {activeTab === 'data-integration' && (
          <DataIntegrationView
            providers={providerSnapshot}
            overview={overview}
            syncing={syncing}
            onSyncNow={() => void triggerSyncNow()}
            onUpdateAssetSensitivity={updateAssetSensitivity}
            onFocusAssetOnGlobe={handleSelectAssetById}
            onOpenSourcesModal={() => setSourcesModalOpen(true)}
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
      />
    </div>
  );
}

export default App;
