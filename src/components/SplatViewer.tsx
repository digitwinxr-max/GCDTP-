import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import * as GaussianSplats3D from '@mkkellogg/gaussian-splats-3d';
import { Compass, RotateCcw, Sparkles, X } from 'lucide-react';
import type { Model3DFormat, Model3DRecord } from '../types/gcdtp';

interface SplatViewerProps {
  model: Model3DRecord;
  onClose: () => void;
}

function mapFormatToSceneFormat(format: Model3DFormat): number {
  switch (format) {
    case 'ply':
      return GaussianSplats3D.SceneFormat.Ply;
    case 'ksplat':
      return GaussianSplats3D.SceneFormat.KSplat;
    case 'spz':
      return GaussianSplats3D.SceneFormat.Spz;
    case 'splat':
    default:
      return GaussianSplats3D.SceneFormat.Splat;
  }
}

export const SplatViewer: React.FC<SplatViewerProps> = ({ model, onClose }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<GaussianSplats3D.Viewer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

  const [loading, setLoading] = useState(true);
  const [progressLabel, setProgressLabel] = useState('Initializing WebGL...');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    setLoading(true);
    setProgressLabel('Downloading Gaussian splat...');
    setErrorMsg(null);

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(new THREE.Color(0x020617), 1);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const threeScene = new THREE.Scene();
    const grid = new THREE.GridHelper(16, 16, 0x1b7f79, 0x1e293b);
    const axes = new THREE.AxesHelper(2);
    threeScene.add(grid);
    threeScene.add(axes);

    const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 1000);
    camera.position.set(0, 3, 7);
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    const viewer = new GaussianSplats3D.Viewer({
      rootElement: container,
      renderer,
      camera,
      threeScene,
      selfDrivenMode: true,
      useBuiltInControls: true,
      sharedMemoryForWorkers: false,
      gpuAcceleratedSort: false,
      cameraUp: [0, 1, 0],
      initialCameraPosition: [0, 3, 7],
      initialCameraLookAt: [0, 0, 0],
      splatRenderMode: GaussianSplats3D.SplatRenderMode.ThreeD,
      sceneRevealMode: GaussianSplats3D.SceneRevealMode.Default,
    });
    viewerRef.current = viewer;

    const resizeObserver = new ResizeObserver(() => {
      if (!container || cancelled) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      viewer.forceRenderNextFrame();
    });
    resizeObserver.observe(container);

    const url = `/api/models/${encodeURIComponent(model.id)}/file`;
    const sceneFormat = mapFormatToSceneFormat(model.format);

    viewer
      .addSplatScene(url, {
        format: sceneFormat,
        showLoadingUI: false,
        progressiveLoad: false,
        scale: [model.scale, model.scale, model.scale],
        onProgress: (pct, label) => {
          if (cancelled) return;
          const rounded = Number.isFinite(pct) ? Math.round(pct) : 0;
          setProgressLabel(label ? `Loading splat: ${label}` : `Loading splat: ${rounded}%`);
        },
      })
      .then(() => {
        if (cancelled) return;
        viewer.start();
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoading(false);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Unable to parse Gaussian splat scene.'
        );
      });

    return () => {
      cancelled = true;
      resizeObserver.disconnect();
      grid.geometry.dispose();
      if (Array.isArray(grid.material)) {
        grid.material.forEach((m) => m.dispose());
      } else {
        grid.material.dispose();
      }
      axes.geometry.dispose();
      if (Array.isArray(axes.material)) {
        axes.material.forEach((m) => m.dispose());
      } else {
        axes.material.dispose();
      }
      void viewer
        .dispose()
        .catch(() => {})
        .finally(() => {
          if (renderer.domElement.parentNode === container) {
            container.removeChild(renderer.domElement);
          }
          renderer.dispose();
        });
      viewerRef.current = null;
      cameraRef.current = null;
    };
  }, [model.id, model.format, model.scale]);

  const handleResetView = () => {
    const camera = cameraRef.current;
    const viewer = viewerRef.current;
    if (!camera || !viewer) return;
    camera.position.set(0, 3, 7);
    if (viewer.controls) {
      viewer.controls.target.set(0, 0, 0);
      viewer.controls.update();
    } else {
      camera.lookAt(0, 0, 0);
    }
    viewer.forceRenderNextFrame();
  };

  const accuracyBadgeClass =
    model.accuracyClass === 'survey-grade'
      ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
      : model.accuracyClass === 'illustrative'
      ? 'bg-amber-950/70 border-amber-500/40 text-amber-300'
      : 'bg-sky-950/70 border-sky-500/40 text-sky-300';

  return (
    <div
      id="splat-viewer-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Gaussian Splat Viewer: ${model.name}`}
      className="fixed inset-0 z-50 bg-slate-950/88 backdrop-blur-md flex items-center justify-center p-3 md:p-6"
    >
      <div className="w-full max-w-5xl h-[82vh] bg-[#040e1a] border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/85 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles className="w-4 h-4 text-[#D9A441] shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-display font-semibold text-white truncate">
                  {model.name}
                </h2>
                <span className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900 text-xs font-mono uppercase text-slate-200">
                  .{model.format}
                </span>
                <span className={`px-2 py-0.5 rounded border text-xs ${accuracyBadgeClass}`}>
                  {model.accuracyClass}
                </span>
              </div>
              <p className="text-xs text-slate-300 font-mono tabular-nums truncate mt-0.5">
                WGS84 ENU: {model.lat.toFixed(5)}°, {model.lon.toFixed(5)}° E · Δh{' '}
                {model.heightOffsetM}m · H/P/R {model.headingDeg}°/{model.pitchDeg}°/{model.rollDeg}° · ×
                {model.scale}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetView}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset view</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Gaussian splat viewer"
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 bg-slate-950">
          <div ref={containerRef} className="w-full h-full" />

          {loading && !errorMsg && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-950/75 pointer-events-none">
              <div className="px-4 py-3 rounded-xl bg-[#040e1a] border border-slate-700 text-xs text-slate-200 flex items-center gap-2.5 shadow-xl">
                <span className="w-2.5 h-2.5 rounded-full bg-[#1B7F79] animate-pulse" />
                <span>{progressLabel}</span>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-950/90 p-6">
              <div className="max-w-md w-full p-4 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-100 space-y-2">
                <div className="font-semibold text-sm text-rose-200">
                  Gaussian splat render failed
                </div>
                <p className="text-rose-100/90 leading-relaxed">{errorMsg}</p>
                <p className="text-rose-200/80">
                  Confirm the uploaded file is a valid binary .{model.format} splat dataset.
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-800 bg-slate-950/90 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 shrink-0">
          <div className="flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 text-[#1B7F79]" />
            <span>Drag to orbit · Scroll to zoom · Right-drag to pan</span>
          </div>
          {model.sourceNote && (
            <span className="text-slate-400 truncate max-w-md">
              Source: {model.sourceNote}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export default SplatViewer;
