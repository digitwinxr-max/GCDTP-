import React, { useEffect, useState } from 'react';
import { Pause, Play, X } from 'lucide-react';
import type { SimulationRunRecord } from '../types/gcdtp';
import { SectionInfoButton } from './SectionInfoButton';

export type TimelineMode = 'observed' | 'scenario';

interface TimelineBarProps {
  availableDates: string[];
  selectedDate: string;
  onChangeSelectedDate: (date: string) => void;
  activeSimRun: SimulationRunRecord | null;
  simDayIndex: number;
  onChangeSimDayIndex: (day: number) => void;
  onClearScenario: () => void;
  timelineMode: TimelineMode;
  onChangeTimelineMode: (mode: TimelineMode) => void;
  keyboardEnabled?: boolean;
}

export const TimelineBar: React.FC<TimelineBarProps> = ({
  availableDates,
  selectedDate,
  onChangeSelectedDate,
  activeSimRun,
  simDayIndex,
  onChangeSimDayIndex,
  onClearScenario,
  timelineMode,
  onChangeTimelineMode,
  keyboardEnabled = true,
}) => {
  const [playing, setPlaying] = useState(false);

  const todayStr = new Date().toISOString().slice(0, 10);
  const dates = availableDates.length > 0 ? availableDates : [todayStr];
  const dateIdx = Math.max(0, dates.indexOf(selectedDate));
  const todayIdx = dates.indexOf(todayStr);

  const inScenario = Boolean(activeSimRun && timelineMode === 'scenario');
  const scenarioHorizon = Math.max(1, activeSimRun?.params.horizonDays || 14);

  const maxStep = inScenario
    ? Math.max(1, scenarioHorizon - 1)
    : Math.max(0, dates.length - 1);
  const currentStep = inScenario
    ? Math.min(simDayIndex, maxStep)
    : Math.min(dateIdx, maxStep);

  const stepBy = (delta: number) => {
    if (inScenario && activeSimRun) {
      const next = (simDayIndex + delta + scenarioHorizon) % scenarioHorizon;
      onChangeSimDayIndex(next);
    } else if (dates.length > 1) {
      const next = (dateIdx + delta + dates.length) % dates.length;
      onChangeSelectedDate(dates[next]);
    }
  };

  useEffect(() => {
    if (!keyboardEnabled && playing) {
      setPlaying(false);
    }
  }, [keyboardEnabled, playing]);

  // Play / pause at 300 ms per step
  useEffect(() => {
    if (!playing || !keyboardEnabled) return;
    if (!inScenario && dates.length <= 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      if (inScenario) {
        onChangeSimDayIndex(simDayIndex + 1 >= scenarioHorizon ? 0 : simDayIndex + 1);
      } else {
        const nextIdx = dateIdx + 1 >= dates.length ? 0 : dateIdx + 1;
        onChangeSelectedDate(dates[nextIdx]);
      }
    }, 300);
    return () => window.clearInterval(timer);
  }, [
    playing,
    inScenario,
    simDayIndex,
    scenarioHorizon,
    onChangeSimDayIndex,
    dates,
    dateIdx,
    onChangeSelectedDate,
  ]);

  // Keyboard ArrowLeft / ArrowRight support (ignored when typing inside inputs/selects)
  useEffect(() => {
    if (!keyboardEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range'))
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBy(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepBy(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyboardEnabled, inScenario, simDayIndex, scenarioHorizon, dateIdx, dates]);

  const observedStartLabel = dates[0]?.slice(5) ?? '-14d';
  const forecastEndLabel = dates[dates.length - 1]?.slice(5) ?? '+7d';
  const todayPct =
    todayIdx >= 0 && dates.length > 1
      ? Math.round((todayIdx / (dates.length - 1)) * 100)
      : null;

  return (
    <div
      id="timeline-bar"
      role="region"
      aria-label="Temporal risk timeline"
      className="shrink-0 w-full bg-[#020a14]/96 border-t border-slate-800/90 px-3 py-2 flex flex-wrap items-center gap-3 z-20 text-xs"
    >
      {/* Mode Chips */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          id="timeline-mode-observed"
          type="button"
          onClick={() => onChangeTimelineMode('observed')}
          className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer transition whitespace-nowrap ${
            !inScenario
              ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
              : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
          }`}
        >
          Observed / Forecast
        </button>

        {activeSimRun && (
          <div className="flex items-center rounded-lg border border-amber-500/50 bg-amber-950/50 overflow-hidden">
            <button
              id="timeline-mode-scenario"
              type="button"
              onClick={() => onChangeTimelineMode('scenario')}
              className={`min-h-[32px] px-2.5 py-1 text-xs font-medium cursor-pointer transition whitespace-nowrap max-w-[200px] truncate ${
                inScenario
                  ? 'bg-amber-500/25 text-amber-100'
                  : 'text-amber-300 hover:text-white'
              }`}
              title={`Scenario: ${activeSimRun.name}`}
            >
              Scenario: {activeSimRun.name}
            </button>
            <button
              id="timeline-clear-scenario"
              type="button"
              onClick={() => {
                setPlaying(false);
                onClearScenario();
              }}
              aria-label="Clear scenario overlay"
              title="Clear scenario"
              className="min-h-[32px] px-2 border-l border-amber-500/40 text-amber-200 hover:text-white hover:bg-amber-900/50 flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        )}
      </div>

      {/* Play / Pause Button (300 ms per step) */}
      <button
        id="timeline-play-btn"
        type="button"
        onClick={() => setPlaying((p) => !p)}
        aria-label={playing ? 'Pause timeline playback' : 'Play timeline playback'}
        title={playing ? 'Pause (300 ms/step)' : 'Play (300 ms/step)'}
        className="w-9 h-9 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/90 text-white flex items-center justify-center cursor-pointer shrink-0"
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
      </button>

      {/* Single Scrubber + Tick Indicators */}
      <div className="flex-1 min-w-[200px] flex flex-col gap-1">
        <div className="relative flex items-center">
          <input
            id="timeline-scrubber"
            type="range"
            min={0}
            max={maxStep}
            value={currentStep}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (inScenario) {
                onChangeSimDayIndex(val);
              } else {
                onChangeSelectedDate(dates[val] ?? todayStr);
              }
            }}
            aria-label={inScenario ? 'Scenario day scrubber' : 'Observed and forecast date scrubber'}
            className={`w-full h-1.5 rounded cursor-pointer ${
              inScenario ? 'accent-amber-400' : 'accent-[#1B7F79]'
            }`}
          />
          {!inScenario && todayPct !== null && (
            <span
              style={{ left: `${todayPct}%` }}
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-1 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#D9A441]"
            />
          )}
        </div>

        <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-300">
          {inScenario ? (
            <>
              <span className="text-amber-300">Day 1</span>
              <div className="flex items-center gap-1 overflow-hidden">
                {Array.from({ length: Math.min(scenarioHorizon, 15) }).map((_, i) => {
                  const mappedDay = Math.round(
                    (i / Math.max(1, Math.min(scenarioHorizon, 15) - 1)) * (scenarioHorizon - 1)
                  );
                  const active = mappedDay === simDayIndex;
                  return (
                    <span
                      key={i}
                      className={`h-1.5 w-2 rounded-xs ${
                        active ? 'bg-amber-300' : 'bg-amber-500/45'
                      }`}
                    />
                  );
                })}
              </div>
              <span className="text-amber-300">Day {scenarioHorizon}</span>
            </>
          ) : (
            <>
              <span>−14 d ({observedStartLabel})</span>
              <span className="text-[#D9A441] font-medium">Today ({todayStr.slice(5)})</span>
              <div className="flex items-center gap-2">
                <span>+7 d ({forecastEndLabel})</span>
                {activeSimRun && (
                  <span className="text-amber-300 border-l border-slate-700 pl-2">
                    +{scenarioHorizon}d sim
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Active Date / Sim Day Readout */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="font-mono tabular-nums text-xs px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-100 whitespace-nowrap">
          {inScenario ? (
            <span className="text-amber-200">
              Day {simDayIndex + 1}/{scenarioHorizon}
            </span>
          ) : (
            <span>
              {selectedDate} · {dateIdx + 1}/{dates.length}d
            </span>
          )}
        </div>
        <SectionInfoButton guideId="timeline" align="right" placement="top" />
      </div>
    </div>
  );
};
