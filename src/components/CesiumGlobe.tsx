import React, { useEffect, useRef, useState } from 'react';
import {
  Globe,
  Compass,
  Satellite,
  RefreshCw,
  Layers,
  Clock,
  ShieldAlert,
  RotateCcw,
  Send,
  Sparkles,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { COUNTRY_BOUNDARIES, SADC_ASSETS } from '../data/gcdtpData';
import { AOI_REGISTRY, getFirstVerifiedAoi } from '../data/aoiRegistry';
import { createPolygonClippedImageryProvider } from '../utils/polygonClippedImagery';
import {
  AssetRecord,
  SecurityEvent,
  Sentinel2Mode,
  Sentinel2SceneMetadata,
  StacSearchStatus,
} from '../types/gcdtp';

interface CesiumGlobeProps {
  activeLayers: string[];
  selectedAsset: AssetRecord | null;
  onSelectAsset: (asset: AssetRecord | null) => void;
  currentStepId: string;
  currentYear: number;
  onChangeYear?: (year: number) => void;
  isPresentationMode: boolean;
  onSetPresentationMode?: (active: boolean) => void;
  storyIndex: number;
  onStoryIndexChange?: (idx: number) => void;
  activeControlTab?: 'map' | 'simulation' | 'analytics';
  onActiveControlTabChange?: (tab: 'map' | 'simulation' | 'analytics') => void;
  selectedRegion: string;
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
  activeLayers,
  selectedAsset,
  onSelectAsset,
  currentStepId,
  currentYear,
  onChangeYear,
  isPresentationMode,
  storyIndex,
  activeControlTab,
  onActiveControlTabChange,
  selectedRegion,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const viewerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const basemapLayerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s2LayerRef = useRef<any>(null);
  const [viewerReady, setViewerReady] = useState(false);
  const [basemapMode, setBasemapMode] = useState<'satellite' | 'dark' | 'light'>('satellite');
  const [overlayOpacity, setOverlayOpacity] = useState(0.55);
  const [showSatellite, setShowSatellite] = useState(true);
  const [showRealS2, setShowRealS2] = useState(false);
  const [selectedAoiId] = useState<string>(() => getFirstVerifiedAoi()?.id || '');
  const [s2Mode, setS2Mode] = useState<Sentinel2Mode>('visual');
  const [s2Status, setS2Status] = useState<StacSearchStatus>('idle');
  const [s2StatusMessage, setS2StatusMessage] = useState<string | null>(null);
  const [s2Scene, setS2Scene] = useState<Sentinel2SceneMetadata | null>(null);
  const [s2TileWarning, setS2TileWarning] = useState<string | null>(null);
  const [showUnconfiguredAois, setShowUnconfiguredAois] = useState(false);
  const [showWeatherNodes, setShowWeatherNodes] = useState(false);
  const [showSecurityDrawer, setShowSecurityDrawer] = useState(false);
  const [showCopilotDrawer, setShowCopilotDrawer] = useState(false);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [altitudeKm, setAltitudeKm] = useState(3100);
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
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotHistory, setCopilotHistory] = useState<
    { q: string; a: string; isLoading: boolean; source?: 'gemini' | 'fallback' }[]
  >([]);
  const [internalTab, setInternalTab] = useState<'map' | 'simulation' | 'analytics'>('map');

  const currentTab = activeControlTab ?? internalTab;
  const setTab = onActiveControlTabChange ?? setInternalTab;
  const selectedAoi = AOI_REGISTRY.find((a) => a.id === selectedAoiId) ?? getFirstVerifiedAoi() ?? null;
  const unconfiguredAois = AOI_REGISTRY.filter((a) => a.verificationStatus === 'unconfigured');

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
      if (Array.isArray(data) && data.length >= 3 && data[0]?.current && data[1]?.current && data[2]?.current) {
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

  const flyToSelectedAoi = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !selectedAoi?.bbox) return;
    const [west, south, east, north] = selectedAoi.bbox;
    const centerLon = (west + east) / 2;
    const centerLat = (south + north) / 2;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(centerLon, centerLat, 115000),
      duration: 1.6,
    });
  };

  const fetchSentinel2Scene = async (aoiIdToQuery = selectedAoi?.id) => {
    if (!aoiIdToQuery) {
      setS2Status('no-scene');
      setS2Scene(null);
      setS2StatusMessage('No verified AOI boundary is configured.');
      return;
    }

    setS2Status('loading');
    setS2StatusMessage(null);
    setS2TileWarning(null);

    try {
      const res = await fetch('/api/pc/sentinel2-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aoiId: aoiIdToQuery,
          maxCloudCover: 25,
          lookbackDays: 60,
        }),
      });

      const data = await res.json().catch(() => null);

      if (res.status === 429 || data?.status === 'throttled') {
        setS2Status('throttled');
        setS2Scene(null);
        setS2StatusMessage(
          data?.message || 'Planetary Computer STAC API rate limited (HTTP 429). Please retry.'
        );
        return;
      }

      if (!res.ok || data?.status === 'network-error') {
        setS2Status('network-error');
        setS2Scene(null);
        setS2StatusMessage(
          data?.message || `Planetary Computer STAC request failed (HTTP ${res.status}).`
        );
        return;
      }

      if (data?.status === 'no-scene' || !data?.scene) {
        setS2Status('no-scene');
        setS2Scene(null);
        setS2StatusMessage(
          data?.message || 'No matching Sentinel-2 L2A scene found within lookback window.'
        );
        return;
      }

      setS2Scene(data.scene);
      setS2Status(data.status === 'stale' ? 'stale' : 'ok');
      setS2StatusMessage(data.message || null);
    } catch (err) {
      setS2Status('network-error');
      setS2Scene(null);
      setS2StatusMessage(
        err instanceof Error
          ? `STAC request error: ${err.message}`
          : 'Network error contacting Planetary Computer STAC gateway.'
      );
    }
  };

  const toggleRealS2 = () => {
    const next = !showRealS2;
    setShowRealS2(next);
    if (next) {
      if (s2Status === 'idle' || !s2Scene) {
        fetchSentinel2Scene(selectedAoi?.id);
      }
      flyToSelectedAoi();
    }
  };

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

  // Switch Basemap Imagery (preserve overlay imagery layers such as Planetary Computer Sentinel-2)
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

    const collectionParam = encodeURIComponent(s2Scene.collection);
    const itemParam = encodeURIComponent(s2Scene.id);
    const urlTemplate =
      s2Mode === 'ndvi'
        ? `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x.png?collection=${collectionParam}&item=${itemParam}&expression=${encodeURIComponent('(B08-B04)/(B08+B04)')}&asset_as_band=true&rescale=-0.2,0.8&colormap_name=rdylgn`
        : `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x.png?collection=${collectionParam}&item=${itemParam}&assets=visual`;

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
      if (!viewer.isDestroyed() && s2LayerRef.current && viewer.imageryLayers.contains(s2LayerRef.current)) {
        viewer.imageryLayers.remove(s2LayerRef.current, true);
        s2LayerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showRealS2, s2Scene, s2Mode, selectedAoi?.id, viewerReady]);

  // Keep Sentinel-2 imagery alpha synced with opacity slider without recreating tiles
  useEffect(() => {
    if (s2LayerRef.current) {
      s2LayerRef.current.alpha = overlayOpacity;
    }
  }, [overlayOpacity]);

  // Render SADC Asset Markers
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady) return;

    SADC_ASSETS.forEach((asset) => {
      const isSelected = selectedAsset?.asset_id === asset.asset_id;
      const entityId = `asset-${asset.asset_id}`;
      const existing = viewer.entities.getById(entityId);
      if (existing) viewer.entities.remove(existing);

      const colorHex =
        asset.health > 80 ? '#10b981' : asset.health > 70 ? '#eab308' : '#ef4444';

      viewer.entities.add({
        id: entityId,
        name: asset.name,
        position: Cesium.Cartesian3.fromDegrees(asset.longitude, asset.latitude, 0),
        point: {
          pixelSize: isSelected ? 14 : 7.5,
          color: Cesium.Color.fromCssColorString(colorHex),
          outlineColor: Cesium.Color.fromCssColorString(isSelected ? '#ffffff' : '#020617'),
          outlineWidth: isSelected ? 3.5 : 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: asset.name,
          font: isSelected ? 'bold 11px sans-serif' : '9px monospace',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 3.5,
          fillColor: Cesium.Color.fromCssColorString(isSelected ? '#3b82f6' : '#cbd5e1'),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -11),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: { assetData: asset },
      });
    });
  }, [selectedAsset, viewerReady]);

  // Camera flight to selected asset
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !selectedAsset || !viewerReady) return;

    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        selectedAsset.longitude,
        selectedAsset.latitude - 0.95,
        140000
      ),
      duration: 1.8,
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-38),
        roll: 0,
      },
    });
  }, [selectedAsset, viewerReady]);

  // Camera flight to selected region
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Cesium = (window as unknown as { Cesium?: any }).Cesium;
    const viewer = viewerRef.current;
    if (!viewer || !Cesium || !viewerReady || !selectedRegion) return;

    if (selectedRegion === 'SADC REGIONAL') {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(22, -18, 3100000),
        duration: 2.0,
      });
    } else if (selectedRegion === 'BOTSWANA SADC') {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1100000),
        duration: 1.8,
      });
    } else if (selectedRegion === 'SOUTH AFRICA SADC') {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(25, -28.5, 1200000),
        duration: 1.8,
      });
    } else if (selectedRegion === 'ZIMBABWE SADC') {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(30, -19, 1100000),
        duration: 1.8,
      });
    }
  }, [selectedRegion, viewerReady]);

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
            text: '🛰️ SENTINEL-5P (SIMULATED)',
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

  // Render Borders, EO Grids, GEE Overlays, Security Nodes & Story Highlights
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
      ...securityEvents.flatMap((s) => [s.id, `${s.id}-crowd`]),
      'story-highlight',
    ];
    dynamicIds.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });

    // Verified AOI Polygon Outline (exact authoritative boundary, separate from demo outlines)
    if (showRealS2 && selectedAoi?.geometry) {
      const rings =
        selectedAoi.geometry.type === 'Polygon'
          ? selectedAoi.geometry.coordinates
          : selectedAoi.geometry.coordinates[0] || [];
      const outerRing = rings[0] || [];
      if (outerRing.length >= 3) {
        const closedRing =
          outerRing[0][0] === outerRing[outerRing.length - 1][0] &&
          outerRing[0][1] === outerRing[outerRing.length - 1][1]
            ? outerRing
            : [...outerRing, outerRing[0]];
        viewer.entities.add({
          id: 'aoi-boundary-outline',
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
    }

    // Country Boundaries (Approximate Demo Outlines)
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

    if (activeLayers.includes('flood-risk') || currentStepId === 'STEP-002' || activeLayers.includes('investment-pipeline')) {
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
          text: '🔥 FIRE DEVIATION SENSE',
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

    if ((showWeatherNodes || activeLayers.includes('predictive-maint')) && weatherNodes) {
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
            text: `${sec.resolved ? '🟢 SECURED' : '🚨 ALERT'} ${sec.id} · ${sec.name}`,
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

    if (isPresentationMode) {
      const targetCoords =
        storyIndex === 1
          ? { lon: 27.1167, lat: -22.5167, label: '🔋 MORUPULE B SYNC (ENG-001)', color: '#ef4444' }
          : storyIndex === 2
          ? { lon: 25.9, lat: -24.66, label: '🛰️ GEE GABORONE SCANNER', color: '#22c55e' }
          : { lon: 25.9167, lat: -24.7167, label: '💧 GABORONE DAM ADAPTATION BUFFER', color: '#06b6d4' };

      viewer.entities.add({
        id: 'story-highlight',
        position: Cesium.Cartesian3.fromDegrees(targetCoords.lon, targetCoords.lat, 0),
        ellipse: {
          semiMajorAxis: 28000,
          semiMinorAxis: 28000,
          material: Cesium.Color.fromCssColorString('rgba(6, 182, 212, 0.22)'),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString(targetCoords.color),
          outlineWidth: 2.5,
          clampToGround: true,
        },
        label: {
          text: targetCoords.label,
          font: 'bold 10px monospace',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 3.5,
          fillColor: Cesium.Color.fromCssColorString(targetCoords.color),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -18),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
  }, [
    activeLayers,
    currentStepId,
    currentYear,
    overlayOpacity,
    showWeatherNodes,
    weatherNodes,
    securityEvents,
    isPresentationMode,
    storyIndex,
    viewerReady,
    weatherStatus,
    showRealS2,
    selectedAoi?.id,
  ]);

  const handleCopilotAsk = async (query: string) => {
    const q = query.trim();
    if (!q) return;
    setCopilotInput('');
    const idx = copilotHistory.length;
    setCopilotHistory((prev) => [...prev, { q, a: '', isLoading: true }]);
    try {
      const res = await fetch('/api/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stepId: 'COPILOT-PROMPT',
          stepName: `Quick Map Query: ${q}`,
          activeLayer: activeLayers.join(', ') || 'Baseline',
          extraContext: {
            userQuery: q,
            selected_asset_id: selectedAsset?.asset_id || 'None',
            selected_asset_name: selectedAsset?.name || 'None',
            selected_timeline_year: currentYear.toString(),
          },
        }),
      });
      const data = await res.json();
      const source: 'gemini' | 'fallback' = data.source === 'gemini' ? 'gemini' : 'fallback';
      setCopilotHistory((prev) =>
        prev.map((m, i) =>
          i === idx ? { q, a: data.report || 'No response.', isLoading: false, source } : m
        )
      );
    } catch (err) {
      setCopilotHistory((prev) =>
        prev.map((m, i) =>
          i === idx ? { q, a: err instanceof Error ? err.message : 'Error', isLoading: false } : m
        )
      );
    }
  };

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

  const eoDeckItems = activeLayers
    .filter((id) =>
      ['eo-drought', 'flood-risk', 'heat-stress', 'gee-gaborone-ndvi', 'gee-gaborone-lst'].includes(id)
    )
    .map((id) => ({
      id,
      name: id.replace(/-/g, ' ').toUpperCase(),
      gradient:
        id.includes('flood')
          ? 'from-sky-900 via-blue-500 to-cyan-300'
          : id.includes('ndvi')
          ? 'from-amber-800 via-emerald-600 to-teal-300'
          : 'from-amber-400 via-orange-500 to-red-600',
      labelLeft: 'Low',
      labelRight: 'Severe',
    }));

  return (
    <div
      id="gis-map-canvas"
      className="relative flex flex-col w-full h-full min-h-[420px] bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl"
    >
      {/* Top Globe Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-800 bg-slate-950/80 z-20 text-3xs font-mono">
        <div className="flex items-center gap-1.5">
          {(
            [
              { key: 'map', label: '3D Globe' },
              { key: 'simulation', label: 'Time Simulation' },
              { key: 'analytics', label: 'EO Analytics' },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`px-2.5 py-1 rounded uppercase font-bold transition cursor-pointer ${
                currentTab === t.key
                  ? 'bg-[#1B7F79] text-white'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <select
            value={basemapMode}
            onChange={(e) => setBasemapMode(e.target.value as 'satellite' | 'dark' | 'light')}
            className="bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-300 focus:outline-none cursor-pointer"
          >
            <option value="satellite">ArcGIS Imagery</option>
            <option value="dark">Carto Dark</option>
            <option value="light">Carto Light</option>
          </select>

          <button
            type="button"
            onClick={() => setShowSatellite((s) => !s)}
            className={`px-2 py-1 rounded border flex items-center gap-1 cursor-pointer transition ${
              showSatellite
                ? 'bg-purple-950/60 border-purple-500/40 text-purple-300'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
            title="Toggle simulated Sentinel-5P orbital pass"
          >
            <Satellite className="w-3 h-3" />
            <span>Sentinel-5P (Sim)</span>
          </button>

          <button
            type="button"
            onClick={toggleRealS2}
            className={`px-2 py-1 rounded border flex items-center gap-1 cursor-pointer transition ${
              showRealS2
                ? 'bg-cyan-950/70 border-cyan-400/50 text-cyan-200'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-cyan-500/40'
            }`}
            title="Toggle Microsoft Planetary Computer Sentinel-2 L2A layer clipped to verified Gaborone ADM2 polygon"
          >
            <Layers className="w-3 h-3 text-cyan-400" />
            <span>Sentinel-2 L2A (PC)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowWeatherNodes((w) => !w)}
            className={`px-2 py-1 rounded border flex items-center gap-1 cursor-pointer transition ${
              showWeatherNodes
                ? 'bg-teal-950/60 border-teal-500/40 text-teal-300'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
            title="Toggle live Open-Meteo weather telemetry nodes"
          >
            <Compass className="w-3 h-3" />
            <span>Open-Meteo</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSecurityDrawer((s) => !s)}
            className={`px-2 py-1 rounded border flex items-center gap-1 cursor-pointer transition ${
              showSecurityDrawer
                ? 'bg-rose-950/60 border-rose-500/40 text-rose-300'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            <ShieldAlert className="w-3 h-3" />
            <span>Perimeter</span>
          </button>

          <button
            type="button"
            onClick={resetCamera}
            className="px-2 py-1 rounded border border-slate-800 bg-slate-900 text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
            title="Reset camera to Botswana"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Botswana</span>
          </button>
        </div>
      </div>

      {/* Main 3D Cesium Viewport */}
      <div className="relative flex-1 min-h-[340px]">
        <div ref={containerRef} className="w-full h-full min-h-[340px]" />

        {/* Real EO · Microsoft Planetary Computer Sentinel-2 L2A Panel */}
        {showRealS2 && !showSecurityDrawer && !showCopilotDrawer && (
          <div className="absolute top-3 left-9 z-20 w-80 max-h-[calc(100%-64px)] overflow-y-auto bg-slate-950/95 backdrop-blur-md border border-cyan-500/30 rounded-xl p-3 text-white flex flex-col gap-2.5 shadow-2xl font-mono">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <div className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-cyan-400" />
                <div>
                  <div className="text-[9.5px] font-bold text-cyan-300 uppercase tracking-wider">
                    Real EO · Planetary Computer
                  </div>
                  <div className="text-[8px] text-slate-400">
                    STAC API · Sentinel-2 L2A (Polygon Clipped)
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={flyToSelectedAoi}
                  className="px-1.5 py-0.5 rounded bg-cyan-950/70 border border-cyan-500/35 text-[8px] text-cyan-200 hover:bg-cyan-900/70 flex items-center gap-1 cursor-pointer"
                  title="Zoom globe camera to verified AOI boundary"
                >
                  <MapPin className="w-2.5 h-2.5" />
                  <span>Zoom AOI</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowRealS2(false)}
                  className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                  title="Hide Sentinel-2 L2A panel"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Verified AOI Metadata */}
            {selectedAoi && (
              <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1 text-[8.5px]">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-100 font-bold truncate">{selectedAoi.name}</span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[7.5px] font-bold uppercase flex items-center gap-1 shrink-0">
                    <CheckCircle2 className="w-2.5 h-2.5" />
                    Verified Polygon
                  </span>
                </div>
                <div className="text-slate-400 leading-snug">
                  Source: <span className="text-slate-200">{selectedAoi.source}</span>
                </div>
                <div className="text-slate-400 leading-snug">
                  Attribution: <span className="text-slate-300">{selectedAoi.attribution}</span> ({selectedAoi.license})
                </div>
              </div>
            )}

            {/* Mode Toggle & Opacity */}
            <div className="space-y-2 border-b border-white/10 pb-2">
              <div className="grid grid-cols-2 gap-1.5 text-[8.5px]">
                <button
                  type="button"
                  onClick={() => setS2Mode('visual')}
                  className={`px-2 py-1 rounded border font-bold cursor-pointer transition ${
                    s2Mode === 'visual'
                      ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  True Color (visual)
                </button>
                <button
                  type="button"
                  onClick={() => setS2Mode('ndvi')}
                  className={`px-2 py-1 rounded border font-bold cursor-pointer transition ${
                    s2Mode === 'ndvi'
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  NDVI (B08/B04)
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-[8px] text-slate-400">
                <span>Layer Opacity ({(overlayOpacity * 100).toFixed(0)}%)</span>
                <button
                  type="button"
                  onClick={() => fetchSentinel2Scene(selectedAoi?.id)}
                  disabled={s2Status === 'loading'}
                  className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${s2Status === 'loading' ? 'animate-spin text-cyan-400' : ''}`} />
                  <span>Refresh STAC</span>
                </button>
              </div>
              <input
                type="range"
                min="0.10"
                max="0.95"
                step="0.05"
                value={overlayOpacity}
                onChange={(e) => setOverlayOpacity(parseFloat(e.target.value))}
                className="w-full accent-cyan-400 h-1 bg-slate-800 rounded cursor-pointer"
              />
            </div>

            {/* STAC Status / Warnings */}
            {s2Status === 'loading' && (
              <div className="p-2 rounded bg-cyan-950/40 border border-cyan-500/30 text-[8.5px] text-cyan-200">
                Querying Microsoft Planetary Computer STAC API for Sentinel-2 L2A scenes...
              </div>
            )}

            {(s2Status === 'no-scene' || s2Status === 'throttled' || s2Status === 'network-error') && (
              <div
                className={`p-2 rounded border text-[8.5px] flex items-start gap-1.5 ${
                  s2Status === 'network-error'
                    ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                    : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold uppercase text-[8px] mb-0.5">
                    {s2Status === 'throttled'
                      ? 'STAC Throttled (429)'
                      : s2Status === 'no-scene'
                      ? 'No Matching Scene'
                      : 'STAC Network Error'}
                  </div>
                  <div className="leading-snug">{s2StatusMessage}</div>
                </div>
              </div>
            )}

            {s2TileWarning && (
              <div className="p-2 rounded bg-amber-950/40 border border-amber-500/40 text-[8.5px] text-amber-200 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{s2TileWarning}</span>
              </div>
            )}

            {/* Selected Scene Metadata */}
            {s2Scene && (
              <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-2 space-y-1 text-[8.5px]">
                <div className="flex items-center justify-between border-b border-white/5 pb-1">
                  <span className="text-slate-300 font-bold uppercase text-[8px]">Selected Scene</span>
                  {s2Scene.stale ? (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[7.5px] font-bold uppercase">
                      Stale (&gt;30d: {s2Scene.ageDays}d)
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 text-[7.5px] font-bold uppercase">
                      {s2Scene.ageDays}d old
                    </span>
                  )}
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Collection:</span>
                  <span className="text-slate-200">{s2Scene.collection}</span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-slate-400">Item ID:</span>
                  <span className="text-cyan-200 break-all text-[8px]">{s2Scene.id}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Acquired:</span>
                  <span className="text-slate-200">
                    {new Date(s2Scene.datetime).toISOString().replace('T', ' ').slice(0, 16)} UTC
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Cloud Cover:</span>
                  <span className="text-slate-100 font-bold">{s2Scene.cloudCover}%</span>
                </div>
                {typeof s2Scene.aoiCoverageRatio === 'number' && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">AOI BBox Overlap:</span>
                    <span className="text-slate-200">{Math.round(s2Scene.aoiCoverageRatio * 100)}%</span>
                  </div>
                )}
                <div className="text-[7.5px] text-slate-400 pt-1 border-t border-white/5 leading-snug">
                  Spatial Clipping: Canvas-masked strictly to the verified polygon perimeter (outside pixels rendered transparent).
                </div>
              </div>
            )}

            {/* Fixed Documented NDVI Legend */}
            {s2Mode === 'ndvi' && (
              <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-lg p-2 space-y-1.5 text-[8.5px]">
                <div className="font-bold text-emerald-300 text-[8.5px]">
                  Normalized Difference Vegetation Index (NDVI)
                </div>
                <div className="text-slate-300">
                  Formula: <span className="text-white font-bold">(B08 - B04) / (B08 + B04)</span>
                </div>
                <div className="text-slate-400">
                  Units: <span className="text-slate-200">Unitless ratio [-1.0 to +1.0]</span> · Fixed Range:{' '}
                  <span className="text-slate-200">-0.20 to +0.80</span>
                </div>
                <div
                  className="h-2.5 w-full rounded border border-white/15"
                  style={{
                    background:
                      'linear-gradient(to right, #a50026, #d73027, #f46d43, #fdae61, #fee08b, #ffffbf, #d9ef8b, #a6d96a, #66bd63, #1a9850, #006837)',
                  }}
                />
                <div className="flex justify-between text-[7.5px] text-slate-300 tabular-nums">
                  <span>-0.20</span>
                  <span>0.00</span>
                  <span>+0.30</span>
                  <span>+0.60</span>
                  <span>+0.80</span>
                </div>
                <div className="flex justify-between text-[7px] text-slate-400">
                  <span>Water / Bare</span>
                  <span>Sparse</span>
                  <span>Dense Canopy</span>
                </div>
                <div className="text-[7.5px] text-amber-300/90 pt-1 border-t border-white/5 leading-snug">
                  Optical/NIR reflectance only — Sentinel-2 L2A is not a thermal or Land Surface Temperature (LST) source.
                </div>
              </div>
            )}

            {/* Open-Meteo Separation + Unconfigured Boundaries */}
            <div className="text-[7.5px] text-slate-400 leading-snug">
              Open-Meteo weather nodes remain separate point measurements and do not shade the AOI polygon.
            </div>

            <div className="border-t border-white/10 pt-1.5">
              <button
                type="button"
                onClick={() => setShowUnconfiguredAois((v) => !v)}
                className="w-full flex items-center justify-between text-[8px] text-slate-300 hover:text-white cursor-pointer"
              >
                <span className="uppercase font-bold">
                  Unconfigured Sites ({unconfiguredAois.length})
                </span>
                {showUnconfiguredAois ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
              {showUnconfiguredAois && (
                <div className="mt-1.5 space-y-1.5">
                  {unconfiguredAois.map((u) => (
                    <div
                      key={u.id}
                      className="p-1.5 rounded bg-slate-900/90 border border-slate-800 text-[7.5px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-slate-200 font-semibold">{u.name}</span>
                        <span className="px-1 rounded bg-slate-800 text-amber-300 uppercase text-[7px]">
                          Unconfigured
                        </span>
                      </div>
                      <div className="text-slate-400 leading-snug">
                        Needed: {u.neededBoundarySource}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Top-Right Altitude & Weather Telemetry Card */}
        <div className="absolute top-3 right-3 z-10 flex flex-col gap-2 w-56">
          <div className="bg-slate-950/90 backdrop-blur-md border border-slate-800/80 rounded-xl p-2.5 text-3xs font-mono text-slate-300 space-y-1.5 shadow-xl">
            <div className="flex items-center justify-between border-b border-white/5 pb-1">
              <span className="text-slate-400 flex items-center gap-1">
                <Globe className="w-3 h-3 text-[#1B7F79]" />
                ALTITUDE
              </span>
              <span className="font-bold text-white tabular-nums">{altitudeKm} km</span>
            </div>
            <div className="flex items-center justify-between text-[9px] text-slate-400">
              <span>Terrain Mode:</span>
              <span className="text-slate-300">Ellipsoid (No DEM)</span>
            </div>
            {(showWeatherNodes || activeLayers.includes('predictive-maint')) && weatherNodes ? (
              <div className="bg-teal-950/20 border border-teal-500/25 rounded-lg p-2 space-y-1 text-[9px]">
                <div className="flex items-center justify-between border-b border-teal-500/10 pb-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-teal-300 font-bold uppercase">Open-Meteo</span>
                    <span
                      className={`px-1 py-0.2 rounded text-[8px] font-bold uppercase ${
                        weatherStatus === 'live'
                          ? 'bg-teal-500/20 text-teal-300 border border-teal-500/35'
                          : 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
                      }`}
                    >
                      {weatherStatus === 'live' ? 'Live' : 'Fallback'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={fetchWeather}
                    title="Refresh Open-Meteo readings"
                    className="p-0.5 hover:bg-teal-400/15 rounded cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-2.5 h-2.5 ${
                        weatherLoading ? 'animate-spin text-teal-400' : 'text-slate-400'
                      }`}
                    />
                  </button>
                </div>
                <div className="flex justify-between">
                  <span>Gaborone:</span>
                  <span className="font-bold text-slate-200">{weatherNodes.gaborone.temperature_2m}°C</span>
                </div>
                <div className="flex justify-between">
                  <span>Okavango Maun:</span>
                  <span className="font-bold text-slate-200">{weatherNodes.maun.temperature_2m}°C</span>
                </div>
                <div className="flex justify-between">
                  <span>Kasane / Chobe:</span>
                  <span className="font-bold text-slate-200">{weatherNodes.kasane.temperature_2m}°C</span>
                </div>
                <div className="text-[8px] text-slate-400 pt-0.5 border-t border-white/5">
                  {weatherStatus === 'live' && weatherUpdatedAt
                    ? `Live sync @ ${weatherUpdatedAt}`
                    : weatherStatus === 'fallback'
                    ? 'API unreachable — showing fallback values'
                    : 'Fetching live readings...'}
                </div>
              </div>
            ) : (
              <div className="text-[8.5px] text-slate-400 flex items-center justify-between">
                <span>Open-Meteo Weather:</span>
                <span className="text-slate-500">Hidden (use toolbar)</span>
              </div>
            )}
          </div>
        </div>

        {/* EO Sensing Data Deck Legend */}
        {eoDeckItems.length > 0 && (
          <div className="absolute bottom-14 right-4 z-10 w-56 bg-slate-950/95 backdrop-blur-md border border-slate-800/80 rounded-xl p-3 text-white flex flex-col gap-2.5 shadow-2xl font-mono">
            <div className="flex items-center justify-between font-bold text-[9px] border-b border-white/5 pb-1">
              <span className="text-emerald-400 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                <span>EO SENSING DATA DECK</span>
              </span>
              <span className="text-[8px] text-slate-500 uppercase">Legend</span>
            </div>
            <div className="space-y-1 border-b border-white/5 pb-2">
              <div className="flex items-center justify-between text-[8px] text-slate-400">
                <span>Overlay Opacity:</span>
                <span className="font-bold text-slate-300">{(overlayOpacity * 100).toFixed(0)}%</span>
              </div>
              <input
                type="range"
                min="0.10"
                max="0.95"
                step="0.05"
                value={overlayOpacity}
                onChange={(e) => setOverlayOpacity(parseFloat(e.target.value))}
                className="w-full accent-emerald-500 h-1 bg-slate-800 rounded cursor-pointer"
              />
            </div>
            <div className="space-y-2 text-4xs text-slate-300">
              {eoDeckItems.map((item) => (
                <div key={item.id} className="space-y-1">
                  <div className="font-semibold text-slate-200 truncate">{item.name}</div>
                  <div className={`h-1.5 w-full bg-gradient-to-r ${item.gradient} rounded`} />
                  <div className="flex justify-between text-slate-500">
                    <span>{item.labelLeft}</span>
                    <span>{item.labelRight}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Simulation Time Machine Slider */}
        {currentTab === 'simulation' && (
          <div className="absolute bottom-14 left-1/2 -translate-x-1/2 z-20 w-[90%] md:w-[65%] bg-slate-950/95 backdrop-blur-md border border-slate-800/80 rounded-xl px-4 py-2 flex flex-col gap-1 shadow-2xl">
            <div className="flex justify-between items-center text-3xs font-mono text-slate-400 pb-1.5 border-b border-white/5">
              <span className="text-blue-400 font-bold tracking-wider flex items-center gap-1">
                <Clock className="w-3 h-3 text-blue-400" />
                <span>TIME MACHINE DECISIVE SLIDER</span>
              </span>
              <span>
                Active Chrono focus: <strong className="text-blue-300 text-xs">{currentYear}</strong>
              </span>
            </div>
            <div className="flex items-center gap-4 py-1.5">
              <input
                type="range"
                min={2020}
                max={2026}
                step={1}
                value={currentYear}
                onChange={(e) => onChangeYear?.(parseInt(e.target.value, 10))}
                className="flex-1 accent-blue-500 h-1 bg-slate-800 rounded-lg cursor-pointer"
              />
            </div>
            <div className="flex justify-between text-[9px] font-mono text-slate-500 font-semibold px-1">
              {[2020, 2021, 2022, 2023, 2024, 2025, 2026].map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => onChangeYear?.(yr)}
                  className={`cursor-pointer hover:text-slate-300 transition ${
                    currentYear === yr ? 'text-blue-400 font-extrabold text-[10px]' : ''
                  }`}
                >
                  {yr}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Perimeter Threat Timeline Drawer */}
        {showSecurityDrawer && (
          <div className="absolute top-3 left-3 bottom-14 z-20 w-72 bg-slate-950/95 border border-slate-800 rounded-xl p-3 flex flex-col gap-2 shadow-2xl backdrop-blur-md">
            <div className="flex items-center justify-between border-b border-white/5 pb-2 text-3xs font-mono">
              <span className="text-rose-400 font-bold uppercase">Demo Threat Timeline</span>
              <button
                type="button"
                onClick={() => setShowSecurityDrawer(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                CLOSE
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {securityEvents.map((sec) => (
                <div
                  key={sec.id}
                  className={`p-2 rounded-lg border text-left space-y-1 ${
                    sec.resolved
                      ? 'border-emerald-500/30 bg-emerald-950/10'
                      : sec.severity === 'critical'
                      ? 'border-red-500/40 bg-red-950/15'
                      : 'border-amber-500/40 bg-amber-950/15'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-[8.5px]">
                    <span className="text-slate-300 font-bold">[{sec.id}] @{sec.time}</span>
                    <span
                      className={`font-bold uppercase ${
                        sec.resolved
                          ? 'text-emerald-400'
                          : sec.severity === 'critical'
                          ? 'text-red-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {sec.resolved ? 'RESOLVED' : sec.severity}
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold text-slate-200">{sec.name}</div>
                  <p className="text-[9.5px] text-slate-400 leading-relaxed">{sec.event}</p>
                  <div className="flex gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => flyToSecurity(sec)}
                      className="px-2 py-0.5 text-[8px] font-mono font-bold uppercase rounded bg-slate-900 border border-slate-700 text-slate-200 hover:text-white cursor-pointer"
                    >
                      Fly To Coordinates
                    </button>
                    {sec.severity !== 'normal' && (
                      <button
                        type="button"
                        onClick={() =>
                          setSecurityEvents((prev) =>
                            prev.map((item) =>
                              item.id === sec.id ? { ...item, resolved: !item.resolved } : item
                            )
                          )
                        }
                        className="px-2 py-0.5 text-[8px] font-mono font-bold uppercase rounded bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 cursor-pointer"
                      >
                        {sec.resolved ? 'Re-Arm' : 'Secure Threat'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Selected Security Alert Popup */}
        {selectedSecurity && (
          <div className="absolute bottom-14 right-4 z-30 w-72 bg-slate-950/95 border border-slate-800 rounded-xl p-3 shadow-2xl backdrop-blur-md text-xs">
            <div className="flex items-center justify-between border-b border-white/5 pb-2 mb-2 font-mono text-[9px]">
              <span className="text-rose-400 font-bold uppercase">
                {selectedSecurity.resolved ? 'RESOLVED' : `${selectedSecurity.severity} ALERT`} ·{' '}
                {selectedSecurity.id}
              </span>
              <button
                type="button"
                onClick={() => setSelectedSecurity(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                CLOSE
              </button>
            </div>
            <h4 className="font-display font-bold text-slate-100 text-sm">{selectedSecurity.name}</h4>
            <p className="text-slate-300 text-[11px] mt-1 leading-relaxed">{selectedSecurity.event}</p>
          </div>
        )}

        {/* Slide-Out Quick Map Query Drawer */}
        <div
          className={`absolute top-10 bottom-14 left-0 z-30 w-72 bg-slate-950/95 border-r border-slate-800 shadow-2xl backdrop-blur-md flex transition-transform duration-300 rounded-r-xl overflow-hidden ${
            showCopilotDrawer ? 'translate-x-0' : '-translate-x-[256px]'
          }`}
        >
          <div className="flex-1 flex flex-col p-3 overflow-hidden">
            <div className="flex items-center gap-1.5 border-b border-white/5 pb-2">
              <Sparkles className="w-4 h-4 text-[#D9A441]" />
              <div>
                <div className="text-[10px] font-bold text-slate-100 uppercase">Quick Map Query</div>
                <div className="text-[8.5px] text-slate-400">Globe Context Assistant</div>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto py-2 space-y-2 text-[10px]">
              {copilotHistory.map((item, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="text-teal-300 font-semibold">{item.q}</div>
                  <div className="text-slate-300 bg-slate-900/80 p-2 rounded border border-slate-800 whitespace-pre-wrap space-y-1">
                    {item.source && (
                      <div className="font-mono text-[8px] uppercase text-slate-400">
                        Source: {item.source === 'gemini' ? 'Gemini API (Live)' : 'Static Fallback'}
                      </div>
                    )}
                    <div>{item.isLoading ? 'Compiling...' : item.a}</div>
                  </div>
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCopilotAsk(copilotInput);
              }}
              className="flex gap-1 pt-2 border-t border-slate-800"
            >
              <input
                type="text"
                value={copilotInput}
                onChange={(e) => setCopilotInput(e.target.value)}
                placeholder="Quick query for current map..."
                className="flex-1 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[10px] text-slate-200 focus:outline-none"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded bg-[#1B7F79] text-white cursor-pointer"
              >
                <Send className="w-3 h-3" />
              </button>
            </form>
          </div>
          <button
            type="button"
            onClick={() => setShowCopilotDrawer((v) => !v)}
            className="w-7 bg-slate-900/90 border-l border-slate-800 flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
            title="Toggle Quick Map Query Drawer"
          >
            {showCopilotDrawer ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </div>

        {/* Bottom-Left Cursor Coordinates */}
        <div className="absolute bottom-3 left-3 bg-slate-950/85 backdrop-blur-md border border-slate-800 rounded px-2.5 py-1 font-mono text-3xs text-slate-400 select-none z-10">
          {cursorCoords ? (
            <span className="text-[#3b82f6] font-bold">
              LAT: {cursorCoords.lat}° | LON: {cursorCoords.lon}° E
            </span>
          ) : (
            <span className="text-slate-400">HOVER GLOBE FOR COORDINATES</span>
          )}
        </div>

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
              className="z-50 w-52 bg-[#0b121f]/95 border border-blue-500/25 rounded-lg p-2.5 shadow-2xl backdrop-blur-md pointer-events-none"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-1 mb-1.5 font-mono text-4xs">
                <span className="font-bold text-slate-500">{hoveredAsset.asset_id}</span>
                <span
                  className={`uppercase px-1 rounded ${
                    hoveredAsset.health > 80
                      ? 'bg-emerald-500/10 text-emerald-400'
                      : hoveredAsset.health > 70
                      ? 'bg-amber-500/10 text-amber-400'
                      : 'bg-red-500/10 text-red-400'
                  }`}
                >
                  {hoveredAsset.status}
                </span>
              </div>
              <h4 className="font-display font-medium text-slate-100 text-xs leading-tight mb-1">
                {hoveredAsset.name}
              </h4>
              <p className="text-slate-400 text-3xs truncate mb-2">{hoveredAsset.location}</p>
              <div className="grid grid-cols-2 gap-x-2 border-t border-slate-800/80 pt-1.5 font-mono text-4xs text-slate-400">
                <div>
                  Health: <span className="text-emerald-400 font-bold">{hoveredAsset.health}%</span>
                </div>
                <div>
                  Crit: <span className="text-amber-400 font-semibold">{hoveredAsset.criticality}</span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom Spatial Legend Strip */}
      <div className="h-9 bg-slate-950 border-t border-slate-800 px-4 flex items-center justify-between text-4xs font-mono text-slate-500 select-none z-10 overflow-x-auto gap-4">
        <span className="whitespace-nowrap">ACTIVE 3D MAP SPATIAL LEGEND:</span>
        <div className="flex gap-4 whitespace-nowrap">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded bg-blue-500/35 ring-1 ring-blue-500/50" />
            <span>Flooding Zone</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded bg-amber-500/35 ring-1 ring-amber-500/50" />
            <span>Drought Index</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded bg-emerald-500/35 ring-1 ring-emerald-500/50" />
            <span>NDVI / Carbon</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded bg-red-500 ring-1 ring-red-400" />
            <span>MODIS Fire Hotspot</span>
          </div>
        </div>
      </div>
    </div>
  );
};
