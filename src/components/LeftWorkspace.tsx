import React, { useState } from 'react';
import {
  Sparkles,
  TrendingUp,
  Layers,
  ChevronRight,
  ChevronDown,
  Send,
  Copy,
  Check,
  RefreshCw,
  UserPlus,
  Trash2,
  Folder,
  FileSpreadsheet,
  Map as MapIcon,
} from 'lucide-react';
import { CATALOG_TREE } from '../data/gcdtpData';
import { CatalogNode } from '../types/gcdtp';

interface LeftWorkspaceProps {
  activeLayers: string[];
  onToggleLayer: (layerId: string) => void;
  onSetLayerGroup: (layerIds: string[]) => void;
  activePreset: string;
  onSelectPreset: (presetId: string) => void;
  onTriggerAlert: (
    assetId: string,
    severity: 'critical' | 'warning' | 'info',
    message?: string,
    category?: string
  ) => void;
  overrideTab?: 'catalog' | 'copilot' | 'saas' | null;
  onTabChange?: (tab: 'catalog' | 'copilot' | 'saas') => void;
  onSelectAssetById?: (assetId: string) => void;
  onActiveControlTabChange?: (tab: 'map' | 'simulation' | 'analytics') => void;
}

const PRESET_WORKSPACES = [
  {
    id: 'strategic',
    title: '🌍 SEE NOW',
    name: 'Reality Capture Workspace',
    desc: 'Integrates satellite imagery, drone surveys, LiDAR scans, field observations and telemetry streams to maintain a continuously updated operational picture.',
    layers: ['exec-kpis', 'readiness-scorecard', 'investment-pipeline'],
    footer: 'Satellite imagery • Drone surveys • LiDAR • Telemetry • Field observations',
  },
  {
    id: 'infrastructure',
    title: '🧠 UNDERSTAND CHANGE',
    name: 'Infrastructure Intelligence Workspace',
    desc: 'Transforms observations into structured infrastructure information models for roads, reservoirs, utilities, energy assets and environmental systems.',
    layers: ['infra-registry', 'perimeter-security', 'logistics-transit', 'road-networks'],
    footer: 'Asset inventories • Corridors • Utilities • Reservoirs • Risk indicators',
  },
  {
    id: 'environment',
    title: '🔮 PREDICT NEXT',
    name: 'Simulation Workspace',
    desc: 'Supports scenario analysis and future planning using environmental, operational and infrastructure conditions.',
    layers: ['climate-early-warning', 'drought-risk', 'eo-drought', 'gee-bbox', 'gee-gaborone-ndvi'],
    footer: 'Flood scenarios • Climate risks • Water balance • Asset stress • Predictive analytics',
  },
  {
    id: 'economy',
    title: '⚡ ACT FIRST',
    name: 'Decision Support Workspace',
    desc: 'Provides recommendations, alerts and operational guidance for maintenance, resilience and investment planning.',
    layers: ['exec-kpis', 'readiness-scorecard', 'investment-pipeline', 'logistics-transit'],
    footer: 'Alerts • Recommendations • Reports • Workflows • Strategic insights',
  },
];

const SUGGESTED_PROMPTS = [
  'Assess Gaborone Dam evaporation risk and solar shade ROI.',
  'Summarize Morupule B turbine thermal exposure in 2026.',
  'Evaluate Kazungula Bridge flood resilience for SADC transit.',
];

export const LeftWorkspace: React.FC<LeftWorkspaceProps> = ({
  activeLayers,
  onToggleLayer,
  onSetLayerGroup,
  activePreset,
  onSelectPreset,
  onTriggerAlert,
  overrideTab,
  onTabChange,
}) => {
  const [internalTab, setInternalTab] = useState<'catalog' | 'copilot' | 'saas'>('catalog');
  const activeTab = overrideTab ?? internalTab;

  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({
    'sios-root': true,
    'strat-intel-parent': true,
    'infra-parent': false,
    'climate-intel': false,
    'gee-gaborone-cbd': false,
    'security-intel': false,
    'ai-risk-intel': false,
  });

  // Copilot State
  const [promptInput, setPromptInput] = useState('');
  const [messages, setMessages] = useState<
    { q: string; a: string; isLoading: boolean; source?: 'gemini' | 'fallback' }[]
  >([]);

  // SaaS Portal State (Local Demo Preview)
  const [plan, setPlan] = useState<'Starter' | 'Pro' | 'Enterprise'>('Pro');
  const [apiQuota, setApiQuota] = useState(100000);
  const [apiKey, setApiKey] = useState('gcdtp_demo_placeholder_0000');
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [teamSeats, setTeamSeats] = useState([
    { id: 1, name: 'Tebogo N. (Lead Geoscientist)', role: 'Owner', status: 'Active' },
    { id: 2, name: 'A. Chobe (Hydro Controller)', role: 'Member', status: 'Active' },
    { id: 3, name: 'S. Masire (Fund Advisor)', role: 'Billing', status: 'Active' },
  ]);

  const switchTab = (tab: 'catalog' | 'copilot' | 'saas') => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };

  const handleAskCopilot = async (text: string) => {
    const q = text.trim();
    if (!q) return;
    setPromptInput('');
    const idx = messages.length;
    setMessages((prev) => [...prev, { q, a: '', isLoading: true }]);
    try {
      const res = await fetch('/api/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stepId: 'COPILOT-PROMPT',
          stepName: `Executive Operator request: ${q}`,
          activeLayer: activeLayers.join(', '),
          extraContext: { userQuery: q, selected_timeline_year: '2026' },
        }),
      });
      if (!res.ok) throw new Error('Failed to reach advisor endpoint.');
      const data = await res.json();
      const source: 'gemini' | 'fallback' = data.source === 'gemini' ? 'gemini' : 'fallback';
      setMessages((prev) =>
        prev.map((m, i) =>
          i === idx
            ? { q, a: data.report || 'No briefing compiled.', isLoading: false, source }
            : m
        )
      );
    } catch (err) {
      setMessages((prev) =>
        prev.map((m, i) =>
          i === idx
            ? { q, a: err instanceof Error ? err.message : 'Advisor error', isLoading: false }
            : m
        )
      );
    }
  };

  const renderCatalogNode = (node: CatalogNode, depth = 0) => {
    const isGroup = node.type === 'group';
    const isExpanded = expandedNodes[node.id] ?? false;
    const isActive = activeLayers.includes(node.id);

    return (
      <div key={node.id}>
        <button
          type="button"
          onClick={() => {
            if (isGroup) {
              setExpandedNodes((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
            } else {
              onToggleLayer(node.id);
            }
          }}
          style={{ paddingLeft: `${8 + depth * 12}px` }}
          className={`flex w-full items-center justify-between gap-2 rounded-md py-1.5 pr-2 text-left text-[10px] transition-colors cursor-pointer ${
            isActive
              ? 'bg-[#1B7F79]/20 text-teal-300 font-semibold'
              : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            {isGroup ? (
              isExpanded ? (
                <ChevronDown className="h-3 w-3 text-slate-500 shrink-0" />
              ) : (
                <ChevronRight className="h-3 w-3 text-slate-500 shrink-0" />
              )
            ) : (
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  isActive ? 'bg-[#1B7F79]' : 'bg-slate-700'
                }`}
              />
            )}
            {node.type === 'group' && <Folder className="h-3 w-3 text-[#D9A441] shrink-0" />}
            {node.type === 'csv' && <FileSpreadsheet className="h-3 w-3 text-sky-400 shrink-0" />}
            {node.type === 'geojson' && <MapIcon className="h-3 w-3 text-emerald-400 shrink-0" />}
            <span className="truncate">{node.name}</span>
          </span>
          {!isGroup && (
            <span className="font-mono text-[8px] uppercase text-slate-500 shrink-0">
              {node.type}
            </span>
          )}
        </button>
        {isGroup && isExpanded && node.members && (
          <div className="space-y-0.5">
            {node.members.map((child) => renderCatalogNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col w-full h-full bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl">
      {/* Top Workspace Tabs */}
      <div className="flex border-b border-slate-800 bg-slate-950/45 p-1 gap-1">
        <button
          id="sector-workspaces-btn"
          type="button"
          onClick={() => switchTab('catalog')}
          className={`flex-1 py-1.5 rounded text-[10px] font-mono font-bold tracking-wider uppercase transition cursor-pointer text-center ${
            activeTab === 'catalog'
              ? 'bg-[#1B7F79] border border-[#1B7F79]/85 text-white shadow-lg'
              : 'border border-transparent text-slate-500 hover:text-slate-300 hover:bg-slate-800/20'
          }`}
        >
          📚 Workspace
        </button>
        <button
          id="ask-gcdtp-tab-btn"
          type="button"
          onClick={() => switchTab('copilot')}
          className={`flex-1 py-1.5 rounded text-[10px] font-mono font-bold tracking-wider uppercase transition cursor-pointer text-center flex items-center justify-center gap-1 ${
            activeTab === 'copilot'
              ? 'bg-[#1B7F79] border border-[#1B7F79]/85 text-white shadow-lg'
              : 'border border-transparent text-slate-500 hover:text-slate-300 hover:bg-slate-800/20'
          }`}
        >
          <Sparkles className="w-3 h-3 text-[#D9A441]" />
          <span>Analytics Assistant</span>
        </button>
        <button
          type="button"
          onClick={() => switchTab('saas')}
          className={`flex-1 py-1.5 rounded text-[10px] font-mono font-bold tracking-wider uppercase transition cursor-pointer text-center flex items-center justify-center gap-1 ${
            activeTab === 'saas'
              ? 'bg-[#1B7F79] border border-[#1B7F79]/85 text-white shadow-lg'
              : 'border border-transparent text-slate-500 hover:text-slate-300 hover:bg-slate-800/20'
          }`}
        >
          <TrendingUp className="w-3 h-3 text-cyan-400" />
          <span>SaaS Pro Portal</span>
        </button>
      </div>

      {/* Tab 1: Workspace Presets & Catalog */}
      {activeTab === 'catalog' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="p-4 border-b border-slate-800 bg-slate-950/20">
            <h2 className="font-display font-medium text-slate-250 text-xs uppercase tracking-widest flex items-center gap-2 leading-none">
              <Layers className="w-4 h-4 text-[#1B7F79]" />
              <span>GCDTP WORKSPACE</span>
            </h2>
            <p className="text-slate-400 font-mono text-3xs mt-1">
              GeoClimate Digital Twin Platform
            </p>
          </div>

          <div
            id="sector-workspaces-area"
            className="flex-1 overflow-y-auto p-4 space-y-3 select-none"
          >
            <div className="mb-2">
              <span className="text-[10px] uppercase text-[#1B7F79] font-black tracking-widest block mb-1">
                INFRASTRUCTURE INTELLIGENCE WORKSPACES
              </span>
              <p className="text-slate-500 text-3xs leading-normal font-sans">
                Select an operational workspace to automatically load and run target geospatial layers.
              </p>
            </div>

            {PRESET_WORKSPACES.map((preset) => {
              const isSelected = activePreset === preset.id;
              return (
                <div
                  key={preset.id}
                  onClick={() => {
                    onSelectPreset(preset.id);
                    onSetLayerGroup(preset.layers);
                  }}
                  className={`p-3.5 rounded-xl border transition-all duration-200 cursor-pointer ${
                    isSelected
                      ? 'bg-[#1B7F79]/10 border-[#1B7F79] shadow-lg shadow-[#1B7F79]/5'
                      : 'bg-slate-900/60 border-slate-800 hover:border-slate-700 hover:bg-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono font-black text-[#D9A441] tracking-wider uppercase flex items-center gap-1.5">
                      {preset.title}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {!isSelected && (
                        <span className="text-[8px] text-slate-500 uppercase font-mono font-bold">
                          Tap to see
                        </span>
                      )}
                      <div
                        className={`w-2 h-2 rounded-full ${
                          isSelected ? 'bg-[#1B7F79] animate-pulse' : 'bg-slate-700'
                        }`}
                      />
                    </div>
                  </div>
                  <h3
                    className={`text-xs font-bold mt-1.5 mb-1 ${
                      isSelected ? 'text-[#1B7F79]' : 'text-slate-200'
                    }`}
                  >
                    {preset.name}
                  </h3>
                  <p className="text-[10.5px] text-slate-300 font-sans leading-relaxed mt-1">
                    {preset.desc}
                  </p>
                  <div className="mt-2.5 pt-2 border-t border-slate-800/65">
                    <p
                      className={`text-[9px] font-semibold leading-relaxed ${
                        isSelected ? 'text-teal-400' : 'text-slate-500'
                      }`}
                    >
                      <span className="text-slate-500 font-mono text-[8.5px] uppercase tracking-wider block mb-0.5">
                        Capabilities:
                      </span>
                      {preset.footer}
                    </p>
                  </div>
                </div>
              );
            })}

            {/* Terria-Style Spatial Layer Catalog Tree */}
            <div className="pt-3 border-t border-slate-800/80">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[9.5px] uppercase text-slate-400 font-mono font-bold tracking-wider">
                  Spatial Layer Catalog
                </span>
                <span className="text-[8.5px] font-mono text-[#1B7F79] bg-[#1B7F79]/10 px-1.5 py-0.5 rounded border border-[#1B7F79]/25">
                  {activeLayers.length} Layers Active
                </span>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-2 space-y-0.5">
                {CATALOG_TREE.map((node) => renderCatalogNode(node))}
              </div>
            </div>
          </div>

          {/* Data Sources & Attribution Box */}
          <div className="mx-3 my-2.5 p-3 bg-[#0B2545]/15 border border-slate-800/80 rounded-xl space-y-2">
            <span className="text-[10px] uppercase text-[#1B7F79] font-extrabold tracking-widest block">
              Data Sources &amp; Connection Status
            </span>
            <div className="grid grid-cols-2 gap-2.5 text-[9.5px] font-mono text-slate-400">
              <div className="flex flex-col gap-0.5 border-r border-[#0B2545]/30 pr-1.5">
                <span className="text-slate-400 font-bold uppercase tracking-wider text-[8.5px]">
                  EO Imagery
                </span>
                <span className="text-slate-200">Planetary Computer + Demo</span>
                <span className="text-[8.5px] text-cyan-400 font-semibold">
                  S2-L2A (Gaborone ADM2) · Catalog Samples
                </span>
              </div>
              <div className="flex flex-col gap-0.5 pl-1.5">
                <span className="text-slate-400 font-bold uppercase tracking-wider text-[8.5px]">
                  Weather Feed
                </span>
                <span className="text-slate-200">Open-Meteo API</span>
                <span className="text-[8.5px] text-[#1B7F79] font-semibold">Live (Fallback on Error)</span>
              </div>
              <div className="flex flex-col gap-0.5 border-r border-[#0B2545]/30 pr-1.5 pt-1.5 border-t border-slate-800/40">
                <span className="text-slate-400 font-bold uppercase tracking-wider text-[8.5px]">
                  Infrastructure
                </span>
                <span className="text-slate-200">SADC Asset Registry</span>
                <span className="text-[8.5px] text-amber-400 font-semibold">Demo Dataset (16 Twins)</span>
              </div>
              <div className="flex flex-col gap-0.5 pl-1.5 pt-1.5 border-t border-slate-800/40">
                <span className="text-slate-400 font-bold uppercase tracking-wider text-[8.5px]">
                  Elevation / Terrain
                </span>
                <span className="text-slate-200">Cesium Ellipsoid</span>
                <span className="text-[8.5px] text-slate-400 font-semibold">Ellipsoid (No DEM Connected)</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Analytics Assistant Copilot */}
      {activeTab === 'copilot' && (
        <div className="flex-1 flex flex-col min-h-0 bg-slate-950/15 p-3.5 space-y-3.5 font-mono">
          <div className="border-b border-slate-800 pb-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100 uppercase tracking-wider">
              <Layers className="w-3.5 h-3.5 text-[#1B7F79]" />
              <span>GCDTP ANALYTICS ASSISTANT</span>
            </div>
            <p className="text-slate-400 text-[10.5px] leading-relaxed mt-1.5 font-sans">
              Query the GeoAI advisor over sample Botswana infrastructure layers, scenario overlays, and Open-Meteo context.
            </p>
          </div>

          <div className="flex items-center justify-between text-[9px] text-slate-400 bg-slate-950 border border-slate-800 px-2.5 py-1.5 rounded-lg">
            <span>
              {messages.some((m) => m.isLoading)
                ? 'COMPILING ANALYTICAL RESPONSE...'
                : 'ADVISOR STATUS: ON-DEMAND'}
            </span>
            <span>GCDTP Demo</span>
          </div>

          <div className="flex-1 overflow-y-auto pr-1.5 space-y-2.5 font-sans">
            {messages.length === 0 ? (
              <div className="space-y-2">
                <span className="text-[9.5px] font-mono text-slate-400 uppercase tracking-wider block">
                  Suggested Scenario Queries
                </span>
                {SUGGESTED_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleAskCopilot(q)}
                    className="w-full text-left p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 hover:border-[#1B7F79]/60 text-[10.5px] text-slate-300 hover:text-white transition cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            ) : (
              messages.map((msg, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="bg-[#0B2545]/50 border border-[#0B2545] rounded-lg p-2.5 text-[10.5px] text-slate-200">
                    {msg.q}
                  </div>
                  <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2.5 text-[10.5px] text-slate-300 whitespace-pre-wrap leading-relaxed space-y-1.5">
                    {msg.source && (
                      <div className="font-mono text-[8.5px] uppercase tracking-wider text-slate-400">
                        Source: {msg.source === 'gemini' ? 'Gemini API (Live)' : 'Static Fallback'}
                      </div>
                    )}
                    <div>{msg.isLoading ? 'Querying GeoAI advisor...' : msg.a}</div>
                  </div>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAskCopilot(promptInput);
            }}
            className="flex gap-1.5 pt-2 border-t border-slate-800"
          >
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Ask about Botswana twins..."
              className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-[10.5px] text-slate-200 font-sans focus:outline-none focus:border-[#1B7F79]"
            />
            <button
              type="submit"
              className="px-2.5 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 text-white cursor-pointer transition"
              title="Send query"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}

      {/* Tab 3: SaaS Pro Portal (Local Demo Preview) */}
      {activeTab === 'saas' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-4 font-sans text-xs">
          <div className="border-b border-slate-800 pb-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-mono font-bold text-cyan-400 uppercase tracking-wider">
                  GCDTP SAAS PORTAL PREVIEW
                </div>
                <div className="text-[9.5px] text-slate-400 mt-0.5">
                  Sample Tenant: SADC / Botswana Resilience Union
                </div>
              </div>
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 font-mono text-[8.5px] font-bold text-amber-300 uppercase shrink-0">
                LOCAL DEMO ONLY
              </span>
            </div>
            <p className="text-[10px] text-slate-400 bg-slate-950/70 border border-slate-800/80 rounded-lg px-2.5 py-1.5 leading-relaxed">
              UI preview only: plan switching, preview seats, token rotation, and sample endpoints run locally with no backend calls or emails sent.
            </p>
          </div>

          {/* Tier Switcher */}
          <div className="space-y-1.5">
            <span className="text-[9px] font-mono uppercase text-slate-400 font-bold block">
              Preview Subscription Tier
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { name: 'Starter', quota: 25000, price: '$0/mo' },
                  { name: 'Pro', quota: 100000, price: '$490/mo' },
                  { name: 'Enterprise', quota: 500000, price: '$2.4k/mo' },
                ] as const
              ).map((tier) => (
                <button
                  key={tier.name}
                  type="button"
                  onClick={() => {
                    setPlan(tier.name);
                    setApiQuota(tier.quota);
                    onTriggerAlert(
                      'WAT-001',
                      'info',
                      `DEMO PLAN PREVIEW: Switched local preview plan to ${tier.name} (${tier.quota.toLocaleString()} simulated monthly tokens; no billing applied).`,
                      'DEMO SANDBOX'
                    );
                  }}
                  className={`flex flex-col text-left p-2 rounded-lg border cursor-pointer transition ${
                    plan === tier.name
                      ? 'bg-[#1B7F79]/15 border-[#1B7F79] text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <span className="font-mono text-[9.5px] font-bold">{tier.name}</span>
                  <span className="text-[9px] text-slate-400 mt-0.5">{tier.price}</span>
                </button>
              ))}
            </div>
            <div className="text-[9.5px] font-mono text-slate-400 pt-1">
              Simulated Monthly Quota:{' '}
              <span className="text-cyan-400 font-bold">{apiQuota.toLocaleString()}</span> tokens
            </div>
          </div>

          {/* Team Seats */}
          <div className="pt-2.5 border-t border-slate-800/80 space-y-2">
            <span className="text-[9px] font-mono uppercase text-slate-400 font-bold block">
              Demo Preview Seats ({teamSeats.length})
            </span>
            <div className="space-y-1.5">
              {teamSeats.map((seat) => (
                <div
                  key={seat.id}
                  className="flex items-center justify-between bg-slate-950/70 border border-slate-800/80 rounded-lg px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-slate-200 truncate">
                      {seat.name}
                    </div>
                    <span className="text-slate-400 text-[8.5px] block font-mono mt-0.5">
                      {seat.role} • Local Preview
                    </span>
                  </div>
                  {seat.role !== 'Owner' && (
                    <button
                      type="button"
                      onClick={() => {
                        setTeamSeats((prev) => prev.filter((s) => s.id !== seat.id));
                        onTriggerAlert(
                          'WAT-001',
                          'warning',
                          `DEMO SEAT REMOVED: Removed local preview seat for ${seat.name} (UI preview only).`,
                          'DEMO SANDBOX'
                        );
                      }}
                      className="text-slate-500 hover:text-red-400 p-1 cursor-pointer"
                      title="Remove preview seat"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!inviteEmail.trim()) return;
                const roles = ['Member', 'Analyst', 'Observer'];
                const nextSeat = {
                  id: Date.now(),
                  name: inviteEmail.trim(),
                  role: roles[Math.floor(Math.random() * roles.length)],
                  status: 'Preview',
                };
                setTeamSeats((prev) => [...prev, nextSeat]);
                onTriggerAlert(
                  'WAT-003',
                  'info',
                  `DEMO SEAT ADDED: Added local preview seat for ${inviteEmail.trim()} (no backend call or email sent).`,
                  'DEMO SANDBOX'
                );
                setInviteEmail('');
              }}
              className="flex gap-1.5"
            >
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="Add local preview email..."
                className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[10px] text-slate-200 focus:outline-none focus:border-[#1B7F79]"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded-lg bg-[#1B7F79] text-white text-[9.5px] font-mono font-bold flex items-center gap-1 cursor-pointer"
              >
                <UserPlus className="w-3 h-3" />
                Add Preview
              </button>
            </form>
          </div>

          {/* API Key & cURL */}
          <div className="pt-2.5 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-mono uppercase text-slate-400 font-bold">
                Sample Demo Token (Not Active)
              </span>
              <button
                type="button"
                onClick={() => {
                  const rand = Math.random().toString(36).slice(2, 10);
                  setApiKey(`gcdtp_demo_placeholder_${rand}`);
                }}
                className="px-1.5 py-0.5 rounded text-[8.5px] font-mono bg-slate-900 border border-slate-800 text-slate-300 hover:text-white transition cursor-pointer font-bold flex items-center gap-1"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                REGENERATE DEMO
              </button>
            </div>
            <div className="bg-slate-950 border border-slate-800 p-2 rounded-lg flex items-center justify-between font-mono gap-2">
              <span className="text-amber-300 font-bold text-[9px] truncate">{apiKey}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(apiKey);
                  setCopiedKey(true);
                  setTimeout(() => setCopiedKey(false), 2000);
                  onTriggerAlert(
                    'WAT-001',
                    'info',
                    'CLIPBOARD SYNC: Demo placeholder token copied to clipboard.',
                    'DEMO SANDBOX'
                  );
                }}
                className="px-1.5 py-1 bg-[#1B7F79]/15 border border-[#1B7F79]/40 text-[#1B7F79] hover:bg-[#1B7F79] hover:text-white uppercase text-[8.5px] rounded cursor-pointer flex items-center gap-1 font-bold shrink-0"
              >
                {copiedKey ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                {copiedKey ? 'Copied!' : 'Copy'}
              </button>
            </div>
            <div className="space-y-1">
              <span className="text-[8.5px] uppercase text-slate-400 font-bold block">
                Sample Endpoint Preview (Not Connected)
              </span>
              <div className="bg-slate-950 border border-slate-800 p-2 rounded-lg relative font-mono text-[8.5px] leading-relaxed text-slate-400 select-text">
                <p className="text-slate-300">curl -X GET &quot;https://example.invalid/v1/sadc/telemetry&quot;</p>
                <p className="truncate text-slate-400">-H &quot;Authorization: Bearer {apiKey}&quot;</p>
                <button
                  type="button"
                  onClick={() => {
                    const snippet = `curl -X GET "https://example.invalid/v1/sadc/telemetry" -H "Authorization: Bearer ${apiKey}"`;
                    navigator.clipboard.writeText(snippet);
                    setCopiedCurl(true);
                    setTimeout(() => setCopiedCurl(false), 2000);
                  }}
                  className="mt-1 px-1.5 py-0.5 bg-slate-900 border border-slate-800 rounded text-slate-300 hover:text-[#1B7F79] cursor-pointer"
                >
                  {copiedCurl ? 'Copied' : 'Copy Sample cURL'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
