/* eslint-disable @typescript-eslint/no-explicit-any */
import { DE_AFRICA_GABORONE_DAM_WATERBODY } from '../data/gaboroneNotwaneHydro';
import { AOI_REGISTRY, computeGeometryBbox } from '../data/aoiRegistry';
import type { WofsAoiId } from '../types/gcdtp';

/**
 * Cesium ion-only imagery modes verified against the configured token.
 * No third-party ArcGIS or Carto basemaps or fallbacks are permitted.
 */
export type BasemapMode =
  | 'ion-aerial'
  | 'ion-aerial-labels'
  | 'ion-road'
  | 'ion-sentinel2'
  | 'ion-earth-at-night';

export type GlobeSceneMode = '3d' | 'columbus' | '2d';

export interface CesiumImageryOption {
  id: BasemapMode;
  assetId: number;
  label: string;
  shortLabel: string;
  description: string;
}

export const CESIUM_IMAGERY_OPTIONS: CesiumImageryOption[] = [
  {
    id: 'ion-aerial',
    assetId: 2,
    label: 'Bing Maps Aerial',
    shortLabel: 'Ion Aerial',
    description: 'Cesium ion asset 2 · global satellite imagery',
  },
  {
    id: 'ion-aerial-labels',
    assetId: 3,
    label: 'Bing Maps Aerial with Labels',
    shortLabel: 'Ion Aerial + Labels',
    description: 'Cesium ion asset 3 · satellite imagery with roads and places',
  },
  {
    id: 'ion-road',
    assetId: 4,
    label: 'Bing Maps Road',
    shortLabel: 'Ion Road',
    description: 'Cesium ion asset 4 · crisp cartographic street map',
  },
  {
    id: 'ion-sentinel2',
    assetId: 3954,
    label: 'Sentinel-2',
    shortLabel: 'Ion Sentinel-2',
    description: 'Cesium ion asset 3954 · cloud-free global mosaic',
  },
  {
    id: 'ion-earth-at-night',
    assetId: 3812,
    label: 'Earth at Night',
    shortLabel: 'Ion Night',
    description: 'Cesium ion asset 3812 · NASA Black Marble nighttime lights',
  },
];

export const CESIUM_ION_ASSET_IDS = {
  worldTerrain: 1,
  osmBuildings: 96188,
  googlePhotorealistic3d: 2275207,
} as const;

export interface GlobeEnvironmentOptions {
  enableLighting: boolean;
  enableShadows: boolean;
  enableAtmosphere: boolean;
  verticalExaggeration: number;
  clockIso?: string | null;
}

export interface GeocoderResultItem {
  displayName: string;
  destination: any;
}

export interface CursorCoords {
  lat: number;
  lon: number;
  elevationM: number | null;
}

export function getCesium(): any {
  return (window as unknown as { Cesium?: any }).Cesium;
}

function getCesiumIonToken(): string {
  return (
    (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_CESIUM_ION_TOKEN?.trim() ??
    ''
  );
}

export function hasCesiumIonToken(): boolean {
  return Boolean(getCesiumIonToken());
}

export function getImageryOption(mode: BasemapMode): CesiumImageryOption {
  return CESIUM_IMAGERY_OPTIONS.find((opt) => opt.id === mode) ?? CESIUM_IMAGERY_OPTIONS[0];
}

export interface InitViewerResult {
  viewer: any;
  ellipsoidProvider: any;
  worldTerrainPromise: Promise<any> | null;
}

export function createCesiumViewer(
  container: HTMLElement,
  creditContainer?: HTMLElement | null
): InitViewerResult | null {
  const Cesium = getCesium();
  if (!Cesium) return null;

  (window as unknown as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
    'https://cesium.com/downloads/cesiumjs/releases/1.118/Build/Cesium/';

  // Configure Cesium ion token before instantiating Viewer so IonGeocoderService
  // and any Cesium ion providers authenticate immediately.
  const ionToken = getCesiumIonToken();
  if (ionToken && Cesium.Ion) {
    Cesium.Ion.defaultAccessToken = ionToken;
  }

  const ellipsoidProvider = new Cesium.EllipsoidTerrainProvider();

  const viewer = new Cesium.Viewer(container, {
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
    scene3DOnly: false,
    sceneMode: Cesium.SceneMode.SCENE3D,
    requestRenderMode: true,
    maximumRenderTimeChange: Number.POSITIVE_INFINITY,
    terrainProvider: ellipsoidProvider,
    creditContainer: creditContainer ?? document.createElement('div'),
    shadows: false,
    terrainShadows: Cesium.ShadowMode?.DISABLED,
    contextOptions: {
      webgl: {
        preserveDrawingBuffer: true,
      },
    },
  });

  viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#020617');
  viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0b1526');
  viewer.shadows = false;
  viewer.scene.globe.enableLighting = false;
  viewer.scene.globe.depthTestAgainstTerrain = false;
  viewer.scene.fog.enabled = true;
  viewer.scene.fog.density = 0.00018;
  viewer.scene.globe.showGroundAtmosphere = true;
  if (viewer.scene.skyAtmosphere) {
    viewer.scene.skyAtmosphere.show = true;
  }
  if (viewer.scene.screenSpaceCameraController) {
    viewer.scene.screenSpaceCameraController.enableCollisionDetection = true;
    viewer.scene.screenSpaceCameraController.minimumZoomDistance = 120;
    viewer.scene.screenSpaceCameraController.maximumZoomDistance = 24000000;
  }
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
  });

  let worldTerrainPromise: Promise<any> | null = null;
  if (ionToken) {
    if (typeof Cesium.createWorldTerrainAsync === 'function') {
      worldTerrainPromise = Cesium.createWorldTerrainAsync({
        requestVertexNormals: true,
        requestWaterMask: true,
      });
    } else if (typeof Cesium.CesiumTerrainProvider?.fromIonAssetId === 'function') {
      worldTerrainPromise = Cesium.CesiumTerrainProvider.fromIonAssetId(
        CESIUM_ION_ASSET_IDS.worldTerrain,
        { requestVertexNormals: true, requestWaterMask: true }
      );
    }
  }

  viewer.scene.requestRender();
  return { viewer, ellipsoidProvider, worldTerrainPromise };
}

export async function applyBasemapImageryAsync(params: {
  viewer: any;
  currentLayer: any;
  basemapMode: BasemapMode;
  splitDirection?: any;
  isCancelled?: () => boolean;
  onStatus?: (status: 'ok' | 'unavailable' | 'error', label: string, warning?: string | null) => void;
}): Promise<any> {
  const { viewer, currentLayer, basemapMode, isCancelled, onStatus } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return currentLayer;

  const option = getImageryOption(basemapMode);
  const ionToken = getCesiumIonToken();

  if (!ionToken || typeof Cesium.IonImageryProvider?.fromAssetId !== 'function') {
    if (currentLayer && viewer.imageryLayers.contains(currentLayer)) {
      viewer.imageryLayers.remove(currentLayer, true);
    }
    onStatus?.(
      'unavailable',
      'Cesium ion unavailable',
      'VITE_CESIUM_ION_TOKEN is required to stream Cesium ion globe imagery.'
    );
    viewer.scene.requestRender();
    return null;
  }

  if (Cesium.Ion && Cesium.Ion.defaultAccessToken !== ionToken) {
    Cesium.Ion.defaultAccessToken = ionToken;
  }

  try {
    const provider = await Cesium.IonImageryProvider.fromAssetId(option.assetId);
    if (isCancelled?.() || viewer.isDestroyed()) {
      return currentLayer;
    }

    if (currentLayer && viewer.imageryLayers.contains(currentLayer)) {
      viewer.imageryLayers.remove(currentLayer, true);
    }

    const nextLayer = viewer.imageryLayers.addImageryProvider(provider, 0);
    if (params.splitDirection !== undefined) {
      nextLayer.splitDirection = params.splitDirection;
    }

    if (provider?.errorEvent?.addEventListener) {
      let tileErrorCount = 0;
      provider.errorEvent.addEventListener(() => {
        tileErrorCount++;
        if (tileErrorCount === 3) {
          onStatus?.(
            'error',
            option.shortLabel,
            `Some Cesium ion tiles for ${option.label} (asset ${option.assetId}) failed to load.`
          );
        }
      });
    }

    onStatus?.('ok', option.shortLabel, null);
    viewer.scene.requestRender();
    return nextLayer;
  } catch {
    if (isCancelled?.() || viewer.isDestroyed()) return currentLayer;
    if (currentLayer && viewer.imageryLayers.contains(currentLayer)) {
      viewer.imageryLayers.remove(currentLayer, true);
    }
    onStatus?.(
      'error',
      'Cesium ion imagery error',
      `Failed to load ${option.label} (Cesium ion asset ${option.assetId}). Verify token scopes and network access.`
    );
    viewer.scene.requestRender();
    return null;
  }
}

export async function syncIonTilesetAsync(params: {
  viewer: any;
  currentTileset: any;
  enabled: boolean;
  kind: 'osm-buildings' | 'google-photorealistic';
  isCancelled?: () => boolean;
  onError?: (message: string | null) => void;
}): Promise<any> {
  const { viewer, currentTileset, enabled, kind, isCancelled, onError } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return null;

  if (!enabled) {
    if (currentTileset) {
      try {
        if (viewer.scene.primitives.contains(currentTileset)) {
          viewer.scene.primitives.remove(currentTileset);
        } else if (typeof currentTileset.destroy === 'function' && !currentTileset.isDestroyed?.()) {
          currentTileset.destroy();
        }
      } catch {
        // Ignore cleanup errors on already-removed tileset
      }
      viewer.scene.requestRender();
    }
    onError?.(null);
    return null;
  }

  if (currentTileset && !currentTileset.isDestroyed?.()) {
    currentTileset.show = true;
    viewer.scene.requestRender();
    onError?.(null);
    return currentTileset;
  }

  const ionToken = getCesiumIonToken();
  if (!ionToken) {
    onError?.('Cesium ion token is required to load 3D Tiles.');
    return null;
  }
  if (Cesium.Ion && Cesium.Ion.defaultAccessToken !== ionToken) {
    Cesium.Ion.defaultAccessToken = ionToken;
  }

  try {
    let tileset: any;
    if (kind === 'osm-buildings') {
      tileset =
        typeof Cesium.createOsmBuildingsAsync === 'function'
          ? await Cesium.createOsmBuildingsAsync()
          : await Cesium.Cesium3DTileset.fromIonAssetId(CESIUM_ION_ASSET_IDS.osmBuildings);
    } else {
      tileset =
        typeof Cesium.createGooglePhotorealistic3DTileset === 'function'
          ? await Cesium.createGooglePhotorealistic3DTileset()
          : await Cesium.Cesium3DTileset.fromIonAssetId(CESIUM_ION_ASSET_IDS.googlePhotorealistic3d, {
              showCreditsOnScreen: true,
            });
    }

    if (isCancelled?.() || viewer.isDestroyed()) {
      if (typeof tileset?.destroy === 'function' && !tileset.isDestroyed?.()) {
        tileset.destroy();
      }
      return null;
    }

    viewer.scene.primitives.add(tileset);
    onError?.(null);
    viewer.scene.requestRender();
    return tileset;
  } catch {
    if (!isCancelled?.()) {
      const label =
        kind === 'osm-buildings'
          ? 'Cesium OSM Buildings (asset 96188)'
          : 'Google Photorealistic 3D Tiles (asset 2275207)';
      onError?.(`Failed to load ${label} from Cesium ion.`);
    }
    return null;
  }
}

export function setGlobeSceneMode(viewer: any, mode: GlobeSceneMode): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;
  try {
    // Use instant morph (duration 0) to keep GroundPrimitives and 3D Tiles stable under requestRenderMode.
    if (mode === '3d' && viewer.scene.mode !== Cesium.SceneMode.SCENE3D) {
      viewer.scene.morphTo3D(0);
    } else if (mode === 'columbus' && viewer.scene.mode !== Cesium.SceneMode.COLUMBUS_VIEW) {
      viewer.scene.morphToColumbusView(0);
    } else if (mode === '2d' && viewer.scene.mode !== Cesium.SceneMode.SCENE2D) {
      viewer.scene.morphTo2D(0);
    }
    viewer.scene.requestRender();
  } catch {
    // Ignore morph failures on transitional frames
  }
}

export function applyGlobeEnvironment(viewer: any, options: GlobeEnvironmentOptions): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  const { enableLighting, enableShadows, enableAtmosphere, verticalExaggeration, clockIso } = options;

  viewer.scene.globe.enableLighting = enableLighting;
  viewer.shadows = enableShadows;
  if (Cesium.ShadowMode) {
    viewer.terrainShadows = enableShadows
      ? Cesium.ShadowMode.RECEIVE_ONLY
      : Cesium.ShadowMode.DISABLED;
  }
  viewer.scene.fog.enabled = enableAtmosphere;
  viewer.scene.globe.showGroundAtmosphere = enableAtmosphere;
  if (viewer.scene.skyAtmosphere) {
    viewer.scene.skyAtmosphere.show = enableAtmosphere;
  }
  if (viewer.scene.sun) {
    viewer.scene.sun.show = enableAtmosphere || enableLighting;
  }

  const clampedExag = Math.max(1, Math.min(4, Number.isFinite(verticalExaggeration) ? verticalExaggeration : 1));
  if ('verticalExaggeration' in viewer.scene) {
    viewer.scene.verticalExaggeration = clampedExag;
  } else if (viewer.scene.globe && 'terrainExaggeration' in viewer.scene.globe) {
    viewer.scene.globe.terrainExaggeration = clampedExag;
  }

  if (clockIso && viewer.clock && Cesium.JulianDate?.fromIso8601) {
    try {
      viewer.clock.currentTime = Cesium.JulianDate.fromIso8601(clockIso);
      viewer.clock.shouldAnimate = false;
    } catch {
      // Ignore malformed ISO timestamp
    }
  }

  viewer.scene.requestRender();
}

export function applySplitCompareToLayers(params: {
  viewer: any;
  enabled: boolean;
  splitPct: number;
  rightLayers: Array<any>;
}): void {
  const { viewer, enabled, splitPct, rightLayers } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  const fraction = Math.max(0.05, Math.min(0.95, splitPct / 100));
  if (viewer.scene) {
    viewer.scene.splitPosition = fraction;
  }
  const targetDir = enabled ? Cesium.SplitDirection.RIGHT : Cesium.SplitDirection.NONE;
  for (const layer of rightLayers) {
    if (layer && viewer.imageryLayers.contains(layer)) {
      layer.splitDirection = targetDir;
    }
  }
  viewer.scene.requestRender();
}

export async function searchCesiumGeocoder(
  viewer: any,
  query: string
): Promise<GeocoderResultItem[]> {
  const Cesium = getCesium();
  const trimmed = query.trim();
  if (!viewer || !Cesium || viewer.isDestroyed() || trimmed.length < 2 || !hasCesiumIonToken()) {
    return [];
  }
  if (typeof Cesium.IonGeocoderService !== 'function') {
    return [];
  }
  const ionToken = getCesiumIonToken();
  if (Cesium.Ion && Cesium.Ion.defaultAccessToken !== ionToken) {
    Cesium.Ion.defaultAccessToken = ionToken;
  }
  const service = new Cesium.IonGeocoderService({ scene: viewer.scene });
  const results = (await service.geocode(trimmed)) as GeocoderResultItem[];
  return Array.isArray(results) ? results.slice(0, 6) : [];
}

export function flyCameraToGeocoderResult(viewer: any, item: GeocoderResultItem): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed() || !item?.destination) return;
  viewer.camera.flyTo({
    destination: item.destination,
    duration: 1.5,
  });
  viewer.scene.requestRender();
}

export async function toggleElementFullscreen(el: HTMLElement | null): Promise<boolean> {
  if (!el) return false;
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return false;
    }
    if (typeof el.requestFullscreen === 'function') {
      await el.requestFullscreen();
      return true;
    }
  } catch {
    // Fullscreen can be blocked by sandboxed iframe policies
  }
  return Boolean(document.fullscreenElement);
}

export interface MeasurePoint {
  lat: number;
  lon: number;
  elevationM: number | null;
}

export function computeGeodesicDistanceMeters(points: MeasurePoint[]): number {
  const Cesium = getCesium();
  if (!Cesium || points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = Cesium.Cartographic.fromDegrees(points[i - 1].lon, points[i - 1].lat);
    const b = Cesium.Cartographic.fromDegrees(points[i].lon, points[i].lat);
    const geodesic = new Cesium.EllipsoidGeodesic(a, b);
    if (Number.isFinite(geodesic.surfaceDistance)) {
      total += geodesic.surfaceDistance;
    }
  }
  return total;
}

export function syncMeasureEntities(viewer: any, points: MeasurePoint[]): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  const existingIds = viewer.entities.values
    .map((e: { id: string }) => e.id)
    .filter((id: string) => typeof id === 'string' && id.startsWith('measure-'));
  for (const id of existingIds) {
    const ent = viewer.entities.getById(id);
    if (ent) viewer.entities.remove(ent);
  }

  if (points.length === 0) {
    viewer.scene.requestRender();
    return;
  }

  points.forEach((pt, idx) => {
    viewer.entities.add({
      id: `measure-pt-${idx}`,
      position: Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat, pt.elevationM ?? 0),
      point: {
        pixelSize: 9,
        color: Cesium.Color.fromCssColorString('#D9A441'),
        outlineColor: Cesium.Color.fromCssColorString('#020617'),
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: `${idx + 1}`,
        font: '600 12px "JetBrains Mono", monospace',
        fillColor: Cesium.Color.fromCssColorString('#fef3c7'),
        outlineColor: Cesium.Color.fromCssColorString('#020617'),
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new Cesium.Cartesian2(0, -14),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
  });

  if (points.length >= 2) {
    const positions = points.map((pt) =>
      Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat, pt.elevationM ?? 0)
    );
    viewer.entities.add({
      id: 'measure-line',
      polyline: {
        positions,
        width: 3,
        material: new Cesium.PolylineDashMaterialProperty({
          color: Cesium.Color.fromCssColorString('#D9A441'),
          dashLength: 14,
        }),
        clampToGround: true,
      },
    });
  }

  viewer.scene.requestRender();
}

function pickSurfaceCartesian(viewer: any, Cesium: any, screenPos: any): any {
  if (viewer.scene.globe?.show && viewer.scene.mode !== Cesium.SceneMode.SCENE2D) {
    const ray = viewer.camera.getPickRay(screenPos);
    if (ray) {
      const globePos = viewer.scene.globe.pick(ray, viewer.scene);
      if (Cesium.defined(globePos)) return globePos;
    }
  }
  if (!viewer.scene.globe?.show && viewer.scene.pickPositionSupported) {
    const pickedPos = viewer.scene.pickPosition(screenPos);
    if (Cesium.defined(pickedPos)) return pickedPos;
  }
  return viewer.camera.pickEllipsoid(screenPos, Cesium.Ellipsoid.WGS84);
}

export function mountAdm0Outlines(viewer: any): () => void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return () => {};

  let cancelled = false;
  const addedIds: string[] = [];
  const colorByIso: Record<string, string> = {
    BWA: 'rgba(59, 130, 246, 0.85)',
    NAM: 'rgba(148, 163, 184, 0.42)',
    ZAF: 'rgba(148, 163, 184, 0.42)',
    ZMB: 'rgba(16, 185, 129, 0.42)',
    ZWE: 'rgba(245, 158, 11, 0.42)',
    MOZ: 'rgba(239, 68, 68, 0.36)',
  };

  fetch('/geo/botswana-adm0.geojson')
    .then((res) => (res.ok ? res.json() : null))
    .then(
      (
        fc: {
          features?: Array<{
            properties?: { shapeISO?: string; shapeName?: string };
            geometry?: { type?: string; coordinates?: unknown };
          }>;
        } | null
      ) => {
        if (cancelled || !fc?.features || viewer.isDestroyed()) return;
        for (const feat of fc.features) {
          const iso = String(feat.properties?.shapeISO || 'UNK');
          const name = String(feat.properties?.shapeName || iso);
          const geom = feat.geometry;
          if (!geom?.coordinates) continue;
          const polygons =
            geom.type === 'Polygon'
              ? [geom.coordinates as number[][][]]
              : geom.type === 'MultiPolygon'
              ? (geom.coordinates as number[][][][])
              : [];
          polygons.forEach((rings, idx) => {
            const rawRing = rings[0];
            if (!Array.isArray(rawRing) || rawRing.length < 4) return;
            const cleanRing: number[][] = [];
            for (const pt of rawRing) {
              if (!Array.isArray(pt) || pt.length < 2) continue;
              const lon = Number(pt[0]);
              const lat = Number(pt[1]);
              if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
              const prev = cleanRing[cleanRing.length - 1];
              if (prev && Math.abs(prev[0] - lon) < 1e-7 && Math.abs(prev[1] - lat) < 1e-7) continue;
              cleanRing.push([lon, lat]);
            }
            if (cleanRing.length < 3) return;
            const id = `adm0-${iso}-${idx}`;
            if (viewer.entities.getById(id)) return;
            addedIds.push(id);
            viewer.entities.add({
              id,
              name: `${name} Boundary`,
              polyline: {
                positions: Cesium.Cartesian3.fromDegreesArray(
                  cleanRing.flatMap(([lon, lat]) => [lon, lat])
                ),
                width: iso === 'BWA' ? 2.2 : 1.5,
                material: new Cesium.PolylineDashMaterialProperty({
                  color: Cesium.Color.fromCssColorString(
                    colorByIso[iso] ?? 'rgba(148, 163, 184, 0.4)'
                  ),
                  dashLength: 10,
                }),
                clampToGround: true,
              },
            });
          });
        }
        viewer.scene.requestRender();
      }
    )
    .catch(() => {});

  return () => {
    cancelled = true;
    if (!viewer.isDestroyed()) {
      addedIds.forEach((id) => {
        const e = viewer.entities.getById(id);
        if (e) viewer.entities.remove(e);
      });
    }
  };
}

export function flyCameraToBotswana(viewer: any): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-90),
      roll: 0,
    },
    duration: 1.4,
  });
  viewer.scene.requestRender();
}

export function flyCameraToBbox(
  viewer: any,
  bbox?: [number, number, number, number]
): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || !bbox || viewer.isDestroyed()) return;
  const [west, south, east, north] = bbox;
  const spanDeg = Math.max(east - west, north - south);
  const height = spanDeg < 0.15 ? 24000 : spanDeg > 0.7 ? 185000 : 115000;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees((west + east) / 2, (south + north) / 2, height),
    duration: 1.4,
  });
  viewer.scene.requestRender();
}

export function flyCameraToDam(viewer: any): void {
  flyCameraToBbox(viewer, computeGeometryBbox(DE_AFRICA_GABORONE_DAM_WATERBODY.geometry));
}

export function flyCameraToCatchment(viewer: any): void {
  flyCameraToBbox(viewer, [25.24, -25.57, 26.15, -24.44]);
}

export function flyCameraToWofsAoi(viewer: any, targetAoiId: WofsAoiId): void {
  const aoi = AOI_REGISTRY.find((item) => item.id === targetAoiId);
  if (aoi) flyCameraToBbox(viewer, aoi.bbox);
}

export function flyCameraToAsset(viewer: any, lon: number, lat: number): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;
  const is2D = viewer.scene.mode === Cesium.SceneMode.SCENE2D;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(lon, is2D ? lat : lat - 0.95, 140000),
    duration: 1.5,
    orientation: is2D
      ? undefined
      : {
          heading: Cesium.Math.toRadians(0),
          pitch: Cesium.Math.toRadians(-38),
          roll: 0,
        },
  });
  viewer.scene.requestRender();
}

export function captureMapSnapshotPng(
  viewer: any,
  meta: { label: string; filename: string }
): boolean {
  if (!viewer || viewer.isDestroyed()) return false;
  try {
    viewer.scene.render();
    const glCanvas = viewer.canvas as HTMLCanvasElement;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = glCanvas.width || 1280;
    outCanvas.height = glCanvas.height || 720;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return false;

    ctx.drawImage(glCanvas, 0, 0, outCanvas.width, outCanvas.height);

    const padX = 16;
    const barH = 34;
    const text = `DigiTwin XR — GCDTP | ${meta.label} | Cesium ion`;
    ctx.font = '600 13px "DM Sans", sans-serif';
    const textW = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(2, 6, 23, 0.86)';
    ctx.fillRect(14, outCanvas.height - barH - 14, textW + padX * 2, barH);
    ctx.strokeStyle = 'rgba(27, 127, 121, 0.7)';
    ctx.lineWidth = 1;
    ctx.strokeRect(14, outCanvas.height - barH - 14, textW + padX * 2, barH);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(text, 14 + padX, outCanvas.height - 14 - 12);

    const dataUrl = outCanvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = meta.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  }
}

export function attachViewerInteractionHandlers(params: {
  viewer: any;
  isMeasureMode?: () => boolean;
  onMeasurePoint?: (point: MeasurePoint) => void;
  onMeasureClear?: () => void;
  onPickStringId: (pickedId: string) => void;
  onPickAssetData: (assetData: any) => void;
  onPickFireHotspot?: (fireData: any) => void;
  onPickSplatModelId?: (modelId: string) => void;
  onHoverAsset: (assetData: any, pos: { x: number; y: number } | null) => void;
  onCursorCoords: (coords: CursorCoords) => void;
  onCameraAltitudeKm: (km: number) => void;
  onDeclutter: () => void;
}): () => void {
  const {
    viewer,
    isMeasureMode,
    onMeasurePoint,
    onMeasureClear,
    onPickStringId,
    onPickAssetData,
    onPickFireHotspot,
    onPickSplatModelId,
    onHoverAsset,
    onCursorCoords,
    onCameraAltitudeKm,
    onDeclutter,
  } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return () => {};

  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  handler.setInputAction((movement: { position: any }) => {
    if (isMeasureMode?.()) {
      const pos = pickSurfaceCartesian(viewer, Cesium, movement.position);
      if (Cesium.defined(pos)) {
        const carto = Cesium.Cartographic.fromCartesian(pos);
        const sampled = viewer.scene.globe?.getHeight?.(carto);
        const elevationM =
          typeof sampled === 'number' && Number.isFinite(sampled)
            ? Math.round(sampled)
            : Number.isFinite(carto.height)
            ? Math.round(carto.height)
            : null;
        onMeasurePoint?.({
          lat: Number(Cesium.Math.toDegrees(carto.latitude).toFixed(5)),
          lon: Number(Cesium.Math.toDegrees(carto.longitude).toFixed(5)),
          elevationM,
        });
      }
      return;
    }

    const picked = viewer.scene.pick(movement.position);
    if (Cesium.defined(picked) && picked.id) {
      if (typeof picked.id === 'string') {
        onPickStringId(picked.id);
        return;
      }
      const splatModelId = picked.id.properties?.splatModelId?.getValue?.();
      if (typeof splatModelId === 'string' && splatModelId) {
        onPickSplatModelId?.(splatModelId);
        return;
      }
      const fireData = picked.id.properties?.fireHotspotData?.getValue?.();
      if (fireData) {
        onPickFireHotspot?.(fireData);
        return;
      }
      const assetData = picked.id.properties?.assetData?.getValue?.();
      if (assetData) onPickAssetData(assetData);
    }
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  handler.setInputAction(() => {
    if (isMeasureMode?.()) {
      onMeasureClear?.();
    }
  }, Cesium.ScreenSpaceEventType.RIGHT_CLICK);

  handler.setInputAction((movement: { endPosition: { x: number; y: number } }) => {
    const pos = pickSurfaceCartesian(viewer, Cesium, movement.endPosition);
    if (Cesium.defined(pos)) {
      const carto = Cesium.Cartographic.fromCartesian(pos);
      const sampled = viewer.scene.globe?.show ? viewer.scene.globe.getHeight?.(carto) : carto.height;
      const elevationM =
        typeof sampled === 'number' && Number.isFinite(sampled) && Math.abs(sampled) > 0.05
          ? Math.round(sampled)
          : null;
      onCursorCoords({
        lat: Number(Cesium.Math.toDegrees(carto.latitude).toFixed(4)),
        lon: Number(Cesium.Math.toDegrees(carto.longitude).toFixed(4)),
        elevationM,
      });
    }
    if (isMeasureMode?.()) {
      onHoverAsset(null, null);
      return;
    }
    const picked = viewer.scene.pick(movement.endPosition);
    if (Cesium.defined(picked) && picked.id && typeof picked.id !== 'string') {
      const assetData = picked.id.properties?.assetData?.getValue?.();
      if (assetData) {
        onHoverAsset(assetData, { x: movement.endPosition.x, y: movement.endPosition.y });
        return;
      }
    }
    onHoverAsset(null, null);
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

  let rafId = 0;
  const onCamChange = () => {
    const carto = viewer.camera.positionCartographic;
    if (carto && Number.isFinite(carto.height)) {
      onCameraAltitudeKm(Math.max(0, Math.round(carto.height / 1000)));
    }
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => onDeclutter());
  };
  viewer.camera.changed.addEventListener(onCamChange);

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    handler.destroy();
    if (!viewer.isDestroyed()) {
      viewer.camera.changed.removeEventListener(onCamChange);
    }
  };
}

export function flyToNamedTarget(
  viewer: any,
  targetName: string,
  onSelectAssetMatch: (targetLower: string) => void
): void {
  const target = targetName.toLowerCase();
  if (target === 'botswana' || target === 'regional') {
    flyCameraToBotswana(viewer);
    return;
  }
  if (target === 'gaborone-dam') {
    flyCameraToDam(viewer);
    return;
  }
  if (target === 'notwane' || target === 'catchment') {
    flyCameraToCatchment(viewer);
    return;
  }
  onSelectAssetMatch(target);
}
