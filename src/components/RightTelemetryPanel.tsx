import React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { AlertTriangle, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import { AssetRecord } from '../types/gcdtp';
import { getAssetReasoning } from '../data/gcdtpData';

interface RightTelemetryPanelProps {
  selectedAsset: AssetRecord | null;
  activeLayers: string[];
  currentStepId: string;
  onClearAsset: () => void;
  currentYear?: number;
  onActiveControlTabChange?: (tab: 'map' | 'simulation' | 'analytics') => void;
  onSelectAssetById?: (assetId: string) => void;
  onSetLayerGroup?: (layerIds: string[]) => void;
}

const EO_HISTORICAL_DATA = [
  { year: '2020', climateRisk: 48, assetHealth: 88, ndvi: 0.44, waterSecurity: 84, carbonPotential: 12, economicLights: 64 },
  { year: '2021', climateRisk: 52, assetHealth: 86, ndvi: 0.42, waterSecurity: 80, carbonPotential: 15, economicLights: 68 },
  { year: '2022', climateRisk: 58, assetHealth: 83, ndvi: 0.39, waterSecurity: 75, carbonPotential: 19, economicLights: 72 },
  { year: '2023', climateRisk: 64, assetHealth: 80, ndvi: 0.35, waterSecurity: 70, carbonPotential: 24, economicLights: 76 },
  { year: '2024', climateRisk: 72, assetHealth: 76, ndvi: 0.31, waterSecurity: 64, carbonPotential: 31, economicLights: 81 },
  { year: '2025', climateRisk: 69, assetHealth: 79, ndvi: 0.34, waterSecurity: 68, carbonPotential: 38, economicLights: 86 },
  { year: '2026', climateRisk: 65, assetHealth: 82, ndvi: 0.37, waterSecurity: 72, carbonPotential: 46, economicLights: 92 },
];

const ACTIVE_THREATS = [
  {
    id: 'alert-1',
    assetId: 'WAT-002',
    severity: 'HIGH',
    severityColor: 'bg-red-500/10 text-red-400 border-red-500/20',
    time: 'Scenario A',
    category: 'Flood Risk',
    description:
      'Sample hydrology scenario at Gaborone Basin illustrating localized storm runoff accumulation.',
    layers: ['infra-registry', 'flood-risk', 'investment-pipeline'],
  },
  {
    id: 'alert-2',
    assetId: 'WAT-001',
    severity: 'HIGH',
    severityColor: 'bg-amber-500/10 text-[#D9A441] border-[#D9A441]/20',
    time: 'Scenario B',
    category: 'Drought Risk',
    description:
      'Sample thermal & drought stress scenario illustrating elevated evaporation across South-East corridors.',
    layers: ['infra-registry', 'drought-risk', 'eo-drought'],
  },
  {
    id: 'alert-3',
    assetId: 'LOG-001',
    severity: 'MEDIUM',
    severityColor: 'bg-[#1B7F79]/10 text-[#1B7F79] border-[#1B7F79]/20',
    time: 'Scenario C',
    category: 'Structure Stress',
    description:
      'Sample structural strain scenario on the eastern transit segment for demonstration inspection.',
    layers: ['infra-registry', 'structural-infra', 'logistics-transit'],
  },
];

export const RightTelemetryPanel: React.FC<RightTelemetryPanelProps> = ({
  selectedAsset,
  activeLayers,
  onClearAsset,
  currentYear = 2026,
  onActiveControlTabChange,
  onSelectAssetById,
  onSetLayerGroup,
}) => {
  const reasoning = selectedAsset ? getAssetReasoning(selectedAsset) : null;

  const isNdvi = activeLayers.some((l) => l.includes('ndvi'));
  const isWater = activeLayers.some((l) => l.includes('flood') || l.includes('ndwi'));
  const isCarbon = activeLayers.some((l) => l.includes('carbon'));
  const isLights = activeLayers.some((l) => l.includes('nightlights') || l.includes('viirs'));

  return (
    <div className="flex flex-col w-full h-full bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl">
      <div className="p-4 border-b border-slate-800 bg-slate-950/20 flex items-center justify-between">
        <div>
          <h2 className="font-display font-medium text-slate-200 text-xs uppercase tracking-widest flex items-center gap-2 leading-none">
            <Sparkles className="w-4 h-4 text-[#D9A441]" />
            <span>TELEMETRY &amp; INSIGHTS</span>
          </h2>
          <p className="text-slate-400 font-mono text-4xs mt-1">
            SADC Digital Twin Analytics
          </p>
        </div>
        <span className="font-mono text-[9px] text-teal-400 bg-teal-500/10 border border-teal-500/20 px-1.5 py-0.5 rounded">
          {currentYear}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {selectedAsset && reasoning ? (
          <div className="bg-slate-950/80 border border-blue-500/30 p-4 rounded-xl shadow-lg space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-mono text-4xs">
                <span className="text-blue-400 px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 font-bold uppercase tracking-widest">
                  SCENARIO INSIGHT ENGINE
                </span>
                <span className="text-slate-700">|</span>
                <span className="text-slate-400 font-bold">{selectedAsset.asset_id}</span>
              </div>
              <button
                type="button"
                onClick={onClearAsset}
                className="text-slate-400 hover:text-white font-mono text-4xs hover:bg-slate-800 border border-slate-800 px-2 py-0.5 rounded transition cursor-pointer"
              >
                DISMISS
              </button>
            </div>

            <div>
              <h3 className="font-display font-semibold text-slate-100 text-base leading-tight">
                {selectedAsset.name}
              </h3>
              <p className="text-slate-400 text-xs font-mono font-medium mt-1 flex items-center gap-1.5">
                <span className="px-1 bg-slate-900 border border-slate-800 text-slate-400 rounded text-4xs uppercase">
                  {selectedAsset.category}
                </span>
                <span>{selectedAsset.location}</span>
              </p>
            </div>

            <div className="grid grid-cols-4 gap-2 border-y border-slate-800/80 py-3 font-mono text-center">
              <div>
                <div className="text-[9px] text-slate-500 uppercase">Health</div>
                <div className="text-xs font-extrabold text-emerald-400 mt-1">
                  {selectedAsset.health}%
                </div>
              </div>
              <div className="border-l border-slate-800">
                <div className="text-[9px] text-slate-500 uppercase">Exposure</div>
                <div
                  className={`text-xs font-extrabold mt-1 ${
                    reasoning.exposureText === 'High'
                      ? 'text-red-400'
                      : reasoning.exposureText === 'Medium'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {reasoning.exposureText}
                </div>
              </div>
              <div className="border-l border-slate-800">
                <div className="text-[9px] text-slate-500 uppercase">Fail Prob</div>
                <div className="text-xs font-extrabold text-red-400 mt-1">
                  {selectedAsset.failure_probability}%
                </div>
              </div>
              <div className="border-l border-slate-800">
                <div className="text-[9px] text-slate-500 uppercase">CAPEX</div>
                <div className="text-xs font-extrabold text-slate-100 mt-1">
                  ${selectedAsset.investment_capex}M
                </div>
              </div>
            </div>

            <div className="space-y-2 text-xs font-mono">
              <div className="flex items-center justify-between text-slate-400">
                <span>ESG Compliance Index:</span>
                <span className="text-cyan-400 font-bold">{selectedAsset.esg_score} / 100</span>
              </div>
              <div className="w-full bg-slate-900 h-1 rounded-full overflow-hidden">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${selectedAsset.esg_score}%` }}
                  className="bg-cyan-500 h-full"
                />
              </div>

              <div className="flex items-center justify-between text-slate-400">
                <span>Investment Readiness (IRR):</span>
                <span className="text-blue-400 font-bold">
                  {selectedAsset.funding_readiness} / 100
                </span>
              </div>
              <div className="w-full bg-slate-900 h-1 rounded-full overflow-hidden">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${selectedAsset.funding_readiness}%` }}
                  className="bg-blue-500 h-full"
                />
              </div>
            </div>

            <div className="bg-slate-900/80 border border-slate-800 p-3.5 rounded-xl space-y-3 text-xs font-mono">
              <div className="flex items-center gap-1.5 text-blue-400 font-bold text-3xs uppercase tracking-widest border-b border-slate-800 pb-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-[#D9A441]" />
                <span>SCENARIO HAZARD MODEL (DEMO)</span>
              </div>
              <div className="space-y-3 text-2xs leading-relaxed">
                <div>
                  <span className="text-amber-400 block uppercase tracking-wider text-[9px] font-bold">
                    Reason:
                  </span>
                  <p className="text-slate-300 mt-1 pl-2 border-l border-amber-500/30">
                    Demo scenario model combining sample asset metrics and regional climate exposure at{' '}
                    <strong className="text-slate-100">{selectedAsset.name}</strong>, projecting a{' '}
                    <strong className="text-red-400">{selectedAsset.failure_probability}%</strong>{' '}
                    baseline risk trajectory if unmitigated.
                  </p>
                </div>
                <div>
                  <span className="text-cyan-400 block uppercase tracking-wider text-[9px] font-bold">
                    Recommendation:
                  </span>
                  <p className="text-slate-300 mt-1 pl-2 border-l border-cyan-500/30">
                    {reasoning.recommendation}
                  </p>
                </div>
                <div>
                  <span className="text-emerald-400 block uppercase tracking-wider text-[9px] font-bold">
                    Expected Impact:
                  </span>
                  <p className="text-emerald-300 mt-1 pl-2 border-l border-emerald-500/30">
                    Unlocks <strong className="text-slate-100">{reasoning.fundingOpportunity}</strong>{' '}
                    with {reasoning.carbonOpportunity}.
                  </p>
                </div>
                <div>
                  <span className="text-purple-400 block uppercase tracking-wider text-[9px] font-bold">
                    Model Index:
                  </span>
                  <div className="flex items-center gap-2 mt-1 pl-2 border-l border-purple-500/30">
                    <span className="text-purple-300 font-extrabold text-[12px]">
                      {91.5 + (selectedAsset.health % 8) / 2}%
                    </span>
                    <span className="text-slate-400 text-[9.5px]">(Demo Scenario Estimate)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Active Threat Monitor */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between font-sans">
                <span className="text-[10px] font-bold text-slate-400 tracking-wider flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#D9A441]" />
                  DEMO THREAT SCENARIOS ({currentYear})
                </span>
                <span className="text-4xs font-mono text-[#D9A441] bg-[#D9A441]/10 border border-[#D9A441]/20 px-1.5 py-0.5 rounded uppercase">
                  3 Demo Scenarios
                </span>
              </div>

              {ACTIVE_THREATS.map((threat) => (
                <div
                  key={threat.id}
                  onClick={() => {
                    onSelectAssetById?.(threat.assetId);
                    onSetLayerGroup?.(threat.layers);
                  }}
                  className="p-3 bg-[#0B2545]/20 border border-slate-800 rounded-xl space-y-2 hover:border-[#1B7F79]/80 transition cursor-pointer group"
                >
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[8.5px] font-mono font-extrabold px-1.5 py-0.5 rounded border uppercase ${threat.severityColor}`}
                      >
                        {threat.severity}
                      </span>
                      <span>|</span>
                      <span className="font-semibold text-slate-200">{threat.category}</span>
                    </div>
                    <span className="text-[9px] text-slate-500">{threat.time}</span>
                  </div>
                  <p className="text-[10px] text-slate-300 leading-relaxed">
                    {threat.description}
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[7.5px] font-mono text-slate-500 font-bold uppercase tracking-widest group-hover:text-[#1B7F79] transition">
                      🎯 FOCUS LOCATION IN 3D →
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectAssetById?.(threat.assetId);
                        onActiveControlTabChange?.('simulation');
                      }}
                      className="px-2.5 py-1 bg-slate-950 border border-[#1B7F79]/40 hover:border-[#1B7F79] hover:text-white rounded-lg text-4xs font-mono font-extrabold text-[#1B7F79] cursor-pointer transition uppercase"
                    >
                      ACT →
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* EO Historical Recharts AreaChart */}
            <div className="bg-slate-950/60 border border-slate-800 p-3.5 rounded-xl space-y-2">
              <div className="flex items-center justify-between font-mono">
                <div>
                  <h3 className="font-display font-semibold text-slate-100 text-xs uppercase leading-none">
                    {isNdvi
                      ? 'NDVI Vegetation Trend'
                      : isWater
                      ? 'Bulk Reservoir Depletion'
                      : isCarbon
                      ? 'Carbon Sequestration Pipeline'
                      : isLights
                      ? 'Economic Light Growth Index'
                      : 'Multihazard Risk Aggregates'}
                  </h3>
                  <p className="text-slate-500 text-[9px] mt-1 leading-none">
                    {isNdvi
                      ? 'Sample static NDVI scenario (2020–2026; not from PC imagery)'
                      : isWater
                      ? 'Sample reservoir volume scenario (static 2020–2026)'
                      : isCarbon
                      ? 'Sample offsets CAPEX scenario ($M, static 2020–2026)'
                      : isLights
                      ? 'Sample nightlight scenario index (static 2020–2026)'
                      : 'Sample aggregate exposure vs. wellness (static 2020–2026)'}
                  </p>
                </div>
                <span className="text-[9px] bg-amber-500/10 text-amber-300 px-1.5 py-0.5 rounded border border-amber-500/25 uppercase font-bold tracking-wider">
                  DEMO TREND
                </span>
              </div>

              <div className="w-full h-32 select-none">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={EO_HISTORICAL_DATA}
                    margin={{ top: 5, right: 5, left: -25, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="gradientRisk" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#ef4444" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gradientHealth" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gradientWater" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gradientLights" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#eab308" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#eab308" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.05)" />
                    <XAxis dataKey="year" stroke="rgba(148, 163, 184, 0.3)" fontSize={8} />
                    <YAxis stroke="rgba(148, 163, 184, 0.3)" fontSize={8} />
                    <Tooltip
                      contentStyle={{
                        background: '#080d19',
                        border: '1px solid rgba(148,163,184,0.15)',
                        borderRadius: '8px',
                        fontSize: '9px',
                        color: '#f1f5f9',
                      }}
                    />
                    {isNdvi ? (
                      <Area
                        type="monotone"
                        dataKey="ndvi"
                        stroke="#10b981"
                        fillOpacity={1}
                        fill="url(#gradientHealth)"
                        name="Vegetation NDVI"
                        strokeWidth={1.5}
                      />
                    ) : isWater ? (
                      <Area
                        type="monotone"
                        dataKey="waterSecurity"
                        stroke="#3b82f6"
                        fillOpacity={1}
                        fill="url(#gradientWater)"
                        name="Dam Security %"
                        strokeWidth={1.5}
                      />
                    ) : isCarbon ? (
                      <Area
                        type="monotone"
                        dataKey="carbonPotential"
                        stroke="#c084fc"
                        fillOpacity={0.25}
                        fill="#c084fc"
                        name="Carbon Credits ($M)"
                        strokeWidth={1.5}
                      />
                    ) : isLights ? (
                      <Area
                        type="monotone"
                        dataKey="economicLights"
                        stroke="#eab308"
                        fillOpacity={1}
                        fill="url(#gradientLights)"
                        name="VIIRS Night Light"
                        strokeWidth={1.5}
                      />
                    ) : (
                      <>
                        <Area
                          type="monotone"
                          dataKey="climateRisk"
                          stroke="#ef4444"
                          fillOpacity={1}
                          fill="url(#gradientRisk)"
                          name="Multi-Hazard Index"
                          strokeWidth={1.5}
                        />
                        <Area
                          type="monotone"
                          dataKey="assetHealth"
                          stroke="#10b981"
                          fillOpacity={1}
                          fill="url(#gradientHealth)"
                          name="Asset Wellness Index"
                          strokeWidth={1.5}
                        />
                      </>
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <p className="text-[8px] font-mono text-slate-500 leading-snug pt-1 border-t border-slate-800/60">
                Illustrative 2020–2026 static demonstration dataset; not calculated from live Planetary Computer Sentinel-2 L2A scenes.
              </p>
            </div>

            {/* SADC Sector Readiness Index */}
            <div className="bg-slate-950/60 border border-slate-800 p-3.5 rounded-xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-semibold text-slate-100 text-xs uppercase leading-none font-mono">
                  SADC Sector Readiness Index ({currentYear})
                </h3>
                <span className="text-[8px] font-mono uppercase text-amber-300 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded">
                  Demo
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-2xs font-mono">
                <div className="bg-slate-900/40 p-2 border border-slate-800/80 rounded-lg flex items-center justify-between">
                  <span className="text-slate-400">Water Security:</span>
                  <span
                    className={`font-extrabold uppercase text-[9px] ${
                      currentYear > 2024 ? 'text-red-400' : 'text-amber-400'
                    }`}
                  >
                    {currentYear > 2024 ? 'Severe' : 'Stressed'}
                  </span>
                </div>
                <div className="bg-slate-900/40 p-2 border border-slate-800/80 rounded-lg flex items-center justify-between">
                  <span className="text-slate-400">De-Carbonization:</span>
                  <span className="text-emerald-400 font-extrabold uppercase text-[9px]">
                    {currentYear > 2023 ? 'Exemplary' : 'Active'}
                  </span>
                </div>
                <div className="bg-slate-900/40 p-2 border border-slate-800/80 rounded-lg flex items-center justify-between">
                  <span className="text-slate-400">Satellite Albedo:</span>
                  <span className="text-amber-400 font-extrabold uppercase text-[9px]">Moderate</span>
                </div>
                <div className="bg-slate-900/40 p-2 border border-slate-800/80 rounded-lg flex items-center justify-between">
                  <span className="text-slate-400">AI Risk Scanning:</span>
                  <span className="text-teal-400 font-extrabold uppercase text-[9px]">Optimized</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {!selectedAsset && (
        <div
          id="dashboard-reference-note"
          className="px-4 py-2.5 bg-slate-950 text-4xs font-mono text-slate-500 text-center border-t border-slate-800 select-none uppercase font-bold"
        >
          * SELECT AN ACTIVE ASSET ON THE 3D GLOBE TO REVIEW DEMO TELEMETRY.
        </div>
      )}
    </div>
  );
};
