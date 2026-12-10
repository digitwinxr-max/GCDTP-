import React, { useState } from 'react';
import { Compass, Info, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { GUIDED_TOUR_STEPS } from '../data/gcdtpData';

interface GuidedTourModalProps {
  isOpen: boolean;
  onClose: () => void;
  tourStep: number | null;
  onTourStepChange: (step: number | null) => void;
}

export const GuidedTourModal: React.FC<GuidedTourModalProps> = ({
  isOpen,
  onClose,
  tourStep,
  onTourStepChange,
}) => {
  const [section, setSection] = useState<'tour' | 'architecture'>('tour');

  const archBlocks = [
    {
      id: 'reality',
      name: 'Reality sources',
      desc: 'Open-Meteo weather feeds, Planetary Computer Sentinel-2 L2A, Digital Earth Africa WOfS, CHIRPS v3 rainfall, and bounded OpenStreetMap context.',
    },
    {
      id: 'globe',
      name: '3D spatial engine',
      desc: 'CesiumJS WGS84 ellipsoid globe clipped to verified AOI polygons across Botswana and SADC.',
    },
    {
      id: 'simulation',
      name: 'Simulation & risk',
      desc: 'Scenario stress testing and multi-hazard asset evaluation across water, power, mining, and corridors.',
    },
    {
      id: 'advisor',
      name: 'Decision advisor',
      desc: 'Server-side GeoAI advisory panel grounded on live database telemetry for selected assets, polygons, or the portfolio.',
    },
  ];

  const activeTourStep =
    tourStep !== null ? GUIDED_TOUR_STEPS[tourStep] ?? null : null;

  return (
    <>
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
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              className="fixed inset-4 md:inset-auto md:top-1/2 md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:w-full md:max-w-2xl md:max-h-[85vh] z-50 bg-[#040e1a] border border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100"
            >
              <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4 bg-slate-950/60">
                <div className="flex items-center gap-2.5">
                  <Info className="w-5 h-5 text-[#D9A441]" />
                  <div>
                    <h2 className="text-sm font-display font-bold text-white">
                      DigiTwin XR — GCDTP Guide &amp; Overview
                    </h2>
                    <p className="text-xs text-slate-300">
                      Botswana &amp; SADC GeoClimate Digital Twin Platform
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close help modal"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex gap-2 px-5 pt-3 border-b border-slate-800 bg-slate-950/40">
                <button
                  type="button"
                  onClick={() => setSection('tour')}
                  className={`px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition ${
                    section === 'tour'
                      ? 'border-[#1B7F79] text-teal-300'
                      : 'border-transparent text-slate-300 hover:text-white'
                  }`}
                >
                  Guided tour
                </button>
                <button
                  type="button"
                  onClick={() => setSection('architecture')}
                  className={`px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition ${
                    section === 'architecture'
                      ? 'border-[#1B7F79] text-teal-300'
                      : 'border-transparent text-slate-300 hover:text-white'
                  }`}
                >
                  Platform overview
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
                {section === 'tour' ? (
                  <div className="space-y-4">
                    <p className="text-xs text-slate-200 leading-relaxed">
                      Take a quick interactive walkthrough of the Command Centre, unified layer legend,
                      notification alerts, and AI Advisor.
                    </p>
                    <div className="space-y-2.5">
                      {GUIDED_TOUR_STEPS.map((step, i) => (
                        <div
                          key={step.targetId}
                          className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1"
                        >
                          <div className="text-xs font-semibold text-white">
                            <span className="font-mono text-[#D9A441] mr-1.5">0{i + 1}.</span>
                            {step.title}
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">{step.text}</p>
                        </div>
                      ))}
                    </div>
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onTourStepChange(0);
                        }}
                        className="px-4 py-2 rounded-lg bg-[#D9A441] text-slate-950 text-xs font-semibold cursor-pointer flex items-center gap-1.5"
                      >
                        <Compass className="w-4 h-4" />
                        <span>Start interactive tour</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {archBlocks.map((b) => (
                      <div
                        key={b.id}
                        className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1.5"
                      >
                        <h3 className="text-xs font-semibold text-white">{b.name}</h3>
                        <p className="text-xs text-slate-300 leading-relaxed">{b.desc}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {activeTourStep && tourStep !== null && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] w-[92%] max-w-md bg-slate-950 border border-[#D9A441]/60 rounded-xl p-4 shadow-2xl space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <span className="text-xs font-medium text-[#D9A441]">
              Guided tour · Step{' '}
              <span className="font-mono tabular-nums">
                {tourStep + 1}/{GUIDED_TOUR_STEPS.length}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onTourStepChange(null)}
              className="text-slate-300 hover:text-white text-xs border border-slate-800 px-2.5 py-1 rounded-lg cursor-pointer"
            >
              Close
            </button>
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-100">{activeTourStep.title}</h4>
            <p className="text-xs text-slate-300 mt-1 leading-relaxed">{activeTourStep.text}</p>
          </div>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
            {tourStep > 0 && (
              <button
                type="button"
                onClick={() => onTourStepChange(tourStep - 1)}
                className="px-3 py-1.5 text-xs font-medium border border-slate-800 bg-slate-900 text-slate-200 rounded-lg cursor-pointer"
              >
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                tourStep < GUIDED_TOUR_STEPS.length - 1
                  ? onTourStepChange(tourStep + 1)
                  : onTourStepChange(null)
              }
              className="px-3.5 py-1.5 text-xs font-semibold bg-[#D9A441] text-slate-950 rounded-lg cursor-pointer"
            >
              {tourStep === GUIDED_TOUR_STEPS.length - 1 ? 'Done' : 'Next'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
