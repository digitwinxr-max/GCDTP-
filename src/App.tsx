import { useEffect, useState } from 'react';
import {
  Info,
  Database,
  Globe,
  Play,
  Sparkles,
  Radio,
  Layers,
  Menu,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SADC_ASSETS, GUIDED_TOUR_STEPS } from './data/gcdtpData';
import { AssetRecord, GeoJsonFeaturePreview, ToastAlert } from './types/gcdtp';
import { DigiTwinLogo } from './components/DigiTwinLogo';
import { LeftWorkspace } from './components/LeftWorkspace';
import { CesiumGlobe } from './components/CesiumGlobe';
import { RightTelemetryPanel } from './components/RightTelemetryPanel';
import {
  AiBriefingPanel,
  SimulationWalkthroughBar,
  ToastContainer,
  WORKFLOW_STEPS,
  WorkflowDrawer,
} from './components/WorkflowPanels';
import {
  DataAppletsHubModal,
  GuidedTourOverlay,
  PlatformOverviewModal,
} from './components/AppletsAndOverviewModals';

export function App() {
  const [activeLayers, setActiveLayers] = useState<string[]>([
    'exec-kpis',
    'readiness-scorecard',
    'investment-pipeline',
  ]);
  const [selectedAsset, setSelectedAsset] = useState<AssetRecord | null>(null);
  const [currentStepId, setCurrentStepId] = useState<string>('STEP-001');
  const [currentYear, setCurrentYear] = useState<number>(2026);
  const [activePreset, setActivePreset] = useState<string>('strategic');
  const [selectedRegion, setSelectedRegion] = useState<string>('BOTSWANA SADC');
  const [regionMenuOpen, setRegionMenuOpen] = useState(false);

  const [isPresentationMode, setIsPresentationMode] = useState(false);
  const [storyIndex, setStoryIndex] = useState(0);
  const [activeControlTab, setActiveControlTab] = useState<'map' | 'simulation' | 'analytics'>(
    'map'
  );
  const [leftTabOverride, setLeftTabOverride] = useState<'catalog' | 'copilot' | 'saas' | null>(
    null
  );

  const [showOpsCenter, setShowOpsCenter] = useState(false);
  const [showOverviewModal, setShowOverviewModal] = useState(false);
  const [showAppletsHub, setShowAppletsHub] = useState(false);
  const [activeEnvs, setActiveEnvs] = useState<string[]>(['strategic-esg']);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [hoverHighlightId, setHoverHighlightId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [hideWorkflowPanel, setHideWorkflowPanel] = useState(false);
  const [hideAdvisorPanel, setHideAdvisorPanel] = useState(false);
  const [aiReport, setAiReport] = useState<string | null>(null);
  const [aiSource, setAiSource] = useState<'gemini' | 'fallback' | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastAlert[]>([]);

  const activeHighlight =
    tourStep !== null ? GUIDED_TOUR_STEPS[tourStep]?.targetId ?? null : hoverHighlightId;

  const triggerAlert = (
    assetId: string,
    type: 'critical' | 'warning' | 'info',
    message?: string,
    category?: string
  ) => {
    const asset = SADC_ASSETS.find((a) => a.asset_id === assetId);
    const timestamp = new Date().toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const newToast: ToastAlert = {
      id: `${assetId}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      asset_id: assetId,
      assetName: asset?.name ?? assetId,
      type,
      category,
      message:
        message ||
        'Demo threshold alert: simulated scenario metric crossed configured caution bounds.',
      timestamp,
      location: asset ? asset.location.split(',')[0] : 'Botswana Quad',
      health: asset ? 100 - asset.health : 10,
    };

    setToasts((prev) =>
      prev.some((t) => t.asset_id === assetId && t.type === type)
        ? prev
        : [newToast, ...prev].slice(0, 4)
    );
  };

  const triggerAnomalyScan = () => {
    const highCrit = SADC_ASSETS.filter((a) => a.criticality === 'High');
    const chosen = highCrit[Math.floor(Math.random() * highCrit.length)] ?? SADC_ASSETS[0];
    const messages = [
      'SCENARIO STRESS ALERT: Simulated structural column stress threshold exceeded in demo diagnostics.',
      'CLIMATE OVERFLOW SCENARIO: Upstream basin flash runoff model flagged terminal drainage pressure.',
      'GRID STABILITY SCENARIO: Simulated sub-station frequency dip triggered thermal cooling bypass.',
      'GROUND SHIFT SCENARIO: Demo displacement model flagged elevated base strain coordinates.',
    ];
    triggerAlert(
      chosen.asset_id,
      Math.random() > 0.35 ? 'critical' : 'warning',
      messages[Math.floor(Math.random() * messages.length)],
      'SCENARIO SCAN'
    );
  };

  useEffect(() => {
    const t1 = setTimeout(() => {
      triggerAlert(
        'WAT-002',
        'critical',
        'DEMO SCENARIO ALERT: Simulated reservoir capacity at 68% with elevated drought evaporation exposure.',
        'HYDROLOGY SCENARIO'
      );
    }, 3200);
    const t2 = setTimeout(() => {
      triggerAlert(
        'ENG-001',
        'critical',
        'DEMO SCENARIO ALERT: Morupule B simulated thermal exposure index at 58% under peak load model.',
        'GRID SCENARIO'
      );
    }, 12000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  const handleToggleLayer = (layerId: string) => {
    setActiveLayers((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId]
    );
  };

  const handleSelectAssetById = (assetId: string) => {
    const found = SADC_ASSETS.find((a) => a.asset_id === assetId) ?? null;
    if (found) setSelectedAsset(found);
  };

  const handleRegionSwitch = (region: string) => {
    setSelectedRegion(region);
    setRegionMenuOpen(false);
    setSelectedAsset(null);
    if (region === 'SADC REGIONAL') {
      setActiveLayers(['exec-kpis', 'readiness-scorecard', 'investment-pipeline']);
    } else if (region === 'BOTSWANA SADC') {
      setActiveLayers(['infra-registry', 'structural-infra', 'flood-risk']);
    }
    triggerAlert(
      'WAT-001',
      'info',
      `Camera and sample regional layers switched to ${region}.`,
      'REGION SYNC'
    );
  };

  const handleStepChange = (stepId: string) => {
    setCurrentStepId(stepId);
    if (stepId === 'STEP-001') {
      setActiveLayers(['exec-kpis', 'infra-registry', 'structural-infra']);
      setSelectedAsset(null);
    } else if (stepId === 'STEP-002') {
      setActiveLayers(['flood-risk', 'drought-risk', 'eo-drought']);
      handleSelectAssetById('WAT-002');
    } else if (stepId === 'STEP-003') {
      setActiveLayers(['infra-registry', 'predictive-maint', 'structural-infra']);
      handleSelectAssetById('ENG-001');
    } else if (stepId === 'STEP-004') {
      setActiveLayers(['logistics-transit', 'climate-early-warning', 'road-networks']);
      handleSelectAssetById('LOG-001');
    } else if (stepId === 'STEP-005') {
      setActiveLayers(['gee-bbox', 'gee-gaborone-ndvi', 'gee-gaborone-lst']);
      handleSelectAssetById('ENG-002');
    } else if (stepId === 'STEP-006') {
      setActiveLayers(['exec-kpis', 'readiness-scorecard', 'investment-pipeline']);
      handleSelectAssetById('WAT-001');
    } else if (stepId === 'STEP-007') {
      setActiveLayers(['exec-kpis', 'gee-gaborone-ndwi', 'climate-early-warning']);
      const dam = SADC_ASSETS.find((a) => a.asset_id === 'WAT-002');
      if (dam) setSelectedAsset({ ...dam, health: 94, status: 'Operational' });
    }
  };

  const handleTriggerGemini = async () => {
    setAiLoading(true);
    setAiError(null);
    setAiReport(null);
    setAiSource(null);
    const activeStep = WORKFLOW_STEPS.find((s) => s.step_id === currentStepId);
    try {
      const res = await fetch('/api/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stepId: currentStepId,
          stepName: activeStep?.step_name ?? 'Situation Overview',
          activeLayer: activeLayers.join(', '),
          extraContext: {
            selected_asset_id: selectedAsset?.asset_id || 'None',
            selected_asset_name: selectedAsset?.name || 'None',
            selected_asset_health: selectedAsset?.health || 'General',
            botswana_district: 'South-East / Chobe Corridor Alliance',
            selected_timeline_year: currentYear.toString(),
          },
        }),
      });
      if (!res.ok) throw new Error('Advisor service reported an error.');
      const data = await res.json();
      setAiReport(data.report || 'No recommendation compiled.');
      setAiSource(data.source === 'gemini' ? 'gemini' : 'fallback');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to compile advisor briefing.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleToggleEnv = (envId: string, layers: string[], name: string) => {
    if (activeEnvs.includes(envId)) {
      setActiveEnvs((prev) => prev.filter((id) => id !== envId));
      setActiveLayers((prev) => prev.filter((l) => !layers.includes(l)));
    } else {
      setActiveEnvs((prev) => [...prev, envId]);
      setActiveLayers((prev) => Array.from(new Set([...prev, ...layers])));
      triggerAlert(
        'WAT-001',
        'info',
        `Sample analytical environment "${name}" activated on map.`,
        'WORKSPACE LAYER'
      );
    }
  };

  const handleSelectCsvRow = (row: Record<string, string>) => {
    const idOrName = row['Asset Identifier'] || row['Geohash Reference Node'] || '';
    const match = SADC_ASSETS.find(
      (a) => a.asset_id === idOrName || a.name.toLowerCase().includes(idOrName.toLowerCase())
    );
    if (match) {
      setSelectedAsset(match);
      setActiveControlTab('map');
    }
  };

  const handleSelectGeoFeature = (feat: GeoJsonFeaturePreview) => {
    const lonMatch = feat.coordinates.match(/([\d.-]+)°\s*E/i);
    const latMatch = feat.coordinates.match(/([\d.-]+)°\s*S/i);
    const lat = latMatch ? -Math.abs(parseFloat(latMatch[1])) : -24.62;
    const lon = lonMatch ? parseFloat(lonMatch[1]) : 25.92;
    setSelectedAsset({
      asset_id: `GEO-${feat.id}`,
      name: feat.name,
      type: feat.type,
      category: 'ENVIRONMENT',
      location: 'Botswana GeoJSON Corridor',
      latitude: lat,
      longitude: lon,
      health: 92,
      criticality: 'High',
      climate_exposure: 55,
      failure_probability: 8,
      investment_capex: 12,
      esg_score: 92,
      funding_readiness: 70,
      status: 'Operational',
      avg_ndvi: 0.45,
      grid_renewable_pct: 85,
      water_scarcity_vulnerability: 48,
    });
    setActiveControlTab('map');
  };

  return (
    <div className="min-h-screen w-full bg-slate-950 text-slate-200 flex flex-col font-sans selection:bg-blue-500/10">
      {/* Top Header */}
      <header className="h-[74px] border-b border-[#0B2545]/80 bg-[#001220]/85 backdrop-blur-md px-6 flex items-center justify-between z-40 relative">
        <div id="gcdtp-logo" className="flex items-center gap-3.5">
          <DigiTwinLogo layout="horizontal" size={38} className="max-md:scale-95" />
        </div>

        <div className="hidden md:flex items-center gap-3">
          <button
            id="btn-start-platform-tour"
            type="button"
            onClick={() => setShowOverviewModal(true)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-3xs font-sans font-black text-[#D9A441] bg-[#D9A441]/10 border border-[#D9A441]/45 rounded-lg hover:border-[#D9A441] hover:text-white transition-all cursor-pointer shadow-[0_0_12px_rgba(217,164,65,0.15)] ${
              activeHighlight === 'overview-btn' ? 'highlight-active' : ''
            }`}
          >
            <Info className="w-3.5 h-3.5 text-[#D9A441]" />
            <span>PLATFORM OVERVIEW</span>
          </button>

          <button
            id="data-applets-hub-btn"
            type="button"
            onClick={() => setShowAppletsHub(true)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-3xs font-sans font-black text-[#1B7F79] bg-slate-900 border border-[#1B7F79]/45 rounded-lg hover:border-[#1B7F79] hover:text-white transition-all cursor-pointer shadow-[0_0_12px_rgba(27,127,121,0.15)] ${
              activeHighlight === 'applets-btn' || activeHighlight === 'data-applets-hub-btn'
                ? 'highlight-active'
                : ''
            }`}
          >
            <Database className="w-3.5 h-3.5 text-[#1B7F79]" />
            <span>DATA APPLETS HUB</span>
            <span className="bg-[#1B7F79]/15 text-[#1B7F79] px-1 rounded text-[7px] font-mono font-extrabold border border-[#1B7F79]/30">
              CSV/GEOJSON
            </span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setRegionMenuOpen((o) => !o)}
              className="flex items-center gap-1.5 text-3xs font-sans font-black text-slate-300 bg-[#0B2545] border border-slate-800 px-3 py-1.5 rounded-lg cursor-pointer hover:border-[#1B7F79]/50 transition"
            >
              <Globe className="w-3 h-3 text-[#1B7F79]" />
              <span>REGION: {selectedRegion}</span>
              <span className="text-[7px] text-[#1B7F79]">▼</span>
            </button>
            {regionMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-48 bg-[#040e1a] border border-[#0B2545]/80 rounded-lg shadow-xl z-50 py-1 text-3xs">
                {[
                  { name: 'BOTSWANA SADC', desc: 'Botswana Cognitive Node' },
                  { name: 'SADC REGIONAL', desc: 'Transboundary SADC Grid' },
                  { name: 'SOUTH AFRICA SADC', desc: 'SA High-Capacity Node' },
                  { name: 'ZIMBABWE SADC', desc: 'Zimbabwe Basin Link' },
                ].map((reg) => (
                  <button
                    key={reg.name}
                    type="button"
                    onClick={() => handleRegionSwitch(reg.name)}
                    className={`w-full text-left px-3 py-1.5 hover:bg-[#1B7F79]/15 hover:text-white transition flex flex-col cursor-pointer ${
                      selectedRegion === reg.name
                        ? 'text-teal-300 bg-[#1B7F79]/10 font-bold'
                        : 'text-slate-400'
                    }`}
                  >
                    <span>{reg.name}</span>
                    <span className="text-[7px] text-slate-500 font-mono mt-0.5">{reg.desc}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            id="btn-toggle-presentation-active"
            type="button"
            onClick={() => setIsPresentationMode((v) => !v)}
            className={`py-1.5 px-3 text-3xs font-sans font-black uppercase rounded-lg tracking-wider cursor-pointer transition-all flex items-center gap-1.5 border ${
              isPresentationMode
                ? 'bg-[#1B7F79] text-white border-[#1B7F79]'
                : 'bg-slate-900 text-[#1B7F79] border-[#1B7F79]/45 hover:text-white hover:bg-[#1B7F79]/15'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isPresentationMode ? 'Demo Active' : 'Demo Walkthrough'}</span>
          </button>

          <div
            className="flex items-center gap-1.5 text-xs font-sans font-black bg-slate-900/60 border border-slate-800/60 px-3 py-1.5 rounded-lg"
            title="Live Open-Meteo weather telemetry alongside demo infrastructure & EO layers"
          >
            <span className="w-2 h-2 rounded-full bg-[#1B7F79]" />
            <span className="text-3xs uppercase tracking-wider font-extrabold text-[#1B7F79]">
              Live Weather · Demo Twin
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowOpsCenter((v) => !v)}
            className={`py-1.5 px-2.5 text-3xs border font-sans font-black uppercase rounded-lg tracking-wider transition-all cursor-pointer flex items-center gap-1 ${
              showOpsCenter
                ? 'bg-[#0B2545] text-[#D9A441] border-[#D9A441]/45'
                : 'bg-slate-900 text-slate-400 border-slate-800/80 hover:text-slate-200'
            }`}
          >
            <span>OPERATIONS CENTER</span>
            <span className="text-[7px]">{showOpsCenter ? '▲' : '▼'}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          className="md:hidden p-2 rounded-lg border border-slate-800 bg-slate-900 text-slate-300 cursor-pointer"
        >
          {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
        </button>
      </header>

      {/* Mobile Drawer Actions */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-[#001220] border-b border-slate-800 px-4 py-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setShowOverviewModal(true);
              setMobileMenuOpen(false);
            }}
            className="px-3 py-1.5 rounded bg-[#D9A441]/15 text-[#D9A441] text-xs font-bold"
          >
            Platform Overview
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAppletsHub(true);
              setMobileMenuOpen(false);
            }}
            className="px-3 py-1.5 rounded bg-[#1B7F79]/20 text-teal-300 text-xs font-bold"
          >
            Data Applets Hub
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPresentationMode((v) => !v);
              setMobileMenuOpen(false);
            }}
            className="px-3 py-1.5 rounded bg-slate-900 text-slate-200 text-xs font-bold"
          >
            Demo Walkthrough
          </button>
        </div>
      )}

      {/* Operations Center Collapsible Bar */}
      <AnimatePresence>
        {showOpsCenter && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden border-b border-slate-800/80 bg-slate-900/90"
          >
            <div className="px-6 py-2.5 flex items-center justify-between font-mono text-3xs text-slate-300 gap-6 flex-wrap">
              <div className="flex items-center gap-6 flex-wrap">
                <button
                  type="button"
                  onClick={triggerAnomalyScan}
                  className="flex items-center gap-1.5 cursor-pointer hover:opacity-90"
                >
                  <span className="text-slate-400 uppercase font-semibold">DEMO ALERTS:</span>
                  <span className="text-red-400 font-bold flex items-center gap-1 bg-slate-950 border border-slate-800 px-2 py-0.5 rounded text-[9.5px]">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        toasts.length > 0 ? 'bg-red-500' : 'bg-emerald-500'
                      }`}
                    />
                    <span>{toasts.length > 0 ? `${toasts.length} ACTIVE` : '0 ACTIVE'}</span>
                  </span>
                </button>

                <div className="flex items-center gap-1.5 font-sans font-extrabold">
                  <span className="text-slate-400 uppercase font-semibold">GEOAI ADVISOR:</span>
                  <div className="text-[#1B7F79] font-bold flex items-center gap-1 bg-slate-950 border border-slate-800 px-2 py-0.5 rounded text-[9.5px]">
                    <Sparkles className="w-2.5 h-2.5 text-[#1B7F79]" />
                    <span>
                      {aiSource === 'gemini'
                        ? 'GEMINI LIVE'
                        : aiSource === 'fallback'
                        ? 'STATIC FALLBACK'
                        : 'ON-DEMAND'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-slate-400 uppercase font-semibold">SCENARIO DIAGNOSTICS:</span>
                  <button
                    id="btn-trigger-anomaly-scan"
                    type="button"
                    onClick={triggerAnomalyScan}
                    className="py-1 px-2 text-[9.5px] bg-red-950/70 hover:bg-red-900/80 border border-red-500/30 font-bold uppercase rounded text-red-400 tracking-wider transition cursor-pointer flex items-center gap-1"
                  >
                    <Radio className="w-2.5 h-2.5 text-red-500" />
                    <span>Run Demo Scan</span>
                  </button>
                </div>
              </div>
              <div className="text-[9.5px] text-slate-400 font-bold tracking-wider uppercase max-md:hidden">
                DEMO WORKSPACE DIAGNOSTICS · OPEN-METEO LIVE
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main 12-Column Command Grid */}
      <main className="flex-1 p-4 md:p-6 grid grid-cols-12 gap-5 min-h-0 bg-slate-950">
        {/* Left Workspace */}
        <div
          className={`col-span-3 max-xl:col-span-4 max-md:col-span-12 flex flex-col min-h-[400px] ${
            activeHighlight === 'sector-workspaces-area' ||
            activeHighlight === 'ask-gcdtp-tab-btn'
              ? 'highlight-active'
              : ''
          }`}
        >
          <LeftWorkspace
            activeLayers={activeLayers}
            onToggleLayer={handleToggleLayer}
            onSetLayerGroup={setActiveLayers}
            activePreset={activePreset}
            onSelectPreset={setActivePreset}
            onTriggerAlert={triggerAlert}
            overrideTab={leftTabOverride}
            onTabChange={setLeftTabOverride}
            onSelectAssetById={handleSelectAssetById}
            onActiveControlTabChange={setActiveControlTab}
          />
        </div>

        {/* Center 3D Globe + Walkthrough + Workflow & AI Advisor */}
        <div className="col-span-6 max-xl:col-span-8 max-md:col-span-12 flex flex-col gap-5 min-h-[600px]">
          <div
            className={`flex-[3] min-h-[380px] ${
              activeHighlight === 'gis-map-canvas' ? 'highlight-active' : ''
            }`}
          >
            <CesiumGlobe
              activeLayers={activeLayers}
              selectedAsset={selectedAsset}
              onSelectAsset={setSelectedAsset}
              currentStepId={currentStepId}
              currentYear={currentYear}
              onChangeYear={setCurrentYear}
              isPresentationMode={isPresentationMode}
              onSetPresentationMode={setIsPresentationMode}
              storyIndex={storyIndex}
              onStoryIndexChange={setStoryIndex}
              activeControlTab={activeControlTab}
              onActiveControlTabChange={setActiveControlTab}
              selectedRegion={selectedRegion}
            />
          </div>

          <AnimatePresence>
            {isPresentationMode && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <SimulationWalkthroughBar
                  currentYear={currentYear}
                  onChangeYear={setCurrentYear}
                  onSelectAsset={setSelectedAsset}
                  onStepChange={handleStepChange}
                  onSetLayers={setActiveLayers}
                  onClose={() => setIsPresentationMode(false)}
                  storyIndex={storyIndex}
                  onStoryIndexChange={setStoryIndex}
                />
              </motion.div>
            )}
          </AnimatePresence>

          {(hideWorkflowPanel || hideAdvisorPanel) && (
            <div className="bg-slate-900/90 border border-slate-800 p-3 rounded-xl flex items-center justify-between gap-4 font-mono text-3xs text-slate-300">
              <span className="flex items-center gap-1.5 font-bold text-slate-400">
                <Layers className="w-3.5 h-3.5 text-[#1B7F79]" />
                <span>DISMISSABLE CONTROL PANELS DOCK</span>
              </span>
              <div className="flex items-center gap-2">
                {hideWorkflowPanel && (
                  <button
                    type="button"
                    onClick={() => setHideWorkflowPanel(false)}
                    className="px-2.5 py-1 bg-[#1B7F79]/15 text-white border border-[#1B7F79]/25 rounded cursor-pointer font-bold uppercase"
                  >
                    Restore Demonstration Flow
                  </button>
                )}
                {hideAdvisorPanel && (
                  <button
                    type="button"
                    onClick={() => setHideAdvisorPanel(false)}
                    className="px-2.5 py-1 bg-[#1B7F79]/15 text-white border border-[#1B7F79]/25 rounded cursor-pointer font-bold uppercase"
                  >
                    Restore Recommendation Advisor
                  </button>
                )}
              </div>
            </div>
          )}

          {(!hideWorkflowPanel || !hideAdvisorPanel) && (
            <div
              className={`flex-[2] grid ${
                !hideWorkflowPanel && !hideAdvisorPanel
                  ? 'grid-cols-2 max-lg:grid-cols-1'
                  : 'grid-cols-1'
              } gap-5 ${activeHighlight === 'gcdtp-flow-container' ? 'highlight-active' : ''}`}
            >
              {!hideWorkflowPanel && (
                <WorkflowDrawer
                  currentStepId={currentStepId}
                  onStepChange={handleStepChange}
                  onTriggerGemini={handleTriggerGemini}
                  isAiLoading={aiLoading}
                  onClose={() => setHideWorkflowPanel(true)}
                />
              )}
              {!hideAdvisorPanel && (
                <AiBriefingPanel
                  reportText={aiReport}
                  isLoading={aiLoading}
                  error={aiError}
                  source={aiSource}
                  onClose={() => setHideAdvisorPanel(true)}
                />
              )}
            </div>
          )}
        </div>

        {/* Right Telemetry Panel */}
        <div className="col-span-3 max-xl:col-span-12 max-md:col-span-12 flex flex-col min-h-[400px]">
          <RightTelemetryPanel
            selectedAsset={selectedAsset}
            activeLayers={activeLayers}
            currentStepId={currentStepId}
            onClearAsset={() => setSelectedAsset(null)}
            currentYear={currentYear}
            onActiveControlTabChange={setActiveControlTab}
            onSelectAssetById={handleSelectAssetById}
            onSetLayerGroup={setActiveLayers}
          />
        </div>
      </main>

      {/* Footer */}
      <footer className="h-8 border-t border-[#0B2545] bg-[#001220] px-6 flex items-center justify-between text-[9.5px] font-sans font-extrabold text-[#1B7F79] uppercase tracking-wider z-40">
        <span className="text-slate-400 font-medium">GCDTP Botswana Reference Twin</span>
        <span className="tracking-[0.22em] text-[#D9A441]">
          SEE NOW. PREDICT NEXT. ACT FIRST.
        </span>
        <span className="text-slate-400 font-medium">GeoClimate Digital Twin © 2026</span>
      </footer>

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        onSelectAssetById={handleSelectAssetById}
      />

      <DataAppletsHubModal
        isOpen={showAppletsHub}
        onClose={() => setShowAppletsHub(false)}
        activeEnvs={activeEnvs}
        onToggleEnv={handleToggleEnv}
        onResetEnvs={() => {
          setActiveEnvs(['strategic-esg']);
          setActiveLayers(['exec-kpis', 'readiness-scorecard', 'investment-pipeline']);
        }}
        onSelectCsvRow={handleSelectCsvRow}
        onSelectGeoFeature={handleSelectGeoFeature}
      />

      <PlatformOverviewModal
        isOpen={showOverviewModal}
        onClose={() => setShowOverviewModal(false)}
        onStartTour={() => setTourStep(0)}
        onHoverTarget={setHoverHighlightId}
        onLaunchApplets={() => {
          setShowOverviewModal(false);
          setShowAppletsHub(true);
        }}
        onLaunchWalkthrough={() => {
          setShowOverviewModal(false);
          setIsPresentationMode(true);
        }}
      />

      <GuidedTourOverlay stepIndex={tourStep} onStepChange={setTourStep} />
    </div>
  );
}

export default App;
