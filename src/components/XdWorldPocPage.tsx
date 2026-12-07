import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Droplets,
  Layers,
  MapPin,
  RefreshCw,
  Satellite,
  Waves,
} from 'lucide-react';
import { AOI_REGISTRY } from '../data/aoiRegistry';
import {
  DE_AFRICA_GABORONE_DAM_WATERBODY,
  WOFS_OBSERVATIONS_LEGEND,
} from '../data/gaboroneNotwaneHydro';
import {
  buildPlanetaryComputerTileUrl,
  formatNdviRangeLabel,
  getNdviLegendGradientCss,
  SENTINEL2_NDVI_SPEC,
} from '../data/sentinel2Config';
import {
  GaboroneNotwaneHydroStatus,
  Sentinel2Mode,
  Sentinel2SceneMetadata,
  StacSearchStatus,
} from '../types/gcdtp';
import {
  disposeXdWorldLayers,
  loadAndInitializeXdWorld,
  XDWORLD_VERSION,
  XdWorldInitResult,
  XdWorldModule,
} from '../utils/xdworldLoader';

const DAM_LAYER_NAME = 'GABORONE_DAM_AOI';
const WEB_MERCATOR_HALF_EXTENT = 20037508.342789244;
const WEB_MERCATOR_RESOLUTIONS = Array.from(
  { length: 19 },
  (_, z) => 156543.03392804097 / Math.pow(2, z)
);
const WEB_MERCATOR_MATRIX_IDS = Array.from({ length: 19 }, (_, z) => z);

type EngineState = 'loading' | 'ready' | 'error';

export const XdWorldPocPage: React.FC = () => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const moduleRef = useRef<XdWorldModule | null>(null);

  const damAoi = useMemo(
    () => AOI_REGISTRY.find((entry) => entry.id === 'dea-wb-ked7m5wwuf') ?? null,
    []
  );

  const damCenter = useMemo(() => {
    if (!damAoi?.bbox) {
      return { lon: 25.9167, lat: -24.7167 };
    }
    const [west, south, east, north] = damAoi.bbox;
    return {
      lon: (west + east) / 2,
      lat: (south + north) / 2,
    };
  }, [damAoi]);

  const [engineState, setEngineState] = useState<EngineState>('loading');
  const [engineError, setEngineError] = useState<string | null>(null);
  const [engineMeta, setEngineMeta] = useState<Omit<XdWorldInitResult, 'module'> | null>(null);

  const [showBoundary, setShowBoundary] = useState(true);
  const [boundaryStatus, setBoundaryStatus] = useState<string>('Pending engine initialization');

  // Real EO Layer: Planetary Computer Sentinel-2 L2A via native XDWorld Module.WMTS()
  const [showSentinel2, setShowSentinel2] = useState(true);
  const [s2Mode, setS2Mode] = useState<Sentinel2Mode>('ndvi');
  const [s2Status, setS2Status] = useState<StacSearchStatus>('idle');
  const [s2Message, setS2Message] = useState<string | null>(null);
  const [s2Scene, setS2Scene] = useState<Sentinel2SceneMetadata | null>(null);
  const [wmtsEngineStatus, setWmtsEngineStatus] = useState<string>(
    'Waiting for Planetary Computer scene'
  );

  // Live hydrology status from existing /api/hydro/gaborone-notwane
  const [hydroStatus, setHydroStatus] = useState<GaboroneNotwaneHydroStatus | null>(null);
  const [hydroLoading, setHydroLoading] = useState(false);
  const [hydroError, setHydroError] = useState<string | null>(null);

  const fetchSentinel2Scene = useCallback(async () => {
    setS2Status('loading');
    setS2Message(null);
    try {
      const res = await fetch('/api/pc/sentinel2-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aoiId: 'dea-wb-ked7m5wwuf',
          maxCloudCover: 25,
          lookbackDays: 60,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 429 || data?.status === 'throttled') {
        setS2Status('throttled');
        setS2Scene(null);
        setS2Message(data?.message || 'Planetary Computer STAC API rate limited (HTTP 429).');
        return;
      }
      if (!res.ok || data?.status === 'network-error') {
        setS2Status('network-error');
        setS2Scene(null);
        setS2Message(data?.message || `Planetary Computer STAC returned HTTP ${res.status}.`);
        return;
      }
      if (data?.status === 'no-scene' || !data?.scene) {
        setS2Status('no-scene');
        setS2Scene(null);
        setS2Message(data?.message || 'No matching Sentinel-2 L2A scene found.');
        return;
      }
      setS2Scene(data.scene as Sentinel2SceneMetadata);
      setS2Status(data.status === 'stale' ? 'stale' : 'ok');
      setS2Message(data.message || null);
    } catch (err) {
      setS2Status('network-error');
      setS2Scene(null);
      setS2Message(
        err instanceof Error ? err.message : 'Network error querying Planetary Computer STAC.'
      );
    }
  }, []);

  const fetchHydroStatus = useCallback(async () => {
    setHydroLoading(true);
    setHydroError(null);
    try {
      const res = await fetch('/api/hydro/gaborone-notwane', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wofsAoiId: 'dea-wb-ked7m5wwuf' }),
      });
      if (!res.ok) {
        throw new Error(`Hydro status endpoint returned HTTP ${res.status}.`);
      }
      const payload = (await res.json()) as GaboroneNotwaneHydroStatus;
      setHydroStatus(payload);
    } catch (err) {
      setHydroError(err instanceof Error ? err.message : 'Failed to fetch hydrology status.');
    } finally {
      setHydroLoading(false);
    }
  }, []);

  const flyToDam = useCallback(() => {
    const mod = moduleRef.current;
    if (!mod?.getViewCamera) return;
    try {
      const camera = mod.getViewCamera();
      camera.setTilt(88.0);
      if (typeof camera.moveLonLatAlt === 'function') {
        camera.moveLonLatAlt(damCenter.lon, damCenter.lat, 11500, false);
      } else {
        camera.setLocation(new mod.JSVector3D(damCenter.lon, damCenter.lat, 11500));
      }
      mod.XDRenderData?.();
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : 'Failed to move XDWorld camera.');
    }
  }, [damCenter.lat, damCenter.lon]);

  useEffect(() => {
    fetchSentinel2Scene();
    fetchHydroStatus();
  }, [fetchSentinel2Scene, fetchHydroStatus]);

  // Initialize pinned XDWorld v2.33.0 inside the React-owned container
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    const abortController = new AbortController();
    setEngineState('loading');
    setEngineError(null);

    let resizeObserver: ResizeObserver | null = null;

    loadAndInitializeXdWorld(container, abortController.signal)
      .then((result) => {
        if (abortController.signal.aborted) return;
        moduleRef.current = result.module;
        setEngineMeta({
          keyConfigured: result.keyConfigured,
          basemapMode: result.basemapMode,
          warnings: result.warnings,
        });
        setEngineState('ready');

        const camera = result.module.getViewCamera?.();
        if (camera) {
          camera.setTilt(88.0);
          if (typeof camera.moveLonLatAlt === 'function') {
            camera.moveLonLatAlt(damCenter.lon, damCenter.lat, 11500, false);
          } else {
            camera.setLocation(
              new result.module.JSVector3D(damCenter.lon, damCenter.lat, 11500)
            );
          }
        }

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver((entries) => {
            const mod = moduleRef.current;
            const entry = entries[0];
            if (!mod?.Resize || !entry) return;
            const width = Math.floor(entry.contentRect.width);
            const height = Math.floor(entry.contentRect.height);
            if (width > 0 && height > 0) {
              mod.Resize(width, height);
              mod.XDRenderData?.();
            }
          });
          resizeObserver.observe(container);
        }
      })
      .catch((err) => {
        if (abortController.signal.aborted) return;
        setEngineState('error');
        setEngineError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      abortController.abort();
      resizeObserver?.disconnect();
      disposeXdWorldLayers(moduleRef.current, container, {
        objectLayerNames: [DAM_LAYER_NAME],
      });
      moduleRef.current = null;
    };
  }, [damCenter.lat, damCenter.lon]);

  // Render verified Gaborone Dam boundary polygon with transparent fill + crisp outline
  useEffect(() => {
    const mod = moduleRef.current;
    if (engineState !== 'ready' || !mod || !damAoi?.geometry) return;

    try {
      const objLayerList = new mod.JSLayerList(true);
      const existingDamLayer = objLayerList.nameAtLayer(DAM_LAYER_NAME);
      if (existingDamLayer) {
        existingDamLayer.setVisible?.(false);
        objLayerList.delLayerAtName(DAM_LAYER_NAME);
      }

      if (!showBoundary) {
        objLayerList.delete?.();
        mod.getMap?.()?.updateRTT?.();
        mod.XDRenderData?.();
        setBoundaryStatus('Boundary layer hidden by toggle');
        return;
      }

      const layerType = mod.ELT_POLYHEDRON ?? mod.ELT_PLANE;
      const layer = objLayerList.createLayer(DAM_LAYER_NAME, layerType);
      if (!layer) {
        objLayerList.delete?.();
        setBoundaryStatus('XDWorld JSLayerList.createLayer returned null');
        return;
      }

      // XDWorld JSLayer defaults maxDistance to 3000m, which culls the dam at 11.5km altitude.
      layer.setMinDistance?.(1);
      layer.setMaxDistance?.(500000);

      const polygons =
        damAoi.geometry.type === 'Polygon'
          ? [damAoi.geometry.coordinates]
          : damAoi.geometry.coordinates;

      let totalVertices = 0;
      polygons.forEach((rings, polyIdx) => {
        const polygon = mod.createPolygon(`${damAoi.id}-${polyIdx}`);
        const style = new mod.JSPolygonStyle();
        style.setFill(true);
        // JSColor(alpha, r, g, b): subtle transparent cyan fill + crisp outline
        style.setFillColor(new mod.JSColor(45, 34, 211, 238));
        style.setOutLine(true);
        style.setOutLineWidth(2.5);
        style.setOutLineColor(new mod.JSColor(255, 34, 211, 238));
        polygon.setStyle(style);

        const vertexArray = new mod.JSVec3Array();
        const partCollection = new mod.Collection();

        for (const ring of rings) {
          for (const [lon, lat] of ring) {
            vertexArray.push(new mod.JSVector3D(lon, lat, 5.0));
            totalVertices += 1;
          }
          partCollection.add(ring.length);
        }

        polygon.setPartCoordinates(vertexArray, partCollection);
        layer.addObject(polygon, 0);
        vertexArray.delete?.();
        partCollection.delete?.();
      });

      objLayerList.delete?.();
      mod.XDRenderData?.();
      setBoundaryStatus(`Rendered (${totalVertices} vertices from verified DE Africa polygon)`);
    } catch (err) {
      setBoundaryStatus(
        `Polygon render error: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, [damAoi, engineState, showBoundary]);

  // Mount / toggle Planetary Computer Sentinel-2 L2A via XDWorld's documented Module.WMTS() API
  useEffect(() => {
    const mod = moduleRef.current;
    if (engineState !== 'ready' || !mod) return;

    if (typeof mod.WMTS !== 'function') {
      setWmtsEngineStatus('Module.WMTS() is unavailable in this XDWorld build');
      return;
    }

    try {
      const wmts = mod.WMTS();
      if (!showSentinel2) {
        wmts.clear?.();
        wmts.setblank?.();
        mod.XDRenderData?.();
        setWmtsEngineStatus('Sentinel-2 L2A WMTS layer hidden by toggle (ellipsoid restored)');
        return;
      }

      if (!s2Scene) {
        setWmtsEngineStatus(s2Message || 'Waiting for live Planetary Computer Sentinel-2 scene');
        return;
      }

      const tileUrl = buildPlanetaryComputerTileUrl(s2Scene, s2Mode);
      wmts.clear?.();
      wmts.provider = {
        url: tileUrl,
        vworldTileSet: false,
        tileExtent: {
          min: new mod.JSVector2D(-WEB_MERCATOR_HALF_EXTENT, -WEB_MERCATOR_HALF_EXTENT),
          max: new mod.JSVector2D(WEB_MERCATOR_HALF_EXTENT, WEB_MERCATOR_HALF_EXTENT),
        },
        projection: 'EPSG:3857',
        tileSize: 256,
        resolutions: WEB_MERCATOR_RESOLUTIONS,
        matrixIds: WEB_MERCATOR_MATRIX_IDS,
        indexOrder: true,
        iscrack: false,
        crackvalue: 1000,
        serviceLevel: { min: 8, max: 16 },
      };
      wmts.refresh?.();
      mod.XDRenderData?.();
      setWmtsEngineStatus(
        `WMTS active (${s2Mode.toUpperCase()} · ${s2Scene.datetime.slice(0, 10)} · EPSG:3857)`
      );
    } catch (err) {
      setWmtsEngineStatus(`WMTS setup error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [engineState, s2Message, s2Mode, s2Scene, showSentinel2]);

  const wofs = hydroStatus?.wofs;
  const renderableScene = wofs?.renderableWmsScene;

  return (
    <div className="min-h-screen h-screen w-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="h-12 shrink-0 border-b border-slate-800 bg-slate-950/95 px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <a
            href="/"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 border border-slate-700 text-xs font-mono text-slate-200 hover:bg-slate-800 hover:text-white transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to GCDTP (Cesium)</span>
          </a>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-white truncate">
                XDWorld v{XDWORLD_VERSION} Engine Proof of Concept
              </span>
              <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-sky-300 text-[10px] font-mono uppercase">
                Isolated /xdworld-poc
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${
              engineState === 'ready'
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : engineState === 'error'
                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
            }`}
          >
            {engineState === 'ready' ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : engineState === 'error' ? (
              <AlertTriangle className="w-3 h-3" />
            ) : (
              <RefreshCw className="w-3 h-3 animate-spin" />
            )}
            <span>
              {engineState === 'ready'
                ? 'Engine Ready'
                : engineState === 'error'
                ? 'Engine Error'
                : 'Loading WASM...'}
            </span>
          </span>
        </div>
      </header>

      {/* Main Viewport */}
      <div className="relative flex-1 min-h-0">
        {/* React-owned XDWorld mount container */}
        <div
          ref={mapContainerRef}
          id="xdworld-poc-container"
          className="w-full h-full bg-slate-900"
        />

        {/* Visible Error Overlay if XDWorld fails or key is missing */}
        {engineState === 'error' && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-6 pointer-events-none">
            <div className="max-w-lg w-full bg-slate-950/95 border border-rose-500/50 rounded-xl p-4 shadow-2xl space-y-2 pointer-events-auto font-mono">
              <div className="flex items-center gap-2 text-rose-300 text-xs font-bold uppercase">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>XDWorld v{XDWORLD_VERSION} Initialization Error</span>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed break-words">
                {engineError || 'Unknown XDWorld initialization failure.'}
              </p>
              <p className="text-[11px] text-slate-400">
                Set <code className="text-slate-200">VITE_XDWORLD_KEY</code> in{' '}
                <code className="text-slate-200">.env</code> if a domain/terrain key is required by
                your XDWorld deployment.
              </p>
            </div>
          </div>
        )}

        {/* Left Control & Provenance Panel */}
        <aside className="absolute top-3 left-3 z-20 w-88 max-w-[calc(100%-24px)] max-h-[calc(100%-24px)] overflow-y-auto bg-slate-950/95 backdrop-blur-md border border-slate-800 rounded-xl p-3.5 space-y-3 shadow-2xl font-mono text-[11px]">
          {/* Engine Diagnostics */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-300 border-b border-white/10 pb-1">
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-sky-400" />
                <span>XDWorld Runtime</span>
              </span>
              <span className="text-sky-300">v{XDWORLD_VERSION}</span>
            </div>
            <div className="text-[10px] text-slate-300 space-y-0.5">
              <div>
                Engine Key:{' '}
                {engineMeta?.keyConfigured ? (
                  <span className="text-emerald-300">Configured (VITE_XDWORLD_KEY)</span>
                ) : (
                  <span className="text-amber-300">Engine key not configured</span>
                )}
              </div>
              <div>
                Workers: <span className="text-slate-200">XDWorldWorker v{XDWORLD_VERSION}</span>
              </div>
              <div>
                Basemap:{' '}
                <span className="text-slate-200">
                  {showSentinel2 && s2Scene
                    ? 'Planetary Computer WMTS'
                    : engineMeta?.basemapMode === 'vworld-terrain'
                    ? 'VWorld DEM + Imagery'
                    : 'Ellipsoid Only'}
                </span>
              </div>
            </div>
            {engineMeta?.warnings.map((w, i) => (
              <div
                key={i}
                className="text-[10px] text-amber-200 bg-amber-950/40 border border-amber-500/30 rounded px-2 py-1 leading-snug"
              >
                {w}
              </div>
            ))}
          </div>

          {/* Verified AOI Card */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
            <div className="flex items-center justify-between border-b border-white/10 pb-1">
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-cyan-300">
                <Waves className="w-3.5 h-3.5" />
                <span>Verified AOI Boundary</span>
              </span>
              <button
                type="button"
                onClick={flyToDam}
                disabled={engineState !== 'ready'}
                className="px-2 py-0.5 rounded bg-cyan-950/70 border border-cyan-500/35 text-cyan-200 hover:bg-cyan-900/70 inline-flex items-center gap-1 text-[10px] cursor-pointer disabled:opacity-50"
              >
                <MapPin className="w-3 h-3" />
                <span>Zoom Dam</span>
              </button>
            </div>

            <label className="flex items-center gap-2 cursor-pointer text-slate-100 font-semibold">
              <input
                type="checkbox"
                checked={showBoundary}
                onChange={() => setShowBoundary((v) => !v)}
                className="accent-cyan-400 cursor-pointer"
              />
              <span>Historical water extent</span>
            </label>

            <div className="text-[10px] text-slate-400 space-y-0.5 pl-5 leading-snug">
              <div>
                AOI ID: <span className="text-cyan-200">{damAoi?.id ?? 'dea-wb-ked7m5wwuf'}</span>
              </div>
              <div>
                Source:{' '}
                <span className="text-slate-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.attribution}</span>
              </div>
              <div>
                UID: <span className="text-slate-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.uid}</span> ·
                wb_id:{' '}
                <span className="text-slate-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.wbId}</span> · ~
                {DE_AFRICA_GABORONE_DAM_WATERBODY.areaKm2} km²
              </div>
              <div className="text-slate-300">Status: {boundaryStatus}</div>
              <div className="text-amber-300/90">
                Historical water extent only — not current water area, dam capacity, official WUC
                shoreline, or flood extent.
              </div>
            </div>
          </div>

          {/* Real EO Layer Card: Planetary Computer Sentinel-2 via Module.WMTS() */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 space-y-2">
            <div className="flex items-center justify-between border-b border-white/10 pb-1">
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-emerald-300">
                <Satellite className="w-3.5 h-3.5" />
                <span>Real EO · Sentinel-2 L2A (WMTS)</span>
              </span>
              <button
                type="button"
                onClick={fetchSentinel2Scene}
                disabled={s2Status === 'loading'}
                className="p-1 rounded bg-slate-800 border border-slate-700 text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
                title="Refresh /api/pc/sentinel2-search"
              >
                <RefreshCw
                  className={`w-3 h-3 ${s2Status === 'loading' ? 'animate-spin text-emerald-400' : ''}`}
                />
              </button>
            </div>

            <label className="flex items-center gap-2 cursor-pointer text-slate-100 font-semibold">
              <input
                type="checkbox"
                checked={showSentinel2}
                onChange={() => setShowSentinel2((v) => !v)}
                className="accent-emerald-400 cursor-pointer"
              />
              <span>Planetary Computer Sentinel-2 L2A</span>
            </label>

            <div className="grid grid-cols-2 gap-1.5 pl-5">
              <button
                type="button"
                onClick={() => setS2Mode('ndvi')}
                className={`px-2 py-1 rounded border text-[10px] cursor-pointer transition ${
                  s2Mode === 'ndvi'
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 font-bold'
                    : 'bg-slate-950/60 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                NDVI (B08/B04)
              </button>
              <button
                type="button"
                onClick={() => setS2Mode('visual')}
                className={`px-2 py-1 rounded border text-[10px] cursor-pointer transition ${
                  s2Mode === 'visual'
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-200 font-bold'
                    : 'bg-slate-950/60 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                True Color (RGB)
              </button>
            </div>

            <div className="text-[10px] text-slate-300 space-y-0.5 pl-5 leading-snug">
              <div>
                STAC Status:{' '}
                <span className="text-white font-semibold">{s2Status}</span>
              </div>
              <div>
                Engine Layer: <span className="text-slate-200">{wmtsEngineStatus}</span>
              </div>
              {s2Scene && (
                <>
                  <div>
                    Observation Date:{' '}
                    <span className="text-emerald-200 font-semibold">
                      {s2Scene.datetime.slice(0, 10)}
                    </span>
                  </div>
                  <div>
                    Scene ID: <span className="text-slate-200 break-all">{s2Scene.id}</span>
                  </div>
                  <div>
                    Collection:{' '}
                    <span className="text-slate-200">{s2Scene.collection}</span> · Cloud:{' '}
                    <span className="text-slate-200">
                      {typeof s2Scene.cloudCover === 'number'
                        ? `${s2Scene.cloudCover.toFixed(1)}%`
                        : 'n/a'}
                    </span>{' '}
                    · Age: <span className="text-slate-200">{s2Scene.ageDays}d</span>
                  </div>
                </>
              )}
              {s2Message && <div className="text-amber-300/90">{s2Message}</div>}
              <div>
                Attribution:{' '}
                <span className="text-slate-200">
                  Microsoft Planetary Computer STAC · Copernicus Sentinel-2 L2A
                </span>
              </div>
              <div className="text-slate-400">
                Rendered natively via <code className="text-slate-300">Module.WMTS()</code> as a
                global basemap (XDWorld WMTS does not clip to AOI polygon natively).
              </div>
            </div>

            {s2Mode === 'ndvi' ? (
              <div className="pt-1.5 border-t border-white/10 space-y-1.5">
                <div className="flex items-center justify-between text-[9.5px]">
                  <span className="font-bold uppercase text-slate-400">
                    {SENTINEL2_NDVI_SPEC.shortLabel} Legend
                  </span>
                  <span className="text-emerald-300">{formatNdviRangeLabel()}</span>
                </div>
                <div
                  className="h-2.5 w-full rounded border border-white/15"
                  style={{ background: getNdviLegendGradientCss() }}
                />
                <div className="flex justify-between text-[9px] text-slate-400">
                  {SENTINEL2_NDVI_SPEC.legendStops.map((stop) => (
                    <span key={stop.value}>{stop.label}</span>
                  ))}
                </div>
                <div className="flex justify-between text-[9px] text-slate-300">
                  {SENTINEL2_NDVI_SPEC.anchorLabels.map((lbl) => (
                    <span key={lbl}>{lbl}</span>
                  ))}
                </div>
                <div className="text-[9.5px] text-amber-300/90 leading-snug">
                  Formula: {SENTINEL2_NDVI_SPEC.displayFormula}.{' '}
                  {SENTINEL2_NDVI_SPEC.nonThermalDisclaimer}
                </div>
              </div>
            ) : (
              <div className="pt-1.5 border-t border-white/10 text-[9.5px] text-slate-400">
                True-color optical surface reflectance composite (Bands B04/B03/B02).
              </div>
            )}
          </div>

          {/* Hydrology Status Reference Card (/api/hydro/gaborone-notwane) */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 space-y-2">
            <div className="flex items-center justify-between border-b border-white/10 pb-1">
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-blue-300">
                <Droplets className="w-3.5 h-3.5" />
                <span>DE Africa WOfS Status</span>
              </span>
              <button
                type="button"
                onClick={fetchHydroStatus}
                disabled={hydroLoading}
                className="p-1 rounded bg-slate-800 border border-slate-700 text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
                title="Refresh /api/hydro/gaborone-notwane"
              >
                <RefreshCw
                  className={`w-3 h-3 ${hydroLoading ? 'animate-spin text-sky-400' : ''}`}
                />
              </button>
            </div>

            {hydroError && (
              <div className="text-[10px] text-rose-300 bg-rose-950/40 border border-rose-500/35 rounded px-2 py-1">
                {hydroError}
              </div>
            )}

            <div className="text-[10px] text-slate-300 space-y-0.5 leading-snug">
              <div>
                Service Status:{' '}
                <span className="text-white font-semibold">
                  {hydroLoading ? 'Querying backend...' : wofs?.status ?? 'unavailable'}
                </span>
              </div>
              {renderableScene && (
                <>
                  <div>
                    Latest Renderable Pass:{' '}
                    <span className="text-blue-200 font-semibold">{renderableScene.date}</span>
                  </div>
                  <div>
                    Scene ID: <span className="text-slate-200 break-all">{renderableScene.title}</span>
                  </div>
                  <div>
                    Platform: <span className="text-slate-200">{renderableScene.platform}</span> ·
                    Cloud: <span className="text-slate-200">{renderableScene.cloudCover}%</span>
                  </div>
                </>
              )}
              {wofs?.wmsTimeLagNote && (
                <div className="text-slate-400">{wofs.wmsTimeLagNote}</div>
              )}
              <div className="text-amber-300/90 bg-amber-950/35 border border-amber-500/25 rounded px-2 py-1 mt-1">
                Browser WMS tile overlay from <code className="text-amber-200">ows.digitalearth.africa</code>{' '}
                was skipped: Chromium XHRs receive CloudFront HTTP 403 without{' '}
                <code className="text-amber-200">Access-Control-Allow-Origin</code> (observed on
                both Cesium and XDWorld without a proxy).
              </div>
            </div>

            <div className="pt-1.5 border-t border-white/10 space-y-1">
              <div className="text-[9.5px] font-bold uppercase text-slate-400">
                WOfS Reference Classes
              </div>
              <div className="grid grid-cols-2 gap-1">
                {WOFS_OBSERVATIONS_LEGEND.map((item) => (
                  <div key={item.label} className="flex items-center gap-1.5 text-[9.5px]">
                    <span
                      className="w-2.5 h-2.5 rounded-sm border border-white/25 shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="text-slate-300 truncate">{item.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
