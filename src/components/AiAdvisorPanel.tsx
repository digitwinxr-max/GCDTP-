import React, { useState } from 'react';
import { Compass, Database, Send, ShieldCheck, Sparkles, X } from 'lucide-react';
import { WORKFLOW_STAGES } from '../data/gcdtpData';
import type { AssetRecord } from '../types/gcdtp';
import {
  BriefingSource,
  GroundedBriefingResponse,
  requestGroundedBriefing,
} from '../utils/recommendationsApi';

interface AiAdvisorPanelProps {
  currentStepId: string;
  onStepChange: (stepId: string) => void;
  selectedAsset: AssetRecord | null;
  activeLayerNames: string[];
  aiReport: string | null;
  aiSource: BriefingSource | null;
  aiModel: string | null;
  aiFacts: string[];
  aiLoading: boolean;
  aiError: string | null;
  onRunStageBriefing: () => void;
  onBriefingResponse: (res: GroundedBriefingResponse) => void;
  onClose: () => void;
}

const SUGGESTED_QUESTIONS = [
  'Assess Gaborone Dam evaporation and inflow sensitivity.',
  'Summarize Morupule B thermal load risk and cooling options.',
  'Identify highest-exposure assets in Botswana right now.',
];

export const AiAdvisorPanel: React.FC<AiAdvisorPanelProps> = ({
  currentStepId,
  onStepChange,
  selectedAsset,
  activeLayerNames,
  aiReport,
  aiSource,
  aiModel,
  aiFacts,
  aiLoading,
  aiError,
  onRunStageBriefing,
  onBriefingResponse,
  onClose,
}) => {
  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState<
    {
      q: string;
      a: string;
      source?: BriefingSource;
      model?: string;
      facts?: string[];
      loading: boolean;
    }[]
  >([]);

  const activeStage =
    WORKFLOW_STAGES.find((s) => s.id === currentStepId) ?? WORKFLOW_STAGES[0];

  const handleAsk = async (rawPrompt: string) => {
    const q = rawPrompt.trim();
    if (!q) return;
    setQuestion('');
    const idx = qaHistory.length;
    setQaHistory((prev) => [...prev, { q, a: '', loading: true }]);
    try {
      const data = await requestGroundedBriefing({
        stageId: activeStage.id,
        stageName: activeStage.title,
        selectedAssetId: selectedAsset?.asset_id,
        activeLayers: activeLayerNames,
        question: q,
      });
      onBriefingResponse(data);
      setQaHistory((prev) =>
        prev.map((item, i) =>
          i === idx
            ? {
                q,
                a: data.report,
                source: data.source,
                model: data.model,
                facts: data.facts,
                loading: false,
              }
            : item
        )
      );
    } catch (err) {
      setQaHistory((prev) =>
        prev.map((item, i) =>
          i === idx
            ? {
                q,
                a: err instanceof Error ? err.message : 'Advisor request failed.',
                loading: false,
              }
            : item
        )
      );
    }
  };

  return (
    <div
      id="gcdtp-flow-container"
      className="flex flex-col w-full h-full bg-[#040e1a]/96 backdrop-blur-md border border-slate-800 rounded-xl max-md:rounded-none overflow-hidden shadow-2xl text-slate-200"
    >
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Compass className="w-4 h-4 text-[#1B7F79] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-display font-semibold text-white truncate">
              AI Advisor &amp; 7-Stage Flow
            </h2>
            <p className="text-xs text-slate-300 truncate">
              Active stage: {activeStage.shortLabel}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI Advisor"
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* 7-Stage Flow Navigation */}
        <div className="space-y-3 bg-slate-900/60 border border-slate-800 rounded-xl p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">{activeStage.title}</span>
            <span className="font-mono text-xs text-teal-300">{activeStage.id}</span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {WORKFLOW_STAGES.map((stage) => {
              const active = stage.id === activeStage.id;
              return (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => onStepChange(stage.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#1B7F79] text-white'
                      : 'bg-slate-950 border border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {stage.shortLabel}
                </button>
              );
            })}
          </div>

          <p className="text-xs text-slate-200 leading-relaxed">{activeStage.description}</p>

          <div className="space-y-1.5 bg-slate-950/70 border border-slate-800 rounded-lg p-3 text-xs">
            <div className="text-slate-200">
              <span className="text-teal-300 font-medium">Scope:</span> {activeStage.focusArea}
            </div>
            <div className="text-slate-200">
              <span className="text-[#D9A441] font-medium">Decision:</span>{' '}
              {activeStage.decisionPrompt}
            </div>
            <div className="text-slate-300">
              <span className="text-slate-200 font-medium">Auto-context:</span>{' '}
              {selectedAsset ? `${selectedAsset.name} (${selectedAsset.asset_id})` : 'Botswana portfolio'} ·{' '}
              <span className="font-mono tabular-nums">{activeLayerNames.length}</span> active layers
            </div>
          </div>

          <button
            id="generate-briefing-btn"
            type="button"
            onClick={onRunStageBriefing}
            disabled={aiLoading}
            className="w-full py-2 px-3 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Sparkles className="w-4 h-4 text-[#D9A441]" />
            <span>
              {aiLoading
                ? 'Generating grounded briefing...'
                : `Generate briefing for ${activeStage.shortLabel}`}
            </span>
          </button>
        </div>

        {/* Grounded Executive Stage Briefing Output */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <h3 className="text-xs font-display font-semibold text-white">
              Executive Briefing ({activeStage.shortLabel})
            </h3>
            <span className="text-xs text-slate-300 font-mono">
              {aiSource === 'gemini'
                ? `Gemini · ${aiModel}`
                : aiSource === 'rules'
                ? 'Rules fallback'
                : 'Ready'}
            </span>
          </div>

          <div className="max-h-56 overflow-y-auto text-xs text-slate-200 leading-relaxed whitespace-pre-wrap bg-slate-950/70 border border-slate-800 rounded-lg p-3">
            {aiLoading ? (
              <div className="text-teal-300">
                Compiling DB-grounded briefing for {activeStage.shortLabel}...
              </div>
            ) : aiError ? (
              <div className="text-rose-300">{aiError}</div>
            ) : aiReport ? (
              aiReport
            ) : (
              <div className="text-slate-300">
                Current stage context ({activeStage.shortLabel}
                {selectedAsset ? `, ${selectedAsset.name}` : ''}) is pre-loaded. Generate a grounded briefing above or ask a question below.
              </div>
            )}
          </div>

          {/* Grounded Facts Array from DB */}
          {aiFacts.length > 0 && (
            <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-300">
                <Database className="w-3.5 h-3.5" />
                <span>Grounded database facts ({aiFacts.length})</span>
              </div>
              <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                {aiFacts.map((fact, idx) => (
                  <li key={idx}>{fact}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center gap-1.5 text-xs text-slate-300">
            <ShieldCheck className="w-4 h-4 text-[#1B7F79] shrink-0" />
            <span>Every briefing cites verified database facts returned by the server.</span>
          </div>
        </div>

        {/* Operator Q&A inside the single AI panel */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
          <h3 className="text-xs font-display font-semibold text-white">Ask GeoAI Advisor</h3>

          {qaHistory.length === 0 ? (
            <div className="space-y-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleAsk(q)}
                  className="w-full text-left p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 hover:border-[#1B7F79] text-xs text-slate-200 hover:text-white transition cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
              {qaHistory.map((item, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="bg-[#0B2545]/70 border border-[#0B2545] rounded-lg p-2.5 text-xs text-slate-100">
                    {item.q}
                  </div>
                  <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-2.5 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed space-y-1">
                    {item.source && (
                      <div className="text-xs text-slate-400 font-mono">
                        Source: {item.source === 'gemini' ? `Gemini (${item.model})` : 'Rules fallback'}
                      </div>
                    )}
                    <div>{item.loading ? 'Querying advisor...' : item.a}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAsk(question);
            }}
            className="flex gap-2 pt-1"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={`Ask about ${activeStage.shortLabel}...`}
              className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#1B7F79]"
            />
            <button
              type="submit"
              aria-label="Send advisor query"
              className="px-3 py-2 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 text-white cursor-pointer transition shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
