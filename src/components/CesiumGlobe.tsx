import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Camera,
  ChevronDown,
  ChevronUp,
  Columns2,
  Compass,
  Droplets,
  Flame,
  Layers,
  Pause,
  Play,
  Printer,
  RotateCcw,
  Route,
  ThermometerSun,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AOI_REGISTRY, computeGeometryBbox } from '../data/aoiRegistry';
import { COUNTRY_BOUNDARIES, SADC_ASSETS } from '../data/gcdtpData';
import {
  DE_AFRICA_GABORONE_DAM_WATERBODY,
  NOTWANE_RIVER_REACHES,
  NOTWANE_UPSTREAM_SUBBASINS,
} from '../data/gaboroneNotwaneHydro';
import { buildPlanetaryComputerTileUrl } from '../data/sentinel2Config';
import { useGaboroneNotwaneHydro } from '../hooks/useGaboroneNotwaneHydro';
import { usePlanetaryComputerSentinel2 } from '../hooks/usePlanetaryComputerSentinel2';
import { usePolygonRiskSeries } from '../hooks/usePolygonRiskSeries';
import {
  createPolygonGroundPrimitive,
  createRiversGroundPolylinePrimitive,
  loadStaticGeoJson,
  recolorPolygonPrimitive,
  syncExtrudedPolygonOverlay,
  type ManagedPolygonPrimitive,
} from '../utils/cesiumPolygonPrimitives';
import type { PolygonColorMetric } from '../utils/colorRamps';
import {
  createPolygonClippedImageryProvider,
  createPolygonClippedRasterGridProvider,
} from '../utils/polygonClippedImagery';
import {
  AssetRecord,
  DemoModeId,
  InspectedPolygonInfo,
  PolygonLayerId,
  PolygonRiskRecord,
  ProviderSummarySnapshot,
  RenderedLayerItem,
  SecurityEvent,
  SimulationRunRecord,
  WofsAoiId,
} from '../types/gcdtp';
import { ActiveLayerLegend } from './ActiveLayerLegend';
import {
  LayerManagerDrawer,
  RENDERABLE_OVERLAY_LAYERS,
} from './LayerManagerDrawer';

interface CesiumGlobeProps {
  assets: AssetRecord[];
  activeLayers: string[];
  onToggleLayer: (layerId: string) => void;
  selectedAsset: AssetRecord | null;
  onSelectAsset: (asset: AssetRecord | null) => void;
  currentStepId: string;
  currentYear: number;
  activeLeftDrawer: 'layers' | 'advisor' | null;
  onToggleLeftDrawer: (drawer: 'layers' | 'advisor') => void;
  onCloseLeftDrawer: () => void;
  rightDrawerOpen: boolean;
  onToggleRightDrawer: () => void;
  leftDrawerContent?: React.ReactNode;
  rightDrawerContent?: React.ReactNode;
  onProviderSnapshot?: (snapshot: ProviderSummarySnapshot, refreshWeather: () => void) => void;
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
  demoMode: DemoModeId;
  onChangeDemoMode: (mode: DemoModeId) => void;
  selectedDate: string | null;
  onChangeSelectedDate: (date: string | null) => void;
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
  storyTourActive: boolean;
  onToggleStoryTour: () => void;
  onOpenSourcesModal: () => void;
  externalFlyRequest?: { target: string; nonce: number } | null;
}

interface WeatherNodeData {
  temperature_2m: number;
  relative_humidity_2m: number;
  wind_speed_10m: number;
}

const INITIAL_SECURITY_EVENTS: SecurityEvent[] = [
  {
    id: 'SEC-001',
    name: 'Kazungula Border Optical Gate',
    type: 'Traffic Corridor',
    event: 'Heavy cargo transit anomaly exceeding 80 km/h speed threshold on bridge approach.',
    severity: 'warning',
    time: '10:14:22',
    lat: -17.7886,
    lon: 25.2586,
    resolved: false,
    vehicleCount: 312,
  },
  {
    id: 'SEC-002',
    name: 'Gaborone CBD Interchange',
    type: 'Crowd Monitor',
    event: 'Elevated pedestrian & commuter congestion density flagged near central rail terminal.',
    severity: 'critical',
    time: '10:08:05',
    lat: -24.6541,
    lon: 25.9089,
    resolved: false,
    crowdDensity: 2.4,
  },
  {
    id: 'SEC-003',
    name: 'Jwaneng Perimeter Gate Alpha',
    type: 'Facility Gate',
    event: 'Perimeter LIDAR fence nominal. Routine vehicle biometric clearance active.',
    severity: 'normal',
    time: '09:55:19',
    lat: -24.6,
    lon: 24.7,
    resolved: true,
    vehicleCount: 42,
  },
  {
    id: 'SEC-004',
    name: 'Morupule B Haulage Gate',
    type: 'Traffic Corridor',
    event: 'Thermal exhaust spike & vehicle dwell time > 15 minutes.',
    severity: 'warning',
    time: '09:48:11',
    lat: -22.51,
    lon: 27.21,
    resolved: false,
    vehicleCount: 84,
  },
];

function buildCircleRingPositions(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Cesium: any,
  lon: number,
  lat: number,
  radiusKm = 26,
  segments = 24
) {
  const pts: number[] = [];
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    pts.push(lon + dLon * Math.cos(theta), lat + dLat * Math.sin(theta));
  }
  return Cesium.Cartesian3.fromDegreesArray(pts);
}

export const CesiumGlobe: React.FC<CesiumGlobeProps> = ({
  assets,
  activeLayers,
  onToggleLayer,
  selectedAsset,
  onSelectAsset,
  activeLeftDrawer,
  onToggleLeftDrawer,
  onCloseLeftDrawer,
  rightDrawerOpen,
  onToggleRightDrawer,
  leftDrawerContent,
  rightDrawerContent,
  onProviderSnapshot,
  onRenderedLayersChange,
  simulationOverlay,
  activeSimRun = null,
  simDayIndex = 0,
  onChangeSimDayIndex,
  onClearSimulationOverlay,
  demoMode,
  onChangeDemoMode,
  selectedDate,
  onChangeSelectedDate,
  onRunDemoPreset,
  extrudePolygons,
  onToggleExtrudePolygons,
  splitCompare,
  onToggleSplitCompare,
  storyTourActive,
  onToggleStoryTour,
  onOpenSourcesModal,
  externalFlyRequest,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const viewerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const basemapLayerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s2LayerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wofsLayerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chirpsLayerRef = useRef<any>(null);

  const h3Res4PrimRef = useRef<ManagedPolygonPrimitive | null>(null);
  const h3Res5PrimRef = useRef<ManagedPolygonPrimitive | null>(null);
  const catchmentsPrimRef = useRef<ManagedPolygonPrimitive | null>(null);
  const adm1PrimRef = useRef<ManagedPolygonPrimitive | null>(null);
  const footprintsPrimRef = useRef<ManagedPolygonPrimitive | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const riversPrimRef = useRef<any>(null);
  const featureMetaRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const latestRecordsByLayerRef = useRef<{
    h3: Map<string, PolygonRiskRecord>;
    catchments: Map<string, PolygonRiskRecord>;
    adm1: Map<string, PolygonRiskRecord>;
  }>({
    h3: new Map(),
    catchments: new Map(),
    adm1: new Map(),
  });

  const [viewerReady, setViewerReady] = useState(false);
  const [hasIonTerrain, setHasIonTerrain] = useState(false);
  const [basemapMode, setBasemapMode] = useState<'satellite' | 'dark' | 'light'>('satellite');
  const [overlayOpacity, setOverlayOpacity] = useState(0.62);
  const [showSatellite, setShowSatellite] = useState(false);
  const [showWeatherNodes, setShowWeatherNodes] = useState(true);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [altitudeKm, setAltitudeKm] = useState(1800);
  const [hoveredAsset, setHoveredAsset] = useState<AssetRecord | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [selectedSecurity, setSelectedSecurity] = useState<SecurityEvent | null>(null);
  const [securityEvents, setSecurityEvents] = useState<SecurityEvent[]>(INITIAL_SECURITY_EVENTS);
  const [satPos, setSatPos] = useState({ lat: -22, lon: 23.5 });
  const [inspectedPolygon, setInspectedPolygon] = useState<InspectedPolygonInfo | null>(null);
  const [polygonCountLoaded, setPolygonCountLoaded] = useState(0);
  const [scrubPlaying, setScrubPlaying] = useState(false);
  const [adm1RankingOpen, setAdm1RankingOpen] = useState(true);
  const [demoPresetBusy, setDemoPresetBusy] = useState(false);
  const [splitPct, setSplitPct] = useState(50);

  const [weatherNodes, setWeatherNodes] = useState<{
    gaborone: WeatherNodeData;
    maun: WeatherNodeData;
    kasane: WeatherNodeData;
  } | null>(null);
  const [weatherStatus, setWeatherStatus] = useState<'loading' | 'live' | 'fallback'>('loading');
  const [weatherUpdatedAt, setWeatherUpdatedAt] = useState<string | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);

  const showH3 =
    activeLayers.includes('h3-drought') || activeLayers.includes('h3-heat-anomaly');
  const showCatchments = activeLayers.includes('catchments-flood');
  const showAdm1 = activeLayers.includes('adm1-choropleth');
  const showRivers = activeLayers.includes('rivers-hydrorivers');
  const showFootprints = activeLayers.includes('asset-footprints');
  const activeH3Resolution: 4 | 5 = altitudeKm < 450 ? 5 : 4;

  const h3Metric: PolygonColorMetric =
    activeLayers.includes('h3-heat-anomaly') || demoMode === 'heat-anomaly'
      ? 'heat'
      : 'drought';
  const adm1Metric: PolygonColorMetric =
    demoMode === 'heat-anomaly'
      ? 'heat'
      : demoMode === 'catchment-flood'
      ? 'flood'
      : 'drought';

  const polygonSeries = usePolygonRiskSeries(
    showH3 || showCatchments || showAdm1 || demoMode !== 'none'
  );

  const todayStr = new Date().toISOString().slice(0, 10);
  const activeDate = useMemo(() => {
    const dates = polygonSeries.availableDates;
    if (selectedDate && dates.includes(selectedDate)) return selectedDate;
    if (dates.includes(todayStr)) return todayStr;
    return dates[dates.length - 1] ?? todayStr;
  }, [polygonSeries.availableDates, selectedDate, todayStr]);

  const requestSceneRender = useCallback(() => {
    const v = viewerRef.current;
    if (v && !v.isDestroyed()) {
      v.scene.requestRender();
    }
  }, []);

  const flyToAoiBbox = useCallback((bbox?: [number, number, number, number]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !bbox) return;
    const [west, south, east, north] = bbox;
    const spanDeg = Math.max(east - west, north - south);
    const height = spanDeg < 0.15 ? 24000 : spanDeg > 0.7 ? 185000 : 115000;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees((west + east) / 2, (south + north) / 2, height),
      duration: 1.5,
    });
    viewer.scene.requestRender();
  }, []);

  const flyToGaboroneDam = useCallback(
    () => flyToAoiBbox(computeGeometryBbox(DE_AFRICA_GABORONE_DAM_WATERBODY.geometry)),
    [flyToAoiBbox]
  );
  const flyToNotwaneCatchment = useCallback(
    () => flyToAoiBbox([25.24, -25.57, 26.15, -24.44]),
    [flyToAoiBbox]
  );
  const flyToWofsAoi = useCallback(
    (targetAoiId: WofsAoiId) => {
      const aoi = AOI_REGISTRY.find((item) => item.id === targetAoiId);
      if (aoi) flyToAoiBbox(aoi.bbox);
    },
    [flyToAoiBbox]
  );

  // External fly requests triggered by Gemini Tool Actions / Tours
  useEffect(() => {
    if (!externalFlyRequest || !viewerReady) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium) return;

    const target = externalFlyRequest.target.toLowerCase();
    if (target === 'botswana' || target === 'regional') {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
        duration: 1.5,
      });
      viewer.scene.requestRender();
      return;
    }
    if (target === 'gaborone-dam') {
      flyToGaboroneDam();
      return;
    }
    if (target === 'notwane' || target === 'catchment') {
      flyToNotwaneCatchment();
      return;
    }
    const list = assets.length > 0 ? assets : SADC_ASSETS;
    const match = list.find(
      (a) =>
        a.asset_id.toLowerCase() === target ||
        a.name.toLowerCase().includes(target)
    );
    if (match) {
      onSelectAsset(match);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalFlyRequest?.nonce, viewerReady]);

  const getBoundedOsmBbox = (): [number, number, number, number] => {
    const damWindow: [number, number, number, number] = [25.88, -24.74, 25.94, -24.68];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium) return damWindow;
    try {
      const rect = viewer.camera.computeViewRectangle(
        Cesium.Ellipsoid.WGS84,
        new Cesium.Rectangle()
      );
      if (rect) {
        const west = Cesium.Math.toDegrees(rect.west);
        const south = Cesium.Math.toDegrees(rect.south);
        const east = Cesium.Math.toDegrees(rect.east);
        const north = Cesium.Math.toDegrees(rect.north);
        const lonSpan = east - west;
        const latSpan = north - south;
        if (
          Number.isFinite(lonSpan) &&
          Number.isFinite(latSpan) &&
          lonSpan > 0 &&
          latSpan > 0 &&
          lonSpan <= 0.35 &&
          latSpan <= 0.35
        ) {
          const centerLon = (west + east) / 2;
          const centerLat = (south + north) / 2;
          const halfLon = Math.min(lonSpan / 2, 0.03);
          const halfLat = Math.min(latSpan / 2, 0.03);
          return [
            Number((centerLon - halfLon).toFixed(5)),
            Number((centerLat - halfLat).toFixed(5)),
            Number((centerLon + halfLon).toFixed(5)),
            Number((centerLat + halfLat).toFixed(5)),
          ];
        }
      }
    } catch {
      // ignore
    }
    return damWindow;
  };

  const {
    showRealS2,
    setShowRealS2,
    verifiedAois,
    selectedAoi,
    selectAoi,
    unconfiguredAois,
    s2Mode,
    setS2Mode,
    s2Status,
    s2StatusMessage,
    s2Scene,
    s2TileWarning,
    setS2TileWarning,
    fetchSentinel2Scene,
    toggleRealS2,
  } = usePlanetaryComputerSentinel2((aoi) => flyToAoiBbox(aoi?.bbox));

  const {
    showHistoricalWaterExtent,
    setShowHistoricalWaterExtent,
    showNotwaneRiverAndCatchment,
    setShowNotwaneRiverAndCatchment,
    wofsAoiId,
    selectWofsAoi,
    showWofsObservedWater,
    setShowWofsObservedWater,
    showChirpsRainfall,
    setShowChirpsRainfall,
    wofsTileWarning,
    setWofsTileWarning,
    hydroStatus,
    hydroLoading,
    hydroError,
    fetchHydroStatus,
    showOsmContext,
    osmStatus,
    osmData,
    osmMessage,
    fetchOsmContext,
    clearOsmContext,
  } = useGaboroneNotwaneHydro();

  // Orbital Sentinel-5P illustrative satellite position (when toggled on)
  useEffect(() => {
    if (!showSatellite) return;
    let t = 0;
    const timer = setInterval(() => {
      t += 0.015;
      const lat = -22 + 7.5 * Math.sin(t * 2.2);
      const lon = 23.5 + 9 * Math.cos(t);
      setSatPos({ lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) });
    }, 1000);
    return () => clearInterval(timer);
  }, [showSatellite]);

  // Open-Meteo real-time Botswana weather sync
  const fetchWeather = async () => {
    setWeatherLoading(true);
    try {
      const res = await fetch(
        'https://api.open-meteo.com/v1/forecast?latitude=-24.65,-19.98,-17.82&longitude=25.91,23.42,25.15&current=temperature_2m,relative_humidity_2m,wind_speed_10m'
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (
        Array.isArray(data) &&
        data.length >= 3 &&
        data[0]?.current &&
        data[1]?.current &&
        data[2]?.current
      ) {
        setWeatherNodes({
          gaborone: data[0].current,
          maun: data[1].current,
          kasane: data[2].current,
        });
        setWeatherStatus('live');
        setWeatherUpdatedAt(
          new Date().toLocaleTimeString('en-US', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
          })
        );
      } else {
        throw new Error('Unexpected Open-Meteo format');
      }
    } catch {
      setWeatherNodes({
        gaborone: { temperature_2m: 25.1, relative_humidity_2m: 34, wind_speed_10m: 10.5 },
        maun: { temperature_2m: 28.4, relative_humidity_2m: 25, wind_speed_10m: 15.2 },
        kasane: { temperature_2m: 29.6, relative_humidity_2m: 40, wind_speed_10m: 9.0 },
      });
      setWeatherStatus('fallback');
      setWeatherUpdatedAt(null);
    } finally {
      setWeatherLoading(false);
    }
  };

  useEffect(() => {
    fetchWeather();
    const timer = setInterval(fetchWeather, 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    onProviderSnapshot?.(
      {
        weatherStatus,
        weatherUpdatedAt,
        s2Status,
        s2Scene,
        hydroStatus,
        hydroLoading,
        osmStatus,
        osmData,
      },
      fetchWeather
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    weatherStatus,
    weatherUpdatedAt,
    s2Status,
    s2Scene,
    hydroStatus,
    hydroLoading,
    osmStatus,
    osmData,
  ]);

  // Screen-space asset label declutter helper
  const declutterAssetLabels = useCallback(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || viewer.isDestroyed()) return;

    const camCarto = viewer.camera.positionCartographic;
    const camKm = camCarto ? Math.round(camCarto.height / 1000) : altitudeKm;
    const maxLabels = camKm > 1200 ? 4 : camKm > 500 ? 7 : 10;

    const list = assets.length > 0 ? assets : SADC_ASSETS;
    const ranked = [...list].sort((a, b) => {
      if (selectedAsset?.asset_id === a.asset_id) return -1;
      if (selectedAsset?.asset_id === b.asset_id) return 1;
      const ra = simulationOverlay?.scoresByAsset?.[a.asset_id] ?? a.climate_exposure;
      const rb = simulationOverlay?.scoresByAsset?.[b.asset_id] ?? b.climate_exposure;
      return rb - ra;
    });

    const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const candidateOffsets: Array<[number, number]> = [
      [0, -14],
      [18, -28],
      [-18, -28],
      [24, 14],
      [-24, 14],
    ];

    let visibleCount = 0;
    for (const asset of ranked) {
      const entity = viewer.entities.getById(`asset-${asset.asset_id}`);
      const leader = viewer.entities.getById(`asset-leader-${asset.asset_id}`);
      if (!entity?.label) continue;

      const isSelected = selectedAsset?.asset_id === asset.asset_id;
      if (!isSelected && visibleCount >= maxLabels) {
        entity.label.show = false;
        if (leader) leader.show = false;
        continue;
      }

      const pos = Cesium.Cartesian3.fromDegrees(asset.longitude, asset.latitude, 0);
      const winPos = Cesium.SceneTransforms.wgs84ToWindowCoordinates(viewer.scene, pos);
      if (!winPos || !Number.isFinite(winPos.x) || !Number.isFinite(winPos.y)) {
        entity.label.show = false;
        if (leader) leader.show = false;
        continue;
      }

      const textStr = `${asset.name} (${simulationOverlay?.scoresByAsset?.[asset.asset_id] ?? asset.climate_exposure})`;
      const approxW = Math.max(96, Math.min(220, textStr.length * 6.4 + 14));
      const approxH = 22;

      let chosenOffset: [number, number] | null = null;
      for (const [ox, oy] of candidateOffsets) {
        const cx = winPos.x + ox;
        const cy = winPos.y + oy;
        const box = {
          x1: cx - approxW / 2 - 4,
          x2: cx + approxW / 2 + 4,
          y1: cy - approxH - 2,
          y2: cy + 2,
        };
        const overlaps = placedBoxes.some(
          (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
        );
        if (!overlaps) {
          chosenOffset = [ox, oy];
          placedBoxes.push(box);
          break;
        }
      }

      if (chosenOffset || isSelected) {
        const [ox, oy] = chosenOffset ?? [0, -14];
        entity.label.show = true;
        entity.label.pixelOffset = new Cesium.Cartesian2(ox, oy);
        visibleCount++;

        if (leader) {
          const movedFar = Math.abs(ox) > 4 || Math.abs(oy + 14) > 4;
          leader.show = movedFar;
        }
      } else {
        entity.label.show = false;
        if (leader) leader.show = false;
      }
    }
    viewer.scene.requestRender();
  }, [assets, selectedAsset?.asset_id, simulationOverlay, altitudeKm]);

  // Initialize CesiumJS 3D Viewer with requestRenderMode & optional Ion DEM
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    if (!Cesium || !containerRef.current) return;

    (window as unknown as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
      'https://cesium.com/downloads/cesiumjs/releases/1.118/Build/Cesium/';

    const ionToken = (import.meta as unknown as { env?: Record<string, string> }).env
      ?.VITE_CESIUM_ION_TOKEN?.trim();

    const viewer = new Cesium.Viewer(containerRef.current, {
      animation: false,
      baseLayer: false,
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
      scene3DOnly: true,
      requestRenderMode: true,
      maximumRenderTimeChange: Number.POSITIVE_INFINITY,
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      creditContainer: document.createElement('div'),
    });

    if (ionToken && typeof Cesium.createWorldTerrainAsync === 'function') {
      Cesium.Ion.defaultAccessToken = ionToken;
      Cesium.createWorldTerrainAsync()
        .then((worldTerrain: unknown) => {
          if (!viewer.isDestroyed()) {
            viewer.terrainProvider = worldTerrain;
            setHasIonTerrain(true);
            viewer.scene.requestRender();
          }
        })
        .catch(() => {
          setHasIonTerrain(false);
        });
    }

    viewer.shadows = false;
    viewer.scene.globe.enableLighting = false;
    viewer.scene.fog.enabled = true;
    viewer.scene.globe.showGroundAtmosphere = true;
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
    });

    viewerRef.current = viewer;
    setViewerReady(true);
    viewer.scene.requestRender();

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement: { position: unknown }) => {
      const picked = viewer.scene.pick(movement.position);
      if (Cesium.defined(picked) && picked.id) {
        // Check GroundPrimitive / extruded Primitive string IDs
        if (typeof picked.id === 'string') {
          let rawId = picked.id;
          if (rawId.startsWith('ext__')) {
            rawId = rawId.replace(/^ext__/, '').replace(/__\d+$/, '');
          }
          if (rawId.includes('__part')) {
            rawId = rawId.split('__part')[0];
          }
          const props = featureMetaRef.current.get(rawId) || {};
          const { h3, catchments, adm1 } = latestRecordsByLayerRef.current;
          const rec = h3.get(rawId) || catchments.get(rawId) || adm1.get(rawId) || null;
          const layerType: InspectedPolygonInfo['layer'] = rawId.startsWith('HYBAS-')
            ? 'catchments'
            : rawId.startsWith('BWA-') || props.shapeID
            ? 'adm1'
            : props.assetId
            ? 'asset-footprints'
            : h3.get(rawId)?.layer || 'h3-res4';

          const title = String(
            props.name || props.shapeName || props.basinGroup || props.adm1Name || rawId
          );
          const areaKm2 =
            typeof props.subAreaKm2 === 'number'
              ? props.subAreaKm2
              : typeof props.areaKm2 === 'number'
              ? props.areaKm2
              : undefined;
          const isOkavango =
            /okavango|ngamiland/i.test(title) ||
            /okavango/i.test(String(props.basinGroup || '')) ||
            rawId === 'ECO-008';

          setInspectedPolygon({
            polygonId: rawId,
            layer: layerType,
            title,
            subtitle: props.adm1Name ? `District: ${String(props.adm1Name)}` : undefined,
            record: rec,
            areaKm2,
            isOkavango,
          });
          setSelectedSecurity(null);
          return;
        }

        const assetData = picked.id.properties?.assetData?.getValue?.();
        if (assetData) {
          onSelectAsset(assetData);
          setSelectedSecurity(null);
          setInspectedPolygon(null);
          return;
        }
        const secData = picked.id.properties?.securityData?.getValue?.();
        if (secData) {
          setSelectedSecurity(secData);
          return;
        }
      } else {
        setSelectedSecurity(null);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    handler.setInputAction((movement: { endPosition: { x: number; y: number } }) => {
      const ray = viewer.camera.getPickRay(movement.endPosition);
      const pos = viewer.scene.globe.pick(ray, viewer.scene);
      if (Cesium.defined(pos)) {
        const carto = Cesium.Cartographic.fromCartesian(pos);
        setCursorCoords({
          lat: Number(Cesium.Math.toDegrees(carto.latitude).toFixed(4)),
          lon: Number(Cesium.Math.toDegrees(carto.longitude).toFixed(4)),
        });
      }
      const picked = viewer.scene.pick(movement.endPosition);
      if (Cesium.defined(picked) && picked.id && typeof picked.id !== 'string') {
        const assetData = picked.id.properties?.assetData?.getValue?.();
        if (assetData) {
          setHoveredAsset(assetData);
          setHoverPos({ x: movement.endPosition.x, y: movement.endPosition.y });
          return;
        }
      }
      setHoveredAsset(null);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    let rafId = 0;
    const onCamChange = () => {
      const carto = viewer.camera.positionCartographic;
      if (carto) setAltitudeKm(Math.round(carto.height / 1000));
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        declutterAssetLabels();
      });
    };
    viewer.camera.changed.addEventListener(onCamChange);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      handler.destroy();
      if (!viewer.isDestroyed()) {
        viewer.camera.changed.removeEventListener(onCamChange);
        viewer.destroy();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-run label declutter when asset list or selection changes
  useEffect(() => {
    if (!viewerReady) return;
    const id = requestAnimationFrame(() => declutterAssetLabels());
    return () => cancelAnimationFrame(id);
  }, [viewerReady, declutterAssetLabels]);

  // Switch Basemap Imagery
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    let url =
      'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
    let subdomains: string[] = [];

    if (basemapMode === 'light') {
      url = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
      subdomains = ['a', 'b', 'c', 'd'];
    } else if (basemapMode === 'dark') {
      url = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
      subdomains = ['a', 'b', 'c', 'd'];
    }

    const opts: Record<string, unknown> = { url, minimumLevel: 0, maximumLevel: 20 };
    if (subdomains.length > 0) opts.subdomains = subdomains;

    if (basemapLayerRef.current && viewer.imageryLayers.contains(basemapLayerRef.current)) {
      viewer.imageryLayers.remove(basemapLayerRef.current, true);
      basemapLayerRef.current = null;
    }
    const provider = new Cesium.UrlTemplateImageryProvider(opts);
    basemapLayerRef.current = viewer.imageryLayers.addImageryProvider(provider, 0);
    viewer.scene.requestRender();
  }, [basemapMode, viewerReady]);

  // Lazy-mount & toggle DB Polygon GroundPrimitives (H3 res-4, H3 res-5, Catchments, ADM1, Footprints, HydroRIVERS)
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    let cancelled = false;

    const registerFeatures = (managed: ManagedPolygonPrimitive) => {
      for (const [id, f] of managed.featuresById.entries()) {
        featureMetaRef.current.set(id, f.properties || {});
      }
      setPolygonCountLoaded((prev) => prev + managed.featuresById.size);
    };

    const ensurePrimitive = async (
      ref: React.MutableRefObject<ManagedPolygonPrimitive | null>,
      layerKey: PolygonLayerId | 'asset-footprints',
      visible: boolean
    ) => {
      if (ref.current) {
        ref.current.groundPrimitive.show = visible;
        requestSceneRender();
        return;
      }
      if (!visible) return;
      try {
        const managed = await createPolygonGroundPrimitive({
          Cesium,
          viewer,
          layerKey,
        });
        if (cancelled || viewer.isDestroyed()) {
          managed.disposed = true;
          return;
        }
        managed.groundPrimitive.show = visible;
        ref.current = managed;
        registerFeatures(managed);
        requestSceneRender();
      } catch {
        // Static GeoJSON fetch failed
      }
    };

    void ensurePrimitive(h3Res4PrimRef, 'h3-res4', showH3 && activeH3Resolution === 4);
    void ensurePrimitive(h3Res5PrimRef, 'h3-res5', showH3 && activeH3Resolution === 5);
    void ensurePrimitive(catchmentsPrimRef, 'catchments', showCatchments);
    void ensurePrimitive(adm1PrimRef, 'adm1', showAdm1);
    void ensurePrimitive(footprintsPrimRef, 'asset-footprints', showFootprints);

    // Rivers GroundPolylinePrimitive
    if (riversPrimRef.current) {
      riversPrimRef.current.show = showRivers;
      requestSceneRender();
    } else if (showRivers) {
      createRiversGroundPolylinePrimitive({ Cesium, viewer })
        .then((prim) => {
          if (cancelled || viewer.isDestroyed()) return;
          prim.show = showRivers;
          riversPrimRef.current = prim;
          requestSceneRender();
        })
        .catch(() => {});
    }

    // Preload GeoJSON metadata cache for footprints if needed
    if (showFootprints) {
      void loadStaticGeoJson('asset-footprints').catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [
    viewerReady,
    showH3,
    activeH3Resolution,
    showCatchments,
    showAdm1,
    showFootprints,
    showRivers,
    requestSceneRender,
  ]);

  // Recolor active GroundPrimitives in-place on date scrub / demo / simulation / opacity change (NO geometry rebuild!)
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    const h3Records4 = showH3
      ? polygonSeries.getRecordsForLayerDate('h3-res4', activeDate, undefined, activeSimRun, simDayIndex)
      : new Map<string, PolygonRiskRecord>();
    const res5Ids = h3Res5PrimRef.current?.polygonIds ?? [];
    const h3Records5 =
      showH3 && activeH3Resolution === 5 && res5Ids.length > 0
        ? polygonSeries.getRecordsForLayerDate('h3-res5', activeDate, res5Ids, activeSimRun, simDayIndex)
        : new Map<string, PolygonRiskRecord>();

    const catRecords =
      showCatchments || demoMode === 'catchment-flood'
        ? polygonSeries.getRecordsForLayerDate('catchments', activeDate, undefined, activeSimRun, simDayIndex)
        : new Map<string, PolygonRiskRecord>();
    const adm1Records =
      showAdm1 || demoMode === 'drought-hex'
        ? polygonSeries.getRecordsForLayerDate('adm1', activeDate, undefined, activeSimRun, simDayIndex)
        : new Map<string, PolygonRiskRecord>();

    latestRecordsByLayerRef.current = {
      h3: activeH3Resolution === 5 && h3Records5.size > 0 ? h3Records5 : h3Records4,
      catchments: catRecords,
      adm1: adm1Records,
    };

    if (h3Res4PrimRef.current && showH3 && activeH3Resolution === 4) {
      recolorPolygonPrimitive({
        viewer,
        managed: h3Res4PrimRef.current,
        recordsById: h3Records4,
        metric: h3Metric,
        alpha: overlayOpacity,
        selectedPolygonId: inspectedPolygon?.polygonId,
      });
    }
    if (h3Res5PrimRef.current && showH3 && activeH3Resolution === 5) {
      recolorPolygonPrimitive({
        viewer,
        managed: h3Res5PrimRef.current,
        recordsById: h3Records5,
        metric: h3Metric,
        alpha: overlayOpacity,
        selectedPolygonId: inspectedPolygon?.polygonId,
      });
    }
    if (catchmentsPrimRef.current && showCatchments) {
      recolorPolygonPrimitive({
        viewer,
        managed: catchmentsPrimRef.current,
        recordsById: catRecords,
        metric: 'flood',
        alpha: overlayOpacity,
        selectedPolygonId: inspectedPolygon?.polygonId,
      });
    }
    if (adm1PrimRef.current && showAdm1) {
      recolorPolygonPrimitive({
        viewer,
        managed: adm1PrimRef.current,
        recordsById: adm1Records,
        metric: adm1Metric,
        alpha: Math.max(0.28, overlayOpacity * 0.65),
        selectedPolygonId: inspectedPolygon?.polygonId,
      });
    }
    if (footprintsPrimRef.current && showFootprints) {
      const fpRecords = new Map<string, PolygonRiskRecord>();
      const list = assets.length > 0 ? assets : SADC_ASSETS;
      for (const a of list) {
        const risk = simulationOverlay?.scoresByAsset?.[a.asset_id] ?? a.climate_exposure;
        fpRecords.set(a.asset_id, {
          polygonId: a.asset_id,
          layer: 'adm1',
          date: activeDate,
          flood: risk,
          drought: risk,
          heat: risk,
          composite: risk,
          precipMm: null,
          tempMaxC: null,
          et0Mm: null,
          soilMoisture: null,
          dischargeM3s: null,
          anomalyC: null,
          spi: null,
          inflowM3s: null,
          waterStoreMm: null,
          source: 'asset-footprints',
          fetchedAt: new Date().toISOString(),
        });
      }
      recolorPolygonPrimitive({
        viewer,
        managed: footprintsPrimRef.current,
        recordsById: fpRecords,
        metric: 'composite',
        alpha: Math.min(0.92, overlayOpacity + 0.2),
        selectedPolygonId: inspectedPolygon?.polygonId,
      });
    }

    // Sync 3D extrusion when user toggles extrudePolygons OR Heat Anomaly demo (>5 C)
    const activeH3Managed =
      activeH3Resolution === 5 ? h3Res5PrimRef.current : h3Res4PrimRef.current;
    const activeH3Recs =
      activeH3Resolution === 5 ? h3Records5 : h3Records4;
    const shouldExtrudeHeatThreshold = demoMode === 'heat-anomaly' && !extrudePolygons;

    if (activeH3Managed && showH3) {
      syncExtrudedPolygonOverlay({
        Cesium,
        viewer,
        managed: activeH3Managed,
        recordsById: activeH3Recs,
        metric: h3Metric,
        alpha: overlayOpacity,
        enabled: extrudePolygons,
        heatThresholdMode: shouldExtrudeHeatThreshold,
      });
    } else if (activeH3Managed?.extrudedPrimitive) {
      syncExtrudedPolygonOverlay({
        Cesium,
        viewer,
        managed: activeH3Managed,
        recordsById: activeH3Recs,
        metric: h3Metric,
        alpha: overlayOpacity,
        enabled: false,
        heatThresholdMode: false,
      });
    }

    if (catchmentsPrimRef.current) {
      syncExtrudedPolygonOverlay({
        Cesium,
        viewer,
        managed: catchmentsPrimRef.current,
        recordsById: catRecords,
        metric: 'flood',
        alpha: overlayOpacity,
        enabled: extrudePolygons && showCatchments,
        heatThresholdMode: false,
      });
    }
  }, [
    viewerReady,
    showH3,
    showCatchments,
    showAdm1,
    showFootprints,
    activeH3Resolution,
    h3Metric,
    adm1Metric,
    activeDate,
    activeSimRun,
    simDayIndex,
    simulationOverlay,
    overlayOpacity,
    extrudePolygons,
    demoMode,
    inspectedPolygon?.polygonId,
    polygonSeries,
    polygonCountLoaded,
    assets,
  ]);

  // Scrub animation loop for Phase 12.1 Drought Hex Date Scrubber
  useEffect(() => {
    if (!scrubPlaying) return;
    const timer = window.setInterval(() => {
      if (activeSimRun && onChangeSimDayIndex) {
        const horizon = Math.max(1, activeSimRun.params.horizonDays || 14);
        onChangeSimDayIndex(simDayIndex + 1 >= horizon ? 0 : simDayIndex + 1);
      } else if (polygonSeries.availableDates.length > 0) {
        const idx = polygonSeries.availableDates.indexOf(activeDate);
        const nextIdx = idx < 0 || idx + 1 >= polygonSeries.availableDates.length ? 0 : idx + 1;
        onChangeSelectedDate(polygonSeries.availableDates[nextIdx]);
      }
    }, 550);
    return () => window.clearInterval(timer);
  }, [
    scrubPlaying,
    activeSimRun,
    simDayIndex,
    onChangeSimDayIndex,
    polygonSeries.availableDates,
    activeDate,
    onChangeSelectedDate,
  ]);

  // Mount / Update Polygon-Clipped Planetary Computer Sentinel-2 L2A Layer
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    if (s2LayerRef.current && viewer.imageryLayers.contains(s2LayerRef.current)) {
      viewer.imageryLayers.remove(s2LayerRef.current, true);
      s2LayerRef.current = null;
    }

    if (!showRealS2 || !s2Scene || !selectedAoi?.geometry || !selectedAoi?.bbox) {
      viewer.scene.requestRender();
      return;
    }

    const urlTemplate = buildPlanetaryComputerTileUrl(s2Scene, s2Mode);
    const provider = createPolygonClippedImageryProvider({
      Cesium,
      urlTemplate,
      geometry: selectedAoi.geometry,
      bbox: selectedAoi.bbox,
      creditText: `Microsoft Planetary Computer Sentinel-2 L2A (${s2Scene.id}) | Boundary: ${selectedAoi.attribution}`,
      onTileStatus: (tileStatus, detail) => {
        if (tileStatus === 'ok') {
          setS2TileWarning((prev) => (prev ? null : prev));
        } else if (detail) {
          setS2TileWarning(detail);
        }
      },
    });

    const layer = viewer.imageryLayers.addImageryProvider(provider);
    layer.alpha = overlayOpacity;
    s2LayerRef.current = layer;
    viewer.scene.requestRender();

    return () => {
      if (
        !viewer.isDestroyed() &&
        s2LayerRef.current &&
        viewer.imageryLayers.contains(s2LayerRef.current)
      ) {
        viewer.imageryLayers.remove(s2LayerRef.current, true);
        s2LayerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showRealS2, s2Scene, s2Mode, selectedAoi?.id, viewerReady]);

  // Keep Sentinel-2, CHIRPS, and WOfS imagery alpha synced with opacity slider
  useEffect(() => {
    if (s2LayerRef.current) s2LayerRef.current.alpha = overlayOpacity;
    if (chirpsLayerRef.current) chirpsLayerRef.current.alpha = Math.min(0.88, overlayOpacity + 0.12);
    if (wofsLayerRef.current) wofsLayerRef.current.alpha = Math.min(0.9, overlayOpacity + 0.15);
    requestSceneRender();
  }, [overlayOpacity, requestSceneRender]);

  // Mount / Update Polygon-Clipped CHIRPS v3 Preliminary Catchment Rainfall Layer
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    if (chirpsLayerRef.current && viewer.imageryLayers.contains(chirpsLayerRef.current)) {
      viewer.imageryLayers.remove(chirpsLayerRef.current, true);
      chirpsLayerRef.current = null;
    }

    const chirps = hydroStatus?.chirpsRamp;
    if (
      !showChirpsRainfall ||
      !chirps ||
      chirps.status === 'unavailable' ||
      !chirps.cells ||
      chirps.cells.length === 0
    ) {
      viewer.scene.requestRender();
      return;
    }

    const catchmentAoi = AOI_REGISTRY.find((aoi) => aoi.id === 'hydrosheds-notwane-catchment');
    if (!catchmentAoi?.geometry || !catchmentAoi?.bbox) return;

    const provider = createPolygonClippedRasterGridProvider({
      Cesium,
      cells: chirps.cells,
      geometry: catchmentAoi.geometry,
      bbox: catchmentAoi.bbox,
      creditText: `UCSB CHC CHIRPS v3.0 Prelim SAT (${chirps.observationDate || ''})`,
    });

    const layer = viewer.imageryLayers.addImageryProvider(provider);
    layer.alpha = Math.min(0.88, overlayOpacity + 0.12);
    chirpsLayerRef.current = layer;
    viewer.scene.requestRender();

    return () => {
      if (
        !viewer.isDestroyed() &&
        chirpsLayerRef.current &&
        viewer.imageryLayers.contains(chirpsLayerRef.current)
      ) {
        viewer.imageryLayers.remove(chirpsLayerRef.current, true);
        chirpsLayerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    showChirpsRainfall,
    hydroStatus?.chirpsRamp?.observationDate,
    hydroStatus?.chirpsRamp?.status,
    hydroStatus?.chirpsRamp?.cells,
    viewerReady,
  ]);

  // Mount / Update Polygon-Clipped DE Africa WOfS Observed Surface Water Layer
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    if (wofsLayerRef.current && viewer.imageryLayers.contains(wofsLayerRef.current)) {
      viewer.imageryLayers.remove(wofsLayerRef.current, true);
      wofsLayerRef.current = null;
    }

    const wmsTemplate = hydroStatus?.wofs.wmsGetMapTemplate;
    const wofsDate = hydroStatus?.wofs.renderableWmsScene?.date;
    if (!showWofsObservedWater || !wmsTemplate || !wofsDate) {
      viewer.scene.requestRender();
      return;
    }

    const activeWofsAoiId = hydroStatus?.wofs.aoiId || wofsAoiId;
    const activeWofsAoi =
      AOI_REGISTRY.find((aoi) => aoi.id === activeWofsAoiId) ||
      AOI_REGISTRY.find((aoi) => aoi.id === 'dea-wb-ked7m5wwuf');
    const clipGeometry = activeWofsAoi?.geometry || DE_AFRICA_GABORONE_DAM_WATERBODY.geometry;
    const clipBbox = activeWofsAoi?.bbox || computeGeometryBbox(clipGeometry);

    const provider = createPolygonClippedImageryProvider({
      Cesium,
      urlTemplate: wmsTemplate,
      geometry: clipGeometry,
      bbox: clipBbox,
      maximumLevel: 14,
      creditText: `Digital Earth Africa WOfS (wofs_ls · ${wofsDate}) · Clipped to ${activeWofsAoi?.name || 'AOI'}`,
      onTileStatus: (tileStatus, detail) => {
        if (tileStatus === 'ok') {
          setWofsTileWarning((prev) => (prev ? null : prev));
        } else if (detail) {
          setWofsTileWarning(detail);
        }
      },
    });

    const layer = viewer.imageryLayers.addImageryProvider(provider);
    layer.alpha = Math.min(0.9, overlayOpacity + 0.15);
    wofsLayerRef.current = layer;
    viewer.scene.requestRender();

    return () => {
      if (
        !viewer.isDestroyed() &&
        wofsLayerRef.current &&
        viewer.imageryLayers.contains(wofsLayerRef.current)
      ) {
        viewer.imageryLayers.remove(wofsLayerRef.current, true);
        wofsLayerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    showWofsObservedWater,
    wofsAoiId,
    hydroStatus?.wofs.aoiId,
    hydroStatus?.wofs.wmsGetMapTemplate,
    hydroStatus?.wofs.renderableWmsScene?.date,
    viewerReady,
  ]);

  // Render DB / Live Asset Markers (NO ellipses; critical >=75 uses a ground-clamped polyline ring)
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    const list = assets.length > 0 ? assets : SADC_ASSETS;
    const validIds = new Set(list.flatMap((a) => [`asset-${a.asset_id}`, `asset-ring-${a.asset_id}`]));

    const toRemove: unknown[] = [];
    viewer.entities.values.forEach((ent: { id?: string }) => {
      if ((ent.id?.startsWith('asset-') || ent.id?.startsWith('asset-ring-')) && !validIds.has(ent.id)) {
        toRemove.push(ent);
      }
    });
    toRemove.forEach((ent) => viewer.entities.remove(ent));

    list.forEach((asset) => {
      const isSelected = selectedAsset?.asset_id === asset.asset_id;
      const entityId = `asset-${asset.asset_id}`;
      const ringId = `asset-ring-${asset.asset_id}`;
      const existing = viewer.entities.getById(entityId);
      if (existing) viewer.entities.remove(existing);
      const existingRing = viewer.entities.getById(ringId);
      if (existingRing) viewer.entities.remove(existingRing);

      const effectiveRisk =
        simulationOverlay?.scoresByAsset?.[asset.asset_id] ?? asset.climate_exposure;

      const colorHex =
        effectiveRisk >= 75
          ? '#ef4444'
          : effectiveRisk >= 55
          ? '#f59e0b'
          : effectiveRisk >= 30
          ? '#38bdf8'
          : '#10b981';

      viewer.entities.add({
        id: entityId,
        name: asset.name,
        position: Cesium.Cartesian3.fromDegrees(asset.longitude, asset.latitude, 0),
        point: {
          pixelSize: isSelected ? 14 : 9,
          color: Cesium.Color.fromCssColorString(colorHex),
          outlineColor: Cesium.Color.fromCssColorString(isSelected ? '#ffffff' : '#020617'),
          outlineWidth: isSelected ? 3.5 : 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `${asset.name} (${effectiveRisk})`,
          font: isSelected ? 'bold 12px sans-serif' : '11px sans-serif',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.82)'),
          backgroundPadding: new Cesium.Cartesian2(6, 3),
          fillColor: Cesium.Color.fromCssColorString(isSelected ? '#38bdf8' : '#e2e8f0'),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -14),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, isSelected ? 6000000 : 3200000),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: { assetData: { ...asset, climate_exposure: effectiveRisk } },
      });

      // Polyline ring for critical assets (>=75) — zero ellipses
      if (effectiveRisk >= 75) {
        viewer.entities.add({
          id: ringId,
          polyline: {
            positions: buildCircleRingPositions(Cesium, asset.longitude, asset.latitude, 24, 24),
            width: 2.0,
            material: new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString('#ef4444'),
              dashLength: 10,
            }),
            clampToGround: true,
          },
        });
      }
    });

    requestAnimationFrame(() => declutterAssetLabels());
    viewer.scene.requestRender();
  }, [assets, selectedAsset?.asset_id, simulationOverlay, viewerReady, declutterAssetLabels]);

  // Camera flight keyed on selectedAsset.asset_id
  const selectedId = selectedAsset?.asset_id ?? null;
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !selectedId || !viewerReady) return;
    const target = (assets.length > 0 ? assets : SADC_ASSETS).find(
      (a) => a.asset_id === selectedId
    );
    if (!target) return;

    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        target.longitude,
        target.latitude - 0.95,
        140000
      ),
      duration: 1.6,
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-38),
        roll: 0,
      },
    });
    viewer.scene.requestRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, viewerReady]);

  // Live Sentinel-5P illustrative satellite point (NO ellipse!)
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    const satId = 'live-sentinel-5p';
    if (showSatellite) {
      const existingSat = viewer.entities.getById(satId);
      if (existingSat) {
        existingSat.position = Cesium.Cartesian3.fromDegrees(satPos.lon, satPos.lat, 420000);
      } else {
        viewer.entities.add({
          id: satId,
          name: 'Sentinel-5P (ILLUSTRATIVE Orbit)',
          position: Cesium.Cartesian3.fromDegrees(satPos.lon, satPos.lat, 420000),
          point: {
            pixelSize: 10,
            color: Cesium.Color.fromCssColorString('#9333ea'),
            outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: 'SENTINEL-5P (ILLUSTRATIVE)',
            font: 'bold 9px monospace',
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            outlineColor: Cesium.Color.fromCssColorString('#090d16'),
            outlineWidth: 3,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.85)'),
            backgroundPadding: new Cesium.Cartesian2(5, 2),
            fillColor: Cesium.Color.fromCssColorString('#c084fc'),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -14),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }
    } else {
      const s = viewer.entities.getById(satId);
      if (s) viewer.entities.remove(s);
    }
    viewer.scene.requestRender();
  }, [showSatellite, satPos, viewerReady]);

  const weatherActive = showWeatherNodes;

  // Render Borders, Hydro, OSM, Illustrative Overlays, Weather & Security Nodes (ZERO ELLIPSES)
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    const dynamicIds = [
      'boundary-bw',
      'boundary-na',
      'boundary-za',
      'boundary-zm',
      'boundary-zw',
      'boundary-mz',
      'eo-grid-fire-1',
      'gee-bbox',
      'sensor-gaborone',
      'sensor-maun',
      'sensor-kasane',
      'aoi-boundary-outline',
      'hydro-dam-historical-outline',
      ...[0, 1, 2, 3, 4].map((idx) => `aoi-boundary-outline-${idx}`),
      ...NOTWANE_UPSTREAM_SUBBASINS.map((sb) => `hydro-basin-${sb.hybasId}`),
      ...NOTWANE_RIVER_REACHES.map((r) => `hydro-river-${r.hyrivId}`),
      ...securityEvents.flatMap((s) => [s.id, `${s.id}-crowd`]),
      'story-highlight',
    ];
    dynamicIds.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    const existingOsmIds = viewer.entities.values
      .map((entity: { id: string }) => entity.id)
      .filter((id: string) => typeof id === 'string' && id.startsWith('osm-'));
    existingOsmIds.forEach((id: string) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });

    if (showRealS2 && selectedAoi?.geometry) {
      const polygons =
        selectedAoi.geometry.type === 'Polygon'
          ? [selectedAoi.geometry.coordinates]
          : selectedAoi.geometry.coordinates;
      polygons.forEach((rings, polyIdx) => {
        const outerRing = rings[0] || [];
        if (outerRing.length >= 3) {
          const closedRing =
            outerRing[0][0] === outerRing[outerRing.length - 1][0] &&
            outerRing[0][1] === outerRing[outerRing.length - 1][1]
              ? outerRing
              : [...outerRing, outerRing[0]];
          viewer.entities.add({
            id: `aoi-boundary-outline-${polyIdx}`,
            name: `${selectedAoi.name} Verified Boundary`,
            polyline: {
              positions: Cesium.Cartesian3.fromDegreesArray(
                closedRing.flatMap(([lon, lat]) => [lon, lat])
              ),
              width: 2.5,
              material: Cesium.Color.fromCssColorString('#22d3ee'),
              clampToGround: true,
            },
          });
        }
      });
    }

    if (showHistoricalWaterExtent) {
      const damOuter =
        DE_AFRICA_GABORONE_DAM_WATERBODY.geometry.type === 'Polygon'
          ? DE_AFRICA_GABORONE_DAM_WATERBODY.geometry.coordinates[0]
          : DE_AFRICA_GABORONE_DAM_WATERBODY.geometry.coordinates[0]?.[0] || [];
      if (damOuter.length >= 3) {
        viewer.entities.add({
          id: 'hydro-dam-historical-outline',
          name: 'Gaborone Dam — Historical water extent (DE Africa)',
          polygon: {
            hierarchy: Cesium.Cartesian3.fromDegreesArray(
              damOuter.flatMap(([lon, lat]) => [lon, lat])
            ),
            material: Cesium.Color.fromCssColorString('rgba(34, 211, 238, 0.14)'),
            outline: true,
            outlineColor: Cesium.Color.fromCssColorString('#22d3ee'),
            outlineWidth: 2,
            height: 0,
            clampToGround: true,
          },
          polyline: {
            positions: Cesium.Cartesian3.fromDegreesArray(
              damOuter.flatMap(([lon, lat]) => [lon, lat])
            ),
            width: 2.2,
            material: Cesium.Color.fromCssColorString('#22d3ee'),
            clampToGround: true,
          },
        });
      }
    }

    if (showNotwaneRiverAndCatchment) {
      NOTWANE_UPSTREAM_SUBBASINS.forEach((sb) => {
        const ring =
          sb.geometry.type === 'Polygon'
            ? sb.geometry.coordinates[0]
            : sb.geometry.coordinates[0]?.[0] || [];
        if (ring.length >= 3) {
          viewer.entities.add({
            id: `hydro-basin-${sb.hybasId}`,
            name: `HydroBASINS L7 ${sb.hybasId}`,
            polyline: {
              positions: Cesium.Cartesian3.fromDegreesArray(ring.flatMap(([lon, lat]) => [lon, lat])),
              width: 1.8,
              material: new Cesium.PolylineDashMaterialProperty({
                color: Cesium.Color.fromCssColorString('rgba(125, 211, 252, 0.78)'),
                dashLength: 12,
              }),
              clampToGround: true,
            },
          });
        }
      });

      NOTWANE_RIVER_REACHES.forEach((reach) => {
        if (reach.coordinates.length >= 2) {
          viewer.entities.add({
            id: `hydro-river-${reach.hyrivId}`,
            name: `Notwane Reach HYRIV_ID ${reach.hyrivId}`,
            polyline: {
              positions: Cesium.Cartesian3.fromDegreesArray(
                reach.coordinates.flatMap(([lon, lat]) => [lon, lat])
              ),
              width: Math.max(1.8, reach.ordStra * 0.65),
              material: Cesium.Color.fromCssColorString('#38bdf8'),
              clampToGround: true,
            },
          });
        }
      });
    }

    if (showOsmContext && osmData?.status === 'ok') {
      osmData.roads.forEach((road) => {
        if (road.coordinates.length < 2) return;
        viewer.entities.add({
          id: `osm-road-${road.id}`,
          name: road.name ? `OSM Road: ${road.name} (${road.highway})` : `OSM Road (${road.highway})`,
          polyline: {
            positions: Cesium.Cartesian3.fromDegreesArray(
              road.coordinates.flatMap(([lon, lat]) => [lon, lat])
            ),
            width: ['motorway', 'trunk', 'primary'].includes(road.highway) ? 2.4 : 1.4,
            material: Cesium.Color.fromCssColorString('rgba(245, 158, 11, 0.85)'),
            clampToGround: true,
          },
        });
      });

      osmData.buildings.forEach((bldg) => {
        viewer.entities.add({
          id: `osm-bldg-${bldg.id}`,
          name: bldg.name
            ? `OSM Building Center: ${bldg.name}`
            : `OSM Building Center (${bldg.category})`,
          position: Cesium.Cartesian3.fromDegrees(bldg.lon, bldg.lat, 0),
          point: {
            pixelSize: 4,
            color: Cesium.Color.fromCssColorString('rgba(226, 232, 240, 0.8)'),
            outlineColor: Cesium.Color.fromCssColorString('#0f172a'),
            outlineWidth: 1,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      });

      osmData.facilities.forEach((fac) => {
        viewer.entities.add({
          id: `osm-fac-${fac.id}`,
          name: fac.name
            ? `OSM Facility: ${fac.name} (${fac.category})`
            : `OSM Facility (${fac.category})`,
          position: Cesium.Cartesian3.fromDegrees(fac.lon, fac.lat, 0),
          point: {
            pixelSize: 7.5,
            color: Cesium.Color.fromCssColorString('#34d399'),
            outlineColor: Cesium.Color.fromCssColorString('#020617'),
            outlineWidth: 1.5,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          ...(fac.name
            ? {
                label: {
                  text: fac.name,
                  font: '9px monospace',
                  style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                  outlineColor: Cesium.Color.fromCssColorString('#020617'),
                  outlineWidth: 3,
                  fillColor: Cesium.Color.fromCssColorString('#a7f3d0'),
                  verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                  pixelOffset: new Cesium.Cartesian2(0, -10),
                  distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 32000),
                  disableDepthTestDistance: Number.POSITIVE_INFINITY,
                },
              }
            : {}),
        });
      });
    }

    // Country Boundaries
    [
      { id: 'boundary-bw', name: 'Botswana', pts: COUNTRY_BOUNDARIES.botswana, color: 'rgba(59, 130, 246, 0.75)' },
      { id: 'boundary-na', name: 'Namibia', pts: COUNTRY_BOUNDARIES.namibia, color: 'rgba(148, 163, 184, 0.35)' },
      { id: 'boundary-za', name: 'South Africa', pts: COUNTRY_BOUNDARIES.southAfrica, color: 'rgba(148, 163, 184, 0.35)' },
      { id: 'boundary-zm', name: 'Zambia', pts: COUNTRY_BOUNDARIES.zambia, color: 'rgba(16, 185, 129, 0.35)' },
      { id: 'boundary-zw', name: 'Zimbabwe', pts: COUNTRY_BOUNDARIES.zimbabwe, color: 'rgba(245, 158, 11, 0.35)' },
      { id: 'boundary-mz', name: 'Mozambique', pts: COUNTRY_BOUNDARIES.mozambique, color: 'rgba(239, 68, 68, 0.35)' },
    ].forEach((b) => {
      viewer.entities.add({
        id: b.id,
        name: `${b.name} Boundary`,
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArray(b.pts.flatMap((p) => [p.lon, p.lat])),
          width: 1.8,
          material: new Cesium.PolylineDashMaterialProperty({
            color: Cesium.Color.fromCssColorString(b.color),
            dashLength: 10,
          }),
          clampToGround: true,
        },
      });
    });

    if (activeLayers.includes('eo-fire')) {
      viewer.entities.add({
        id: 'eo-grid-fire-1',
        position: Cesium.Cartesian3.fromDegrees(24.8, -18.2),
        point: {
          pixelSize: 12,
          color: Cesium.Color.fromCssColorString('#f97316'),
          outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: 'CHOBE FIRE MARKER (ILLUSTRATIVE)',
          font: 'bold 9px monospace',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.85)'),
          backgroundPadding: new Cesium.Cartesian2(5, 2),
          fillColor: Cesium.Color.fromCssColorString('#fb923c'),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -12),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }

    if (activeLayers.includes('gee-bbox')) {
      viewer.entities.add({
        id: 'gee-bbox',
        rectangle: {
          coordinates: Cesium.Rectangle.fromDegrees(25.85, -24.7, 25.95, -24.62),
          material: Cesium.Color.fromCssColorString(`rgba(16, 185, 129, ${overlayOpacity * 0.4})`),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('#10b981'),
          height: 0,
          clampToGround: true,
        },
        label: {
          text: 'GABORONE SANDBOX BOUNDARY (ILLUSTRATIVE)',
          font: '9px monospace',
          fillColor: Cesium.Color.fromCssColorString('#6ee7b7'),
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.82)'),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 220000),
        },
      });
    }

    if (weatherActive && weatherNodes) {
      [
        { id: 'sensor-gaborone', name: 'Gaborone Weather', lon: 25.91, lat: -24.65, data: weatherNodes.gaborone },
        { id: 'sensor-maun', name: 'Maun Hydro', lon: 23.42, lat: -19.98, data: weatherNodes.maun },
        { id: 'sensor-kasane', name: 'Kasane / Chobe', lon: 25.15, lat: -17.82, data: weatherNodes.kasane },
      ].forEach((node) => {
        viewer.entities.add({
          id: node.id,
          position: Cesium.Cartesian3.fromDegrees(node.lon, node.lat, 0),
          point: {
            pixelSize: 7,
            color: Cesium.Color.fromCssColorString('#14b8a6'),
            outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
            outlineWidth: 1.5,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `${node.name}: ${node.data.temperature_2m}°C | RH ${node.data.relative_humidity_2m}%${weatherStatus === 'fallback' ? ' [Fallback]' : ''}`,
            font: '9px monospace',
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            outlineColor: Cesium.Color.fromCssColorString('#090d16'),
            outlineWidth: 3,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.78)'),
            backgroundPadding: new Cesium.Cartesian2(4, 2),
            fillColor: Cesium.Color.fromCssColorString('#5eead4'),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, 14),
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 1100000),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      });
    }

    if (activeLayers.includes('perimeter-security')) {
      securityEvents.forEach((sec) => {
        const color = sec.resolved
          ? '#10b981'
          : sec.severity === 'critical'
          ? '#ef4444'
          : '#f59e0b';
        viewer.entities.add({
          id: sec.id,
          name: `${sec.id}: ${sec.name} (ILLUSTRATIVE)`,
          position: Cesium.Cartesian3.fromDegrees(sec.lon, sec.lat, 0),
          point: {
            pixelSize: 9,
            color: Cesium.Color.fromCssColorString(color),
            outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `GATE ${sec.id} (ILLUSTRATIVE)`,
            font: '9px monospace',
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            outlineColor: Cesium.Color.fromCssColorString('#020617'),
            outlineWidth: 3,
            fillColor: Cesium.Color.fromCssColorString(color),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -14),
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 450000),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          properties: { securityData: sec },
        });
      });
    }

    viewer.scene.requestRender();
  }, [
    activeLayers,
    overlayOpacity,
    weatherActive,
    weatherNodes,
    securityEvents,
    viewerReady,
    weatherStatus,
    showRealS2,
    selectedAoi?.id,
    showHistoricalWaterExtent,
    showNotwaneRiverAndCatchment,
    showOsmContext,
    osmData,
  ]);

  const flyToSecurity = (sec: SecurityEvent) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    setSelectedSecurity(sec);
    if (!viewer || !Cesium) return;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(sec.lon, sec.lat - 0.08, 22000),
      duration: 1.4,
    });
    viewer.scene.requestRender();
  };

  const resetCamera = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    onSelectAsset(null);
    if (!viewer || !Cesium) return;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
      duration: 1.5,
    });
    viewer.scene.requestRender();
  };

  const handleToggleWeatherUnified = () => setShowWeatherNodes((prev) => !prev);

  const handleToggleWofs = () => {
    const next = !showWofsObservedWater;
    setShowWofsObservedWater(next);
    if (next && !hydroStatus && !hydroLoading) {
      fetchHydroStatus(wofsAoiId);
    }
  };

  const handleToggleChirps = () => {
    const next = !showChirpsRainfall;
    setShowChirpsRainfall(next);
    if (next && !hydroStatus && !hydroLoading) {
      fetchHydroStatus(wofsAoiId);
    }
  };

  const handleSnapshotPng = () => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    try {
      viewer.scene.render();
      const dataUrl = viewer.canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `gcdtp-map-${activeDate}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      // Ignore canvas taint if any external tile forbids CORS export
    }
  };

  const triggerDemoPreset = async (preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  }) => {
    if (!onRunDemoPreset) return;
    setDemoPresetBusy(true);
    try {
      await onRunDemoPreset(preset);
    } finally {
      setDemoPresetBusy(false);
    }
  };

  // Phase 12 Demo Readout computations from stored DB rows
  const adm1Ranking = useMemo(() => {
    const recs = Array.from(
      polygonSeries
        .getRecordsForLayerDate('adm1', activeDate, undefined, activeSimRun, simDayIndex)
        .values()
    );
    return recs.sort((a, b) => b.drought - a.drought);
  }, [polygonSeries, activeDate, activeSimRun, simDayIndex]);

  const catchmentSummary = useMemo(() => {
    const recs = Array.from(
      polygonSeries
        .getRecordsForLayerDate('catchments', activeDate, undefined, activeSimRun, simDayIndex)
        .values()
    );
    if (recs.length === 0) return null;
    const peak = [...recs].sort((a, b) => (b.inflowM3s ?? 0) - (a.inflowM3s ?? 0))[0];
    const avgStore = Number(
      (recs.reduce((acc, r) => acc + (r.waterStoreMm ?? 0), 0) / recs.length).toFixed(1)
    );
    return { count: recs.length, peak, avgStore };
  }, [polygonSeries, activeDate, activeSimRun, simDayIndex]);

  const heatAdvisory = useMemo(() => {
    const recs = Array.from(
      polygonSeries
        .getRecordsForLayerDate('h3-res4', activeDate, undefined, activeSimRun, simDayIndex)
        .values()
    );
    const hotHexCount = recs.filter((r) => (r.anomalyC ?? 0) > 5.0).length;
    const peakAnom = recs.reduce((mx, r) => Math.max(mx, r.anomalyC ?? -99), -99);
    const engScore =
      simulationOverlay?.scoresByAsset?.['ENG-001'] ??
      assets.find((a) => a.asset_id === 'ENG-001')?.climate_exposure ??
      45;
    const estTmax = peakAnom > -50 ? Number((32.5 + Math.max(0, peakAnom)).toFixed(1)) : 35.0;
    const deratePct =
      estTmax > 35 ? Number(Math.min(18, (estTmax - 35) * 1.45).toFixed(1)) : 0;
    return { hotHexCount, peakAnom: peakAnom > -50 ? peakAnom : 0, estTmax, deratePct, engScore };
  }, [polygonSeries, activeDate, activeSimRun, simDayIndex, simulationOverlay, assets]);

  // Unified array of layers ACTUALLY rendered on the globe (1:1 synced with Legend & Platform Audit)
  const renderedLayers: RenderedLayerItem[] = [];
  if (showH3) {
    renderedLayers.push({
      id: h3Metric === 'heat' ? 'h3-heat-anomaly' : 'h3-drought',
      kind: 'polygon-risk',
      name: h3Metric === 'heat' ? 'ERA5 Heat Anomaly' : 'H3 Drought Grid',
      category: 'DB Polygons',
      statusLabel: `Res-${activeH3Resolution} · ${activeSimRun ? `Sim D${simDayIndex + 1}` : activeDate}`,
      metricMode: h3Metric,
      sourceNote: polygonSeries.h3Res4?.source || 'SQLite polygon_risk',
    });
  }
  if (showCatchments) {
    renderedLayers.push({
      id: 'catchments-flood',
      kind: 'polygon-risk',
      name: 'Catchments Flood Risk',
      category: 'HydroBASINS L7',
      statusLabel: activeSimRun ? `Sim D${simDayIndex + 1}` : activeDate,
      metricMode: 'flood',
      sourceNote: polygonSeries.catchments?.source || 'HydroBASINS L7 + GloFAS',
    });
  }
  if (showAdm1) {
    renderedLayers.push({
      id: 'adm1-choropleth',
      kind: 'polygon-risk',
      name: 'ADM1 Districts',
      category: 'Boundaries',
      statusLabel: `10 districts · ${activeDate}`,
      metricMode: adm1Metric,
      sourceNote: polygonSeries.adm1?.source || 'geoBoundaries + Open-Meteo',
    });
  }
  if (showRivers) {
    renderedLayers.push({
      id: 'rivers-hydrorivers',
      kind: 'hydro-rivers',
      name: 'HydroRIVERS',
      category: 'Hydrology',
      statusLabel: '3,000 reaches',
    });
  }
  if (showFootprints) {
    renderedLayers.push({
      id: 'asset-footprints',
      kind: 'asset-footprints',
      name: 'Asset Footprints',
      category: 'OSM Polygons',
      statusLabel: '5 footprints',
    });
  }
  if (showRealS2 && s2Scene && selectedAoi?.geometry) {
    renderedLayers.push({
      id: 'sentinel-2-l2a',
      kind: 's2',
      name: 'Sentinel-2 L2A',
      category: 'Earth observation',
      statusLabel: s2Mode === 'ndvi' ? 'NDVI' : 'True Color',
    });
  }
  if (
    showWofsObservedWater &&
    hydroStatus?.wofs.wmsGetMapTemplate &&
    hydroStatus?.wofs.renderableWmsScene
  ) {
    renderedLayers.push({
      id: 'wofs-observed-water',
      kind: 'wofs',
      name: 'Observed surface water',
      category: 'Hydrology',
      statusLabel: hydroStatus.wofs.renderableWmsScene.date,
    });
  }
  if (
    showChirpsRainfall &&
    hydroStatus?.chirpsRamp &&
    hydroStatus.chirpsRamp.status !== 'unavailable' &&
    (hydroStatus.chirpsRamp.cells?.length ?? 0) > 0
  ) {
    renderedLayers.push({
      id: 'chirps-rainfall',
      kind: 'chirps',
      name: 'CHIRPS rainfall',
      category: 'Rainfall',
      statusLabel: hydroStatus.chirpsRamp.observationDate || 'Catchment',
    });
  }
  if (showOsmContext && osmData?.status === 'ok') {
    renderedLayers.push({
      id: 'osm-context',
      kind: 'osm',
      name: 'Local OSM context',
      category: 'Infrastructure',
      statusLabel: osmData.cached ? 'Cached' : 'Loaded',
    });
  }
  if (showHistoricalWaterExtent) {
    renderedLayers.push({
      id: 'historical-water-extent',
      kind: 'water-extent',
      name: 'Dam historical extent',
      category: 'Hydrology',
      statusLabel: 'Historical',
    });
  }
  if (showNotwaneRiverAndCatchment) {
    renderedLayers.push({
      id: 'notwane-river-catchment',
      kind: 'river-catchment',
      name: 'Notwane catchment',
      category: 'Hydrology',
      statusLabel: 'Static',
    });
  }
  if (weatherActive && weatherNodes) {
    renderedLayers.push({
      id: 'open-meteo-weather',
      kind: 'weather',
      name: 'Weather nodes',
      category: 'Weather',
      statusLabel: weatherStatus === 'live' ? 'Live' : 'Fallback',
    });
  }
  if (showSatellite) {
    renderedLayers.push({
      id: 'sentinel-5p-sim',
      kind: 'satellite',
      name: 'Sentinel-5P (ILLUSTRATIVE)',
      category: 'Illustrative',
      statusLabel: 'ILLUSTRATIVE',
    });
  }
  if (activeLayers.includes('perimeter-security')) {
    renderedLayers.push({
      id: 'perimeter-security',
      kind: 'overlay',
      name: 'Perimeter gates (ILLUSTRATIVE)',
      category: 'Illustrative',
      statusLabel: 'ILLUSTRATIVE',
    });
  }
  RENDERABLE_OVERLAY_LAYERS.forEach((overlay) => {
    if (activeLayers.includes(overlay.id)) {
      renderedLayers.push({
        id: overlay.id,
        kind: 'overlay',
        name: overlay.name,
        category: 'Illustrative',
        statusLabel: 'ILLUSTRATIVE',
      });
    }
  });

  useEffect(() => {
    onRenderedLayersChange?.(renderedLayers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderedLayers.map((l) => `${l.id}:${l.statusLabel}`).join('|')]);

  const activeDatesList = polygonSeries.availableDates;
  const activeDateIdx = Math.max(0, activeDatesList.indexOf(activeDate));

  return (
    <div id="gis-map-canvas" className="relative flex flex-col w-full h-full bg-slate-950 overflow-hidden">
      {/* Clean Map Control Strip */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/80 bg-[#020a14]/95 z-20 text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            id="layers-drawer-btn"
            type="button"
            onClick={() => onToggleLeftDrawer('layers')}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
              activeLeftDrawer === 'layers'
                ? 'bg-[#1B7F79] text-white border-[#1B7F79]'
                : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-slate-700'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>Layers</span>
            <span className="font-mono text-xs opacity-90 tabular-nums">
              {renderedLayers.length} active
            </span>
          </button>

          <button
            id="telemetry-drawer-btn"
            type="button"
            onClick={onToggleRightDrawer}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
              rightDrawerOpen
                ? 'bg-[#1B7F79] text-white border-[#1B7F79]'
                : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-slate-700'
            }`}
          >
            <Activity className="w-4 h-4" />
            <span>Telemetry</span>
          </button>

          <button
            id="advisor-drawer-btn"
            type="button"
            onClick={() => onToggleLeftDrawer('advisor')}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
              activeLeftDrawer === 'advisor'
                ? 'bg-[#1B7F79] text-white border-[#1B7F79]'
                : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-slate-700'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span>AI Advisor</span>
          </button>

          {/* Phase 12 Live Demo Switcher */}
          <div className="hidden xl:flex items-center gap-1 pl-2 ml-1 border-l border-slate-800">
            <button
              id="demo-drought-btn"
              type="button"
              onClick={() => onChangeDemoMode(demoMode === 'drought-hex' ? 'none' : 'drought-hex')}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                demoMode === 'drought-hex'
                  ? 'bg-amber-600/25 border-amber-400 text-amber-200'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              <Flame className="w-3.5 h-3.5 text-amber-400" />
              <span>Drought hex map</span>
            </button>

            <button
              id="demo-flood-btn"
              type="button"
              onClick={() =>
                onChangeDemoMode(demoMode === 'catchment-flood' ? 'none' : 'catchment-flood')
              }
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                demoMode === 'catchment-flood'
                  ? 'bg-sky-600/25 border-sky-400 text-sky-200'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              <Droplets className="w-3.5 h-3.5 text-sky-400" />
              <span>Catchment flood</span>
            </button>

            <button
              id="demo-heat-btn"
              type="button"
              onClick={() => onChangeDemoMode(demoMode === 'heat-anomaly' ? 'none' : 'heat-anomaly')}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                demoMode === 'heat-anomaly'
                  ? 'bg-rose-600/25 border-rose-400 text-rose-200'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              <ThermometerSun className="w-3.5 h-3.5 text-rose-400" />
              <span>Heat anomaly</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {simulationOverlay && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-950/70 border border-amber-500/40 text-amber-200 text-xs">
              <span>
                Sim day <span className="font-mono tabular-nums">{simulationOverlay.dayNumber}</span>
              </span>
              {onClearSimulationOverlay && (
                <button
                  type="button"
                  onClick={onClearSimulationOverlay}
                  className="text-amber-100 hover:text-white underline cursor-pointer ml-1"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onToggleSplitCompare}
            className={`px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer ${
              splitCompare
                ? 'bg-[#1B7F79] text-white border-[#1B7F79]'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
            }`}
            title="Toggle split/swipe baseline vs scenario comparison"
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Split</span>
          </button>

          <button
            type="button"
            onClick={onToggleStoryTour}
            className={`px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer ${
              storyTourActive
                ? 'bg-[#D9A441] text-slate-950 border-[#D9A441]'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
            }`}
            title="Start guided camera tour"
          >
            <Route className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Tour</span>
          </button>

          <button
            type="button"
            onClick={handleSnapshotPng}
            className="px-2 py-1.5 rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:text-white flex items-center gap-1 text-xs cursor-pointer"
            title="Save PNG snapshot of 3D globe"
          >
            <Camera className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">PNG</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="px-2 py-1.5 rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:text-white flex items-center gap-1 text-xs cursor-pointer"
            title="Print briefing PDF"
          >
            <Printer className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">PDF</span>
          </button>

          <button
            type="button"
            onClick={onOpenSourcesModal}
            className="px-2 py-1.5 rounded-lg border border-slate-800 bg-slate-900 text-teal-300 hover:text-white flex items-center gap-1 text-xs cursor-pointer"
            title="Open Data Sources & Licences"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Sources</span>
          </button>

          <button
            type="button"
            onClick={resetCamera}
            className="px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-900 text-slate-200 hover:text-white flex items-center gap-1 text-xs font-medium cursor-pointer whitespace-nowrap"
            title="Reset camera view"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Responsive Demo Switcher row for smaller viewports (< xl) */}
      <div className="xl:hidden shrink-0 flex items-center gap-1.5 px-3 py-1.5 border-b border-slate-800/80 bg-slate-950/95 overflow-x-auto text-xs">
        <button
          type="button"
          onClick={() => onChangeDemoMode(demoMode === 'drought-hex' ? 'none' : 'drought-hex')}
          className={`px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${
            demoMode === 'drought-hex'
              ? 'bg-amber-600/25 border-amber-400 text-amber-200'
              : 'bg-slate-900 border-slate-800 text-slate-300'
          }`}
        >
          <Flame className="w-3.5 h-3.5 text-amber-400" />
          <span>Drought hex map</span>
        </button>
        <button
          type="button"
          onClick={() =>
            onChangeDemoMode(demoMode === 'catchment-flood' ? 'none' : 'catchment-flood')
          }
          className={`px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${
            demoMode === 'catchment-flood'
              ? 'bg-sky-600/25 border-sky-400 text-sky-200'
              : 'bg-slate-900 border-slate-800 text-slate-300'
          }`}
        >
          <Droplets className="w-3.5 h-3.5 text-sky-400" />
          <span>Catchment flood</span>
        </button>
        <button
          type="button"
          onClick={() => onChangeDemoMode(demoMode === 'heat-anomaly' ? 'none' : 'heat-anomaly')}
          className={`px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${
            demoMode === 'heat-anomaly'
              ? 'bg-rose-600/25 border-rose-400 text-rose-200'
              : 'bg-slate-900 border-slate-800 text-slate-300'
          }`}
        >
          <ThermometerSun className="w-3.5 h-3.5 text-rose-400" />
          <span>Heat anomaly</span>
        </button>
      </div>

      {/* Main 3D Cesium Viewport */}
      <div className="relative flex-1 min-h-0">
        <div ref={containerRef} className="w-full h-full" />

        {/* Split/Swipe Compare Overlay (Baseline vs Scenario/Anomaly) */}
        {splitCompare && (
          <div className="absolute inset-0 pointer-events-none z-10">
            <div
              className="absolute inset-y-0 right-0 bg-amber-950/15 backdrop-contrast-110 border-l-2 border-[#D9A441]"
              style={{ width: `${100 - splitPct}%` }}
            >
              <div className="absolute top-3 right-3 bg-slate-950/90 border border-[#D9A441]/50 rounded-lg px-3 py-1.5 text-xs text-amber-200 shadow-lg">
                <div className="font-semibold">
                  {activeSimRun ? `Scenario: ${activeSimRun.name}` : `Target Date: ${activeDate}`}
                </div>
                <div className="text-[11px] font-mono text-slate-300">
                  {activeSimRun
                    ? `Peak ${activeSimRun.summary.peakCompositeRisk}/100 (${activeSimRun.summary.peakAssetId})`
                    : `H3 res-${activeH3Resolution} · ${h3Metric.toUpperCase()}`}
                </div>
              </div>
            </div>
            <div
              className="absolute top-3 left-3 bg-slate-950/90 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 shadow-lg"
            >
              <div className="font-semibold">Baseline Reference</div>
              <div className="text-[11px] font-mono text-slate-400">Stored DB ({todayStr})</div>
            </div>
            <div
              className="pointer-events-auto absolute bottom-16 left-1/2 -translate-x-1/2 bg-slate-950/90 border border-slate-700 rounded-full px-3 py-1 flex items-center gap-2 text-xs text-slate-200 shadow-xl"
            >
              <span>Swipe</span>
              <input
                type="range"
                min={15}
                max={85}
                value={splitPct}
                onChange={(e) => setSplitPct(Number(e.target.value))}
                className="w-32 accent-[#D9A441] cursor-pointer"
              />
              <span className="font-mono text-[11px]">{splitPct}%</span>
            </div>
          </div>
        )}

        {/* Phase 12 Interactive Demo Overlay Controls & Readouts (top-left when left drawer closed) */}
        {demoMode !== 'none' && !activeLeftDrawer && (
          <div className="absolute top-3 left-3 z-20 w-80 max-w-[calc(100vw-24px)] bg-slate-950/94 backdrop-blur-md border border-slate-800 rounded-xl p-3 shadow-2xl text-xs space-y-2.5">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <span className="font-semibold text-white">
                {demoMode === 'drought-hex'
                  ? 'Demo 1: Drought Hex Map'
                  : demoMode === 'catchment-flood'
                  ? 'Demo 2: Catchment Flood'
                  : 'Demo 3: ERA5 Heat Anomaly'}
              </span>
              <button
                type="button"
                onClick={() => onChangeDemoMode('none')}
                className="text-slate-300 hover:text-white cursor-pointer"
                aria-label="Exit demo mode"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {demoMode === 'drought-hex' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={demoPresetBusy}
                    onClick={() =>
                      void triggerDemoPreset({
                        name: 'No rain 30 days',
                        rainMmPerDay: 0,
                        tempDeltaC: 2,
                        durationDays: 30,
                        horizonDays: 30,
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-amber-600/25 border border-amber-400/50 text-amber-200 hover:bg-amber-600/35 font-medium cursor-pointer disabled:opacity-50"
                  >
                    {demoPresetBusy ? 'Running...' : 'No rain 30 days'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdm1RankingOpen((v) => !v)}
                    className="text-teal-300 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <span>ADM1 ranking</span>
                    {adm1RankingOpen ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {adm1RankingOpen && adm1Ranking.length > 0 && (
                  <div className="max-h-40 overflow-y-auto space-y-1 bg-slate-900/70 border border-slate-800 rounded-lg p-2">
                    {adm1Ranking.slice(0, 6).map((d, idx) => (
                      <div key={d.polygonId} className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-200 truncate">
                          {idx + 1}. {d.polygonId.replace('BWA-ADM1-', '')}
                        </span>
                        <span className="font-mono text-amber-300 tabular-nums shrink-0">
                          {d.drought}/100
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {demoMode === 'catchment-flood' && (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={demoPresetBusy}
                  onClick={() =>
                    void triggerDemoPreset({
                      name: 'Storm 55 mm × 3d',
                      rainMmPerDay: 55,
                      tempDeltaC: 0,
                      durationDays: 3,
                      horizonDays: 14,
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-sky-600/25 border border-sky-400/50 text-sky-200 hover:bg-sky-600/35 font-medium cursor-pointer disabled:opacity-50"
                >
                  {demoPresetBusy ? 'Running...' : 'Storm 55 mm × 3d'}
                </button>
                {catchmentSummary && (
                  <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-2 space-y-1 text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-slate-300">Peak basin inflow</span>
                      <span className="font-mono text-sky-300 tabular-nums">
                        {catchmentSummary.peak?.inflowM3s ?? 0} m³/s
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-300">Mean basin water store</span>
                      <span className="font-mono text-teal-300 tabular-nums">
                        {catchmentSummary.avgStore} mm
                      </span>
                    </div>
                  </div>
                )}
                <div className="p-2 rounded-lg bg-amber-950/40 border border-amber-500/35 text-[11px] text-amber-200 leading-snug">
                  <strong>Okavango Delta disclaimer:</strong> Seasonal Zambezi/Cubango flood pulse is tracked as hydro-pulse baseline — <strong>not a flash-flood alert</strong>.
                </div>
              </div>
            )}

            {demoMode === 'heat-anomaly' && (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={demoPresetBusy}
                  onClick={() =>
                    void triggerDemoPreset({
                      name: 'Heatwave +7 °C × 7d',
                      rainMmPerDay: 0,
                      tempDeltaC: 7,
                      durationDays: 7,
                      horizonDays: 14,
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-rose-600/25 border border-rose-400/50 text-rose-200 hover:bg-rose-600/35 font-medium cursor-pointer disabled:opacity-50"
                >
                  {demoPresetBusy ? 'Running...' : 'Heatwave +7 °C × 7d'}
                </button>
                <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-300">Extruded hexes (&gt; +5 °C)</span>
                    <span className="font-mono text-rose-300 tabular-nums">{heatAdvisory.hotHexCount}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-300">Morupule B (ENG-001) derating</span>
                    <span className="font-mono text-amber-300 tabular-nums">
                      -{heatAdvisory.deratePct}% @ {heatAdvisory.estTmax}°C
                    </span>
                  </div>
                  <p className="text-slate-300 leading-snug pt-1 border-t border-slate-800">
                    Outdoor worker advisory: {heatAdvisory.estTmax >= 36 ? 'Mandatory shade/hydration breaks (high wet-bulb heat stress).' : 'Monitor dry-cooling tower delta-T above 35 °C.'}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Phase 12.1 / Polygon Date Scrubber Bar (bottom-center when polygon layers active) */}
        {(showH3 || showCatchments || showAdm1) && activeDatesList.length > 0 && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 bg-slate-950/92 backdrop-blur-md border border-slate-800 rounded-xl px-3 py-2 flex items-center gap-2.5 shadow-2xl text-xs max-w-[calc(100vw-24px)]">
            <button
              type="button"
              onClick={() => setScrubPlaying((p) => !p)}
              className="p-1.5 rounded-lg bg-[#1B7F79] text-white cursor-pointer shrink-0"
              aria-label={scrubPlaying ? 'Pause timeline scrub' : 'Play timeline scrub'}
            >
              {scrubPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <div className="flex flex-col min-w-[160px] sm:min-w-[230px]">
              <div className="flex items-center justify-between text-[11px] text-slate-300 mb-0.5">
                <span>
                  {activeSimRun ? `Sim Day ${simDayIndex + 1}` : activeDate}
                </span>
                <span className="font-mono text-teal-300">
                  {activeSimRun
                    ? `${activeSimRun.params.horizonDays}d sim`
                    : `${activeDateIdx + 1}/${activeDatesList.length}d`}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={
                  activeSimRun
                    ? Math.max(1, (activeSimRun.params.horizonDays || 14) - 1)
                    : Math.max(0, activeDatesList.length - 1)
                }
                value={activeSimRun ? simDayIndex : activeDateIdx}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (activeSimRun && onChangeSimDayIndex) {
                    onChangeSimDayIndex(val);
                  } else {
                    onChangeSelectedDate(activeDatesList[val] ?? activeDate);
                  }
                }}
                aria-label="Polygon risk date scrubber"
                className="w-full accent-[#1B7F79] cursor-pointer h-1.5"
              />
            </div>
          </div>
        )}

        {/* Clicked Polygon Inspection Card */}
        {inspectedPolygon && (
          <div
            id="polygon-inspect-card"
            className="absolute bottom-16 left-3 z-20 w-72 max-w-[calc(100vw-24px)] bg-slate-950/95 border border-teal-500/40 rounded-xl p-3.5 shadow-2xl backdrop-blur-md text-xs space-y-2"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="min-w-0">
                <div className="font-mono text-[11px] text-teal-300 truncate">
                  {inspectedPolygon.polygonId} · {inspectedPolygon.layer}
                </div>
                <h4 className="font-display font-semibold text-white text-sm truncate">
                  {inspectedPolygon.title}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setInspectedPolygon(null)}
                className="text-slate-300 hover:text-white cursor-pointer"
                aria-label="Close polygon inspection"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inspectedPolygon.record ? (
              <div className="space-y-1.5 font-mono tabular-nums text-[11px]">
                <div className="grid grid-cols-4 gap-1 text-center bg-slate-900/70 rounded-lg p-1.5">
                  <div>
                    <span className="font-sans text-slate-400 block">Comp</span>
                    <span className="text-white font-semibold">{inspectedPolygon.record.composite}</span>
                  </div>
                  <div>
                    <span className="font-sans text-slate-400 block">Flood</span>
                    <span className="text-sky-300 font-semibold">{inspectedPolygon.record.flood}</span>
                  </div>
                  <div>
                    <span className="font-sans text-slate-400 block">Drought</span>
                    <span className="text-amber-300 font-semibold">{inspectedPolygon.record.drought}</span>
                  </div>
                  <div>
                    <span className="font-sans text-slate-400 block">Heat</span>
                    <span className="text-rose-300 font-semibold">{inspectedPolygon.record.heat}</span>
                  </div>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Rain / Tmax</span>
                  <span>
                    {inspectedPolygon.record.precipMm ?? '—'} mm · {inspectedPolygon.record.tempMaxC ?? '—'} °C
                  </span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>ERA5 Δ / Inflow</span>
                  <span>
                    {inspectedPolygon.record.anomalyC !== null ? `${inspectedPolygon.record.anomalyC >= 0 ? '+' : ''}${inspectedPolygon.record.anomalyC}°C` : '—'} · {inspectedPolygon.record.inflowM3s ?? '—'} m³/s
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 font-sans pt-1 border-t border-slate-800">
                  Source: {inspectedPolygon.record.source} · {inspectedPolygon.record.fetchedAt.slice(0, 16).replace('T', ' ')}
                </div>
              </div>
            ) : (
              <p className="text-slate-300">No stored DB observation row for this footprint.</p>
            )}

            {inspectedPolygon.isOkavango && (
              <div className="p-2 rounded bg-amber-950/40 border border-amber-500/35 text-[11px] text-amber-200 leading-snug">
                Okavango seasonal flood pulse — tracked separately from convective flash-flood alerts.
              </div>
            )}
          </div>
        )}

        {/* Slide-Out Left Drawer (Layers or Consolidated AI Advisor) */}
        <AnimatePresence>
          {activeLeftDrawer && (
            <motion.div
              key={activeLeftDrawer}
              initial={{ x: -24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 z-50 md:inset-auto md:absolute md:top-3 md:bottom-3 md:left-3 md:w-[376px] md:max-w-[calc(100%-24px)] md:z-30"
            >
              {activeLeftDrawer === 'layers' ? (
                <LayerManagerDrawer
                  onClose={onCloseLeftDrawer}
                  basemapMode={basemapMode}
                  onChangeBasemapMode={setBasemapMode}
                  onResetCamera={resetCamera}
                  onZoomDam={flyToGaboroneDam}
                  onZoomCatchment={flyToNotwaneCatchment}
                  showRealS2={showRealS2}
                  onToggleRealS2={toggleRealS2}
                  verifiedAois={verifiedAois}
                  selectedAoi={selectedAoi}
                  onSelectAoi={selectAoi}
                  unconfiguredAois={unconfiguredAois}
                  s2Mode={s2Mode}
                  onChangeS2Mode={setS2Mode}
                  s2Status={s2Status}
                  s2StatusMessage={s2StatusMessage}
                  s2Scene={s2Scene}
                  s2TileWarning={s2TileWarning}
                  onRefreshStac={() => fetchSentinel2Scene(selectedAoi?.id)}
                  onZoomS2Aoi={() => flyToAoiBbox(selectedAoi?.bbox)}
                  showSatellite={showSatellite}
                  onToggleSatellite={() => setShowSatellite((s) => !s)}
                  overlayOpacity={overlayOpacity}
                  onChangeOpacity={setOverlayOpacity}
                  showHistoricalWaterExtent={showHistoricalWaterExtent}
                  onToggleHistoricalWaterExtent={() => setShowHistoricalWaterExtent((v) => !v)}
                  showNotwaneRiverAndCatchment={showNotwaneRiverAndCatchment}
                  onToggleNotwaneRiverAndCatchment={() =>
                    setShowNotwaneRiverAndCatchment((v) => !v)
                  }
                  wofsAoiId={wofsAoiId}
                  onSelectWofsAoi={selectWofsAoi}
                  onZoomWofsAoi={flyToWofsAoi}
                  showWofsObservedWater={showWofsObservedWater}
                  onToggleWofsObservedWater={handleToggleWofs}
                  showChirpsRainfall={showChirpsRainfall}
                  onToggleChirpsRainfall={handleToggleChirps}
                  wofsTileWarning={wofsTileWarning}
                  hydroStatus={hydroStatus}
                  hydroLoading={hydroLoading}
                  hydroError={hydroError}
                  onRefreshHydro={() => fetchHydroStatus(wofsAoiId)}
                  onInspectInSentinel2={(aoiId) => {
                    setShowRealS2(true);
                    selectAoi(aoiId);
                  }}
                  showWeatherNodes={weatherActive}
                  onToggleWeatherNodes={handleToggleWeatherUnified}
                  weatherNodes={weatherNodes}
                  weatherStatus={weatherStatus}
                  weatherUpdatedAt={weatherUpdatedAt}
                  weatherLoading={weatherLoading}
                  onRefreshWeather={fetchWeather}
                  showOsmContext={showOsmContext}
                  osmStatus={osmStatus}
                  osmData={osmData}
                  osmMessage={osmMessage}
                  onFetchOsmContext={() => fetchOsmContext(getBoundedOsmBbox())}
                  onClearOsmContext={clearOsmContext}
                  securityEvents={securityEvents}
                  onFlyToSecurity={flyToSecurity}
                  onToggleResolveSecurity={(secId) =>
                    setSecurityEvents((prev) =>
                      prev.map((item) =>
                        item.id === secId ? { ...item, resolved: !item.resolved } : item
                      )
                    )
                  }
                  activeLayers={activeLayers}
                  onToggleLayer={onToggleLayer}
                  extrudePolygons={extrudePolygons}
                  onToggleExtrudePolygons={onToggleExtrudePolygons}
                  activeH3Resolution={activeH3Resolution}
                  polygonCountLoaded={polygonCountLoaded}
                />
              ) : (
                leftDrawerContent
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Slide-Out Right Drawer (Telemetry & Insights) */}
        <AnimatePresence>
          {rightDrawerOpen && rightDrawerContent && (
            <motion.div
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 z-50 md:inset-auto md:absolute md:top-3 md:bottom-3 md:right-3 md:w-[384px] md:max-w-[calc(100%-24px)] md:z-30"
            >
              {rightDrawerContent}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Selected Security Gate Popup */}
        {selectedSecurity && !rightDrawerOpen && (
          <div className="absolute top-3 right-3 z-20 w-72 max-w-[calc(100%-24px)] bg-slate-950/95 border border-slate-800 rounded-xl p-3.5 shadow-2xl backdrop-blur-md text-xs">
            <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-2 text-xs">
              <span className="text-rose-300 font-medium">
                ILLUSTRATIVE · {selectedSecurity.id}
              </span>
              <button
                type="button"
                onClick={() => setSelectedSecurity(null)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <h4 className="font-display font-semibold text-slate-100 text-sm">
              {selectedSecurity.name}
            </h4>
            <p className="text-slate-200 text-xs mt-1 leading-relaxed">{selectedSecurity.event}</p>
          </div>
        )}

        {/* Unified Legend Card (1:1 synced with renderedLayers) */}
        {!rightDrawerOpen && (
          <div className="absolute right-3 bottom-3 z-20">
            <ActiveLayerLegend
              renderedLayers={renderedLayers}
              s2Mode={s2Mode}
              s2Scene={s2Scene}
              s2Status={s2Status}
              selectedAoi={selectedAoi}
              hydroStatus={hydroStatus}
              osmData={osmData}
              overlayOpacity={overlayOpacity}
              onChangeOpacity={setOverlayOpacity}
            />
          </div>
        )}

        {/* Quiet Bottom-Left Cursor Coordinates & Elevation Note */}
        {!activeLeftDrawer && (
          <div className="hidden sm:flex items-center gap-2.5 absolute bottom-3 left-3 bg-slate-950/88 backdrop-blur-md border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 select-none z-10">
            {cursorCoords && (
              <>
                <span className="font-mono tabular-nums">
                  {cursorCoords.lat}°, {cursorCoords.lon}° E
                </span>
                <span className="text-slate-400">|</span>
              </>
            )}
            <span>
              <span className="font-mono tabular-nums">{altitudeKm.toLocaleString()}</span> km ·{' '}
              {hasIonTerrain
                ? 'Cesium World Terrain DEM'
                : 'Ellipsoid (No DEM — Ion token unconfigured)'}
            </span>
          </div>
        )}

        {/* Hover Asset Card */}
        <AnimatePresence>
          {hoveredAsset && hoverPos && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -4 }}
              style={{
                position: 'absolute',
                left: Math.min(hoverPos.x + 15, 360),
                top: Math.max(hoverPos.y - 100, 12),
              }}
              className="z-40 w-56 bg-[#0b121f]/95 border border-slate-700 rounded-lg p-3 shadow-2xl backdrop-blur-md pointer-events-none"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 mb-1.5 text-xs">
                <span className="font-mono font-semibold text-slate-300">
                  {hoveredAsset.asset_id}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-xs ${
                    hoveredAsset.health > 80
                      ? 'bg-emerald-500/10 text-emerald-300'
                      : hoveredAsset.health > 70
                      ? 'bg-amber-500/10 text-amber-300'
                      : 'bg-red-500/10 text-red-300'
                  }`}
                >
                  {hoveredAsset.status}
                </span>
              </div>
              <h4 className="font-display font-semibold text-slate-100 text-xs leading-tight mb-1">
                {hoveredAsset.name}
              </h4>
              <p className="text-slate-300 text-xs truncate mb-2">{hoveredAsset.location}</p>
              <div className="grid grid-cols-2 gap-x-2 border-t border-slate-800 pt-1.5 text-xs text-slate-300">
                <div>
                  Health:{' '}
                  <span className="font-mono text-emerald-300 font-semibold tabular-nums">
                    {hoveredAsset.health}%
                  </span>
                </div>
                <div>
                  Crit:{' '}
                  <span className="text-amber-300 font-semibold">{hoveredAsset.criticality}</span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
