/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, PanelRightOpen, Ruler, Trash2, X } from 'lucide-react';
import { useGaboroneNotwaneHydro } from '../hooks/useGaboroneNotwaneHydro';
import { usePlanetaryComputerSentinel2 } from '../hooks/usePlanetaryComputerSentinel2';
import { usePolygonRiskSeries } from '../hooks/usePolygonRiskSeries';
import type { PolygonColorMetric } from '../utils/colorRamps';
import {
  applyBasemapImageryAsync,
  applyGlobeEnvironment,
  applySplitCompareToLayers,
  attachViewerInteractionHandlers,
  captureMapSnapshotPng,
  computeGeodesicDistanceMeters,
  createCesiumViewer,
  flyCameraToAsset,
  flyCameraToBbox,
  flyCameraToBotswana,
  flyCameraToGeocoderResult,
  flyToNamedTarget,
  getCesium,
  hasCesiumIonToken,
  mountAdm0Outlines,
  searchCesiumGeocoder,
  setGlobeSceneMode,
  syncIonTilesetAsync,
  syncMeasureEntities,
  toggleElementFullscreen,
  type BasemapMode,
  type CursorCoords,
  type GeocoderResultItem,
  type GlobeSceneMode,
  type MeasurePoint,
} from '../globe/viewer';
import { declutterAssetLabels, syncAssetEntities } from '../globe/assets';
import {
  clearMountedModels,
  createMountedModelsRegistry,
  flyCameraToModel,
  syncModelsOnGlobe,
} from '../globe/models3d';
import {
  buildGlobeRenderedLayers,
  buildInspectedPolygonFromPick,
  computeViewReadouts,
  mountOrTogglePolygonPrimitives,
  recolorAllPolygonLayers,
  usePolygonPrimitiveRefs,
} from '../globe/polygons';
import {
  buildLayerDrawerProps,
  mountChirpsImagery,
  mountSentinel2Imagery,
  mountWofsImagery,
} from '../globe/imagery';
import { deriveWeatherNodes, syncHydroAndStationEntities } from '../globe/hydro';
import {
  filterFireHotspots,
  flyCameraToFire,
  mountFirmsWmsImagery,
  syncFireHotspotEntities,
} from '../globe/fires';
import { syncOsmEntities } from '../globe/osm';
import type {
  AssetRecord,
  DemoModeId,
  FireHotspotFilterState,
  FireHotspotRecord,
  FirmsIngestSummary,
  InspectedPolygonInfo,
  Model3DRecord,
  OverviewPayload,
  ProviderSummarySnapshot,
  RenderedLayerItem,
  SimulationRunRecord,
} from '../types/gcdtp';
import { ActiveLayerLegend } from './ActiveLayerLegend';
import {
  LeftWorkspaceDock,
  type ActiveLeftDrawer,
  type StoryStopItem,
} from './IconRail';
import { HoverAssetCard, MapToolbar, SplitCompareOverlay } from './MapToolbar';
import { TimelineBar, type TimelineMode } from './TimelineBar';

interface CesiumGlobeProps {
  isVisible?: boolean;
  assets: AssetRecord[];
  overview?: OverviewPayload | null;
  activeLayers: string[];
  onToggleLayer: (layerId: string) => void;
  selectedAsset: AssetRecord | null;
  onSelectAsset: (asset: AssetRecord | null) => void;
  selectedFire?: FireHotspotRecord | null;
  onSelectFire?: (fire: FireHotspotRecord | null) => void;
  flyToFireRequest?: { fire: FireHotspotRecord; nonce: number } | null;
  onRefreshOverview?: () => Promise<void> | void;
  inspectedPolygon?: InspectedPolygonInfo | null;
  onInspectedPolygonChange?: (info: InspectedPolygonInfo | null) => void;
  activeLeftDrawer: ActiveLeftDrawer;
  onSelectLeftDrawer: (drawer: Exclude<ActiveLeftDrawer, null>) => void;
  onCloseLeftDrawer: () => void;
  rightDrawerOpen: boolean;
  onOpenRightDrawer: () => void;
  modelsDrawerContent?: React.ReactNode;
  advisorDrawerContent?: React.ReactNode;
  rightDrawerContent?: React.ReactNode;
  onProviderSnapshot?: (snapshot: ProviderSummarySnapshot, refreshWeather: () => void) => void;
  onRenderedLayersChange?: (layers: RenderedLayerItem[]) => void;
  simulationOverlay?: { runName: string; dayNumber: number; scoresByAsset: Record<string, number> } | null;
  activeSimRun?: SimulationRunRecord | null;
  simDayIndex?: number;
  onChangeSimDayIndex?: (day: number) => void;
  onClearSimulationOverlay?: () => void;
  timelineMode: TimelineMode;
  onChangeTimelineMode: (mode: TimelineMode) => void;
  demoMode: DemoModeId;
  onChangeDemoMode: (mode: DemoModeId) => void;
  selectedDate: string | null;
  onChangeSelectedDate: (date: string | null) => void;
  onRunDemoPreset?: (p: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  }) => Promise<void> | void;
  extrudePolygons: boolean;
  onToggleExtrudePolygons: () => void;
  splitCompare: boolean;
  onToggleSplitCompare: () => void;
  storyStops: StoryStopItem[];
  storyTourActive: boolean;
  storyStopIdx: number;
  onSelectStoryStop: (idx: number) => void;
  onStepStoryTour: (delta: number) => void;
  externalFlyRequest?: { target: string; nonce: number } | null;
  models?: Model3DRecord[];
  onOpenSplat?: (model: Model3DRecord) => void;
  flyToModelRequest?: {
    lon: number;
    lat: number;
    heightOffsetM: number;
    nonce: number;
  } | null;
}

function formatDistanceLabel(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function buildClockIso(dateStr: string, solarHourCat: number): string {
  // Botswana uses Central Africa Time (UTC+2, no DST).
  const baseMs = Date.parse(`${dateStr}T00:00:00Z`);
  const safeBase = Number.isFinite(baseMs) ? baseMs : Date.now();
  const utcMs = safeBase + (solarHourCat - 2) * 3600 * 1000;
  return new Date(utcMs).toISOString();
}

export const CesiumGlobe: React.FC<CesiumGlobeProps> = (props) => {
  const {
    isVisible = true,
    assets, overview = null, activeLayers, onToggleLayer, selectedAsset, onSelectAsset,
    selectedFire = null, onSelectFire, flyToFireRequest = null, onRefreshOverview,
    inspectedPolygon: inspectedPolygonProp, onInspectedPolygonChange, activeLeftDrawer,
    onSelectLeftDrawer, onCloseLeftDrawer, rightDrawerOpen, onOpenRightDrawer,
    modelsDrawerContent, advisorDrawerContent, rightDrawerContent, onProviderSnapshot, onRenderedLayersChange,
    simulationOverlay, activeSimRun = null, simDayIndex = 0, onChangeSimDayIndex,
    onClearSimulationOverlay, timelineMode, onChangeTimelineMode, demoMode, onChangeDemoMode,
    selectedDate, onChangeSelectedDate, onRunDemoPreset, extrudePolygons,
    onToggleExtrudePolygons, splitCompare, onToggleSplitCompare, storyStops, storyTourActive,
    storyStopIdx, onSelectStoryStop, onStepStoryTour, externalFlyRequest,
    models = [], onOpenSplat, flyToModelRequest,
  } = props;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const creditRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<any>(null);
  const ellipsoidProviderRef = useRef<any>(null);
  const worldTerrainProviderRef = useRef<any>(null);
  const basemapLayerRef = useRef<any>(null);
  const s2LayerRef = useRef<any>(null);
  const wofsLayerRef = useRef<any>(null);
  const chirpsLayerRef = useRef<any>(null);
  const firmsWmsLayerRef = useRef<any>(null);
  const osmBuildingsRef = useRef<any>(null);
  const photorealistic3dRef = useRef<any>(null);
  const polygonRefs = usePolygonPrimitiveRefs();
  const modelsRegistryRef = useRef(createMountedModelsRegistry());

  const hasIonToken = useMemo(() => hasCesiumIonToken(), []);
  const [viewerReady, setViewerReady] = useState(false);
  const [cesiumMissing, setCesiumMissing] = useState(false);
  const [terrainEnabled, setTerrainEnabled] = useState(hasIonToken);
  const [terrainActive, setTerrainActive] = useState(false);
  const [terrainError, setTerrainError] = useState<string | null>(null);
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('ion-aerial');
  const [basemapStatus, setBasemapStatus] = useState<'ok' | 'unavailable' | 'error'>(
    hasIonToken ? 'ok' : 'unavailable'
  );
  const [basemapLabel, setBasemapLabel] = useState<string>(
    hasIonToken ? 'Ion Aerial' : 'Cesium ion unavailable'
  );
  const [basemapWarning, setBasemapWarning] = useState<string | null>(
    hasIonToken ? null : 'VITE_CESIUM_ION_TOKEN is required to stream Cesium ion globe imagery.'
  );
  const [sceneMode, setSceneMode] = useState<GlobeSceneMode>('3d');
  const [osmBuildingsEnabled, setOsmBuildingsEnabled] = useState(false);
  const [photorealistic3dEnabled, setPhotorealistic3dEnabled] = useState(false);
  const [tilesetError, setTilesetError] = useState<string | null>(null);
  const [enableLighting, setEnableLighting] = useState(false);
  const [enableShadows, setEnableShadows] = useState(false);
  const [enableAtmosphere, setEnableAtmosphere] = useState(true);
  const [solarHourCat, setSolarHourCat] = useState(12);
  const [verticalExaggeration, setVerticalExaggeration] = useState(1);
  const [measureActive, setMeasureActive] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<MeasurePoint[]>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [overlayOpacity, setOverlayOpacity] = useState(0.62);
  const [showWeatherNodes, setShowWeatherNodes] = useState(true);
  const [showFires, setShowFires] = useState(true);
  const [fireFilters, setFireFilters] = useState<FireHotspotFilterState>({
    period: '5d',
    source: 'all',
    confidence: 'all',
  });
  const [fireRefreshing, setFireRefreshing] = useState(false);
  const [fireNotice, setFireNotice] = useState<string | null>(null);
  const [showFirmsWms, setShowFirmsWms] = useState(false);
  const [firmsWmsLayer, setFirmsWmsLayer] = useState<string>('fires_viirs_noaa20_24');
  const [firmsWmsWarning, setFirmsWmsWarning] = useState<string | null>(null);
  const [cursorCoords, setCursorCoords] = useState<CursorCoords | null>(null);
  const [altitudeKm, setAltitudeKm] = useState(1800);
  const [hoveredAsset, setHoveredAsset] = useState<AssetRecord | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [localInspectedPolygon, setLocalInspectedPolygon] = useState<InspectedPolygonInfo | null>(null);
  const [polygonCountLoaded, setPolygonCountLoaded] = useState(0);
  const [splitPct, setSplitPct] = useState(50);

  const inspectedPolygon = inspectedPolygonProp !== undefined ? inspectedPolygonProp : localInspectedPolygon;
  const updateInspectedPolygon = useCallback(
    (next: InspectedPolygonInfo | null) => {
      if (onInspectedPolygonChange) onInspectedPolygonChange(next);
      else setLocalInspectedPolygon(next);
    },
    [onInspectedPolygonChange]
  );

  const terrainEnabledRef = useRef(terrainEnabled);
  terrainEnabledRef.current = terrainEnabled;
  const measureActiveRef = useRef(measureActive);
  measureActiveRef.current = measureActive;
  const splitCompareRef = useRef(splitCompare);
  splitCompareRef.current = splitCompare;
  const updateInspectedRef = useRef(updateInspectedPolygon);
  updateInspectedRef.current = updateInspectedPolygon;
  const onSelectAssetRef = useRef(onSelectAsset);
  onSelectAssetRef.current = onSelectAsset;
  const onSelectFireRef = useRef(onSelectFire);
  onSelectFireRef.current = onSelectFire;
  const polyRefsRef = useRef(polygonRefs);
  polyRefsRef.current = polygonRefs;
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const onOpenSplatRef = useRef(onOpenSplat);
  onOpenSplatRef.current = onOpenSplat;

  const showH3 = activeLayers.includes('h3-drought') || activeLayers.includes('h3-heat-anomaly');
  const showCatchments = activeLayers.includes('catchments-flood');
  const showAdm1 = activeLayers.includes('adm1-choropleth');
  const showRivers = activeLayers.includes('rivers-hydrorivers');
  const showFootprints = activeLayers.includes('asset-footprints');
  const activeH3Resolution: 4 | 5 = altitudeKm < 450 ? 5 : 4;
  const h3Metric: PolygonColorMetric =
    activeLayers.includes('h3-heat-anomaly') || demoMode === 'heat-anomaly' ? 'heat' : 'drought';
  const adm1Metric: PolygonColorMetric =
    demoMode === 'heat-anomaly' ? 'heat' : demoMode === 'catchment-flood' ? 'flood' : 'drought';

  const polygonSeries = usePolygonRiskSeries(true);
  const todayStr = new Date().toISOString().slice(0, 10);
  const activeDate = useMemo(() => {
    const dates = polygonSeries.availableDates;
    if (selectedDate && dates.includes(selectedDate)) return selectedDate;
    return dates.includes(todayStr) ? todayStr : dates[dates.length - 1] ?? todayStr;
  }, [polygonSeries.availableDates, selectedDate, todayStr]);
  const effectiveSimRun = timelineMode === 'scenario' ? activeSimRun : null;

  const clockDateStr = useMemo(() => {
    if (effectiveSimRun) {
      const matched = effectiveSimRun.results.find((pt) => pt.day === simDayIndex);
      if (matched?.date) return matched.date.slice(0, 10);
      const startMs = Date.parse(`${todayStr}T00:00:00Z`);
      return new Date(startMs + simDayIndex * 86400000).toISOString().slice(0, 10);
    }
    return activeDate;
  }, [effectiveSimRun, simDayIndex, activeDate, todayStr]);

  const s2 = usePlanetaryComputerSentinel2((aoi) => flyCameraToBbox(viewerRef.current, aoi?.bbox));
  const hydro = useGaboroneNotwaneHydro();

  const weatherNodes = useMemo(() => deriveWeatherNodes(overview, todayStr), [overview, todayStr]);
  const weatherStatus: 'loading' | 'synced' | 'unavailable' = weatherNodes
    ? 'synced'
    : overview
    ? 'unavailable'
    : 'loading';
  const weatherUpdatedAt = weatherNodes?.fetchedAt ?? overview?.lastSyncAt ?? null;

  useEffect(() => {
    onProviderSnapshot?.(
      {
        weatherStatus, weatherUpdatedAt, s2Status: s2.s2Status, s2Scene: s2.s2Scene,
        hydroStatus: hydro.hydroStatus, hydroLoading: hydro.hydroLoading,
        osmStatus: hydro.osmStatus, osmData: hydro.osmData,
      },
      () => {}
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weatherStatus, weatherUpdatedAt, s2.s2Status, s2.s2Scene, hydro.hydroStatus, hydro.hydroLoading, hydro.osmStatus, hydro.osmData]);

  const runDeclutter = useCallback(() => {
    declutterAssetLabels({
      viewer: viewerRef.current,
      assets,
      selectedAssetId: selectedAsset?.asset.id ?? null,
      simulationScoresByAsset: effectiveSimRun ? simulationOverlay?.scoresByAsset ?? null : null,
      fallbackAltitudeKm: altitudeKm,
    });
  }, [assets, selectedAsset?.asset.id, effectiveSimRun, simulationOverlay, altitudeKm]);

  const runDeclutterRef = useRef(runDeclutter);
  runDeclutterRef.current = runDeclutter;

  useEffect(() => {
    if (!containerRef.current) return;
    const init = createCesiumViewer(containerRef.current, creditRef.current);
    if (!init) {
      setCesiumMissing(true);
      return;
    }
    const { viewer, ellipsoidProvider, worldTerrainPromise } = init;
    viewerRef.current = viewer;
    ellipsoidProviderRef.current = ellipsoidProvider;

    if (worldTerrainPromise) {
      worldTerrainPromise
        .then((worldTerrain) => {
          if (!viewer.isDestroyed()) {
            worldTerrainProviderRef.current = worldTerrain;
            setTerrainError(null);
            if (terrainEnabledRef.current) {
              viewer.terrainProvider = worldTerrain;
              viewer.scene.globe.depthTestAgainstTerrain = true;
              setTerrainActive(true);
            }
            viewer.scene.requestRender();
          }
        })
        .catch(() => {
          if (!viewer.isDestroyed()) {
            setTerrainActive(false);
            setTerrainError('Cesium World Terrain failed to load; using WGS84 Ellipsoid.');
          }
        });
    }

    setViewerReady(true);
    const detach = attachViewerInteractionHandlers({
      viewer,
      isMeasureMode: () => measureActiveRef.current,
      onMeasurePoint: (pt) => setMeasurePoints((prev) => [...prev, pt]),
      onMeasureClear: () => setMeasurePoints([]),
      onPickStringId: (id) => {
        onSelectAssetRef.current(null);
        onSelectFireRef.current?.(null);
        updateInspectedRef.current(buildInspectedPolygonFromPick(id, polyRefsRef.current));
      },
      onPickAssetData: (assetData) => {
        onSelectFireRef.current?.(null);
        onSelectAssetRef.current(assetData);
        updateInspectedRef.current(null);
      },
      onPickFireHotspot: (fireData) => {
        onSelectAssetRef.current(null);
        updateInspectedRef.current(null);
        onSelectFireRef.current?.(fireData as FireHotspotRecord);
      },
      onPickSplatModelId: (modelId) => {
        const match = modelsRef.current.find((m) => m.id === modelId);
        if (match) onOpenSplatRef.current?.(match);
      },
      onHoverAsset: (assetData, pos) => {
        setHoveredAsset(assetData);
        if (pos) setHoverPos(pos);
      },
      onCursorCoords: setCursorCoords,
      onCameraAltitudeKm: setAltitudeKm,
      onDeclutter: () => runDeclutterRef.current(),
    });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (!viewer.isDestroyed()) {
              viewer.resize();
              viewer.scene.requestRender();
            }
          })
        : null;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    const modelsReg = modelsRegistryRef.current;
    return () => {
      resizeObserver?.disconnect();
      clearMountedModels(viewer, modelsReg);
      if (!viewer.isDestroyed()) {
        if (osmBuildingsRef.current && viewer.scene.primitives.contains(osmBuildingsRef.current)) {
          viewer.scene.primitives.remove(osmBuildingsRef.current);
        }
        if (
          photorealistic3dRef.current &&
          viewer.scene.primitives.contains(photorealistic3dRef.current)
        ) {
          viewer.scene.primitives.remove(photorealistic3dRef.current);
        }
      }
      osmBuildingsRef.current = null;
      photorealistic3dRef.current = null;
      detach();
      if (!viewer.isDestroyed()) viewer.destroy();
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!isVisible || !viewerReady || !viewer || viewer.isDestroyed()) return;
    const id = requestAnimationFrame(() => {
      if (!viewer.isDestroyed()) {
        viewer.resize();
        viewer.scene.requestRender();
        runDeclutterRef.current();
      }
    });
    return () => cancelAnimationFrame(id);
  }, [isVisible, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    const id = requestAnimationFrame(() => runDeclutter());
    return () => cancelAnimationFrame(id);
  }, [viewerReady, runDeclutter]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !viewerReady || viewer.isDestroyed()) return;
    if (terrainEnabled && worldTerrainProviderRef.current) {
      viewer.terrainProvider = worldTerrainProviderRef.current;
      viewer.scene.globe.depthTestAgainstTerrain = !photorealistic3dEnabled;
      setTerrainActive(true);
    } else if (ellipsoidProviderRef.current) {
      viewer.terrainProvider = ellipsoidProviderRef.current;
      viewer.scene.globe.depthTestAgainstTerrain = false;
      setTerrainActive(false);
    }
    viewer.scene.requestRender();
  }, [terrainEnabled, photorealistic3dEnabled, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    let cancelled = false;
    void applyBasemapImageryAsync({
      viewer: viewerRef.current,
      currentLayer: basemapLayerRef.current,
      basemapMode,
      isCancelled: () => cancelled,
      onStatus: (status, label, warning) => {
        if (cancelled) return;
        setBasemapStatus(status);
        setBasemapLabel(label);
        setBasemapWarning(warning ?? null);
      },
    }).then((nextLayer) => {
      if (!cancelled) basemapLayerRef.current = nextLayer;
    });
    return () => {
      cancelled = true;
    };
  }, [basemapMode, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    setGlobeSceneMode(viewerRef.current, sceneMode);
    if (sceneMode !== '3d' && photorealistic3dEnabled) {
      setPhotorealistic3dEnabled(false);
    }
  }, [sceneMode, viewerReady, photorealistic3dEnabled]);

  useEffect(() => {
    if (!viewerReady) return;
    let cancelled = false;
    void syncIonTilesetAsync({
      viewer: viewerRef.current,
      currentTileset: osmBuildingsRef.current,
      enabled: osmBuildingsEnabled && !photorealistic3dEnabled && sceneMode !== '2d',
      kind: 'osm-buildings',
      isCancelled: () => cancelled,
      onError: (msg) => {
        if (!cancelled && msg) setTilesetError(msg);
        else if (!cancelled && !photorealistic3dEnabled) setTilesetError(null);
      },
    }).then((tileset) => {
      if (!cancelled) osmBuildingsRef.current = tileset;
    });
    return () => {
      cancelled = true;
    };
  }, [osmBuildingsEnabled, photorealistic3dEnabled, sceneMode, viewerReady]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed()) return;
    let cancelled = false;
    const active = photorealistic3dEnabled && sceneMode === '3d';
    viewer.scene.globe.show = !active;
    viewer.scene.requestRender();

    void syncIonTilesetAsync({
      viewer,
      currentTileset: photorealistic3dRef.current,
      enabled: active,
      kind: 'google-photorealistic',
      isCancelled: () => cancelled,
      onError: (msg) => {
        if (!cancelled) {
          setTilesetError(msg);
          if (msg && !viewer.isDestroyed()) {
            viewer.scene.globe.show = true;
            setPhotorealistic3dEnabled(false);
          }
        }
      },
    }).then((tileset) => {
      if (!cancelled) photorealistic3dRef.current = tileset;
    });
    return () => {
      cancelled = true;
    };
  }, [photorealistic3dEnabled, sceneMode, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    applyGlobeEnvironment(viewerRef.current, {
      enableLighting,
      enableShadows,
      enableAtmosphere,
      verticalExaggeration,
      clockIso: buildClockIso(clockDateStr, solarHourCat),
    });
  }, [
    viewerReady,
    enableLighting,
    enableShadows,
    enableAtmosphere,
    verticalExaggeration,
    clockDateStr,
    solarHourCat,
  ]);

  useEffect(() => {
    if (!viewerReady) return;
    syncMeasureEntities(viewerRef.current, measureActive ? measurePoints : []);
  }, [viewerReady, measureActive, measurePoints]);

  useEffect(() => {
    if (!viewerReady) return;
    applySplitCompareToLayers({
      viewer: viewerRef.current,
      enabled: splitCompare,
      splitPct,
      rightLayers: [
        s2LayerRef.current,
        wofsLayerRef.current,
        chirpsLayerRef.current,
        firmsWmsLayerRef.current,
      ],
    });
  }, [viewerReady, splitCompare, splitPct]);

  useEffect(() => {
    if (viewerReady) return mountAdm0Outlines(viewerRef.current);
  }, [viewerReady]);

  useEffect(() => {
    if (!externalFlyRequest || !viewerReady) return;
    flyToNamedTarget(viewerRef.current, externalFlyRequest.target, (target) => {
      const match = assets.find((a) => a.asset.id.toLowerCase() === target || a.asset.name.toLowerCase().includes(target));
      if (match) onSelectAsset(match);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalFlyRequest?.nonce, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    return mountOrTogglePolygonPrimitives({
      viewer: viewerRef.current, refs: polygonRefs, showH3, activeH3Resolution,
      showCatchments, showAdm1, showFootprints, showRivers,
      onPolygonCountDelta: (delta) => setPolygonCountLoaded((prev) => prev + delta),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewerReady, showH3, activeH3Resolution, showCatchments, showAdm1, showFootprints, showRivers]);

  useEffect(() => {
    if (!viewerReady) return;
    recolorAllPolygonLayers({
      viewer: viewerRef.current, refs: polygonRefs, showH3, showCatchments, showAdm1, showFootprints,
      activeH3Resolution, h3Metric, adm1Metric, activeDate, overlayOpacity, extrudePolygons,
      heatThresholdExtrude: demoMode === 'heat-anomaly', selectedPolygonId: inspectedPolygon?.polygonId,
      assets, simulationScoresByAsset: effectiveSimRun ? simulationOverlay?.scoresByAsset ?? null : null,
      activeSimRun: effectiveSimRun, simDayIndex, getRecordsForLayerDate: polygonSeries.getRecordsForLayerDate,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    viewerReady, showH3, showCatchments, showAdm1, showFootprints, activeH3Resolution, h3Metric,
    adm1Metric, activeDate, effectiveSimRun, simDayIndex, simulationOverlay, overlayOpacity,
    extrudePolygons, demoMode, inspectedPolygon?.polygonId, polygonSeries, polygonCountLoaded, assets,
  ]);

  useEffect(() => {
    if (!viewerReady) return;
    s2LayerRef.current = mountSentinel2Imagery({
      viewer: viewerRef.current, currentLayer: s2LayerRef.current, showRealS2: s2.showRealS2,
      s2Scene: s2.s2Scene, s2Mode: s2.s2Mode, selectedAoi: s2.selectedAoi, overlayOpacity,
      onTileStatus: (st, msg) => (st === 'ok' ? s2.setS2TileWarning((p) => (p ? null : p)) : msg && s2.setS2TileWarning(msg)),
    });
    const Cesium = getCesium();
    if (s2LayerRef.current && Cesium) {
      s2LayerRef.current.splitDirection = splitCompareRef.current
        ? Cesium.SplitDirection.RIGHT
        : Cesium.SplitDirection.NONE;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s2.showRealS2, s2.s2Scene, s2.s2Mode, s2.selectedAoi?.id, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    chirpsLayerRef.current = mountChirpsImagery({
      viewer: viewerRef.current, currentLayer: chirpsLayerRef.current,
      showChirpsRainfall: hydro.showChirpsRainfall, hydroStatus: hydro.hydroStatus, overlayOpacity,
    });
    const Cesium = getCesium();
    if (chirpsLayerRef.current && Cesium) {
      chirpsLayerRef.current.splitDirection = splitCompareRef.current
        ? Cesium.SplitDirection.RIGHT
        : Cesium.SplitDirection.NONE;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydro.showChirpsRainfall, hydro.hydroStatus?.chirpsRamp?.observationDate, hydro.hydroStatus?.chirpsRamp?.status, hydro.hydroStatus?.chirpsRamp?.cells, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    wofsLayerRef.current = mountWofsImagery({
      viewer: viewerRef.current, currentLayer: wofsLayerRef.current,
      showWofsObservedWater: hydro.showWofsObservedWater, wofsAoiId: hydro.wofsAoiId,
      hydroStatus: hydro.hydroStatus, overlayOpacity,
      onTileStatus: (st, msg) => (st === 'ok' ? hydro.setWofsTileWarning((p) => (p ? null : p)) : msg && hydro.setWofsTileWarning(msg)),
    });
    const Cesium = getCesium();
    if (wofsLayerRef.current && Cesium) {
      wofsLayerRef.current.splitDirection = splitCompareRef.current
        ? Cesium.SplitDirection.RIGHT
        : Cesium.SplitDirection.NONE;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydro.showWofsObservedWater, hydro.wofsAoiId, hydro.hydroStatus?.wofs.aoiId, hydro.hydroStatus?.wofs.wmsGetMapTemplate, hydro.hydroStatus?.wofs.renderableWmsScene?.date, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    setFirmsWmsWarning(null);
    firmsWmsLayerRef.current = mountFirmsWmsImagery({
      viewer: viewerRef.current,
      currentLayer: firmsWmsLayerRef.current,
      enabled: showFirmsWms,
      layerId: firmsWmsLayer,
      overlayOpacity,
      onTileStatus: (st, msg) =>
        st === 'ok' ? setFirmsWmsWarning((p) => (p ? null : p)) : msg && setFirmsWmsWarning(msg),
    });
    const Cesium = getCesium();
    if (firmsWmsLayerRef.current && Cesium) {
      firmsWmsLayerRef.current.splitDirection = splitCompareRef.current
        ? Cesium.SplitDirection.RIGHT
        : Cesium.SplitDirection.NONE;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showFirmsWms, firmsWmsLayer, viewerReady]);

  useEffect(() => {
    if (s2LayerRef.current) s2LayerRef.current.alpha = overlayOpacity;
    if (chirpsLayerRef.current) chirpsLayerRef.current.alpha = Math.min(0.88, overlayOpacity + 0.12);
    if (wofsLayerRef.current) wofsLayerRef.current.alpha = Math.min(0.9, overlayOpacity + 0.15);
    if (firmsWmsLayerRef.current) firmsWmsLayerRef.current.alpha = Math.min(0.95, overlayOpacity + 0.25);
    const v = viewerRef.current;
    if (v && !v.isDestroyed()) v.scene.requestRender();
  }, [overlayOpacity]);

  useEffect(() => {
    if (!viewerReady) return;
    syncAssetEntities({
      viewer: viewerRef.current, assets, selectedAssetId: selectedAsset?.asset.id ?? null,
      simulationScoresByAsset: effectiveSimRun ? simulationOverlay?.scoresByAsset ?? null : null,
    });
    requestAnimationFrame(() => runDeclutter());
  }, [assets, selectedAsset?.asset.id, effectiveSimRun, simulationOverlay, viewerReady, runDeclutter]);

  const selectedId = selectedAsset?.asset.id ?? null;
  useEffect(() => {
    if (!selectedId || !viewerReady) return;
    const match = assets.find((a) => a.asset.id === selectedId);
    if (match) flyCameraToAsset(viewerRef.current, match.asset.lon, match.asset.lat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, viewerReady]);

  useEffect(() => {
    if (!viewerReady) return;
    syncHydroAndStationEntities({
      viewer: viewerRef.current, showRealS2: s2.showRealS2, selectedAoi: s2.selectedAoi,
      showHistoricalWaterExtent: hydro.showHistoricalWaterExtent,
      showNotwaneRiverAndCatchment: hydro.showNotwaneRiverAndCatchment,
      showWeatherNodes, weatherNodes,
    });
    syncOsmEntities({ viewer: viewerRef.current, showOsmContext: hydro.showOsmContext, osmData: hydro.osmData });
  }, [viewerReady, s2.showRealS2, s2.selectedAoi, hydro.showHistoricalWaterExtent, hydro.showNotwaneRiverAndCatchment, showWeatherNodes, weatherNodes, hydro.showOsmContext, hydro.osmData]);

  const allFires = useMemo(() => overview?.fireHotspots ?? [], [overview?.fireHotspots]);
  const filteredFires = useMemo(
    () => filterFireHotspots(allFires, fireFilters),
    [allFires, fireFilters]
  );
  const fireAvailableSources = useMemo(() => {
    const ordered = new Set<string>([
      'VIIRS_NOAA20_NRT',
      'VIIRS_NOAA21_NRT',
      'VIIRS_SNPP_NRT',
      'MODIS_NRT',
      'nasa-eonet',
    ]);
    for (const fire of allFires) {
      if (fire.source) ordered.add(fire.source);
      else if (fire.provider) ordered.add(fire.provider);
    }
    return Array.from(ordered);
  }, [allFires]);
  const fireConnector = useMemo(
    () => overview?.connectors?.find((c) => c.id === 'nasa-firms') ?? null,
    [overview?.connectors]
  );

  useEffect(() => {
    if (!viewerReady) return;
    syncFireHotspotEntities({
      viewer: viewerRef.current,
      hotspots: filteredFires,
      visible: showFires,
      selectedFireId: selectedFire?.id ?? null,
    });
  }, [viewerReady, filteredFires, showFires, selectedFire?.id]);

  useEffect(() => {
    if (!viewerReady || !flyToFireRequest) return;
    flyCameraToFire(viewerRef.current, flyToFireRequest.fire);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyToFireRequest?.nonce, viewerReady]);

  const handleRefreshFirms = useCallback(async () => {
    setFireRefreshing(true);
    setFireNotice(null);
    try {
      const res = await fetch('/api/firms/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ areaId: 'botswana', dayRange: 5 }),
      });
      const data = (await res.json().catch(() => null)) as
        | (FirmsIngestSummary & { error?: string })
        | null;
      if (!res.ok || !data) {
        setFireNotice(data?.error || data?.errors?.join(' · ') || `FIRMS ingest failed (HTTP ${res.status}).`);
      } else {
        setFireNotice(
          `Synced: +${data.inserted} new, ${data.updated} updated (${data.totalStored} total).`
        );
      }
      await onRefreshOverview?.();
    } catch (err) {
      setFireNotice(err instanceof Error ? err.message : 'FIRMS refresh request failed.');
    } finally {
      setFireRefreshing(false);
    }
  }, [onRefreshOverview]);

  useEffect(() => {
    if (!viewerReady) return;
    let cancelled = false;
    void syncModelsOnGlobe({
      viewer: viewerRef.current,
      registry: modelsRegistryRef.current,
      models,
      isCancelled: () => cancelled,
    });
    return () => {
      cancelled = true;
    };
  }, [viewerReady, models]);

  useEffect(() => {
    if (!viewerReady || !flyToModelRequest) return;
    flyCameraToModel(
      viewerRef.current,
      flyToModelRequest.lon,
      flyToModelRequest.lat,
      flyToModelRequest.heightOffsetM
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyToModelRequest?.nonce, viewerReady]);

  const { adm1Ranking, catchmentSummary, heatAdvisory } = useMemo(
    () =>
      computeViewReadouts({
        getRecordsForLayerDate: polygonSeries.getRecordsForLayerDate,
        activeDate, effectiveSimRun, simDayIndex,
        simulationScoresByAsset: effectiveSimRun ? simulationOverlay?.scoresByAsset ?? null : null,
        assets,
      }),
    [polygonSeries, activeDate, effectiveSimRun, simDayIndex, simulationOverlay, assets]
  );

  const renderedLayers = useMemo<RenderedLayerItem[]>(
    () =>
      buildGlobeRenderedLayers({
        showH3, h3Metric, activeH3Resolution, effectiveSimRun, simDayIndex, activeDate,
        h3Source: polygonSeries.h3Res4?.source, showCatchments,
        catchmentsSource: polygonSeries.catchments?.source, showAdm1, adm1Metric,
        adm1Source: polygonSeries.adm1?.source, showRivers, showFootprints,
        footprintCount: polygonRefs.footprints.current?.featuresById.size,
        s2, hydro, showWeatherNodes, weatherNodes,
        showFires, fireVisibleCount: filteredFires.length,
        fireTotalCount: allFires.length, fireStatus: fireConnector?.status ?? null,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      showH3, h3Metric, activeH3Resolution, effectiveSimRun, simDayIndex, activeDate,
      polygonSeries.h3Res4?.source, polygonSeries.catchments?.source, polygonSeries.adm1?.source,
      showCatchments, showAdm1, adm1Metric, showRivers, showFootprints, polygonCountLoaded,
      s2, hydro, showWeatherNodes, weatherNodes,
      showFires, filteredFires.length, allFires.length, fireConnector?.status,
    ]
  );

  useEffect(() => {
    onRenderedLayersChange?.(renderedLayers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderedLayers.map((l) => `${l.id}:${l.statusLabel}`).join('|')]);

  const layerDrawerProps = buildLayerDrawerProps({
    viewer: viewerRef.current, onClose: onCloseLeftDrawer, s2, hydro, overlayOpacity,
    onChangeOpacity: setOverlayOpacity, showWeatherNodes,
    onToggleWeatherNodes: () => setShowWeatherNodes((p) => !p), weatherNodes, weatherStatus,
    activeLayers, onToggleLayer, extrudePolygons, onToggleExtrudePolygons,
    activeH3Resolution, polygonCountLoaded,
    showFires, onToggleFires: () => setShowFires((p) => !p),
    fireFilters, onChangeFireFilters: setFireFilters,
    filteredFires, fireTotalCount: allFires.length,
    fireAvailableSources,
    fireConnectorStatus: fireConnector?.status ?? null,
    fireLastSyncAt: fireConnector?.lastSync ?? fireConnector?.lastSyncAt ?? null,
    fireLastError: fireConnector?.lastError ?? null,
    fireRefreshing, fireNotice,
    onRefreshFirms: () => void handleRefreshFirms(),
    showFirmsWms,
    onToggleFirmsWms: () => setShowFirmsWms((p) => !p),
    firmsWmsLayer,
    onChangeFirmsWmsLayer: setFirmsWmsLayer,
    firmsWmsWarning,
  });

  const handleToggleOsmBuildings = useCallback(() => {
    setOsmBuildingsEnabled((prev) => {
      const next = !prev;
      if (next) {
        setPhotorealistic3dEnabled(false);
        if (sceneMode === '2d') setSceneMode('3d');
      }
      return next;
    });
  }, [sceneMode]);

  const handleTogglePhotorealistic3d = useCallback(() => {
    setPhotorealistic3dEnabled((prev) => {
      const next = !prev;
      if (next) {
        setOsmBuildingsEnabled(false);
        setSceneMode('3d');
      }
      return next;
    });
  }, []);

  const handleSearchGeocode = useCallback(async (query: string): Promise<GeocoderResultItem[]> => {
    return searchCesiumGeocoder(viewerRef.current, query);
  }, []);

  const handleSelectGeocodeResult = useCallback((item: GeocoderResultItem) => {
    flyCameraToGeocoderResult(viewerRef.current, item);
  }, []);

  const totalMeasureMeters = useMemo(
    () => computeGeodesicDistanceMeters(measurePoints),
    [measurePoints]
  );

  const measureElevationDelta = useMemo(() => {
    if (measurePoints.length < 2) return null;
    const first = measurePoints[0].elevationM;
    const last = measurePoints[measurePoints.length - 1].elevationM;
    if (first === null || last === null) return null;
    return last - first;
  }, [measurePoints]);

  const activeWarning = terrainError || basemapWarning || tilesetError;

  return (
    <div
      ref={rootRef}
      id="gis-map-canvas"
      className="relative flex w-full h-full bg-slate-950 overflow-hidden"
    >
      <LeftWorkspaceDock
        activeDrawer={activeLeftDrawer}
        onSelectDrawer={onSelectLeftDrawer}
        onCloseDrawer={onCloseLeftDrawer}
        activeLayerCount={renderedLayers.length}
        modelCount={models.length}
        storyTourActive={storyTourActive}
        demoMode={demoMode}
        onChangeDemoMode={onChangeDemoMode}
        onRunPreset={onRunDemoPreset ?? (() => {})}
        adm1Ranking={adm1Ranking}
        catchmentSummary={catchmentSummary}
        heatAdvisory={heatAdvisory}
        layerDrawerProps={layerDrawerProps}
        modelsDrawerContent={modelsDrawerContent}
        advisorDrawerContent={advisorDrawerContent}
        storyStops={storyStops}
        storyStopIdx={storyStopIdx}
        onSelectStoryStop={onSelectStoryStop}
        onStepStoryTour={onStepStoryTour}
      />

      <div className="flex-1 min-w-0 flex flex-col h-full relative">
        <div className={`relative flex-1 min-h-0 ${measureActive ? 'cursor-crosshair' : ''}`}>
          <div ref={containerRef} className="w-full h-full" />

          {(cesiumMissing || basemapStatus === 'unavailable') && (
            <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center p-6">
              <div className="pointer-events-auto max-w-md bg-slate-950/94 border border-amber-500/50 rounded-xl p-4 shadow-2xl text-xs text-slate-200 space-y-2">
                <div className="flex items-center gap-2 text-amber-300 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {cesiumMissing ? 'CesiumJS engine unavailable' : 'Cesium ion token required'}
                  </span>
                </div>
                <p className="text-slate-300 leading-relaxed">
                  {cesiumMissing
                    ? 'The CesiumJS runtime could not be loaded from the CDN. Check network access and reload the page.'
                    : 'This platform runs exclusively on Cesium ion for globe imagery, World Terrain, geocoding, and 3D Tiles. Set VITE_CESIUM_ION_TOKEN in your environment and restart the server.'}
                </p>
              </div>
            </div>
          )}

          {/* Top-left contextual chips (measurement / photorealistic 3D / tileset or imagery error) */}
          <div
            className={`absolute left-3 z-20 flex flex-col items-start gap-2 max-w-[min(360px,calc(100%-96px))] pointer-events-none ${
              splitCompare ? 'top-[72px]' : 'top-3'
            }`}
          >
            {measureActive && (
              <div className="pointer-events-auto bg-slate-950/94 border border-[#D9A441]/60 rounded-xl px-3 py-2 shadow-2xl text-xs text-slate-100 flex flex-wrap items-center gap-2">
                <Ruler className="w-4 h-4 text-[#D9A441] shrink-0" />
                <div className="space-y-0.5">
                  <div className="font-mono font-semibold text-amber-200 tabular-nums">
                    {measurePoints.length >= 2
                      ? formatDistanceLabel(totalMeasureMeters)
                      : 'Click points on globe'}
                    {measureElevationDelta !== null && (
                      <span className="text-slate-300 font-normal">
                        {' '}
                        · Δ {measureElevationDelta >= 0 ? `+${measureElevationDelta}` : measureElevationDelta} m
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">
                    {measurePoints.length} waypoint{measurePoints.length === 1 ? '' : 's'} · right-click to clear
                  </div>
                </div>
                {measurePoints.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMeasurePoints([])}
                    aria-label="Clear measured points"
                    className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMeasureActive(false);
                    setMeasurePoints([]);
                  }}
                  aria-label="Close measurement tool"
                  className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {photorealistic3dEnabled && (
              <div className="pointer-events-auto bg-slate-950/94 border border-[#1B7F79]/70 rounded-xl px-3 py-1.5 shadow-xl text-xs text-teal-100 flex items-center gap-2">
                <span>Google Photorealistic 3D active · 2D raster layers drape on standard globe</span>
                <button
                  type="button"
                  onClick={() => setPhotorealistic3dEnabled(false)}
                  className="text-teal-300 hover:text-white underline shrink-0 cursor-pointer"
                >
                  Exit
                </button>
              </div>
            )}

            {(basemapStatus === 'error' && basemapWarning) || tilesetError ? (
              <div className="pointer-events-auto bg-amber-950/92 border border-amber-500/50 rounded-xl px-3 py-1.5 shadow-xl text-xs text-amber-100 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                <span>{tilesetError || basemapWarning}</span>
              </div>
            ) : null}
          </div>

          <div className="absolute top-3 right-3 z-20">
            <MapToolbar
              basemapMode={basemapMode}
              onChangeBasemapMode={setBasemapMode}
              sceneMode={sceneMode}
              onChangeSceneMode={setSceneMode}
              hasIonToken={hasIonToken}
              terrainEnabled={terrainEnabled}
              onToggleTerrain={() => hasIonToken && setTerrainEnabled((v) => !v)}
              osmBuildingsEnabled={osmBuildingsEnabled}
              onToggleOsmBuildings={handleToggleOsmBuildings}
              photorealistic3dEnabled={photorealistic3dEnabled}
              onTogglePhotorealistic3d={handleTogglePhotorealistic3d}
              extrudePolygons={extrudePolygons}
              onToggleExtrudePolygons={onToggleExtrudePolygons}
              enableLighting={enableLighting}
              onToggleLighting={() => setEnableLighting((v) => !v)}
              enableShadows={enableShadows}
              onToggleShadows={() =>
                setEnableShadows((v) => {
                  const next = !v;
                  if (next && !enableLighting) setEnableLighting(true);
                  return next;
                })
              }
              enableAtmosphere={enableAtmosphere}
              onToggleAtmosphere={() => setEnableAtmosphere((v) => !v)}
              solarHourCat={solarHourCat}
              onChangeSolarHourCat={(hour) => {
                setSolarHourCat(hour);
                if (!enableLighting) setEnableLighting(true);
              }}
              verticalExaggeration={verticalExaggeration}
              onChangeVerticalExaggeration={setVerticalExaggeration}
              measureActive={measureActive}
              onToggleMeasure={() =>
                setMeasureActive((v) => {
                  if (v) setMeasurePoints([]);
                  return !v;
                })
              }
              splitCompare={splitCompare}
              onToggleSplitCompare={onToggleSplitCompare}
              isFullscreen={isFullscreen}
              onToggleFullscreen={() => void toggleElementFullscreen(rootRef.current)}
              onSearchGeocode={handleSearchGeocode}
              onSelectGeocodeResult={handleSelectGeocodeResult}
              onResetCamera={() => {
                onSelectAsset(null);
                onSelectFire?.(null);
                updateInspectedPolygon(null);
                flyCameraToBotswana(viewerRef.current);
              }}
              onSnapshotPng={() =>
                captureMapSnapshotPng(viewerRef.current, {
                  label: effectiveSimRun
                    ? `Scenario: ${effectiveSimRun.name} (Day ${simDayIndex + 1})`
                    : `Observed/Forecast ${activeDate}`,
                  filename: `gcdtp-cesium-${effectiveSimRun ? `sim-d${simDayIndex + 1}` : activeDate}.png`,
                })
              }
            />
          </div>

          {!rightDrawerOpen && (
            <button
              id="open-context-panel-btn"
              type="button"
              onClick={onOpenRightDrawer}
              aria-label="Open Context Panel"
              title="Open Context & Telemetry Panel"
              className="absolute right-3 top-[64px] z-20 min-h-[36px] px-2.5 py-1.5 rounded-lg bg-slate-950/92 border border-slate-800 text-slate-200 hover:text-white hover:border-[#1B7F79] flex items-center gap-1.5 text-xs font-medium shadow-xl cursor-pointer"
            >
              <PanelRightOpen className="w-4 h-4 text-[#1B7F79]" />
              <span>Context</span>
            </button>
          )}

          {splitCompare && (
            <SplitCompareOverlay
              splitPct={splitPct}
              onChangeSplitPct={setSplitPct}
              effectiveSimRun={effectiveSimRun}
              activeDate={activeDate}
              todayStr={todayStr}
              activeH3Resolution={activeH3Resolution}
              h3Metric={h3Metric}
            />
          )}

          <div className="absolute right-3 bottom-3 z-20">
            <ActiveLayerLegend
              renderedLayers={renderedLayers}
              s2Mode={s2.s2Mode}
              s2Scene={s2.s2Scene}
              s2Status={s2.s2Status}
              selectedAoi={s2.selectedAoi}
              hydroStatus={hydro.hydroStatus}
              osmData={hydro.osmData}
              overlayOpacity={overlayOpacity}
              onChangeOpacity={setOverlayOpacity}
            />
          </div>

          {/* Bottom-left coordinate/telemetry readout + Cesium ion attribution */}
          <div className="hidden sm:flex flex-col items-start gap-1 absolute bottom-3 left-3 z-10 max-w-[calc(100%-290px)] pointer-events-none">
            <div
              className="pointer-events-auto flex items-center gap-2 bg-slate-950/88 backdrop-blur-md border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 select-none max-w-full"
              title={activeWarning || undefined}
            >
              {activeWarning && (
                <span
                  className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
                  aria-label="Cesium terrain or imagery warning"
                />
              )}
              {cursorCoords && (
                <>
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    {cursorCoords.lat}°, {cursorCoords.lon}° E
                    {cursorCoords.elevationM !== null ? ` · ${cursorCoords.elevationM.toLocaleString()} m` : ''}
                  </span>
                  <span className="text-slate-400">|</span>
                </>
              )}
              <span className="truncate">
                <span className="font-mono tabular-nums">{altitudeKm.toLocaleString()}</span> km ·{' '}
                {photorealistic3dEnabled
                  ? 'Photorealistic 3D'
                  : terrainActive
                  ? 'World DEM'
                  : terrainError
                  ? 'Ellipsoid (DEM error)'
                  : 'Ellipsoid'}{' '}
                · {basemapLabel}
                {osmBuildingsEnabled && !photorealistic3dEnabled ? ' · OSM 3D' : ''}
              </span>
            </div>

            <div
              ref={creditRef}
              className="gcdtp-cesium-credits pointer-events-auto bg-slate-950/75 border border-slate-800/70 rounded-md px-2 py-0.5 max-w-full overflow-hidden"
            />
          </div>

          <HoverAssetCard
            hoveredAsset={hoveredAsset}
            hoverPos={hoverPos}
            simScore={effectiveSimRun && hoveredAsset ? simulationOverlay?.scoresByAsset?.[hoveredAsset.asset.id] : undefined}
          />
        </div>

        <TimelineBar
          availableDates={polygonSeries.availableDates}
          selectedDate={activeDate}
          onChangeSelectedDate={onChangeSelectedDate}
          activeSimRun={activeSimRun}
          simDayIndex={simDayIndex}
          onChangeSimDayIndex={onChangeSimDayIndex ?? (() => {})}
          onClearScenario={onClearSimulationOverlay ?? (() => {})}
          timelineMode={timelineMode}
          onChangeTimelineMode={onChangeTimelineMode}
          keyboardEnabled={isVisible}
        />
      </div>

      {rightDrawerOpen && rightDrawerContent && (
        <div className="fixed inset-y-14 right-0 w-full max-w-[360px] z-50 lg:static lg:w-[348px] shrink-0 h-full">
          {rightDrawerContent}
        </div>
      )}
    </div>
  );
};
