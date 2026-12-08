import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, HelpCircle, Menu, RefreshCw, X } from 'lucide-react';
import { SADC_ASSETS, WORKFLOW_STAGES } from './data/gcdtpData';
import { useTwinOverview } from './hooks/useTwinOverview';
import {
  AlertStatus,
  AssetRecord,
  ProviderSummarySnapshot,
  RenderedLayerItem,
  SimulationRunRecord,
  TopLevelTab,
  TwinAsset,
  UnifiedAlert,
} from './types/gcdtp';
import {
  BriefingSource,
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

const TOP_TABS: { id: TopLevelTab; label: string }[] = [
  { id: 'command-centre', label: 'Command Centre' },
  { id: 'simulation-lab', label: 'Simulation Lab' },
  { id: 'data-integration', label: 'Data Integration' },
  { id: 'platform-audit', label: 'Platform Audit' },
];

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
  const {
    overview,
    syncing,
    triggerSyncNow,
    updateAlertStatus,
    updateAssetSensitivity,
  } = useTwinOverview();

  const [activeTab, setActiveTab] = useState<TopLevelTab>('command-centre');
  const [activeLayers, setActiveLayers] = useState<string[]>([]);
  const [renderedLayers, setRenderedLayers] = useState<RenderedLayerItem[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [currentStepId, setCurrentStepId] = useState<string>('STEP-001');
  const [currentYear] = useState<number>(2026);

  // Slide-out drawer state (closed by default for map-first startup)
  const [activeLeftDrawer, setActiveLeftDrawer] = useState<'layers' | 'advisor' | null>(null);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

  const handleStepChange = (stepId: string) => {
    setCurrentStepId(stepId);
    if (stepId === 'STEP-001') {
      setSelectedAssetId(null);
    } else if (stepId === 'STEP-002') {
      setActiveLayers((prev) => Array.from(new Set([...prev, 'flood-risk', 'drought-risk'])));
      handleSelectAssetById('WAT-002');
    } else if (stepId === 'STEP-003') {
      setActiveLayers((prev) => Array.from(new Set([...prev, 'heat-stress'])));
      handleSelectAssetById('ENG-001');
    } else if (stepId === 'STEP-004') {
      setActiveLayers((prev) => Array.from(new Set([...prev, 'flood-risk'])));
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

  const handleUpdateAlertStatus = (id: string, status: AlertStatus) => {
    void updateAlertStatus(id, status);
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
    <div className="h-dvh w-full bg-slate-950 text-slate-200 flex flex-col overflow-hidden font-sans selection:bg-blue-500/10">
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

        {/* Right Header Utilities: Live Sync Status Pill + Bell + Help (?) */}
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
            onClearSimulationOverlay={() => setActiveSimRun(null)}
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
                }}
                onClose={() => setActiveLeftDrawer(null)}
              />
            }
            rightDrawerContent={
              <RightTelemetryPanel
                selectedAsset={selectedAsset}
                overview={overview}
                alerts={alerts}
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
        onFocusAsset={handleSelectAssetById}
        onUpdateAlertStatus={handleUpdateAlertStatus}
      />

      <GuidedTourModal
        isOpen={helpModalOpen}
        onClose={() => setHelpModalOpen(false)}
        tourStep={tourStep}
        onTourStepChange={setTourStep}
      />
    </div>
  );
}

export default App;
