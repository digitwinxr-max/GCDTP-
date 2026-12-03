import React, { useState } from 'react';
import {
  X,
  Database,
  Landmark,
  Activity,
  Globe,
  TrendingUp,
  Terminal,
  Camera,
  Brain,
  Sparkles,
  FileSpreadsheet,
  Map as MapIcon,
  Info,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CSV_DATASETS,
  DATA_APPLETS,
  GEOJSON_DATASETS,
  GUIDED_TOUR_STEPS,
} from '../data/gcdtpData';
import { GeoJsonFeaturePreview } from '../types/gcdtp';

const renderAppletIcon = (iconName: string, color: string) => {
  const cls = 'w-5 h-5 flex-shrink-0 transition-transform duration-150 group-hover:scale-110';
  switch (iconName) {
    case 'Landmark':
      return <Landmark className={cls} style={{ color }} />;
    case 'Activity':
      return <Activity className={cls} style={{ color }} />;
    case 'Globe':
      return <Globe className={cls} style={{ color }} />;
    case 'TrendingUp':
      return <TrendingUp className={cls} style={{ color }} />;
    case 'Database':
      return <Database className={cls} style={{ color }} />;
    case 'Terminal':
      return <Terminal className={cls} style={{ color }} />;
    case 'Camera':
      return <Camera className={cls} style={{ color }} />;
    case 'Brain':
      return <Brain className={cls} style={{ color }} />;
    default:
      return <Sparkles className={cls} style={{ color }} />;
  }
};

interface DataAppletsHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeEnvs: string[];
  onToggleEnv: (id: string, layers: string[], name: string) => void;
  onResetEnvs: () => void;
  onSelectCsvRow: (row: Record<string, string>) => void;
  onSelectGeoFeature: (feat: GeoJsonFeaturePreview) => void;
}

export const DataAppletsHubModal: React.FC<DataAppletsHubModalProps> = ({
  isOpen,
  onClose,
  activeEnvs,
  onToggleEnv,
  onResetEnvs,
  onSelectCsvRow,
  onSelectGeoFeature,
}) => {
  const [tab, setTab] = useState<'environments' | 'csv' | 'geojson'>('environments');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCsvId, setSelectedCsvId] = useState(CSV_DATASETS[0].id);

  const filteredApplets = DATA_APPLETS.filter((a) => {
    const matchesCat = categoryFilter === 'All' || a.categories.includes(categoryFilter);
    const matchesSearch =
      !searchTerm.trim() ||
      a.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      a.description.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesCat && matchesSearch;
  });

  const activeCsv = CSV_DATASETS.find((c) => c.id === selectedCsvId) ?? CSV_DATASETS[0];

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#020617]/80 backdrop-blur-xs z-50 cursor-pointer"
          />
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 180 }}
            className="fixed top-0 right-0 h-full w-full md:w-[85vw] lg:w-[75vw] xl:w-[70vw] max-w-6xl bg-[#040e1a]/98 border-l border-[#0B2545]/80 backdrop-blur-2xl shadow-[0_0_50px_rgba(0,0,0,0.95)] z-50 flex flex-col p-6 overflow-hidden text-slate-100 font-sans"
          >
            <div className="flex items-center justify-between border-b border-[#0B2545] pb-4 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-[#1B7F79]/10 border border-[#1B7F79]/30">
                  <Database className="w-5 h-5 text-[#1B7F79]" />
                </div>
                <div>
                  <h2 className="text-xs font-extrabold tracking-wider text-white uppercase">
                    DATA APPLETS HUB
                  </h2>
                  <p className="text-slate-400 text-[8.5px] font-mono mt-1 tracking-widest">
                    SAMPLE ANALYTICAL PRESETS, CSV TABLES &amp; GEOJSON PREVIEWS
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onResetEnvs}
                  className="px-2.5 py-1 bg-slate-900 border border-slate-800 text-[8.5px] font-mono hover:text-white rounded uppercase font-bold cursor-pointer"
                >
                  RESET
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-slate-950 p-1 border border-slate-800 rounded-xl mb-4">
              {(
                [
                  { id: 'environments', label: 'Analytical Environments (8)' },
                  { id: 'csv', label: 'CSV Asset Tables' },
                  { id: 'geojson', label: 'GeoJSON Databases' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`flex-1 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase cursor-pointer transition ${
                    tab === t.id
                      ? 'bg-[#1B7F79] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tab === 'environments' && (
              <div className="flex-1 flex flex-col min-h-0 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {['All', 'Governance', 'Infrastructure', 'Climate', 'Trade', 'Simulation'].map(
                      (cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setCategoryFilter(cat)}
                          className={`px-2.5 py-1 rounded-md text-[10px] font-mono cursor-pointer border ${
                            categoryFilter === cat
                              ? 'bg-[#1B7F79]/20 border-[#1B7F79] text-teal-300 font-bold'
                              : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          {cat}
                        </button>
                      )
                    )}
                  </div>
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search plugins..."
                    className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-[#1B7F79]"
                  />
                </div>

                <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-3 pr-1">
                  {filteredApplets.map((applet) => {
                    const active = activeEnvs.includes(applet.id);
                    return (
                      <div
                        key={applet.id}
                        onClick={() => onToggleEnv(applet.id, applet.layers, applet.name)}
                        className={`p-4 rounded-xl border transition cursor-pointer group ${
                          active
                            ? 'bg-[#1B7F79]/10 border-[#1B7F79]'
                            : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            {renderAppletIcon(applet.iconName, applet.color)}
                            <div>
                              <h3 className="text-xs font-bold text-white">{applet.name}</h3>
                              <span className="text-[9px] font-mono text-slate-400">
                                {applet.category}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[8.5px] font-bold uppercase ${
                              active
                                ? 'bg-[#1B7F79] text-white'
                                : 'bg-slate-950 text-slate-400 border border-slate-800'
                            }`}
                          >
                            {active ? 'ACTIVE' : 'LAUNCH'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300 mt-2.5 leading-relaxed">
                          {applet.description}
                        </p>
                        <div className="flex flex-wrap gap-1.5 mt-3">
                          {applet.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 font-mono text-[8.5px] text-slate-400"
                            >
                              {cap}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === 'csv' && (
              <div className="flex-1 flex flex-col min-h-0 space-y-3">
                <div className="flex gap-2">
                  {CSV_DATASETS.map((csv) => (
                    <button
                      key={csv.id}
                      type="button"
                      onClick={() => setSelectedCsvId(csv.id)}
                      className={`px-3 py-1.5 rounded-lg font-mono text-[10px] border flex items-center gap-1.5 cursor-pointer ${
                        selectedCsvId === csv.id
                          ? 'bg-[#1B7F79]/20 border-[#1B7F79] text-teal-300 font-bold'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>{csv.filename}</span>
                    </button>
                  ))}
                </div>
                <div className="flex-1 overflow-auto border border-slate-800 rounded-xl bg-slate-950/60">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-900 border-b border-slate-800 font-mono text-[10px] text-slate-300">
                      <tr>
                        {activeCsv.columns.map((col) => (
                          <th key={col} className="py-2.5 px-3">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-[11px]">
                      {activeCsv.rows.map((row, idx) => (
                        <tr
                          key={idx}
                          onClick={() => {
                            onSelectCsvRow(row);
                            onClose();
                          }}
                          className="hover:bg-[#1B7F79]/15 cursor-pointer transition"
                        >
                          {activeCsv.columns.map((col) => (
                            <td key={col} className="py-2 px-3 text-slate-300 font-mono">
                              {row[col]}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'geojson' && (
              <div className="flex-1 overflow-y-auto space-y-3 pr-1">
                {GEOJSON_DATASETS.map((geo) => (
                  <div
                    key={geo.id}
                    className="p-4 rounded-xl border border-slate-800 bg-slate-900/60 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <MapIcon className="w-4 h-4 text-emerald-400" />
                        <span className="text-xs font-bold text-white">{geo.name}</span>
                      </div>
                      <span className="font-mono text-[9px] text-slate-400">{geo.filename}</span>
                    </div>
                    <p className="text-[11px] text-slate-300">{geo.description}</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                      {geo.features.map((feat) => (
                        <button
                          key={feat.id}
                          type="button"
                          onClick={() => {
                            onSelectGeoFeature(feat);
                            onClose();
                          }}
                          className="text-left p-3 rounded-lg bg-slate-950/70 border border-slate-800 hover:border-[#1B7F79] cursor-pointer transition"
                        >
                          <div className="text-[11px] font-bold text-teal-300">{feat.name}</div>
                          <div className="font-mono text-[9px] text-slate-400 mt-0.5">
                            {feat.coordinates}
                          </div>
                          <div className="mt-2 space-y-0.5 text-[9.5px] font-mono text-slate-400">
                            {Object.entries(feat.properties).map(([k, v]) => (
                              <div key={k} className="flex justify-between gap-2">
                                <span className="text-slate-500">{k}:</span>
                                <span className="text-slate-300 text-right">{v}</span>
                              </div>
                            ))}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

interface PlatformOverviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartTour: () => void;
  onHoverTarget: (targetId: string | null) => void;
  onLaunchApplets: () => void;
  onLaunchWalkthrough: () => void;
}

export const PlatformOverviewModal: React.FC<PlatformOverviewModalProps> = ({
  isOpen,
  onClose,
  onStartTour,
  onHoverTarget,
  onLaunchApplets,
  onLaunchWalkthrough,
}) => {
  const [section, setSection] = useState(1);
  const [selectedArchNode, setSelectedArchNode] = useState('reality');

  const archBlocks = [
    {
      id: 'reality',
      name: 'Reality Sources',
      desc: 'Live Open-Meteo point weather & Planetary Computer Sentinel-2 L2A (Gaborone ADM2), paired with sample/unconnected conceptual overlays.',
    },
    {
      id: 'engine',
      name: 'Intelligence Engine',
      desc: 'Organizes geospatial overlays and asset coordinates across the 3D ellipsoid globe.',
    },
    {
      id: 'models',
      name: 'Information Models',
      desc: 'Presents sample digital twin records (Gaborone reservoir, Morupule corridor, transit links).',
    },
    {
      id: 'simulation',
      name: 'Simulation Engine',
      desc: 'Demonstrates scenario stress timelines (2020–2026) across drought, flood, and grid loads.',
    },
    {
      id: 'decision',
      name: 'Decision Intelligence',
      desc: 'Routes active layers and twin context to the server-side GeoAI advisory endpoint (with static fallback).',
    },
    {
      id: 'actions',
      name: 'Operational Actions',
      desc: 'Generates advisory briefings, demo scenario alerts, and adaptation planning previews.',
    },
  ];

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#020617]/80 backdrop-blur-xs z-50 cursor-pointer"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            className="fixed inset-6 md:inset-12 z-50 mx-auto max-w-4xl bg-[#040e1a] border border-[#0B2545] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-100"
          >
            <div className="flex items-center justify-between border-b border-[#0B2545] px-6 py-4">
              <div className="flex items-center gap-2.5">
                <Info className="w-5 h-5 text-[#D9A441]" />
                <div>
                  <h2 className="text-sm font-display font-bold uppercase tracking-wider">
                    DigiTwin XR — GCDTP Platform Overview
                  </h2>
                  <p className="text-[9px] font-mono text-slate-400">
                    Botswana &amp; SADC GeoClimate Digital Twin Architecture
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartTour();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#D9A441] text-slate-950 font-mono text-[10px] font-extrabold uppercase cursor-pointer"
                >
                  Start Guided Tour
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex gap-1 px-6 pt-3 border-b border-[#0B2545] bg-slate-950/40">
              {[
                { id: 1, label: '01. Architecture Stack' },
                { id: 2, label: '02. Navigation Controls' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSection(t.id)}
                  className={`px-4 py-2 font-mono text-[10px] font-bold uppercase border-b-2 cursor-pointer transition ${
                    section === t.id
                      ? 'border-[#1B7F79] text-[#1B7F79]'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {section === 1 ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {archBlocks.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setSelectedArchNode(b.id)}
                        className={`text-left p-4 rounded-xl border transition cursor-pointer ${
                          selectedArchNode === b.id
                            ? 'bg-[#1B7F79]/10 border-[#1B7F79]'
                            : 'bg-slate-900/50 border-slate-800 hover:border-[#1B7F79]/45'
                        }`}
                      >
                        <h4 className="text-[11px] font-black text-white uppercase mb-1.5">
                          {b.name}
                        </h4>
                        <p className="text-[10px] text-slate-400 leading-relaxed">{b.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {[
                    {
                      id: 'applets-btn',
                      title: 'DATA APPLETS HUB',
                      desc: 'Launches the applet catalog overlay exposing CSV spreadsheets and GeoJSON databases.',
                    },
                    {
                      id: 'walkthrough-btn',
                      title: 'DEMO WALKTHROUGH LINK',
                      desc: 'Activates the modular presentation controller and 7-stage story slides.',
                    },
                    {
                      id: 'opscenter-btn',
                      title: 'OPERATIONS CENTER DOCK',
                      desc: 'Collapsible diagnostic toolbar with satellite scan triggers and anomaly diagnostics.',
                    },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => onHoverTarget(item.id)}
                      onMouseLeave={() => onHoverTarget(null)}
                      onClick={() => {
                        if (item.id === 'applets-btn') onLaunchApplets();
                        if (item.id === 'walkthrough-btn') onLaunchWalkthrough();
                        onHoverTarget(null);
                      }}
                      className="w-full text-left p-4 rounded-xl border border-slate-800 bg-slate-900/50 hover:border-[#D9A441] transition cursor-pointer"
                    >
                      <h4 className="text-xs font-bold text-[#D9A441]">{item.title}</h4>
                      <p className="text-[11px] text-slate-300 mt-1">{item.desc}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

interface GuidedTourOverlayProps {
  stepIndex: number | null;
  onStepChange: (next: number | null) => void;
}

export const GuidedTourOverlay: React.FC<GuidedTourOverlayProps> = ({
  stepIndex,
  onStepChange,
}) => {
  if (stepIndex === null) return null;
  const step = GUIDED_TOUR_STEPS[stepIndex];
  if (!step) return null;

  return (
    <div className="fixed bottom-12 left-1/2 -translate-x-1/2 z-[60] w-[92%] max-w-md bg-slate-950 border border-[#D9A441]/60 rounded-xl p-4 shadow-2xl space-y-3">
      <div className="flex items-center justify-between border-b border-[#D9A441]/20 pb-2">
        <div className="flex items-center gap-1.5 font-mono text-[9px] text-[#D9A441] font-extrabold uppercase tracking-widest">
          <span className="flex h-2 w-2 rounded-full bg-[#D9A441] animate-ping" />
          <span>
            Tour • Step {stepIndex + 1} of {GUIDED_TOUR_STEPS.length}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onStepChange(null)}
          className="text-slate-400 hover:text-white font-mono text-[8.5px] border border-slate-800 px-2 py-0.5 rounded cursor-pointer font-bold"
        >
          ABORT
        </button>
      </div>
      <div>
        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">{step.title}</h4>
        <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">{step.text}</p>
      </div>
      <div className="flex items-center justify-between pt-2 border-t border-slate-800">
        <span className="text-[8.5px] font-mono text-slate-400">
          Target: <span className="text-[#D9A441]">#{step.targetId}</span>
        </span>
        <div className="flex gap-1.5">
          {stepIndex > 0 && (
            <button
              type="button"
              onClick={() => onStepChange(stepIndex - 1)}
              className="px-2.5 py-1 text-[8.5px] font-mono font-bold uppercase border border-slate-800 bg-slate-900 text-slate-300 rounded cursor-pointer"
            >
              Back
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              stepIndex < GUIDED_TOUR_STEPS.length - 1
                ? onStepChange(stepIndex + 1)
                : onStepChange(null)
            }
            className="px-3 py-1 text-[8.5px] font-mono font-bold uppercase bg-[#D9A441] text-slate-950 rounded cursor-pointer font-extrabold"
          >
            {stepIndex === GUIDED_TOUR_STEPS.length - 1 ? 'Complete' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
};
