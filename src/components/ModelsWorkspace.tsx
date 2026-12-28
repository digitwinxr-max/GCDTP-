import React, { useState } from 'react';
import {
  AlertCircle,
  Box,
  Compass,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  Model3DAccuracyClass,
  Model3DFormat,
  Model3DRecord,
  TwinAsset,
} from '../types/gcdtp';
import { SectionInfoButton } from './SectionInfoButton';

interface ModelsWorkspaceProps {
  models: Model3DRecord[];
  assets: TwinAsset[];
  loading?: boolean;
  error?: string | null;
  compact?: boolean;
  onRefreshModels: () => Promise<void> | void;
  onFlyToModel: (model: Model3DRecord) => void;
  onOpenSplat: (model: Model3DRecord) => void;
  onClose?: () => void;
}

const SPLAT_FORMATS = new Set<Model3DFormat>(['ply', 'splat', 'ksplat', 'spz']);

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getAccuracyBadgeClass(accuracy: Model3DAccuracyClass): string {
  switch (accuracy) {
    case 'survey-grade':
      return 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300';
    case 'illustrative':
      return 'bg-amber-950/60 border-amber-500/40 text-amber-300';
    default:
      return 'bg-sky-950/60 border-sky-500/40 text-sky-300';
  }
}

export const ModelsWorkspace: React.FC<ModelsWorkspaceProps> = ({
  models,
  assets,
  loading = false,
  error = null,
  compact = false,
  onRefreshModels,
  onFlyToModel,
  onOpenSplat,
  onClose,
}) => {
  const [uploadOpen, setUploadOpen] = useState(!compact || models.length === 0);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [assetId, setAssetId] = useState('');
  const [lon, setLon] = useState('25.9197');
  const [lat, setLat] = useState('-24.7167');
  const [heightOffsetM, setHeightOffsetM] = useState('0');
  const [headingDeg, setHeadingDeg] = useState('0');
  const [pitchDeg, setPitchDeg] = useState('0');
  const [rollDeg, setRollDeg] = useState('0');
  const [scale, setScale] = useState('1');
  const [accuracyClass, setAccuracyClass] = useState<Model3DAccuracyClass>('approximate');
  const [sourceNote, setSourceNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    name: string;
    lon: string;
    lat: string;
    heightOffsetM: string;
    headingDeg: string;
    pitchDeg: string;
    rollDeg: string;
    scale: string;
    accuracyClass: Model3DAccuracyClass;
    sourceNote: string;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleSelectLinkedAsset = (nextAssetId: string) => {
    setAssetId(nextAssetId);
    if (!nextAssetId) return;
    const found = assets.find((a) => a.id === nextAssetId);
    if (found) {
      setLon(String(found.lon));
      setLat(String(found.lat));
      if (found.coordApprox) {
        setAccuracyClass('approximate');
      }
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setStatusMessage({ ok: false, text: 'Select a .glb, .gltf, .ply, .splat, .ksplat, or .spz file.' });
      return;
    }
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (name.trim()) formData.append('name', name.trim());
      if (assetId) formData.append('assetId', assetId);
      formData.append('lon', lon.trim());
      formData.append('lat', lat.trim());
      formData.append('heightOffsetM', heightOffsetM.trim() || '0');
      formData.append('headingDeg', headingDeg.trim() || '0');
      formData.append('pitchDeg', pitchDeg.trim() || '0');
      formData.append('rollDeg', rollDeg.trim() || '0');
      formData.append('scale', scale.trim() || '1');
      formData.append('accuracyClass', accuracyClass);
      if (sourceNote.trim()) formData.append('sourceNote', sourceNote.trim());

      const res = await fetch('/api/models', {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json()) as { model?: Model3DRecord; error?: string };
      if (!res.ok || !data.model) {
        throw new Error(data.error || `Upload failed (${res.status}).`);
      }

      await onRefreshModels();
      setFile(null);
      setName('');
      setSourceNote('');
      setStatusMessage({ ok: true, text: `Uploaded "${data.model.name}" (.${data.model.format}).` });
      if (compact) setUploadOpen(false);
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Model upload failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const startEditing = (model: Model3DRecord) => {
    setEditingId(model.id);
    setEditDraft({
      name: model.name,
      lon: String(model.lon),
      lat: String(model.lat),
      heightOffsetM: String(model.heightOffsetM),
      headingDeg: String(model.headingDeg),
      pitchDeg: String(model.pitchDeg),
      rollDeg: String(model.rollDeg),
      scale: String(model.scale),
      accuracyClass: model.accuracyClass,
      sourceNote: model.sourceNote,
    });
  };

  const handleSaveEdit = async (modelId: string) => {
    if (!editDraft) return;
    setSavingEdit(true);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/models/${encodeURIComponent(modelId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editDraft.name.trim(),
          lon: Number(editDraft.lon),
          lat: Number(editDraft.lat),
          heightOffsetM: Number(editDraft.heightOffsetM),
          headingDeg: Number(editDraft.headingDeg),
          pitchDeg: Number(editDraft.pitchDeg),
          rollDeg: Number(editDraft.rollDeg),
          scale: Number(editDraft.scale),
          accuracyClass: editDraft.accuracyClass,
          sourceNote: editDraft.sourceNote.trim(),
        }),
      });
      const data = (await res.json()) as { model?: Model3DRecord; error?: string };
      if (!res.ok || !data.model) {
        throw new Error(data.error || `Update failed (${res.status}).`);
      }
      await onRefreshModels();
      setEditingId(null);
      setEditDraft(null);
      setStatusMessage({ ok: true, text: `Updated ENU georeferencing for "${data.model.name}".` });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update georeference parameters.',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    setDeletingId(modelId);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/models/${encodeURIComponent(modelId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Delete failed (${res.status}).`);
      }
      await onRefreshModels();
      setConfirmDeleteId(null);
      setStatusMessage({ ok: true, text: '3D model deleted.' });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to delete model.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const selectedAssetObj = assetId ? assets.find((a) => a.id === assetId) : undefined;

  return (
    <div
      className={
        compact
          ? 'flex flex-col w-full h-full bg-[#040e1a]/98 border-r border-slate-800 text-slate-200 overflow-hidden'
          : 'space-y-5 text-slate-100'
      }
    >
      {compact ? (
        <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Box className="w-4 h-4 text-[#1B7F79] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-display font-semibold text-white truncate">
                3D Model Workspace
              </h2>
              <p className="text-xs text-slate-300 truncate">
                GLB/glTF &amp; Gaussian splats ({models.length})
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <SectionInfoButton guideId="models" align="right" />
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close 3D Models panel"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      ) : null}

      <div className={compact ? 'flex-1 overflow-y-auto p-3.5 space-y-3 text-xs' : 'space-y-4 text-xs'}>
        <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5 leading-snug">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-teal-200">
              <Compass className="w-3.5 h-3.5 text-[#1B7F79]" />
              <span>WGS84 ENU Georeferencing &amp; Accuracy Guardrail</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void onRefreshModels()}
                disabled={loading}
                aria-label="Refresh 3D models"
                className="p-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
                title="Refresh 3D models"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setUploadOpen((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/90 text-white font-medium flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{uploadOpen ? 'Hide upload' : 'Upload 3D model'}</span>
              </button>
            </div>
          </div>
          <p className="text-slate-300">
            Absolute placement precision matches the declared accuracy class (
            <span className="text-emerald-300">survey-grade</span>,{' '}
            <span className="text-sky-300">approximate</span>, or{' '}
            <span className="text-amber-300">illustrative</span>). Placing on a seeded asset centroid defaults accuracy to approximate.
          </p>
        </div>

        {(error || statusMessage) && (
          <div
            className={`p-3 rounded-xl border flex items-start gap-2 ${
              error || (statusMessage && !statusMessage.ok)
                ? 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                : 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error || statusMessage?.text}</span>
          </div>
        )}

        {uploadOpen && (
          <form
            id="model-upload-form"
            onSubmit={(e) => void handleUploadSubmit(e)}
            className="p-3.5 rounded-xl bg-[#040e1a] border border-slate-800 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-white">
                Upload mesh (.glb/.gltf) or splat (.ply/.splat/.ksplat/.spz)
              </h3>
              <span className="text-slate-400">Max 250 MB</span>
            </div>

            <div className={compact ? 'space-y-2.5' : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3'}>
              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">Model file</span>
                <input
                  id="model-file-input"
                  type="file"
                  accept=".glb,.gltf,.ply,.splat,.ksplat,.spz"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-slate-200 file:mr-2 file:py-1.5 file:px-2.5 file:rounded-lg file:border file:border-slate-700 file:bg-slate-900 file:text-slate-200 hover:file:border-[#1B7F79] cursor-pointer"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">Display name</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={file ? file.name : 'e.g. Gaborone Dam Spillway'}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">Linked asset (optional)</span>
                <select
                  value={assetId}
                  onChange={(e) => handleSelectLinkedAsset(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white cursor-pointer"
                >
                  <option value="">Custom WGS84 coordinates</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id} — {a.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {selectedAssetObj?.coordApprox && (
              <div className="p-2.5 rounded-lg bg-sky-950/40 border border-sky-500/35 text-sky-200">
                Using centroid of <strong>{selectedAssetObj.id}</strong> ({selectedAssetObj.lat.toFixed(4)}°, {selectedAssetObj.lon.toFixed(4)}° E, marked approximate). Enter RTK/survey coordinates to upgrade precision.
              </div>
            )}

            <div className={compact ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5'}>
              <label className="block space-y-1">
                <span className="text-slate-300">Lon (°E)</span>
                <input
                  type="number"
                  step="any"
                  required
                  value={lon}
                  onChange={(e) => setLon(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-300">Lat (°N)</span>
                <input
                  type="number"
                  step="any"
                  required
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-300">Height (m)</span>
                <input
                  type="number"
                  step="any"
                  value={heightOffsetM}
                  onChange={(e) => setHeightOffsetM(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-300">Heading (°)</span>
                <input
                  type="number"
                  step="any"
                  value={headingDeg}
                  onChange={(e) => setHeadingDeg(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-300">Pitch (°)</span>
                <input
                  type="number"
                  step="any"
                  value={pitchDeg}
                  onChange={(e) => setPitchDeg(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-300">Roll (°)</span>
                <input
                  type="number"
                  step="any"
                  value={rollDeg}
                  onChange={(e) => setRollDeg(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-300">Scale</span>
                <input
                  type="number"
                  step="any"
                  min="0.001"
                  value={scale}
                  onChange={(e) => setScale(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
            </div>

            <div className={compact ? 'space-y-2' : 'grid grid-cols-1 md:grid-cols-2 gap-3'}>
              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">Accuracy class</span>
                <select
                  value={accuracyClass}
                  onChange={(e) => setAccuracyClass(e.target.value as Model3DAccuracyClass)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white cursor-pointer"
                >
                  <option value="survey-grade">Survey-grade (RTK / surveyed GCP)</option>
                  <option value="approximate">Approximate (centroid / estimated ENU)</option>
                  <option value="illustrative">Illustrative (non-survey concept mesh)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">Source / survey note</span>
                <input
                  type="text"
                  value={sourceNote}
                  onChange={(e) => setSourceNote(e.target.value)}
                  placeholder="e.g. UAV photogrammetry flight 2026-03"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[36px] px-4 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-white font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{submitting ? 'Uploading...' : 'Upload & Place Model'}</span>
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2.5">
          {models.length === 0 ? (
            <div className="p-5 rounded-xl bg-slate-900/50 border border-slate-800 text-center text-slate-300">
              No 3D models uploaded yet. Upload a .glb/.gltf mesh to place it directly on the CesiumJS globe, or a Gaussian splat (.ply/.splat/.ksplat/.spz) to inspect it in the WebGL splat viewer.
            </div>
          ) : (
            models.map((model) => {
              const isSplat = SPLAT_FORMATS.has(model.format);
              const isEditing = editingId === model.id && editDraft !== null;
              const isConfirmingDelete = confirmDeleteId === model.id;

              return (
                <div
                  key={model.id}
                  className="p-3.5 rounded-xl bg-[#040e1a] border border-slate-800 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-white text-sm truncate">
                          {model.name}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono uppercase text-xs text-slate-200">
                          .{model.format}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-xs ${getAccuracyBadgeClass(
                            model.accuracyClass
                          )}`}
                        >
                          {model.accuracyClass}
                        </span>
                      </div>
                      <div className="font-mono text-slate-300 tabular-nums">
                        {model.lat.toFixed(5)}°, {model.lon.toFixed(5)}° E · Δh {model.heightOffsetM}m · H/P/R{' '}
                        {model.headingDeg}°/{model.pitchDeg}°/{model.rollDeg}° · ×{model.scale} ·{' '}
                        {formatBytes(model.fileSizeBytes)}
                      </div>
                      {(model.assetId || model.sourceNote) && (
                        <div className="text-slate-400">
                          {model.assetId ? `Asset ${model.assetId}` : ''}
                          {model.assetId && model.sourceNote ? ' · ' : ''}
                          {model.sourceNote}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onFlyToModel(model)}
                        className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-teal-200 hover:text-white flex items-center gap-1 cursor-pointer"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        <span>Fly to</span>
                      </button>

                      {isSplat && (
                        <button
                          type="button"
                          onClick={() => onOpenSplat(model)}
                          className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#D9A441]/15 border border-[#D9A441]/50 text-[#fde68a] hover:bg-[#D9A441]/25 flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Open Splat</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingId(null) : startEditing(model))}
                        className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-slate-500 text-slate-200 flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>{isEditing ? 'Cancel' : 'Edit ENU'}</span>
                      </button>

                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingId === model.id}
                            onClick={() => void handleDeleteModel(model.id)}
                            className="min-h-[32px] px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-600 text-white font-medium cursor-pointer disabled:opacity-50"
                          >
                            {deletingId === model.id ? 'Deleting...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[32px] px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 cursor-pointer"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(model.id)}
                          aria-label={`Delete ${model.name}`}
                          className="min-h-[32px] px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 hover:border-rose-500/50 text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditing && editDraft && (
                    <div className="pt-2.5 border-t border-slate-800 space-y-2.5">
                      <div className={compact ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-2 sm:grid-cols-4 gap-2'}>
                        <label className="block space-y-1 col-span-2">
                          <span className="text-slate-300">Name</span>
                          <input
                            type="text"
                            value={editDraft.name}
                            onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-slate-300">Lon (°E)</span>
                          <input
                            type="number"
                            step="any"
                            value={editDraft.lon}
                            onChange={(e) => setEditDraft({ ...editDraft, lon: e.target.value })}
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono text-xs text-white"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-slate-300">Lat (°N)</span>
                          <input
                            type="number"
                            step="any"
                            value={editDraft.lat}
                            onChange={(e) => setEditDraft({ ...editDraft, lat: e.target.value })}
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono text-xs text-white"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-slate-300">Height (m)</span>
                          <input
                            type="number"
                            step="any"
                            value={editDraft.heightOffsetM}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, heightOffsetM: e.target.value })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono text-xs text-white"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-slate-300">Heading (°)</span>
                          <input
                            type="number"
                            step="any"
                            value={editDraft.headingDeg}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, headingDeg: e.target.value })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono text-xs text-white"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-slate-300">Pitch (°)</span>
                          <input
                            type="number"
                            step="any"
                            value={editDraft.pitchDeg}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, pitchDeg: e.target.value })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono text-xs text-white"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-slate-300">Roll (°)</span>
                          <input
                            type="number"
                            step="any"
                            value={editDraft.rollDeg}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, rollDeg: e.target.value })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono text-xs text-white"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-slate-300">Scale</span>
                          <input
                            type="number"
                            step="any"
                            min="0.001"
                            value={editDraft.scale}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, scale: e.target.value })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono text-xs text-white"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-slate-300">Accuracy</span>
                          <select
                            value={editDraft.accuracyClass}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                accuracyClass: e.target.value as Model3DAccuracyClass,
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                          >
                            <option value="survey-grade">survey-grade</option>
                            <option value="approximate">approximate</option>
                            <option value="illustrative">illustrative</option>
                          </select>
                        </label>
                        <label className="block space-y-1 col-span-2">
                          <span className="text-slate-300">Source note</span>
                          <input
                            type="text"
                            value={editDraft.sourceNote}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, sourceNote: e.target.value })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                          />
                        </label>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => void handleSaveEdit(model.id)}
                          className="min-h-[32px] px-3 py-1 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/90 text-white font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{savingEdit ? 'Saving...' : 'Save ENU transform'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
