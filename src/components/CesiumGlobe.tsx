import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Compass,
  Layers,
  RotateCcw,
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
import {
  createPolygonClippedImageryProvider,
  createPolygonClippedRasterGridProvider,
} from '../utils/polygonClippedImagery';
import {
  AssetRecord,
  ProviderSummarySnapshot,
  RenderedLayerItem,
  SecurityEvent,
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
  onClearSimulationOverlay?: () => void;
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

export const CesiumGlobe: React.FC<CesiumGlobeProps> = ({
  assets,
  activeLayers,
  onToggleLayer,
  selectedAsset,
  onSelectAsset,
  currentYear,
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
  onClearSimulationOverlay,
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
  const [viewerReady, setViewerReady] = useState(false);
  const [basemapMode, setBasemapMode] = useState<'satellite' | 'dark' | 'light'>('satellite');
  const [overlayOpacity, setOverlayOpacity] = useState(0.55);
  const [showSatellite, setShowSatellite] = useState(false);
  const [showWeatherNodes, setShowWeatherNodes] = useState(true);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [altitudeKm, setAltitudeKm] = useState(1800);
  const [hoveredAsset, setHoveredAsset] = useState<AssetRecord | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [selectedSecurity, setSelectedSecurity] = useState<SecurityEvent | null>(null);
  const [securityEvents, setSecurityEvents] = useState<SecurityEvent[]>(INITIAL_SECURITY_EVENTS);
  const [satPos, setSatPos] = useState({ lat: -22, lon: 23.5 });
  const [weatherNodes, setWeatherNodes] = useState<{
    gaborone: WeatherNodeData;
    maun: WeatherNodeData;
    kasane: WeatherNodeData;
  } | null>(null);
  const [weatherStatus, setWeatherStatus] = useState<'loading' | 'live' | 'fallback'>('loading');
  const [weatherUpdatedAt, setWeatherUpdatedAt] = useState<string | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);

  const flyToAoiBbox = (bbox?: [number, number, number, number]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !bbox) return;
    const [west, south, east, north] = bbox;
    const spanDeg = Math.max(east - west, north - south);
    const height = spanDeg < 0.15 ? 24000 : spanDeg > 0.7 ? 185000 : 115000;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees((west + east) / 2, (south + north) / 2, height),
      duration: 1.6,
    });
  };

  const flyToGaboroneDam = () =>
    flyToAoiBbox(computeGeometryBbox(DE_AFRICA_GABORONE_DAM_WATERBODY.geometry));
  const flyToNotwaneCatchment = () => flyToAoiBbox([25.24, -25.57, 26.15, -24.44]);
  const flyToWofsAoi = (targetAoiId: WofsAoiId) => {
    const aoi = AOI_REGISTRY.find((item) => item.id === targetAoiId);
    if (aoi) {
      flyToAoiBbox(aoi.bbox);
    }
  };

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
      // Fallback to bounded local dam window if camera rectangle is unavailable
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

  // Orbital Sentinel-5P satellite simulation
  useEffect(() => {
    let t = 0;
    const timer = setInterval(() => {
      t += 0.012;
      const lat = -22 + 7.5 * Math.sin(t * 2.2);
      const lon = 23.5 + 9 * Math.cos(t);
      setSatPos({ lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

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

  // Keep Sources & Ops header popover informed of provider states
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

  // Initialize CesiumJS 3D Viewer
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    if (!Cesium || !containerRef.current) return;

    (window as unknown as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
      'https://cesium.com/downloads/cesiumjs/releases/1.118/Build/Cesium/';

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
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      creditContainer: document.createElement('div'),
    });

    viewer.shadows = true;
    viewer.scene.globe.enableLighting = false;
    viewer.scene.fog.enabled = true;
    viewer.scene.globe.showGroundAtmosphere = true;
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
    });

    viewerRef.current = viewer;
    setViewerReady(true);

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement: { position: unknown }) => {
      const picked = viewer.scene.pick(movement.position);
      if (Cesium.defined(picked) && picked.id) {
        const assetData = picked.id.properties?.assetData?.getValue?.();
        if (assetData) {
          onSelectAsset(assetData);
          setSelectedSecurity(null);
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
      if (Cesium.defined(picked) && picked.id) {
        const assetData = picked.id.properties?.assetData?.getValue?.();
        if (assetData) {
          setHoveredAsset(assetData);
          setHoverPos({ x: movement.endPosition.x, y: movement.endPosition.y });
          return;
        }
      }
      setHoveredAsset(null);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    const onCamChange = () => {
      const carto = viewer.camera.positionCartographic;
      if (carto) setAltitudeKm(Math.round(carto.height / 1000));
    };
    viewer.camera.changed.addEventListener(onCamChange);

    return () => {
      handler.destroy();
      if (!viewer.isDestroyed()) {
        viewer.camera.changed.removeEventListener(onCamChange);
        viewer.destroy();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
  }, [basemapMode, viewerReady]);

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
    if (s2LayerRef.current) {
      s2LayerRef.current.alpha = overlayOpacity;
    }
    if (chirpsLayerRef.current) {
      chirpsLayerRef.current.alpha = Math.min(0.88, overlayOpacity + 0.12);
    }
    if (wofsLayerRef.current) {
      wofsLayerRef.current.alpha = Math.min(0.9, overlayOpacity + 0.15);
    }
  }, [overlayOpacity]);

  // Mount / Update Polygon-Clipped CHIRPS v3 Preliminary Catchment Rainfall Layer (decoupled from drawer state)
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

  // Mount / Update Polygon-Clipped DE Africa WOfS Observed Surface Water Layer (decoupled from drawer state)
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

  // Render DB / Live Asset Markers colored by live or simulation risk level
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    const list = assets.length > 0 ? assets : SADC_ASSETS;
    const validIds = new Set(list.map((a) => `asset-${a.asset_id}`));

    // Remove stale asset entities no longer in DB
    const toRemove: unknown[] = [];
    viewer.entities.values.forEach((ent: { id?: string }) => {
      if (ent.id?.startsWith('asset-') && !validIds.has(ent.id)) {
        toRemove.push(ent);
      }
    });
    toRemove.forEach((ent) => viewer.entities.remove(ent));

    list.forEach((asset) => {
      const isSelected = selectedAsset?.asset_id === asset.asset_id;
      const entityId = `asset-${asset.asset_id}`;
      const existing = viewer.entities.getById(entityId);
      if (existing) viewer.entities.remove(existing);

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
          outlineWidth: 3.5,
          fillColor: Cesium.Color.fromCssColorString(isSelected ? '#38bdf8' : '#e2e8f0'),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -12),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: { assetData: { ...asset, climate_exposure: effectiveRisk } },
      });
    });
  }, [assets, selectedAsset?.asset_id, simulationOverlay, viewerReady]);

  // Camera flight keyed on selectedAsset.asset_id so 60s polls never reset user pan/zoom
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
      duration: 1.8,
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-38),
        roll: 0,
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, viewerReady]);

  // GEE Gaborone CBD flight when active
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;
    if (activeLayers.some((id) => id.startsWith('gee-gaborone-'))) {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(25.9, -24.81, 19000),
        duration: 2.0,
        orientation: {
          heading: Cesium.Math.toRadians(0),
          pitch: Cesium.Math.toRadians(-35),
          roll: 0,
        },
      });
    }
  }, [activeLayers, viewerReady]);

  // Live Sentinel-5P satellite entity
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    const satId = 'live-sentinel-5p';
    const coneId = 'sat-footprint-cone';
    if (showSatellite) {
      const existingSat = viewer.entities.getById(satId);
      if (existingSat) {
        existingSat.position = Cesium.Cartesian3.fromDegrees(satPos.lon, satPos.lat, 420000);
      } else {
        viewer.entities.add({
          id: satId,
          name: 'Sentinel-5P (Simulated Orbit)',
          position: Cesium.Cartesian3.fromDegrees(satPos.lon, satPos.lat, 420000),
          point: {
            pixelSize: 10,
            color: Cesium.Color.fromCssColorString('#9333ea'),
            outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: 'SENTINEL-5P (SIMULATED)',
            font: 'bold 8px monospace',
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            outlineColor: Cesium.Color.fromCssColorString('#090d16'),
            outlineWidth: 3,
            fillColor: Cesium.Color.fromCssColorString('#c084fc'),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -14),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }

      const existingCone = viewer.entities.getById(coneId);
      if (existingCone) {
        existingCone.position = Cesium.Cartesian3.fromDegrees(satPos.lon, satPos.lat, 0);
      } else {
        viewer.entities.add({
          id: coneId,
          position: Cesium.Cartesian3.fromDegrees(satPos.lon, satPos.lat, 0),
          ellipse: {
            semiMajorAxis: 140000,
            semiMinorAxis: 140000,
            material: Cesium.Color.fromCssColorString('rgba(147, 51, 234, 0.12)'),
            outline: true,
            outlineColor: Cesium.Color.fromCssColorString('rgba(147, 51, 234, 0.45)'),
            outlineWidth: 1.5,
            height: 0,
            clampToGround: true,
          },
        });
      }
    } else {
      const s = viewer.entities.getById(satId);
      if (s) viewer.entities.remove(s);
      const c = viewer.entities.getById(coneId);
      if (c) viewer.entities.remove(c);
    }
  }, [showSatellite, satPos, viewerReady]);

  const weatherActive = showWeatherNodes;

  // Render Borders, Hydro, OSM, EO Grids, GEE Overlays, Weather & Security Nodes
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
      'hazard-flood-1',
      'hazard-flood-2',
      'hazard-drought',
      'hazard-carbon-1',
      'eo-grid-ndvi',
      'eo-grid-chirps',
      'eo-grid-drought',
      'eo-grid-fire-1',
      'eo-grid-era5',
      'gee-bbox',
      'gee-layer-ndvi',
      'gee-layer-ndbi',
      'gee-layer-ndwi',
      'gee-layer-lst',
      'gee-layer-nightlights',
      'gee-layer-changedetect',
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

    // Verified AOI Polygon Outline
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

    // Gaborone Dam — Historical water extent (decoupled from drawer state)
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

    // Verified Notwane River Reach & Upstream Catchment (decoupled from drawer state)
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

    // Bounded Local OSM Context Overlay (decoupled from drawer state)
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

    const yrOffset = currentYear - 2020;

    if (activeLayers.includes('eo-drought') || activeLayers.includes('drought-risk')) {
      const radius = 150000 + yrOffset * 32000;
      viewer.entities.add({
        id: 'eo-grid-drought',
        position: Cesium.Cartesian3.fromDegrees(22, -23),
        ellipse: {
          semiMajorAxis: radius,
          semiMinorAxis: radius * 0.9,
          material: Cesium.Color.fromCssColorString(`rgba(245, 158, 11, ${overlayOpacity * 0.7})`),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('rgba(245, 158, 11, 0.65)'),
          height: 0,
          extrudedHeight: 10000,
          clampToGround: true,
        },
      });
    }

    if (activeLayers.includes('flood-risk')) {
      viewer.entities.add({
        id: 'hazard-flood-1',
        position: Cesium.Cartesian3.fromDegrees(22.8, -19.2),
        ellipse: {
          semiMajorAxis: 180000,
          semiMinorAxis: 140000,
          material: Cesium.Color.fromCssColorString(`rgba(59, 130, 246, ${overlayOpacity * 0.5})`),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('rgba(37, 99, 235, 0.6)'),
          height: 0,
          extrudedHeight: 25000,
          clampToGround: true,
        },
      });
    }

    if (activeLayers.includes('heat-stress') || activeLayers.includes('eo-era5')) {
      viewer.entities.add({
        id: 'eo-grid-era5',
        position: Cesium.Cartesian3.fromDegrees(23.5, -23),
        ellipse: {
          semiMajorAxis: 350000,
          semiMinorAxis: 350000,
          material: Cesium.Color.fromCssColorString(`rgba(239, 68, 68, ${0.1 + yrOffset * 0.04})`),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('rgba(239, 68, 68, 0.45)'),
          height: 0,
          clampToGround: true,
        },
      });
    }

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
          text: 'FIRE DEVIATION SENSE',
          font: 'bold 8px monospace',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 3,
          fillColor: Cesium.Color.fromCssColorString('#f97316'),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -10),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }

    if (activeLayers.some((l) => l.startsWith('gee-'))) {
      viewer.entities.add({
        id: 'gee-bbox',
        rectangle: {
          coordinates: Cesium.Rectangle.fromDegrees(25.85, -24.7, 25.95, -24.62),
          material: Cesium.Color.fromCssColorString(`rgba(16, 185, 129, ${overlayOpacity * 0.45})`),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('#10b981'),
          height: 0,
          extrudedHeight: 2000,
          clampToGround: true,
        },
      });
    }

    if (weatherActive && weatherNodes) {
      [
        { id: 'sensor-gaborone', name: 'Gaborone Weather Node', lon: 25.91, lat: -24.65, data: weatherNodes.gaborone },
        { id: 'sensor-maun', name: 'Maun Hydrologic Node', lon: 23.42, lat: -19.98, data: weatherNodes.maun },
        { id: 'sensor-kasane', name: 'Kasane / Chobe Node', lon: 25.15, lat: -17.82, data: weatherNodes.kasane },
      ].forEach((node) => {
        viewer.entities.add({
          id: node.id,
          position: Cesium.Cartesian3.fromDegrees(node.lon, node.lat, 0),
          point: {
            pixelSize: 8,
            color: Cesium.Color.fromCssColorString('#14b8a6'),
            outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `${node.name}: ${node.data.temperature_2m}°C | RH:${node.data.relative_humidity_2m}%${weatherStatus === 'fallback' ? ' [Fallback]' : ''}`,
            font: '9px monospace',
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            outlineColor: Cesium.Color.fromCssColorString('#090d16'),
            outlineWidth: 3,
            fillColor: Cesium.Color.fromCssColorString('#5eead4'),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -10),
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
          name: `${sec.id}: ${sec.name}`,
          position: Cesium.Cartesian3.fromDegrees(sec.lon, sec.lat, 0),
          point: {
            pixelSize: 10,
            color: Cesium.Color.fromCssColorString(color),
            outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `${sec.resolved ? 'SECURED' : 'ALERT'} ${sec.id} · ${sec.name}`,
            font: '9px monospace',
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            outlineColor: Cesium.Color.fromCssColorString('#020617'),
            outlineWidth: 3.5,
            fillColor: Cesium.Color.fromCssColorString(color),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -14),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          properties: { securityData: sec },
        });
      });
    }

  }, [
    activeLayers,
    currentYear,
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
      duration: 1.5,
    });
  };

  const resetCamera = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    onSelectAsset(null);
    if (!viewer || !Cesium) return;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
      duration: 1.6,
    });
  };

  const handleToggleWeatherUnified = () => {
    setShowWeatherNodes((prev) => !prev);
  };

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

  // Unified array of layers ACTUALLY rendered on the globe (used by BOTH counter and legend)
  const renderedLayers: RenderedLayerItem[] = [];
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
      name: 'Sentinel-5P pass',
      category: 'Simulated',
      statusLabel: 'Simulated',
    });
  }
  if (activeLayers.includes('perimeter-security')) {
    renderedLayers.push({
      id: 'perimeter-security',
      kind: 'overlay',
      name: 'Perimeter gates',
      category: 'Infrastructure',
      statusLabel: 'Overlay',
    });
  }
  RENDERABLE_OVERLAY_LAYERS.forEach((overlay) => {
    if (activeLayers.includes(overlay.id)) {
      renderedLayers.push({
        id: overlay.id,
        kind: 'overlay',
        name: overlay.name,
        category: 'Spatial overlay',
        statusLabel: 'Overlay',
      });
    }
  });

  useEffect(() => {
    onRenderedLayersChange?.(renderedLayers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderedLayers.map((l) => `${l.id}:${l.statusLabel}`).join('|')]);

  return (
    <div id="gis-map-canvas" className="relative flex flex-col w-full h-full bg-slate-950 overflow-hidden">
      {/* Clean Map Control Strip */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/80 bg-[#020a14]/95 z-20 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            id="layers-drawer-btn"
            type="button"
            onClick={() => onToggleLeftDrawer('layers')}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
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
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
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
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
              activeLeftDrawer === 'advisor'
                ? 'bg-[#1B7F79] text-white border-[#1B7F79]'
                : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-slate-700'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span>AI Advisor</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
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
            onClick={resetCamera}
            className="px-3 py-1.5 rounded-lg border border-slate-800 bg-slate-900 text-slate-200 hover:text-white flex items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap"
            title="Reset camera view"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset view</span>
          </button>
        </div>
      </div>

      {/* Main 3D Cesium Viewport */}
      <div className="relative flex-1 min-h-0">
        <div ref={containerRef} className="w-full h-full" />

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
              className="fixed inset-0 z-50 md:inset-auto md:absolute md:top-3 md:bottom-3 md:right-3 md:w-[376px] md:max-w-[calc(100%-24px)] md:z-30"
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
                {selectedSecurity.resolved ? 'Resolved' : `${selectedSecurity.severity} gate`} ·{' '}
                <span className="font-mono">{selectedSecurity.id}</span>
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

        {/* Quiet Bottom-Left Cursor Coordinates & Ellipsoid Elevation Note */}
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
              <span className="font-mono tabular-nums">{altitudeKm.toLocaleString()}</span> km ·
              Ellipsoid (No DEM)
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
