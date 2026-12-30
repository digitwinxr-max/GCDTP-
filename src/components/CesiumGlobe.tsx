/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, PanelRightOpen, Ruler, Trash2, X } from 'lucide-react';
import { AOI_REGISTRY } from '../data/aoiRegistry';
import {
  DE_AFRICA_GABORONE_DAM_WATERBODY,
  NOTWANE_RIVER_REACHES,
  NOTWANE_UPSTREAM_SUBBASINS,
} from '../data/gaboroneNotwaneHydro';
import { useGaboroneNotwaneHydro } from '../hooks/useGaboroneNotwaneHydro';
import { usePlanetaryComputerSentinel2 } from '../hooks/usePlanetaryComputerSentinel2';
import { usePolygonRiskSeries } from '../hooks/usePolygonRiskSeries';
import {
  DEFAULT_CLIMATE_OVERLAY_OPACITY,
  getPolygonRgbaBytes,
  type PolygonColorMetric,
} from '../utils/colorRamps';
import { getAssetTier, isRegionalAsset } from '../data/assetMetadata';
import { resolveSectorPresetPlan } from '../data/sectorPresets';
import {
  extractRecordMetricValue,
  getFeaturePolygonId,
  loadStaticGeoJson,
  sanitizeLonLatSequence,
  type StaticGeoFileKey,
} from '../utils/geoPolygonLayers';
import {
  applyCesiumSceneMode,
  createCesiumBasemapProvider,
  createCesiumBasemapProviderAsync,
  createCesiumOsmBuildings,
  createCesiumWorldTerrain,
  flyCesiumToAsset,
  flyCesiumToBbox,
  flyCesiumToBotswana,
  flyCesiumToCatchment,
  flyCesiumToDam,
  flyCesiumToFire,
  flyCesiumToModel,
  flyCesiumToSadc,
  flyCesiumToWofsAoi,
  getCesiumBasemapOptions,
  getCesiumIonToken,
  hasCesiumIonToken,
  isCesiumViewerAlive,
  loadCesiumLibrary,
  readCesiumAltitudeKm,
  searchCesiumGeocoder,
} from '../globe/cesiumEngine';
import {
  computeGeodesicDistanceMeters,
  toggleElementFullscreen,
  type BasemapMode,
  type CursorCoords,
  type GeocoderResultItem,
  type GlobeSceneMode,
  type MeasurePoint,
} from '../globe/viewer';
import { buildPlanetaryComputerTileUrl } from '../data/sentinel2Config';
import { getChirpsColorCss } from '../data/chirpsConfig';
import { deriveWeatherNodes } from '../globe/hydro';
import {
  filterFireHotspots,
  flyCameraToFireHotspots,
  normalizeFireConfidence,
} from '../globe/fires';
import { buildGlobeRenderedLayers, computeViewReadouts } from '../globe/polygons';
import type {
  AssetRecord,
  DemoModeId,
  DestineEra5GridPayload,
  DestineGridCellRecord,
  DestineGridMetric,
  FireHotspotFilterState,
  FireHotspotRecord,
  FirmsIngestSummary,
  GlobeScope,
  InspectedPolygonInfo,
  Model3DRecord,
  OverviewPayload,
  ProviderSummarySnapshot,
  RenderedLayerItem,
  SectorId,
  SectorPresetId,
  SimulationRunRecord,
} from '../types/gcdtp';
import { ActiveLayerLegend } from './ActiveLayerLegend';
import type { ClimateExplorerDrawerProps } from './ClimateExplorerDrawer';
import { LeftWorkspaceDock, type ActiveLeftDrawer, type StoryStopItem } from './IconRail';
import type { LayerManagerDrawerProps } from './LayerManagerDrawer';
import { HoverAssetCard, MapToolbar, SplitCompareOverlay } from './MapToolbar';
import { TimelineBar, type TimelineMode } from './TimelineBar';

function formatDistanceLabel(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function riskHexColor(level: string | undefined): string {
  if (level === 'critical') return '#ef4444';
  if (level === 'high') return '#f97316';
  if (level === 'moderate') return '#eab308';
  return '#10b981';
}

function getCesiumClockIso(dateStr: string, solarHourCat: number): string {
  const baseMs = Date.parse(`${dateStr}T00:00:00Z`);
  const safeBase = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(safeBase + (solarHourCat - 2) * 3600 * 1000).toISOString();
}

function extractOuterRings(geometry: any): number[][][] {
  if (!geometry?.coordinates) return [];
  const polys =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const rings: number[][][] = [];
  for (const poly of polys) {
    const outer = sanitizeLonLatSequence(poly?.[0], true);
    if (outer.length >= 4) rings.push(outer);
  }
  return rings;
}

export interface CesiumGlobeProps {
  isVisible?: boolean;
  assets: AssetRecord[];
  overview?: OverviewPayload | null;
  activeLayers: string[];
  onToggleLayer: (layerId: string) => void;
  selectedAsset: AssetRecord | null;
  assetFocusNonce?: number;
  onSelectAsset: (record: AssetRecord | null) => void;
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
  onCloseRightDrawer?: () => void;
  modelsDrawerContent?: React.ReactNode;
  advisorDrawerContent?: React.ReactNode;
  rightDrawerContent?: React.ReactNode;
  onProviderSnapshot?: (
    snapshot: ProviderSummarySnapshot,
    refreshWeather: () => void
  ) => void;
  onRenderedLayersChange?: (layers: RenderedLayerItem[]) => void;
  simulationOverlay?: {
    runName: string;
    dayNumber: number;
    scoresByAsset: Record<string, number>;
  } | null;
  activeSimRun?: SimulationRunRecord | null;
  simDayIndex?: number;
  onChangeSimDayIndex?: (day: number) => void;
  onClearSimulationOverlay?: () => void;
  timelineMode: TimelineMode;
  onChangeTimelineMode: (mode: TimelineMode) => void;
  demoMode: DemoModeId;
  onChangeDemoMode: (mode: DemoModeId) => void;
  selectedDate: string | null;
  onChangeSelectedDate: (date: string) => void;
  onRunDemoPreset?: (preset: {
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
  highlightedGridBox?: {
    bounds: [number, number, number, number];
    label: string;
    subtitle?: string;
    nonce: number;
  } | null;
  externalLayerRequest?: ExternalLayerRequest | null;
  globeScope?: GlobeScope;
  onChangeGlobeScope?: (scope: GlobeScope) => void;
  showSadcBoundary?: boolean;
  onToggleSadcBoundary?: () => void;
  activePresetId?: SectorPresetId | null;
  onApplySectorPreset?: (presetId: SectorPresetId) => void;
  onSelectClimateVariable?: (opts: {
    layerId?: string;
    destineMetric?: DestineGridMetric;
    enableChirps?: boolean;
    clearAllClimate?: boolean;
  }) => void;
  onOpenSectorIntelligence?: (sector: SectorId) => void;
  onOpenSimulationLab?: () => void;
}

export interface ExternalLayerRequest {
  layers: Array<
    | 'chirps-rainfall'
    | 'wofs-observed-water'
    | 'sentinel-2-l2a'
    | 'active-fires'
    | 'terrain-3d'
    | 'osm-context'
    | 'hydro-extent'
  >;
  s2Mode?: 'visual' | 'ndvi';
  aoiId?: string;
  destineMetric?: DestineGridMetric;
  flyTo?: string;
  nonce: number;
}

export const CesiumGlobe: React.FC<CesiumGlobeProps> = (props) => {
  const {
    isVisible = true,
    assets,
    overview = null,
    activeLayers,
    onToggleLayer,
    selectedAsset,
    assetFocusNonce = 0,
    onSelectAsset,
    selectedFire = null,
    onSelectFire,
    flyToFireRequest = null,
    onRefreshOverview,
    inspectedPolygon: inspectedPolygonProp,
    onInspectedPolygonChange,
    activeLeftDrawer,
    onSelectLeftDrawer,
    onCloseLeftDrawer,
    rightDrawerOpen,
    onOpenRightDrawer,
    onCloseRightDrawer,
    modelsDrawerContent,
    advisorDrawerContent,
    rightDrawerContent,
    onProviderSnapshot,
    onRenderedLayersChange,
    simulationOverlay,
    activeSimRun = null,
    simDayIndex = 0,
    onChangeSimDayIndex,
    onClearSimulationOverlay,
    timelineMode,
    onChangeTimelineMode,
    demoMode,
    onChangeDemoMode,
    selectedDate,
    onChangeSelectedDate,
    onRunDemoPreset,
    extrudePolygons,
    onToggleExtrudePolygons,
    splitCompare,
    onToggleSplitCompare,
    storyStops,
    storyTourActive,
    storyStopIdx,
    onSelectStoryStop,
    onStepStoryTour,
    externalFlyRequest,
    models = [],
    onOpenSplat,
    flyToModelRequest,
    highlightedGridBox = null,
    externalLayerRequest = null,
    globeScope: globeScopeProp,
    onChangeGlobeScope,
    showSadcBoundary: showSadcBoundaryProp,
    onToggleSadcBoundary,
    activePresetId: activePresetIdProp = null,
    onApplySectorPreset,
    onSelectClimateVariable,
    onOpenSectorIntelligence,
    onOpenSimulationLab,
  } = props;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cesiumRef = useRef<any>(null);
  const viewerRef = useRef<any>(null);
  const basemapLayerRef = useRef<any>(null);
  const s2LayerRef = useRef<any>(null);
  const wofsLayerRef = useRef<any>(null);
  const chirpsLayerRef = useRef<any>(null);
  const firmsWmsLayerRef = useRef<any>(null);
  const adm0DsRef = useRef<any>(null);
  const sadcDsRef = useRef<any>(null);
  const polyDsRef = useRef<any>(null);
  const destineDsRef = useRef<any>(null);
  const assetsDsRef = useRef<any>(null);
  const hydroDsRef = useRef<any>(null);
  const osmDsRef = useRef<any>(null);
  const firesDsRef = useRef<any>(null);
  const modelsDsRef = useRef<any>(null);
  const measureDsRef = useRef<any>(null);
  const gridHighlightDsRef = useRef<any>(null);
  const osmBuildingsRef = useRef<any>(null);
  const destineGridLoadedRef = useRef<boolean>(false);
  const prevScopeRef = useRef<GlobeScope | null>(null);
  const lastFlyNonceRef = useRef<number>(0);
  const lastModelNonceRef = useRef<number>(0);
  const lastFireNonceRef = useRef<number>(0);
  const lastGridNonceRef = useRef<number>(0);
  const lastExtLayerNonceRef = useRef<number>(0);
  const lastAssetFocusRef = useRef<{ id: string | null; nonce: number }>({ id: null, nonce: -1 });
  const polygonPickMapRef = useRef<Map<string, { layerKey: string; polygonId: string; name: string }>>(new Map());

  const ionActive = useMemo(() => hasCesiumIonToken(), []);
  const cesiumBasemapOptions = useMemo(() => getCesiumBasemapOptions(ionActive), [ionActive]);

  const [viewerReady, setViewerReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('satellite');
  const [sceneMode, setSceneMode] = useState<GlobeSceneMode>('3d');
  const [terrainEnabled, setTerrainEnabled] = useState(true);
  const [terrainLabel, setTerrainLabel] = useState(ionActive ? 'Cesium World Terrain' : 'Ellipsoid');
  const [showOsmBuildings, setShowOsmBuildings] = useState(false);
  const [enableLighting, setEnableLighting] = useState(false);
  const [enableShadows, setEnableShadows] = useState(false);
  const [enableAtmosphere, setEnableAtmosphere] = useState(true);
  const [solarHourCat, setSolarHourCat] = useState(11);
  const [verticalExaggeration, setVerticalExaggeration] = useState(1);
  const [overlayOpacity, setOverlayOpacity] = useState(DEFAULT_CLIMATE_OVERLAY_OPACITY);
  const [localGlobeScope, setLocalGlobeScope] = useState<GlobeScope>('botswana');
  const [localShowSadcBoundary, setLocalShowSadcBoundary] = useState<boolean>(true);
  const [localPresetId, setLocalPresetId] = useState<SectorPresetId | null>(null);
  const globeScope = globeScopeProp ?? localGlobeScope;
  const setGlobeScope = onChangeGlobeScope ?? setLocalGlobeScope;
  const showSadcBoundary = showSadcBoundaryProp ?? localShowSadcBoundary;
  const toggleSadcBoundary =
    onToggleSadcBoundary ?? (() => setLocalShowSadcBoundary((v) => !v));
  const activePresetId = activePresetIdProp ?? localPresetId;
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
  const [firmsWmsLayer, setFirmsWmsLayer] = useState('fires_viirs_noaa20_24');
  const [firmsWmsWarning, setFirmsWmsWarning] = useState<string | null>(null);
  const [measureActive, setMeasureActive] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<MeasurePoint[]>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [altitudeKm, setAltitudeKm] = useState(2250);
  const [cursorCoords, setCursorCoords] = useState<CursorCoords | null>(null);
  const [hoveredAsset, setHoveredAsset] = useState<AssetRecord | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [localInspectedPolygon, setLocalInspectedPolygon] = useState<InspectedPolygonInfo | null>(null);
  const [polygonCountLoaded, setPolygonCountLoaded] = useState(0);
  const [destineMetric, setDestineMetric] = useState<DestineGridMetric>('tempAnomaly');
  const [destineGrid, setDestineGrid] = useState<DestineEra5GridPayload | null>(null);
  const [destineGridLoading, setDestineGridLoading] = useState(false);
  const [destineGridError, setDestineGridError] = useState<string | null>(null);
  const [destineRefreshNonce, setDestineRefreshNonce] = useState(0);

  const inspectedPolygon =
    inspectedPolygonProp !== undefined ? inspectedPolygonProp : localInspectedPolygon;
  const updateInspectedPolygon = useCallback(
    (info: InspectedPolygonInfo | null) => {
      setLocalInspectedPolygon(info);
      onInspectedPolygonChange?.(info);
    },
    [onInspectedPolygonChange]
  );

  const s2 = usePlanetaryComputerSentinel2((aoi) => {
    if (aoi?.bbox) flyCesiumToBbox(cesiumRef.current, viewerRef.current, aoi.bbox);
  });
  const hydro = useGaboroneNotwaneHydro();
  const polygonSeries = usePolygonRiskSeries(true);

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const activeDate = useMemo(() => {
    const dates = polygonSeries.availableDates;
    if (selectedDate && dates.includes(selectedDate)) return selectedDate;
    return dates.includes(todayStr) ? todayStr : dates[dates.length - 1] ?? todayStr;
  }, [polygonSeries.availableDates, selectedDate, todayStr]);
  const effectiveSimRun =
    timelineMode === 'scenario' || activeSimRun ? activeSimRun : null;
  const activeH3Resolution: 4 | 5 = altitudeKm <= 450 ? 5 : 4;

  const showDestineGrid = activeLayers.includes('destine-era5-grid');
  const showH3 = activeLayers.includes('h3-drought') || activeLayers.includes('h3-heat-anomaly');
  const h3Metric: PolygonColorMetric =
    activeLayers.includes('h3-heat-anomaly') || demoMode === 'heat-anomaly' ? 'heat' : 'drought';
  const showCatchments = activeLayers.includes('catchments-flood');
  const showAdm1 = activeLayers.includes('adm1-choropleth');
  const adm1Metric: PolygonColorMetric =
    demoMode === 'heat-anomaly' ? 'heat' : demoMode === 'catchment-flood' ? 'flood' : 'drought';
  const showRivers = activeLayers.includes('rivers-hydrorivers');
  const showFootprints = activeLayers.includes('asset-footprints');
  const heatThresholdMode = demoMode === 'heat-anomaly';
  const destineLatestMonthRef = useRef<string>('');
  destineLatestMonthRef.current = destineGrid?.latestMonth ?? '';

  const onSelectAssetRef = useRef(onSelectAsset);
  onSelectAssetRef.current = onSelectAsset;
  const onSelectFireRef = useRef(onSelectFire);
  onSelectFireRef.current = onSelectFire;
  const updateInspectedRef = useRef(updateInspectedPolygon);
  updateInspectedRef.current = updateInspectedPolygon;
  const measureActiveRef = useRef(measureActive);
  measureActiveRef.current = measureActive;
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const onOpenSplatRef = useRef(onOpenSplat);
  onOpenSplatRef.current = onOpenSplat;
  const polygonSeriesRef = useRef(polygonSeries);
  polygonSeriesRef.current = polygonSeries;
  const activeDateRef = useRef(activeDate);
  activeDateRef.current = activeDate;
  const effectiveSimRunRef = useRef(effectiveSimRun);
  effectiveSimRunRef.current = effectiveSimRun;
  const simDayIndexRef = useRef(simDayIndex);
  simDayIndexRef.current = simDayIndex;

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
        weatherStatus,
        weatherUpdatedAt,
        s2Status: s2.s2Status,
        s2Scene: s2.s2Scene,
        hydroStatus: hydro.hydroStatus,
        hydroLoading: hydro.hydroLoading,
        osmStatus: hydro.osmStatus,
        osmData: hydro.osmData,
      },
      () => {}
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weatherStatus, weatherUpdatedAt, s2.s2Status, s2.s2Scene, hydro.hydroStatus, hydro.hydroLoading, hydro.osmStatus, hydro.osmData]);

  // Mount CesiumJS Viewer
  useEffect(() => {
    let cancelled = false;
    let handler: any = null;
    let removeCameraListener: (() => void) | null = null;
    const el = containerRef.current;
    if (!el) return;

    loadCesiumLibrary()
      .then(async (Cesium) => {
        if (cancelled || !containerRef.current) return;
        cesiumRef.current = Cesium;

        const ionToken = getCesiumIonToken();
        if (ionToken) {
          Cesium.Ion.defaultAccessToken = ionToken;
        }

        const baseProvider = createCesiumBasemapProvider(Cesium, basemapMode);
        const viewer = new Cesium.Viewer(containerRef.current, {
          baseLayer: new Cesium.ImageryLayer(baseProvider),
          terrainProvider: new Cesium.EllipsoidTerrainProvider(),
          animation: false,
          baseLayerPicker: false,
          fullscreenButton: false,
          geocoder: false,
          homeButton: false,
          infoBox: false,
          sceneModePicker: false,
          selectionIndicator: false,
          timeline: false,
          navigationHelpButton: false,
          navigationInstructionsInitiallyVisible: false,
          shouldAnimate: false,
          requestRenderMode: false,
        });

        viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0b1526');
        viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#020617');
        viewer.scene.globe.depthTestAgainstTerrain = false;
        basemapLayerRef.current = viewer.imageryLayers.get(0);

        // Dedicated data sources added sequentially to guarantee visual stacking order:
        // analytical overlays sit BELOW boundaries (SADC & Botswana ADM0) and asset markers.
        const makeDs = async (name: string) => {
          const ds = new Cesium.CustomDataSource(name);
          await viewer.dataSources.add(ds);
          return ds;
        };
        const polyDs = await makeDs('gcdtp-polygons');
        const destineDs = await makeDs('gcdtp-destine');
        const hydroDs = await makeDs('gcdtp-hydro');
        const sadcDs = await makeDs('gcdtp-sadc');
        const adm0Ds = await makeDs('gcdtp-adm0');
        const osmDs = await makeDs('gcdtp-osm');
        const firesDs = await makeDs('gcdtp-fires');
        const assetsDs = await makeDs('gcdtp-assets');
        const modelsDs = await makeDs('gcdtp-models');
        const measureDs = await makeDs('gcdtp-measure');
        const gridHighlightDs = await makeDs('gcdtp-grid-highlight');

        if (cancelled || !isCesiumViewerAlive(viewer)) {
          if (isCesiumViewerAlive(viewer)) viewer.destroy();
          return;
        }

        polyDsRef.current = polyDs;
        destineDsRef.current = destineDs;
        hydroDsRef.current = hydroDs;
        sadcDsRef.current = sadcDs;
        adm0DsRef.current = adm0Ds;
        osmDsRef.current = osmDs;
        firesDsRef.current = firesDs;
        assetsDsRef.current = assetsDs;
        modelsDsRef.current = modelsDs;
        measureDsRef.current = measureDs;
        gridHighlightDsRef.current = gridHighlightDs;
        sadcDs.show = showSadcBoundary;
        viewerRef.current = viewer;

        // Initial framing (respects initial scope prop if set to SADC)
        prevScopeRef.current = globeScope;
        if (globeScope === 'sadc') {
          flyCesiumToSadc(Cesium, viewer, 0);
        } else {
          flyCesiumToBotswana(Cesium, viewer, 0);
        }
        setAltitudeKm(readCesiumAltitudeKm(Cesium, viewer));

        // Mount verified 16-member-state SADC outer perimeter (no fill, thin dashed outline)
        fetch('/geo/sadc-perimeter.geojson')
          .then((res) => (res.ok ? res.json() : null))
          .then((geo: any) => {
            if (cancelled || !isCesiumViewerAlive(viewer) || !sadcDsRef.current || !geo?.features) return;
            const dashMaterial = new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString('#cbd5e1').withAlpha(0.72),
              dashLength: 12,
              gapColor: Cesium.Color.TRANSPARENT,
            });
            for (const f of geo.features) {
              for (const ring of extractOuterRings(f.geometry)) {
                sadcDsRef.current.entities.add({
                  polyline: {
                    positions: ring.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
                    width: 1.6,
                    material: dashMaterial,
                    clampToGround: true,
                  },
                });
              }
            }
          })
          .catch(() => {});

        // Mount Botswana ADM0 solid border (visually dominant above overlays) & subtle neighbors
        fetch('/geo/botswana-adm0.geojson')
          .then((res) => (res.ok ? res.json() : null))
          .then((geo: any) => {
            if (cancelled || !isCesiumViewerAlive(viewer) || !adm0DsRef.current || !geo?.features) return;
            for (const f of geo.features) {
              const iso = String(f.properties?.shapeISO || f.properties?.ADM0_A3 || '');
              const isBotswana = iso === 'BWA' || /botswana/i.test(String(f.properties?.shapeName || ''));
              for (const ring of extractOuterRings(f.geometry)) {
                adm0DsRef.current.entities.add({
                  polyline: {
                    positions: ring.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
                    width: isBotswana ? 2.6 : 0.9,
                    material: isBotswana
                      ? Cesium.Color.fromCssColorString('#2dd4bf').withAlpha(0.95)
                      : Cesium.Color.fromCssColorString('#64748b').withAlpha(0.42),
                    clampToGround: true,
                  },
                });
              }
            }
          })
          .catch(() => {});

        // Interaction handlers
        handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
        handler.setInputAction((movement: any) => {
          if (!isCesiumViewerAlive(viewer)) return;
          if (measureActiveRef.current) {
            const ray = viewer.camera.getPickRay(movement.position);
            const cartesian = ray ? viewer.scene.globe.pick(ray, viewer.scene) : null;
            const fallback =
              cartesian || viewer.camera.pickEllipsoid(movement.position, viewer.scene.globe.ellipsoid);
            if (!fallback) return;
            const carto = Cesium.Cartographic.fromCartesian(fallback);
            const pt: MeasurePoint = {
              lat: Number(Cesium.Math.toDegrees(carto.latitude).toFixed(5)),
              lon: Number(Cesium.Math.toDegrees(carto.longitude).toFixed(5)),
              elevationM: Number.isFinite(carto.height) && Math.abs(carto.height) > 0.5 ? Math.round(carto.height) : null,
            };
            setMeasurePoints((prev) => [...prev, pt]);
            return;
          }

          const picked = viewer.scene.pick(movement.position);
          const ent = picked?.id;
          const propsBag = ent?.properties;
          if (propsBag) {
            const splatId = propsBag.splatModelId?.getValue?.();
            if (typeof splatId === 'string' && splatId) {
              const match = modelsRef.current.find((m) => m.id === splatId);
              if (match) onOpenSplatRef.current?.(match);
              return;
            }
            const fireData = propsBag.fireHotspotData?.getValue?.();
            if (fireData) {
              onSelectAssetRef.current(null);
              updateInspectedRef.current(null);
              onSelectFireRef.current?.(fireData as FireHotspotRecord);
              return;
            }
            const assetData = propsBag.assetData?.getValue?.();
            if (assetData) {
              onSelectFireRef.current?.(null);
              onSelectAssetRef.current(assetData as AssetRecord);
              updateInspectedRef.current(null);
              return;
            }
            const destineCell = propsBag.destineCell?.getValue?.() as DestineGridCellRecord | undefined;
            if (destineCell) {
              onSelectAssetRef.current(null);
              onSelectFireRef.current?.(null);
              updateInspectedRef.current({
                polygonId: destineCell.cellId,
                layer: 'destine-era5-grid',
                title: `Climate Reanalysis Cell (${destineCell.lat.toFixed(1)}°, ${destineCell.lon.toFixed(1)}°)`,
                subtitle: `0.5° climate grid · Latest ${destineLatestMonthRef.current || 'ERA5-Land'}`,
                record: null,
                destineCell,
              });
              return;
            }
            const chirpsCell = propsBag.chirpsCell?.getValue?.() as
              | { lat: number; lon: number; valueMm: number; timestamp: string; scope: 'regional' | 'catchment' }
              | undefined;
            if (chirpsCell) {
              onSelectAssetRef.current(null);
              onSelectFireRef.current?.(null);
              updateInspectedRef.current({
                polygonId: `chirps-${chirpsCell.lat.toFixed(2)}-${chirpsCell.lon.toFixed(2)}`,
                layer: 'chirps-rainfall',
                title: `CHIRPS v2.0 Rainfall Cell (${chirpsCell.lat.toFixed(2)}°, ${chirpsCell.lon.toFixed(2)}°)`,
                subtitle: `${chirpsCell.valueMm.toFixed(1)} mm · ${chirpsCell.timestamp} (${chirpsCell.scope})`,
                record: null,
                chirpsCell,
              });
              return;
            }
            const pickId = propsBag.polygonId?.getValue?.();
            if (typeof pickId === 'string' && pickId) {
              onSelectAssetRef.current(null);
              onSelectFireRef.current?.(null);
              const meta = polygonPickMapRef.current.get(pickId);
              const layerId = (meta?.layerKey || 'h3-res4') as InspectedPolygonInfo['layer'];
              const rec =
                layerId === 'asset-footprints' ||
                layerId === 'destine-era5-grid' ||
                layerId === 'chirps-rainfall'
                  ? null
                  : polygonSeriesRef.current
                      .getRecordsForLayerDate(
                        layerId,
                        activeDateRef.current,
                        undefined,
                        effectiveSimRunRef.current,
                        simDayIndexRef.current
                      )
                      .get(pickId) ?? null;
              updateInspectedRef.current({
                polygonId: pickId,
                layer: layerId,
                title: meta?.name || pickId,
                record: rec,
              });
            }
          }
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

        handler.setInputAction(() => {
          if (measureActiveRef.current) setMeasurePoints([]);
        }, Cesium.ScreenSpaceEventType.RIGHT_CLICK);

        let lastMove = 0;
        handler.setInputAction((movement: any) => {
          if (!isCesiumViewerAlive(viewer)) return;
          const now = performance.now();
          if (now - lastMove < 65) return;
          lastMove = now;
          const cartesian = viewer.camera.pickEllipsoid(
            movement.endPosition,
            viewer.scene.globe.ellipsoid
          );
          if (cartesian) {
            const carto = Cesium.Cartographic.fromCartesian(cartesian);
            const sampledHeight = viewer.scene.globe.getHeight(carto);
            setCursorCoords({
              lat: Number(Cesium.Math.toDegrees(carto.latitude).toFixed(4)),
              lon: Number(Cesium.Math.toDegrees(carto.longitude).toFixed(4)),
              elevationM:
                typeof sampledHeight === 'number' && Number.isFinite(sampledHeight)
                  ? Math.round(sampledHeight)
                  : null,
            });
          } else {
            setCursorCoords(null);
          }

          if (measureActiveRef.current) {
            setHoveredAsset(null);
            setHoverPos(null);
            return;
          }

          const picked = viewer.scene.pick(movement.endPosition);
          const assetData = picked?.id?.properties?.assetData?.getValue?.();
          if (assetData) {
            setHoveredAsset(assetData as AssetRecord);
            setHoverPos({ x: movement.endPosition.x, y: movement.endPosition.y });
          } else {
            setHoveredAsset(null);
            setHoverPos(null);
          }
        }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

        const onMouseLeave = () => {
          setHoveredAsset(null);
          setHoverPos(null);
          setCursorCoords(null);
        };
        viewer.scene.canvas.addEventListener('mouseleave', onMouseLeave);

        removeCameraListener = viewer.camera.changed.addEventListener(() => {
          if (isCesiumViewerAlive(viewer)) {
            setAltitudeKm(readCesiumAltitudeKm(Cesium, viewer));
          }
        });

        setViewerReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to initialize CesiumJS globe.';
        setLoadError(msg);
      });

    return () => {
      cancelled = true;
      setViewerReady(false);
      removeCameraListener?.();
      try {
        handler?.destroy?.();
      } catch {
        // ignore
      }
      if (isCesiumViewerAlive(viewerRef.current)) {
        try {
          viewerRef.current.destroy();
        } catch {
          // ignore
        }
      }
      viewerRef.current = null;
      basemapLayerRef.current = null;
      s2LayerRef.current = null;
      wofsLayerRef.current = null;
      chirpsLayerRef.current = null;
      firmsWmsLayerRef.current = null;
      osmBuildingsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Basemap switching (Cesium ion Bing Aerial for satellite when configured, open basemaps otherwise)
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !isCesiumViewerAlive(viewer)) return;
    let cancelled = false;
    createCesiumBasemapProviderAsync(Cesium, basemapMode)
      .then((provider) => {
        if (cancelled || !isCesiumViewerAlive(viewer)) return;
        const old = basemapLayerRef.current;
        const nextLayer = viewer.imageryLayers.addImageryProvider(provider, 0);
        basemapLayerRef.current = nextLayer;
        if (old && old !== nextLayer) viewer.imageryLayers.remove(old, true);
      })
      .catch(() => {
        // keep previous layer
      });
    return () => {
      cancelled = true;
    };
  }, [basemapMode, viewerReady]);

  // Scene mode (3D / 2D)
  useEffect(() => {
    if (!viewerReady || !cesiumRef.current || !viewerRef.current) return;
    applyCesiumSceneMode(cesiumRef.current, viewerRef.current, sceneMode);
  }, [sceneMode, viewerReady]);

  // Terrain toggle (Cesium World Terrain with vertex normals & water masks when ion token is set)
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !isCesiumViewerAlive(viewer)) return;
    let cancelled = false;
    if (terrainEnabled && hasCesiumIonToken()) {
      createCesiumWorldTerrain(Cesium)
        .then((wt: any) => {
          if (!cancelled && isCesiumViewerAlive(viewer) && wt) {
            viewer.terrainProvider = wt;
            setTerrainLabel('Cesium World Terrain');
          }
        })
        .catch(() => {
          if (!cancelled && isCesiumViewerAlive(viewer)) {
            viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
            setTerrainLabel('Ellipsoid');
          }
        });
    } else {
      viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
      setTerrainLabel('Ellipsoid');
    }
    return () => {
      cancelled = true;
    };
  }, [terrainEnabled, viewerReady]);

  // Optional Cesium OSM 3D Buildings tileset (requires Cesium ion token)
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !isCesiumViewerAlive(viewer)) return;
    let cancelled = false;
    if (!showOsmBuildings || !hasCesiumIonToken()) {
      if (osmBuildingsRef.current) {
        osmBuildingsRef.current.show = false;
      }
      return;
    }
    if (osmBuildingsRef.current) {
      osmBuildingsRef.current.show = true;
      return;
    }
    createCesiumOsmBuildings(Cesium)
      .then((tileset) => {
        if (!tileset || !isCesiumViewerAlive(viewer)) return;
        if (cancelled) {
          try {
            viewer.scene.primitives.remove(tileset);
          } catch {
            // ignore
          }
          return;
        }
        viewer.scene.primitives.add(tileset);
        osmBuildingsRef.current = tileset;
      })
      .catch(() => {
        // leave disabled if 3D tiles fail to load
      });
    return () => {
      cancelled = true;
    };
  }, [showOsmBuildings, viewerReady]);

  // Environment / lighting / shadows / atmosphere / vertical exaggeration
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !isCesiumViewerAlive(viewer)) return;
    viewer.scene.globe.enableLighting = enableLighting;
    viewer.shadows = Boolean(enableShadows && enableLighting);
    if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = enableAtmosphere;
    if (viewer.scene.skyBox) viewer.scene.skyBox.show = enableAtmosphere;
    viewer.scene.verticalExaggeration = Math.max(1, Math.min(4, verticalExaggeration));
    viewer.clock.currentTime = Cesium.JulianDate.fromIso8601(
      getCesiumClockIso(activeDate, solarHourCat)
    );
  }, [
    viewerReady,
    enableLighting,
    enableShadows,
    enableAtmosphere,
    verticalExaggeration,
    activeDate,
    solarHourCat,
  ]);

  // Toggle independent SADC 16-member-state perimeter outline
  useEffect(() => {
    if (sadcDsRef.current) {
      sadcDsRef.current.show = showSadcBoundary;
    }
  }, [viewerReady, showSadcBoundary]);

  // Smooth camera framing when switching between Botswana and SADC scope
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !isCesiumViewerAlive(viewer)) return;
    if (prevScopeRef.current === globeScope) return;
    prevScopeRef.current = globeScope;
    if (globeScope === 'sadc') {
      flyCesiumToSadc(Cesium, viewer, 1.3);
    } else {
      flyCesiumToBotswana(Cesium, viewer, 1.2);
    }
  }, [viewerReady, globeScope]);

  // Sync critical infrastructure assets (differentiates primary, regional SADC, and secondary sites)
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const ds = assetsDsRef.current;
    if (!viewerReady || !Cesium || !ds) return;
    ds.entities.removeAll();
    const simScores = effectiveSimRun ? simulationOverlay?.scoresByAsset ?? null : null;
    for (const record of assets) {
      const { asset, score } = record;
      if (!Number.isFinite(asset.lon) || !Number.isFinite(asset.lat)) continue;
      const isSelected = selectedAsset?.asset.id === asset.id;
      const regional = isRegionalAsset(asset);
      const tier = getAssetTier(asset);
      const isSecondary = tier === 'secondary';
      const riskVal = simScores?.[asset.id] ?? score?.compositeRisk ?? 0;
      const baseColor = Cesium.Color.fromCssColorString(riskHexColor(score?.riskLevel));
      const fillColor = isSecondary && !isSelected ? baseColor.withAlpha(0.75) : baseColor;
      const outlineColor = isSelected
        ? Cesium.Color.WHITE
        : regional
        ? Cesium.Color.fromCssColorString('#38bdf8')
        : Cesium.Color.fromCssColorString('#020617');
      const labelText = regional
        ? `${asset.name} · ${asset.country ?? 'SADC'}`
        : `${asset.name} (${riskVal})`;
      ds.entities.add({
        position: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat),
        point: {
          pixelSize: isSelected ? 13 : isSecondary ? 7 : regional ? 10 : 9.5,
          color: fillColor,
          outlineColor,
          outlineWidth: isSelected ? 3 : regional ? 2.6 : 1.8,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: labelText,
          font: isSelected
            ? 'bold 11px "DM Sans", sans-serif'
            : isSecondary
            ? '9.5px "DM Sans", sans-serif'
            : '10px "DM Sans", sans-serif',
          fillColor: isSelected
            ? Cesium.Color.fromCssColorString('#38bdf8')
            : regional
            ? Cesium.Color.fromCssColorString('#bae6fd')
            : isSecondary
            ? Cesium.Color.fromCssColorString('#cbd5e1')
            : Cesium.Color.fromCssColorString('#f1f5f9'),
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#020617').withAlpha(isSecondary ? 0.65 : 0.8),
          pixelOffset: new Cesium.Cartesian2(0, isSecondary ? -14 : -18),
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
            0,
            isSelected || regional ? 20_000_000 : isSecondary ? 1_800_000 : 4_800_000
          ),
        },
        properties: {
          assetId: asset.id,
          assetData: {
            asset,
            score: score ? { ...score, compositeRisk: riskVal } : undefined,
          },
        },
      });
    }
  }, [viewerReady, assets, selectedAsset?.asset.id, effectiveSimRun, simulationOverlay]);

  // Fly to selected asset
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !isCesiumViewerAlive(viewer)) return;
    if (!selectedAsset) {
      lastAssetFocusRef.current = { id: null, nonce: assetFocusNonce };
      return;
    }
    const prev = lastAssetFocusRef.current;
    if (prev.id === selectedAsset.asset.id && prev.nonce === assetFocusNonce) return;
    lastAssetFocusRef.current = { id: selectedAsset.asset.id, nonce: assetFocusNonce };
    const aoi = AOI_REGISTRY.find((entry) => entry.assetId === selectedAsset.asset.id);
    flyCesiumToAsset(Cesium, viewer, {
      id: selectedAsset.asset.id,
      lon: selectedAsset.asset.lon,
      lat: selectedAsset.asset.lat,
      sector: selectedAsset.asset.sector,
      type: selectedAsset.asset.type,
      aoiBbox: aoi?.bbox ?? null,
    });
  }, [viewerReady, selectedAsset, assetFocusNonce]);

  // Sync polygon risk layers (H3, Catchments, ADM1, Footprints, Rivers)
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const ds = polyDsRef.current;
    if (!viewerReady || !Cesium || !ds) return;
    let cancelled = false;

    const load = async () => {
      ds.entities.removeAll();
      polygonPickMapRef.current.clear();
      let loaded = 0;

      const tasks: Array<{
        fileKey: StaticGeoFileKey;
        layerKey: 'h3-res4' | 'h3-res5' | 'catchments' | 'adm1' | 'asset-footprints' | 'rivers';
        metric: PolygonColorMetric;
        enabled: boolean;
        heatOnly?: boolean;
      }> = [
        {
          fileKey: activeH3Resolution === 5 ? 'h3-res5' : 'h3-res4',
          layerKey: activeH3Resolution === 5 ? 'h3-res5' : 'h3-res4',
          metric: h3Metric,
          enabled: showH3,
          heatOnly: heatThresholdMode && !showH3,
        },
        {
          fileKey: 'catchments',
          layerKey: 'catchments',
          metric: 'inflow',
          enabled: showCatchments,
        },
        {
          fileKey: 'adm1',
          layerKey: 'adm1',
          metric: adm1Metric,
          enabled: showAdm1,
        },
        {
          fileKey: 'asset-footprints',
          layerKey: 'asset-footprints',
          metric: 'composite',
          enabled: showFootprints,
        },
        {
          fileKey: 'rivers',
          layerKey: 'rivers',
          metric: 'inflow',
          enabled: showRivers,
        },
      ];

      for (const task of tasks) {
        if (!task.enabled && !task.heatOnly) continue;
        const geo = await loadStaticGeoJson(task.fileKey).catch(() => null);
        if (cancelled || !geo?.features) continue;

        if (task.layerKey === 'rivers') {
          for (const f of geo.features) {
            const rawCoords: any = f.geometry?.coordinates;
            const coords =
              f.geometry?.type === 'LineString'
                ? rawCoords
                : Array.isArray(rawCoords)
                ? rawCoords[0] || []
                : [];
            const clean = sanitizeLonLatSequence(coords, false);
            if (clean.length < 2) continue;
            ds.entities.add({
              polyline: {
                positions: clean.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
                width: 1.5,
                material: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.7),
                clampToGround: true,
              },
            });
          }
          continue;
        }

        const records =
          task.layerKey === 'asset-footprints'
            ? new Map()
            : polygonSeriesRef.current.getRecordsForLayerDate(
                task.layerKey,
                activeDate,
                undefined,
                effectiveSimRun,
                simDayIndex
              );

        for (const f of geo.features) {
          const polygonId = getFeaturePolygonId(task.layerKey, f.properties);
          if (!polygonId) continue;
          const rec = records.get(polygonId);
          if (task.heatOnly && (!rec || rec.anomalyC === null || rec.anomalyC <= 5.0)) continue;

          // Missing / nodata cells remain strictly transparent (never draw fake fallback fills).
          const isStaticFootprint = task.layerKey === 'asset-footprints';
          const val = isStaticFootprint
            ? 25
            : rec
            ? extractRecordMetricValue(rec, task.metric)
            : null;
          if (!isStaticFootprint && (val === null || val === undefined || !Number.isFinite(val))) {
            continue;
          }
          const safeVal = val as number;
          const bytes = isStaticFootprint
            ? ([20, 184, 166, Math.round(Math.max(0.08, Math.min(0.65, overlayOpacity)) * 255)] as [number, number, number, number])
            : getPolygonRgbaBytes(task.metric, safeVal, Math.min(1, Math.max(0, overlayOpacity)));
          if (bytes[3] === 0 && !extrudePolygons) continue;
          loaded++;
          const fill = Cesium.Color.fromBytes(bytes[0], bytes[1], bytes[2], bytes[3]);
          const heightM =
            extrudePolygons && rec
              ? task.metric === 'heat'
                ? Math.max(2500, Math.min(48000, Math.max(0, rec.anomalyC ?? 0) * 5200))
                : task.metric === 'inflow'
                ? Math.max(2000, Math.min(42000, Math.log10(1 + Math.max(0, rec.inflowM3s ?? 0)) * 16000))
                : Math.max(1500, Math.min(45000, Math.max(0, safeVal) * 420))
              : undefined;
          const name = String(
            f.properties?.shapeName || f.properties?.NAME || f.properties?.name || polygonId
          );
          polygonPickMapRef.current.set(polygonId, { layerKey: task.layerKey, polygonId, name });

          for (const ring of extractOuterRings(f.geometry)) {
            ds.entities.add({
              polygon: {
                hierarchy: Cesium.Cartesian3.fromDegreesArray(ring.flat()),
                material: fill,
                outline: true,
                outlineColor: isStaticFootprint
                  ? Cesium.Color.fromCssColorString('#2dd4bf').withAlpha(0.7)
                  : Cesium.Color.fromCssColorString('#0f172a').withAlpha(0.28),
                ...(heightM ? { extrudedHeight: heightM, height: 0 } : { clampToGround: true }),
              },
              properties: { polygonId, layerKey: task.layerKey },
            });
          }
        }
      }
      if (!cancelled) {
        setPolygonCountLoaded((prev) => (prev === loaded ? prev : loaded));
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [
    viewerReady,
    activeH3Resolution,
    h3Metric,
    adm1Metric,
    showH3,
    showCatchments,
    showAdm1,
    showFootprints,
    showRivers,
    heatThresholdMode,
    extrudePolygons,
    overlayOpacity,
    activeDate,
    effectiveSimRun,
    simDayIndex,
    polygonSeries.getRecordsForLayerDate,
    polygonSeries.availableDates.length,
  ]);

  // Stream Climate Reanalysis Botswana spatial heatmap grid when active
  useEffect(() => {
    if (!showDestineGrid) return;
    if (destineGridLoadedRef.current && destineRefreshNonce === 0) return;
    let cancelled = false;
    setDestineGridLoading(true);
    setDestineGridError(null);
    fetch(`/api/destine/grid${destineRefreshNonce > 0 ? '?refresh=1' : ''}`)
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as
          | (DestineEra5GridPayload & { error?: string })
          | null;
        if (!res.ok || !json?.cells) {
          throw new Error(json?.error || `Climate grid returned HTTP ${res.status}.`);
        }
        if (!cancelled) {
          destineGridLoadedRef.current = true;
          setDestineGrid(json);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDestineGridError(err instanceof Error ? err.message : 'Unable to load climate grid.');
        }
      })
      .finally(() => {
        if (!cancelled) setDestineGridLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showDestineGrid, destineRefreshNonce]);

  // Render Climate Reanalysis Botswana heatmap polygons (transparent nodata, zero forced floor)
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const ds = destineDsRef.current;
    if (!viewerReady || !Cesium || !ds) return;
    ds.entities.removeAll();
    if (!showDestineGrid || !destineGrid?.cells?.length) return;
    if (overlayOpacity <= 0 && !extrudePolygons) return;

    const rampMetric: PolygonColorMetric =
      destineMetric === 'precipAnomaly'
        ? 'precipAnomaly'
        : destineMetric === 'tempC'
        ? 'tempC'
        : 'heat';

    for (const cell of destineGrid.cells) {
      const val =
        destineMetric === 'precipAnomaly'
          ? cell.precipAnomalyPct
          : destineMetric === 'tempC'
          ? cell.tempC
          : cell.tempAnomalyC;
      // Nodata / missing values stay strictly transparent — never paint opaque grey cells.
      if (val === null || val === undefined || !Number.isFinite(val)) continue;
      const bytes = getPolygonRgbaBytes(
        rampMetric,
        val,
        Math.min(1, Math.max(0, overlayOpacity))
      );
      if (bytes[3] <= 0 && !extrudePolygons) continue;
      const fill = Cesium.Color.fromBytes(bytes[0], bytes[1], bytes[2], bytes[3]);
      const heightM = extrudePolygons
        ? destineMetric === 'precipAnomaly'
          ? Math.max(2500, Math.min(44000, Math.abs(cell.precipAnomalyPct ?? 0) * 450))
          : destineMetric === 'tempC'
          ? Math.max(2500, Math.min(44000, Math.max(0, cell.tempC - 12) * 2200))
          : Math.max(2500, Math.min(44000, Math.max(0, (cell.tempAnomalyC ?? 0) + 1) * 7500))
        : undefined;

      ds.entities.add({
        polygon: {
          hierarchy: Cesium.Cartesian3.fromDegreesArray([
            cell.west,
            cell.south,
            cell.east,
            cell.south,
            cell.east,
            cell.north,
            cell.west,
            cell.north,
          ]),
          material: fill,
          outline: extrudePolygons,
          outlineColor: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(extrudePolygons ? 0.25 : 0.1),
          ...(heightM ? { extrudedHeight: heightM, height: 0 } : { clampToGround: true }),
        },
        properties: {
          destineCell: cell,
        },
      });
    }
  }, [viewerReady, showDestineGrid, destineGrid, destineMetric, overlayOpacity, extrudePolygons]);

  // Sync Hydrology & weather nodes
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const ds = hydroDsRef.current;
    if (!viewerReady || !Cesium || !ds) return;
    ds.entities.removeAll();

    if (s2.showRealS2 && s2.selectedAoi?.geometry) {
      for (const ring of extractOuterRings(s2.selectedAoi.geometry)) {
        ds.entities.add({
          polyline: {
            positions: ring.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
            width: 2.5,
            material: Cesium.Color.fromCssColorString('#22d3ee'),
            clampToGround: true,
          },
        });
      }
    }

    if (hydro.showHistoricalWaterExtent) {
      for (const ring of extractOuterRings(DE_AFRICA_GABORONE_DAM_WATERBODY.geometry)) {
        ds.entities.add({
          polygon: {
            hierarchy: Cesium.Cartesian3.fromDegreesArray(ring.flat()),
            material: Cesium.Color.fromCssColorString('#22d3ee').withAlpha(0.2),
            outline: true,
            outlineColor: Cesium.Color.fromCssColorString('#22d3ee'),
            clampToGround: true,
          },
        });
      }
    }

    if (hydro.showNotwaneRiverAndCatchment) {
      for (const sb of NOTWANE_UPSTREAM_SUBBASINS) {
        for (const ring of extractOuterRings(sb.geometry)) {
          ds.entities.add({
            polyline: {
              positions: ring.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
              width: 1.8,
              material: Cesium.Color.fromCssColorString('#7dd3fc').withAlpha(0.8),
              clampToGround: true,
            },
          });
        }
      }
      for (const reach of NOTWANE_RIVER_REACHES) {
        const clean = sanitizeLonLatSequence(reach.coordinates, false);
        if (clean.length < 2) continue;
        ds.entities.add({
          polyline: {
            positions: clean.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
            width: Math.max(1.8, reach.ordStra * 0.65),
            material: Cesium.Color.fromCssColorString('#38bdf8'),
            clampToGround: true,
          },
        });
      }
    }

    if (
      hydro.showChirpsRainfall &&
      hydro.hydroStatus?.chirpsRamp &&
      hydro.hydroStatus.chirpsRamp.status !== 'unavailable'
    ) {
      const ramp = hydro.hydroStatus.chirpsRamp;
      const tsLabel = ramp.observationDate || ramp.retrievedAt || 'CHIRPS v2.0';
      const regionalCells = Array.isArray(ramp.regionalCells) ? ramp.regionalCells : [];
      for (const cell of regionalCells) {
        if (cell.valueMm < 0.1) continue;
        ds.entities.add({
          rectangle: {
            coordinates: Cesium.Rectangle.fromDegrees(cell.west, cell.south, cell.east, cell.north),
            material: Cesium.Color.fromCssColorString(getChirpsColorCss(cell.valueMm)).withAlpha(
              Math.min(0.85, overlayOpacity)
            ),
            outline: false,
            clampToGround: true,
          },
          properties: {
            chirpsCell: {
              lat: Number(((cell.north + cell.south) / 2).toFixed(3)),
              lon: Number(((cell.east + cell.west) / 2).toFixed(3)),
              valueMm: cell.valueMm,
              timestamp: tsLabel,
              scope: 'regional',
            },
          },
        });
      }
      const catchmentCells = Array.isArray(ramp.cells) ? ramp.cells : [];
      for (const cell of catchmentCells) {
        if (cell.valueMm < 0.1 && regionalCells.length > 0) continue;
        ds.entities.add({
          rectangle: {
            coordinates: Cesium.Rectangle.fromDegrees(cell.west, cell.south, cell.east, cell.north),
            material: Cesium.Color.fromCssColorString(getChirpsColorCss(cell.valueMm)).withAlpha(
              Math.min(0.9, overlayOpacity)
            ),
            outline: true,
            outlineColor: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.35),
            clampToGround: true,
          },
          properties: {
            chirpsCell: {
              lat: Number(((cell.north + cell.south) / 2).toFixed(3)),
              lon: Number(((cell.east + cell.west) / 2).toFixed(3)),
              valueMm: cell.valueMm,
              timestamp: tsLabel,
              scope: 'catchment',
            },
          },
        });
      }
    }

    if (showWeatherNodes && weatherNodes) {
      [
        { name: 'Gaborone', lon: 25.91, lat: -24.65, data: weatherNodes.gaborone },
        { name: 'Maun', lon: 23.42, lat: -19.98, data: weatherNodes.maun },
        { name: 'Kasane', lon: 25.15, lat: -17.82, data: weatherNodes.kasane },
      ].forEach((node) => {
        const tempStr = node.data.tempMaxC !== null ? `${node.data.tempMaxC}°C` : 'n/a';
        const precipStr = node.data.precipMm !== null ? `${node.data.precipMm} mm` : 'n/a';
        ds.entities.add({
          position: Cesium.Cartesian3.fromDegrees(node.lon, node.lat),
          point: {
            pixelSize: 8,
            color: Cesium.Color.fromCssColorString('#14b8a6'),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 1.5,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `${node.name}: ${tempStr} · ${precipStr}`,
            font: '10px "JetBrains Mono", monospace',
            fillColor: Cesium.Color.fromCssColorString('#5eead4'),
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('#020617').withAlpha(0.8),
            pixelOffset: new Cesium.Cartesian2(0, 14),
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      });
    }
  }, [
    viewerReady,
    s2.showRealS2,
    s2.selectedAoi,
    hydro.showHistoricalWaterExtent,
    hydro.showNotwaneRiverAndCatchment,
    hydro.showChirpsRainfall,
    hydro.hydroStatus,
    overlayOpacity,
    showWeatherNodes,
    weatherNodes,
  ]);

  // Sync OSM context
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const ds = osmDsRef.current;
    if (!viewerReady || !Cesium || !ds) return;
    ds.entities.removeAll();
    if (!hydro.showOsmContext || hydro.osmData?.status !== 'ok') return;
    for (const road of hydro.osmData.roads ?? []) {
      const clean = sanitizeLonLatSequence(road.coordinates, false);
      if (clean.length < 2) continue;
      ds.entities.add({
        polyline: {
          positions: clean.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)),
          width: 1.4,
          material: Cesium.Color.fromCssColorString('#f59e0b').withAlpha(0.72),
          clampToGround: true,
        },
      });
    }
    for (const fac of hydro.osmData.facilities ?? []) {
      if (!Number.isFinite(fac.lon) || !Number.isFinite(fac.lat)) continue;
      ds.entities.add({
        position: Cesium.Cartesian3.fromDegrees(fac.lon, fac.lat),
        point: {
          pixelSize: 6,
          color: Cesium.Color.fromCssColorString('#38bdf8'),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 1,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        },
      });
    }
  }, [viewerReady, hydro.showOsmContext, hydro.osmData]);

  // Fire hotspots
  const allFires: FireHotspotRecord[] = useMemo(
    () => (Array.isArray(overview?.fireHotspots) ? overview!.fireHotspots : []),
    [overview?.fireHotspots]
  );
  const fireAvailableSources = useMemo(
    () => Array.from(new Set(allFires.map((f) => f.provider))).sort(),
    [allFires]
  );
  const filteredFires = useMemo(
    () => filterFireHotspots(allFires, fireFilters),
    [allFires, fireFilters]
  );
  const fireConnector = overview?.connectors?.find((s) => s.key === 'nasa-firms') ?? null;

  useEffect(() => {
    const Cesium = cesiumRef.current;
    const ds = firesDsRef.current;
    if (!viewerReady || !Cesium || !ds) return;
    ds.entities.removeAll();
    if (!showFires) return;
    for (const fire of filteredFires) {
      if (!Number.isFinite(fire.lon) || !Number.isFinite(fire.lat)) continue;
      const isSelected = selectedFire?.id === fire.id;
      const conf = normalizeFireConfidence(fire.confidence);
      const color =
        conf === 'high'
          ? '#ef4444'
          : conf === 'nominal'
          ? '#f97316'
          : '#facc15';
      ds.entities.add({
        position: Cesium.Cartesian3.fromDegrees(fire.lon, fire.lat),
        point: {
          pixelSize: isSelected ? 12 : 7,
          color: Cesium.Color.fromCssColorString(color),
          outlineColor: isSelected ? Cesium.Color.WHITE : Cesium.Color.fromCssColorString('#450a0a'),
          outlineWidth: isSelected ? 2.5 : 1.2,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: { fireId: fire.id, fireHotspotData: fire },
      });
    }
  }, [viewerReady, showFires, filteredFires, selectedFire?.id]);

  // Dynamic imagery overlays (S2, WOfS, CHIRPS, FIRMS WMS)
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !isCesiumViewerAlive(viewer)) return;

    const removeRef = (ref: React.MutableRefObject<any>) => {
      if (ref.current) {
        try {
          viewer.imageryLayers.remove(ref.current, true);
        } catch {
          // ignore
        }
        ref.current = null;
      }
    };

    removeRef(s2LayerRef);
    if (s2.showRealS2 && s2.s2Scene) {
      const url = buildPlanetaryComputerTileUrl(s2.s2Scene, s2.s2Mode);
      if (url) {
        const layer = viewer.imageryLayers.addImageryProvider(
          new Cesium.UrlTemplateImageryProvider({ url, maximumLevel: 15 })
        );
        layer.alpha = overlayOpacity;
        s2LayerRef.current = layer;
      }
    }

    removeRef(wofsLayerRef);
    const wofsTpl = hydro.hydroStatus?.wofs?.wmsGetMapTemplate;
    if (hydro.showWofsObservedWater && wofsTpl) {
      const wofsUrl = wofsTpl
        .replace('{west}', '{westDegrees}')
        .replace('{south}', '{southDegrees}')
        .replace('{east}', '{eastDegrees}')
        .replace('{north}', '{northDegrees}');
      const layer = viewer.imageryLayers.addImageryProvider(
        new Cesium.UrlTemplateImageryProvider({ url: wofsUrl, maximumLevel: 14 })
      );
      layer.alpha = overlayOpacity;
      wofsLayerRef.current = layer;
    }

    removeRef(chirpsLayerRef);
    const chirpsRamp = hydro.hydroStatus?.chirpsRamp;
    if (
      hydro.showChirpsRainfall &&
      chirpsRamp &&
      chirpsRamp.status !== 'unavailable' &&
      Array.isArray(chirpsRamp.cells) &&
      chirpsRamp.cells.length > 0
    ) {
      // Lightweight CHIRPS cell overlays rendered via Cesium data source when available
    }

    removeRef(firmsWmsLayerRef);
    if (showFirmsWms) {
      setFirmsWmsWarning(null);
      const url = `/api/firms/wms?layers=${encodeURIComponent(firmsWmsLayer)}&bbox={westDegrees},{southDegrees},{eastDegrees},{northDegrees}&width=256&height=256`;
      try {
        const layer = viewer.imageryLayers.addImageryProvider(
          new Cesium.UrlTemplateImageryProvider({ url, maximumLevel: 12 })
        );
        layer.alpha = Math.max(0.35, overlayOpacity);
        firmsWmsLayerRef.current = layer;
      } catch {
        setFirmsWmsWarning('FIRMS WMS overlay could not be attached.');
      }
    }
  }, [
    viewerReady,
    s2.showRealS2,
    s2.s2Scene,
    s2.s2Mode,
    hydro.showWofsObservedWater,
    hydro.showChirpsRainfall,
    hydro.hydroStatus,
    showFirmsWms,
    firmsWmsLayer,
    overlayOpacity,
  ]);

  // 3D Models & Splats
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const ds = modelsDsRef.current;
    if (!viewerReady || !Cesium || !ds) return;
    ds.entities.removeAll();
    for (const model of models) {
      if (!Number.isFinite(model.lon) || !Number.isFinite(model.lat)) continue;
      const isMesh = model.format === 'glb' || model.format === 'gltf';
      const isSplat =
        model.format === 'ply' ||
        model.format === 'splat' ||
        model.format === 'ksplat' ||
        model.format === 'spz';
      if (isMesh) {
        ds.entities.add({
          position: Cesium.Cartesian3.fromDegrees(model.lon, model.lat, model.heightOffsetM || 0),
          model: {
            uri: `/api/models/${encodeURIComponent(model.id)}/file`,
            scale: Number.isFinite(model.scale) && model.scale > 0 ? model.scale : 1,
          },
          properties: { glbModelId: model.id, name: model.name },
        });
      }
      if (isSplat || isMesh) {
        ds.entities.add({
          position: Cesium.Cartesian3.fromDegrees(model.lon, model.lat, (model.heightOffsetM || 0) + 4),
          point: {
            pixelSize: 10,
            color: Cesium.Color.fromCssColorString(isSplat ? '#d9a441' : '#1b7f79'),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 1.5,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: isSplat ? `SPLAT ${model.name}` : `3D ${model.name}`,
            font: 'bold 10px "DM Sans", sans-serif',
            fillColor: Cesium.Color.fromCssColorString(isSplat ? '#fde68a' : '#99f6e4'),
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('#020617').withAlpha(0.84),
            pixelOffset: new Cesium.Cartesian2(0, -16),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          properties: isSplat
            ? { splatModelId: model.id, name: model.name }
            : { glbModelId: model.id, name: model.name },
        });
      }
    }
  }, [viewerReady, models]);

  // Measure graphics
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const ds = measureDsRef.current;
    if (!viewerReady || !Cesium || !ds) return;
    ds.entities.removeAll();
    if (measurePoints.length === 0) return;
    for (const pt of measurePoints) {
      ds.entities.add({
        position: Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat),
        point: {
          pixelSize: 8,
          color: Cesium.Color.fromCssColorString('#d9a441'),
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 2,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
    if (measurePoints.length >= 2) {
      const dist = computeGeodesicDistanceMeters(measurePoints);
      const last = measurePoints[measurePoints.length - 1];
      ds.entities.add({
        polyline: {
          positions: measurePoints.map((p) => Cesium.Cartesian3.fromDegrees(p.lon, p.lat)),
          width: 3,
          material: Cesium.Color.fromCssColorString('#d9a441'),
          clampToGround: true,
        },
      });
      ds.entities.add({
        position: Cesium.Cartesian3.fromDegrees(last.lon, last.lat),
        label: {
          text: formatDistanceLabel(dist),
          font: 'bold 11px "JetBrains Mono", monospace',
          fillColor: Cesium.Color.fromCssColorString('#fef08a'),
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#020617').withAlpha(0.88),
          pixelOffset: new Cesium.Cartesian2(0, -18),
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
  }, [viewerReady, measurePoints]);

  // External fly requests
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !viewer || !externalFlyRequest) return;
    if (externalFlyRequest.nonce === lastFlyNonceRef.current) return;
    lastFlyNonceRef.current = externalFlyRequest.nonce;
    const target = externalFlyRequest.target.toLowerCase();
    if (target === 'sadc') {
      setGlobeScope('sadc');
      flyCesiumToSadc(Cesium, viewer);
    } else if (target === 'botswana' || target === 'regional') {
      setGlobeScope('botswana');
      flyCesiumToBotswana(Cesium, viewer);
    } else if (target === 'gaborone-dam') {
      flyCesiumToDam(Cesium, viewer);
    } else if (target === 'notwane' || target === 'catchment') {
      flyCesiumToCatchment(Cesium, viewer);
    } else {
      const match = assets.find((a) => a.asset.id.toLowerCase() === target);
      if (match) {
        onSelectAsset(match);
        flyCesiumToAsset(Cesium, viewer, {
          id: match.asset.id,
          lon: match.asset.lon,
          lat: match.asset.lat,
          sector: match.asset.sector,
          type: match.asset.type,
        });
      }
    }
  }, [viewerReady, externalFlyRequest, assets, onSelectAsset]);

  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !viewer || !flyToModelRequest) return;
    if (flyToModelRequest.nonce === lastModelNonceRef.current) return;
    lastModelNonceRef.current = flyToModelRequest.nonce;
    flyCesiumToModel(
      Cesium,
      viewer,
      flyToModelRequest.lon,
      flyToModelRequest.lat,
      flyToModelRequest.heightOffsetM
    );
  }, [viewerReady, flyToModelRequest]);

  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !viewer || !flyToFireRequest) return;
    if (flyToFireRequest.nonce === lastFireNonceRef.current) return;
    lastFireNonceRef.current = flyToFireRequest.nonce;
    setShowFires(true);
    flyCesiumToFire(Cesium, viewer, flyToFireRequest.fire);
  }, [viewerReady, flyToFireRequest]);

  // Cross-workspace layer activation bridge (Data Integration / Sector Intelligence / Simulation Lab -> Globe)
  const lastExtFlyNonceRef = useRef<number>(0);

  useEffect(() => {
    if (!externalLayerRequest) return;
    if (externalLayerRequest.nonce === lastExtLayerNonceRef.current) return;
    lastExtLayerNonceRef.current = externalLayerRequest.nonce;

    const req = externalLayerRequest;
    if (req.destineMetric) {
      setDestineMetric(req.destineMetric);
    }
    if (req.layers.includes('chirps-rainfall')) {
      hydro.setShowChirpsRainfall(true);
      if (!hydro.hydroStatus && !hydro.hydroLoading) {
        void hydro.fetchHydroStatus(hydro.wofsAoiId);
      }
    }
    if (req.layers.includes('wofs-observed-water')) {
      hydro.setShowWofsObservedWater(true);
      hydro.setShowHistoricalWaterExtent(true);
      if (!hydro.hydroStatus && !hydro.hydroLoading) {
        void hydro.fetchHydroStatus(hydro.wofsAoiId);
      }
    }
    if (req.layers.includes('hydro-extent')) {
      hydro.setShowNotwaneRiverAndCatchment(true);
      hydro.setShowHistoricalWaterExtent(true);
      if (!hydro.hydroStatus && !hydro.hydroLoading) {
        void hydro.fetchHydroStatus(hydro.wofsAoiId);
      }
    }
    if (req.layers.includes('sentinel-2-l2a')) {
      if (req.s2Mode) s2.setS2Mode(req.s2Mode);
      if (req.aoiId) s2.selectAoi(req.aoiId);
      s2.setShowRealS2(true);
      void s2.fetchSentinel2Scene(req.aoiId || s2.selectedAoi?.id);
    }
    if (req.layers.includes('active-fires')) {
      setShowFires(true);
    }
    if (req.layers.includes('terrain-3d')) {
      setTerrainEnabled(true);
      setVerticalExaggeration((v) => Math.max(v, 2));
    }
  }, [externalLayerRequest, hydro, s2]);

  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!viewerReady || !Cesium || !viewer || !externalLayerRequest) return;
    if (externalLayerRequest.nonce === lastExtFlyNonceRef.current) return;
    lastExtFlyNonceRef.current = externalLayerRequest.nonce;

    const req = externalLayerRequest;
    if (req.flyTo) {
      const target = req.flyTo.toLowerCase();
      if (target === 'sadc') {
        setGlobeScope('sadc');
        flyCesiumToSadc(Cesium, viewer);
      } else if (target === 'botswana' || target === 'regional') {
        setGlobeScope('botswana');
        flyCesiumToBotswana(Cesium, viewer);
      } else if (target === 'gaborone-dam') {
        flyCesiumToDam(Cesium, viewer);
      } else if (target === 'notwane' || target === 'catchment') {
        flyCesiumToCatchment(Cesium, viewer);
      } else {
        const match = assets.find((a) => a.asset.id.toLowerCase() === target);
        if (match) {
          flyCesiumToAsset(Cesium, viewer, {
            id: match.asset.id,
            lon: match.asset.lon,
            lat: match.asset.lat,
            sector: match.asset.sector,
            type: match.asset.type,
          });
        }
      }
    }
  }, [viewerReady, externalLayerRequest, assets]);

  // Native climate grid-cell boundary highlight (Phase 2 CMIP6 / ERA5 regional context)
  useEffect(() => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    const ds = gridHighlightDsRef.current;
    if (!viewerReady || !Cesium || !ds || !isCesiumViewerAlive(viewer)) return;
    ds.entities.removeAll();
    if (!highlightedGridBox) return;
    const [w, s, e, n] = highlightedGridBox.bounds;
    if (![w, s, e, n].every(Number.isFinite)) return;
    ds.entities.add({
      polygon: {
        hierarchy: Cesium.Cartesian3.fromDegreesArray([w, s, e, s, e, n, w, n]),
        material: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.14),
        outline: true,
        outlineColor: Cesium.Color.fromCssColorString('#38bdf8'),
        clampToGround: true,
      },
    });
    ds.entities.add({
      polyline: {
        positions: Cesium.Cartesian3.fromDegreesArray([w, s, e, s, e, n, w, n, w, s]),
        width: 2.8,
        material: Cesium.Color.fromCssColorString('#f59e0b').withAlpha(0.95),
        clampToGround: true,
      },
    });
    ds.entities.add({
      position: Cesium.Cartesian3.fromDegrees((w + e) / 2, n),
      label: {
        text: highlightedGridBox.label,
        font: 'bold 11px "JetBrains Mono", monospace',
        fillColor: Cesium.Color.fromCssColorString('#fef08a'),
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('#020617').withAlpha(0.88),
        pixelOffset: new Cesium.Cartesian2(0, -14),
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
    if (highlightedGridBox.nonce !== lastGridNonceRef.current) {
      lastGridNonceRef.current = highlightedGridBox.nonce;
      const padLon = Math.max(0.35, (e - w) * 0.45);
      const padLat = Math.max(0.35, (n - s) * 0.45);
      flyCesiumToBbox(Cesium, viewer, [w - padLon, s - padLat, e + padLon, n + padLat], 1.1);
    }
  }, [viewerReady, highlightedGridBox]);

  // Escape exits measure mode or closes open workspace drawers
  useEffect(() => {
    if (!isVisible) return;
    if (!measureActive && !activeLeftDrawer && !rightDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (measureActive) {
        setMeasureActive(false);
        setMeasurePoints([]);
      } else if (activeLeftDrawer) {
        onCloseLeftDrawer();
      } else if (rightDrawerOpen) {
        onCloseRightDrawer?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isVisible, measureActive, activeLeftDrawer, rightDrawerOpen, onCloseLeftDrawer, onCloseRightDrawer]);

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

  const renderedLayers = useMemo(
    () =>
      buildGlobeRenderedLayers({
        showDestineGrid,
        destineMetric,
        destineCellCount: destineGrid?.cellCount ?? 0,
        destineLatestMonth: destineGrid?.latestMonth ?? null,
        destineLoading: destineGridLoading,
        destineError: destineGridError,
        showH3,
        h3Metric,
        activeH3Resolution,
        effectiveSimRun,
        simDayIndex,
        activeDate,
        h3Source: polygonSeries.h3Res4?.source,
        showCatchments,
        catchmentsSource: polygonSeries.catchments?.source,
        showAdm1,
        adm1Metric,
        adm1Source: polygonSeries.adm1?.source,
        showRivers,
        showFootprints,
        s2,
        hydro,
        showWeatherNodes,
        weatherNodes,
        showFires,
        fireVisibleCount: filteredFires.length,
        fireTotalCount: allFires.length,
        fireStatus: fireConnector?.status ?? null,
      }),
    [
      showDestineGrid, destineMetric, destineGrid?.cellCount, destineGrid?.latestMonth,
      destineGridLoading, destineGridError,
      showH3, h3Metric, activeH3Resolution, effectiveSimRun, simDayIndex, activeDate,
      polygonSeries.h3Res4?.source, polygonSeries.catchments?.source, polygonSeries.adm1?.source,
      showCatchments, showAdm1, adm1Metric, showRivers, showFootprints,
      s2, hydro, showWeatherNodes, weatherNodes,
      showFires, filteredFires.length, allFires.length, fireConnector?.status,
    ]
  );

  const renderedLayersKey = renderedLayers.map((l) => `${l.id}:${l.statusLabel}`).join('|');
  useEffect(() => {
    onRenderedLayersChange?.(renderedLayers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderedLayersKey]);

  const { adm1Ranking, catchmentSummary, heatAdvisory } = useMemo(
    () =>
      computeViewReadouts({
        getRecordsForLayerDate: polygonSeries.getRecordsForLayerDate,
        activeDate,
        effectiveSimRun,
        simDayIndex,
        simulationScoresByAsset: effectiveSimRun ? simulationOverlay?.scoresByAsset ?? null : null,
        assets,
      }),
    [polygonSeries.getRecordsForLayerDate, activeDate, effectiveSimRun, simDayIndex, simulationOverlay, assets]
  );

  const layerDrawerProps: LayerManagerDrawerProps = {
    onClose: onCloseLeftDrawer,
    onZoomDam: () => flyCesiumToDam(cesiumRef.current, viewerRef.current),
    onZoomCatchment: () => flyCesiumToCatchment(cesiumRef.current, viewerRef.current),
    showRealS2: s2.showRealS2,
    onToggleRealS2: s2.toggleRealS2,
    verifiedAois: s2.verifiedAois,
    selectedAoi: s2.selectedAoi,
    onSelectAoi: s2.selectAoi,
    unconfiguredAois: s2.unconfiguredAois,
    s2Mode: s2.s2Mode,
    onChangeS2Mode: s2.setS2Mode,
    s2Status: s2.s2Status,
    s2StatusMessage: s2.s2StatusMessage,
    s2Scene: s2.s2Scene,
    s2TileWarning: s2.s2TileWarning,
    onRefreshStac: () => s2.fetchSentinel2Scene(s2.selectedAoi?.id),
    onZoomS2Aoi: () => {
      if (s2.selectedAoi?.bbox) flyCesiumToBbox(cesiumRef.current, viewerRef.current, s2.selectedAoi.bbox);
    },
    overlayOpacity,
    onChangeOpacity: setOverlayOpacity,
    showHistoricalWaterExtent: hydro.showHistoricalWaterExtent,
    onToggleHistoricalWaterExtent: () => hydro.setShowHistoricalWaterExtent((v) => !v),
    showNotwaneRiverAndCatchment: hydro.showNotwaneRiverAndCatchment,
    onToggleNotwaneRiverAndCatchment: () => hydro.setShowNotwaneRiverAndCatchment((v) => !v),
    wofsAoiId: hydro.wofsAoiId,
    onSelectWofsAoi: hydro.selectWofsAoi,
    onZoomWofsAoi: (id) => flyCesiumToWofsAoi(cesiumRef.current, viewerRef.current, id),
    showWofsObservedWater: hydro.showWofsObservedWater,
    onToggleWofsObservedWater: () => {
      const next = !hydro.showWofsObservedWater;
      hydro.setShowWofsObservedWater(next);
      if (next && !hydro.hydroStatus && !hydro.hydroLoading) hydro.fetchHydroStatus(hydro.wofsAoiId);
    },
    showChirpsRainfall: hydro.showChirpsRainfall,
    onToggleChirpsRainfall: () => {
      const next = !hydro.showChirpsRainfall;
      hydro.setShowChirpsRainfall(next);
      if (next && !hydro.hydroStatus && !hydro.hydroLoading) hydro.fetchHydroStatus(hydro.wofsAoiId);
    },
    wofsTileWarning: hydro.wofsTileWarning,
    hydroStatus: hydro.hydroStatus,
    hydroLoading: hydro.hydroLoading,
    hydroError: hydro.hydroError,
    onRefreshHydro: () => hydro.fetchHydroStatus(hydro.wofsAoiId),
    onInspectInSentinel2: (aoiId) => {
      s2.setShowRealS2(true);
      s2.selectAoi(aoiId);
    },
    showWeatherNodes,
    onToggleWeatherNodes: () => setShowWeatherNodes((v) => !v),
    weatherNodes,
    weatherStatus,
    showOsmContext: hydro.showOsmContext,
    osmStatus: hydro.osmStatus,
    osmData: hydro.osmData,
    osmMessage: hydro.osmMessage,
    onFetchOsmContext: () => {
      const Cesium = cesiumRef.current;
      const viewer = viewerRef.current;
      if (!Cesium || !isCesiumViewerAlive(viewer)) {
        hydro.fetchOsmContext([25.8, -24.78, 26.02, -24.55]);
        return;
      }
      const rect = viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid);
      if (!rect) {
        hydro.fetchOsmContext([25.8, -24.78, 26.02, -24.55]);
        return;
      }
      hydro.fetchOsmContext([
        Number(Cesium.Math.toDegrees(rect.west).toFixed(4)),
        Number(Cesium.Math.toDegrees(rect.south).toFixed(4)),
        Number(Cesium.Math.toDegrees(rect.east).toFixed(4)),
        Number(Cesium.Math.toDegrees(rect.north).toFixed(4)),
      ]);
    },
    onClearOsmContext: hydro.clearOsmContext,
    activeLayers,
    onToggleLayer,
    extrudePolygons,
    onToggleExtrudePolygons,
    activeH3Resolution,
    polygonCountLoaded,
    showFires,
    onToggleFires: () => setShowFires((v) => !v),
    fireFilters,
    onChangeFireFilters: setFireFilters,
    fireVisibleCount: filteredFires.length,
    fireTotalCount: allFires.length,
    fireAvailableSources,
    fireConnectorStatus: fireConnector?.status ?? null,
    fireLastSyncAt: fireConnector?.lastSync ?? fireConnector?.lastSyncAt ?? null,
    fireLastError: fireConnector?.lastError ?? null,
    fireRefreshing,
    fireNotice,
    onRefreshFirms: () => void handleRefreshFirms(),
    onZoomFires: () => {
      if (filteredFires.length > 0) {
        const lons = filteredFires.map((f) => f.lon);
        const lats = filteredFires.map((f) => f.lat);
        flyCesiumToBbox(cesiumRef.current, viewerRef.current, [
          Math.min(...lons),
          Math.min(...lats),
          Math.max(...lons),
          Math.max(...lats),
        ]);
      } else {
        flyCameraToFireHotspots(null, []);
      }
    },
    showFirmsWms,
    onToggleFirmsWms: () => setShowFirmsWms((p) => !p),
    firmsWmsLayer,
    onChangeFirmsWmsLayer: setFirmsWmsLayer,
    firmsWmsWarning,
    destineMetric,
    onChangeDestineMetric: setDestineMetric,
    destineGrid,
    destineGridLoading,
    destineGridError,
    onRefreshDestineGrid: () => setDestineRefreshNonce((n) => n + 1),
  };

  const handleClimateVariableSelect = useCallback(
    (opts: {
      layerId?: string;
      destineMetric?: DestineGridMetric;
      enableChirps?: boolean;
      clearAllClimate?: boolean;
    }) => {
      if (opts.clearAllClimate) {
        hydro.setShowChirpsRainfall(false);
        onSelectClimateVariable?.({ clearAllClimate: true });
        return;
      }
      if (opts.destineMetric) {
        setDestineMetric(opts.destineMetric);
      }
      if (opts.enableChirps) {
        hydro.setShowChirpsRainfall(true);
        if (!hydro.hydroStatus && !hydro.hydroLoading) {
          void hydro.fetchHydroStatus(hydro.wofsAoiId);
        }
      } else if (opts.layerId) {
        hydro.setShowChirpsRainfall(false);
      }
      onSelectClimateVariable?.(opts);
    },
    [hydro, onSelectClimateVariable]
  );

  const handlePresetApply = useCallback(
    (presetId: SectorPresetId) => {
      const plan = resolveSectorPresetPlan(presetId, globeScope, selectedAsset?.asset);
      setLocalPresetId(presetId);
      if (plan.destineMetric) setDestineMetric(plan.destineMetric);
      setOverlayOpacity(plan.opacity);
      setShowFires(plan.enableFires);
      hydro.setShowHistoricalWaterExtent(plan.enableWaterExtent);
      hydro.setShowNotwaneRiverAndCatchment(plan.enableNotwaneCatchment);
      hydro.setShowChirpsRainfall(plan.enableChirpsRainfall);
      if ((plan.enableWaterExtent || plan.enableChirpsRainfall) && !hydro.hydroStatus && !hydro.hydroLoading) {
        void hydro.fetchHydroStatus(hydro.wofsAoiId);
      }
      if (plan.enableS2Ndvi) {
        s2.setS2Mode('ndvi');
        s2.setShowRealS2(true);
      }
      onApplySectorPreset?.(presetId);
    },
    [globeScope, selectedAsset?.asset, hydro, s2, onApplySectorPreset]
  );

  const climateDrawerProps: ClimateExplorerDrawerProps = {
    onClose: onCloseLeftDrawer,
    globeScope,
    onChangeGlobeScope: setGlobeScope,
    showSadcBoundary,
    onToggleSadcBoundary: toggleSadcBoundary,
    activeLayers,
    onSelectClimateVariable: handleClimateVariableSelect,
    destineMetric,
    onChangeDestineMetric: setDestineMetric,
    destineGrid,
    destineGridLoading,
    destineGridError,
    onRefreshDestineGrid: () => setDestineRefreshNonce((n) => n + 1),
    showChirpsRainfall: hydro.showChirpsRainfall,
    hydroStatus: hydro.hydroStatus,
    hydroLoading: hydro.hydroLoading,
    onRefreshHydro: () => void hydro.fetchHydroStatus(hydro.wofsAoiId),
    overlayOpacity,
    onChangeOpacity: setOverlayOpacity,
    selectedAsset: selectedAsset?.asset ?? null,
    selectedDate: activeDate,
    availableDates: polygonSeries.availableDates,
    onChangeSelectedDate,
    activePresetId,
    onApplySectorPreset: handlePresetApply,
    onOpenSectorIntelligence: (sec) => onOpenSectorIntelligence?.(sec),
    onOpenSimulationLab: () => onOpenSimulationLab?.(),
  };

  const handleSelectGeocodeResult = useCallback((item: GeocoderResultItem) => {
    const Cesium = cesiumRef.current;
    const viewer = viewerRef.current;
    if (!Cesium || !isCesiumViewerAlive(viewer)) return;
    if (item.extent) {
      flyCesiumToBbox(Cesium, viewer, item.extent, 1.2);
    } else {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(item.lon, item.lat, 45_000),
        duration: 1.2,
      });
    }
  }, []);

  const handleSnapshotPng = useCallback(() => {
    const viewer = viewerRef.current;
    if (!isCesiumViewerAlive(viewer)) return;
    try {
      viewer.render();
      const url = viewer.scene.canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `gcdtp-cesium-${effectiveSimRun ? `sim-d${simDayIndex + 1}` : activeDate}.png`;
      a.click();
    } catch {
      // ignore if canvas tainted
    }
  }, [effectiveSimRun, simDayIndex, activeDate]);

  const totalMeasureMeters = useMemo(
    () => computeGeodesicDistanceMeters(measurePoints),
    [measurePoints]
  );
  const activeBasemapOption =
    cesiumBasemapOptions.find((opt) => opt.id === basemapMode) ?? cesiumBasemapOptions[0];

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
        climateDrawerProps={climateDrawerProps}
        modelsDrawerContent={modelsDrawerContent}
        advisorDrawerContent={advisorDrawerContent}
        storyStops={storyStops}
        storyStopIdx={storyStopIdx}
        onSelectStoryStop={onSelectStoryStop}
        onStepStoryTour={onStepStoryTour}
      />

      <div className="flex-1 min-w-0 flex flex-col h-full relative">
        <div className={`relative flex-1 min-h-0 ${measureActive ? 'cursor-crosshair' : ''}`}>
          <div ref={containerRef} className="gcdtp-cesium-view w-full h-full" />

          {loadError && (
            <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center p-6">
              <div className="pointer-events-auto max-w-md bg-slate-950/94 border border-amber-500/50 rounded-xl p-4 shadow-2xl text-xs text-slate-200 space-y-2">
                <div className="flex items-center gap-2 text-amber-300 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>CesiumJS unavailable</span>
                </div>
                <p className="text-slate-300 leading-relaxed">{loadError}</p>
              </div>
            </div>
          )}

          {/* Top-left scope switcher & contextual chips */}
          <div
            className={`absolute left-3 z-20 flex flex-col items-start gap-2 max-w-[min(360px,calc(100%-96px))] pointer-events-none ${
              splitCompare ? 'top-[72px]' : 'top-3'
            }`}
          >
            <div
              role="group"
              aria-label="Geographic scope"
              className="pointer-events-auto inline-flex items-center gap-1 p-1 rounded-lg bg-slate-950/90 backdrop-blur-md border border-slate-800 shadow-xl text-xs"
            >
              <button
                id="scope-btn-botswana"
                type="button"
                onClick={() => setGlobeScope('botswana')}
                aria-pressed={globeScope === 'botswana'}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition whitespace-nowrap ${
                  globeScope === 'botswana'
                    ? 'bg-[#1B7F79] text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Botswana
              </button>
              <button
                id="scope-btn-sadc"
                type="button"
                onClick={() => setGlobeScope('sadc')}
                aria-pressed={globeScope === 'sadc'}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition whitespace-nowrap ${
                  globeScope === 'sadc'
                    ? 'bg-[#1B7F79] text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                SADC (16)
              </button>
              <button
                id="toggle-sadc-border-btn"
                type="button"
                onClick={toggleSadcBoundary}
                aria-pressed={showSadcBoundary}
                title="Toggle 16-member-state SADC outer perimeter outline"
                className={`px-2 py-1 rounded-md font-mono text-[11px] cursor-pointer transition border ${
                  showSadcBoundary
                    ? 'border-slate-500/60 bg-slate-800/80 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Border
              </button>
            </div>
            {measureActive && (
              <div className="pointer-events-auto bg-slate-950/94 border border-[#D9A441]/60 rounded-xl px-3 py-2 shadow-2xl text-xs text-slate-100 flex flex-wrap items-center gap-2">
                <Ruler className="w-4 h-4 text-[#D9A441] shrink-0" />
                <div className="space-y-0.5">
                  <div className="font-mono font-semibold text-amber-200 tabular-nums">
                    {measurePoints.length >= 2
                      ? formatDistanceLabel(totalMeasureMeters)
                      : 'Click points on globe'}
                  </div>
                  <div className="text-xs text-slate-400">
                    {measurePoints.length} waypoint{measurePoints.length === 1 ? '' : 's'} · right-click to clear · Esc to exit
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
          </div>

          <div className="absolute top-3 right-3 z-20 flex flex-col items-end gap-2 max-w-[calc(100%-24px)] pointer-events-none">
            <div className="pointer-events-auto max-w-full">
              <MapToolbar
                ionActive={ionActive}
                showOsmBuildings={showOsmBuildings}
                onToggleOsmBuildings={() => setShowOsmBuildings((v) => !v)}
                basemapOptions={cesiumBasemapOptions}
                basemapMode={basemapMode}
                onChangeBasemapMode={setBasemapMode}
                sceneMode={sceneMode}
                onChangeSceneMode={setSceneMode}
                terrainEnabled={terrainEnabled}
                onToggleTerrain={() => setTerrainEnabled((v) => !v)}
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
                onSearchGeocode={searchCesiumGeocoder}
                onSelectGeocodeResult={handleSelectGeocodeResult}
                onResetCamera={() => {
                  onSelectAsset(null);
                  onSelectFire?.(null);
                  updateInspectedPolygon(null);
                  flyCesiumToBotswana(cesiumRef.current, viewerRef.current);
                }}
                onSnapshotPng={handleSnapshotPng}
              />
            </div>

            {!rightDrawerOpen && (
              <button
                id="open-context-panel-btn"
                type="button"
                onClick={onOpenRightDrawer}
                aria-label="Open Context Panel"
                title="Open Context & Telemetry Panel"
                className="pointer-events-auto min-h-[36px] px-2.5 py-1.5 rounded-lg bg-slate-950/92 border border-slate-800 text-slate-200 hover:text-white hover:border-[#1B7F79] flex items-center gap-1.5 text-xs font-medium shadow-xl cursor-pointer"
              >
                <PanelRightOpen className="w-4 h-4 text-[#1B7F79]" />
                <span>Context</span>
              </button>
            )}
          </div>

          {splitCompare && (
            <SplitCompareOverlay
              splitPct={splitPct}
              onChangeSplitPct={setSplitPct}
              effectiveSimRun={effectiveSimRun}
              activeDate={activeDate}
              todayStr={todayStr}
              activeH3Resolution={activeH3Resolution}
              h3Metric={h3Metric}
              referenceLabel={activeBasemapOption.label}
            />
          )}

          <div className="absolute right-3 bottom-7 z-20">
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
              destineGrid={destineGrid}
              destineMetric={destineMetric}
              onChangeDestineMetric={setDestineMetric}
            />
          </div>

          {/* Bottom-left coordinate/telemetry readout */}
          <div className="hidden sm:flex flex-col items-start gap-1 absolute bottom-3 left-3 z-10 max-w-[calc(100%-290px)] pointer-events-none">
            <div className="pointer-events-auto flex items-center gap-2 bg-slate-950/88 backdrop-blur-md border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 select-none max-w-full">
              {cursorCoords && (
                <>
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    {cursorCoords.lat}°, {cursorCoords.lon}° E
                    {cursorCoords.elevationM !== null ? ` · ${cursorCoords.elevationM} m` : ''}
                  </span>
                  <span className="text-slate-400">|</span>
                </>
              )}
              <span className="truncate">
                <span className="font-mono tabular-nums">{altitudeKm.toLocaleString()}</span> km ·{' '}
                {terrainLabel} · {activeBasemapOption.shortLabel}
              </span>
            </div>
          </div>

          <HoverAssetCard
            hoveredAsset={hoveredAsset}
            hoverPos={hoverPos}
            containerWidth={containerRef.current?.clientWidth}
            simScore={
              effectiveSimRun && hoveredAsset
                ? simulationOverlay?.scoresByAsset?.[hoveredAsset.asset.id]
                : undefined
            }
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
