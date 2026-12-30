/* eslint-disable @typescript-eslint/no-explicit-any */
import { AOI_REGISTRY, computeGeometryBbox } from '../data/aoiRegistry';
import { DE_AFRICA_GABORONE_DAM_WATERBODY } from '../data/gaboroneNotwaneHydro';
import type { WofsAoiId } from '../types/gcdtp';
import {
  resolveAssetNavigationPlan,
  type BasemapMode,
  type GeocoderResultItem,
  type GlobeSceneMode,
} from './viewer';

export const CESIUM_CDN_BASE =
  'https://cesium.com/downloads/cesiumjs/releases/1.118/Build/Cesium';

export interface CesiumBasemapOption {
  id: BasemapMode;
  label: string;
  shortLabel: string;
  description: string;
  url: string;
  credit: string;
  maxLevel: number;
  subdomains?: string[];
  tms?: boolean;
}

// Public zero-key open basemaps used as default/fallback when Cesium ion is unconfigured.
export const CESIUM_BASEMAP_OPTIONS: CesiumBasemapOption[] = [
  {
    id: 'satellite',
    label: 'Sentinel-2 Cloudless',
    shortLabel: 'S2 Cloudless',
    description: 'EOX Sentinel-2 cloudless global satellite mosaic (CC BY 4.0)',
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg',
    credit: 'Sentinel-2 cloudless by EOX (CC BY 4.0)',
    maxLevel: 15,
  },
  {
    id: 'topo',
    label: 'OpenTopoMap',
    shortLabel: 'Topo Map',
    description: 'Topographic contours, rivers, and roads from OpenStreetMap',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    credit: '© OpenTopoMap (CC-BY-SA) · © OpenStreetMap contributors',
    subdomains: ['a', 'b', 'c'],
    maxLevel: 16,
  },
  {
    id: 'dark',
    label: 'CARTO Dark Matter',
    shortLabel: 'Dark Canvas',
    description: 'Low-glare dark basemap for climate and hazard risk overlays',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
    credit: '© CARTO · © OpenStreetMap contributors',
    subdomains: ['a', 'b', 'c', 'd'],
    maxLevel: 18,
  },
  {
    id: 'light',
    label: 'CARTO Positron',
    shortLabel: 'Light Canvas',
    description: 'Clean light cartographic canvas from CARTO & OpenStreetMap',
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
    credit: '© CARTO · © OpenStreetMap contributors',
    subdomains: ['a', 'b', 'c', 'd'],
    maxLevel: 18,
  },
];

export const CESIUM_ION_ASSETS = {
  worldTerrain: 1,
  bingAerial: 2,
  bingAerialLabels: 3,
  bingRoad: 4,
  earthAtNight: 3812,
  sentinel2: 3954,
  osmBuildings: 96188,
} as const;

export function getCesiumIonToken(): string {
  try {
    return ((import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined) || '').trim();
  } catch {
    return '';
  }
}

export function hasCesiumIonToken(): boolean {
  return getCesiumIonToken().length > 0;
}

export function getCesiumBasemapOptions(ionActive: boolean): CesiumBasemapOption[] {
  if (!ionActive) return CESIUM_BASEMAP_OPTIONS;
  return CESIUM_BASEMAP_OPTIONS.map((opt) =>
    opt.id === 'satellite'
      ? {
          ...opt,
          label: 'Bing Maps Aerial (Ion)',
          shortLabel: 'Bing Aerial',
          description: 'High-resolution global satellite imagery with labels via Cesium ion',
          credit: 'Bing Maps · Cesium ion',
        }
      : opt
  );
}

let cesiumPromise: Promise<any> | null = null;

export function getLoadedCesium(): any | null {
  if (typeof window === 'undefined') return null;
  const c = (window as any).Cesium;
  return c && typeof c.Viewer === 'function' ? c : null;
}

export function loadCesiumLibrary(timeoutMs = 25000): Promise<any> {
  const existing = getLoadedCesium();
  if (existing) return Promise.resolve(existing);
  if (cesiumPromise) return cesiumPromise;

  cesiumPromise = new Promise<any>((resolve, reject) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      cesiumPromise = null;
      reject(new Error('CesiumJS requires a browser environment.'));
      return;
    }

    (window as any).CESIUM_BASE_URL = `${CESIUM_CDN_BASE}/`;

    const cssId = 'gcdtp-cesium-widgets-css';
    if (!document.getElementById(cssId)) {
      const link = document.createElement('link');
      link.id = cssId;
      link.rel = 'stylesheet';
      link.href = `${CESIUM_CDN_BASE}/Widgets/widgets.css`;
      document.head.appendChild(link);
    }

    let settled = false;
    const finish = (err?: Error, lib?: any) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (err) {
        cesiumPromise = null;
        reject(err);
      } else {
        resolve(lib);
      }
    };

    const timer = window.setTimeout(() => {
      finish(new Error('CesiumJS 1.118 CDN timed out while loading.'));
    }, timeoutMs);

    const scriptId = 'gcdtp-cesium-js';
    const existingScript = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (existingScript) {
      const check = () => {
        const lib = getLoadedCesium();
        if (lib) {
          finish(undefined, lib);
          return;
        }
        if (!settled) window.setTimeout(check, 80);
      };
      check();
      return;
    }

    const script = document.createElement('script');
    script.id = scriptId;
    script.src = `${CESIUM_CDN_BASE}/Cesium.js`;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      const lib = getLoadedCesium();
      if (lib) {
        finish(undefined, lib);
      } else {
        finish(new Error('CesiumJS loaded but Viewer constructor is unavailable.'));
      }
    };
    script.onerror = () => {
      script.remove();
      finish(new Error('Failed to load CesiumJS 1.118 from cesium.com CDN.'));
    };
    document.head.appendChild(script);
  });

  return cesiumPromise;
}

export function getCesiumBasemapOption(mode: BasemapMode): CesiumBasemapOption {
  return CESIUM_BASEMAP_OPTIONS.find((opt) => opt.id === mode) ?? CESIUM_BASEMAP_OPTIONS[0];
}

export function createCesiumBasemapProvider(Cesium: any, mode: BasemapMode): any {
  const opt = getCesiumBasemapOption(mode);
  return new Cesium.UrlTemplateImageryProvider({
    url: opt.url,
    credit: opt.credit,
    maximumLevel: opt.maxLevel,
    ...(opt.subdomains ? { subdomains: opt.subdomains } : {}),
  });
}

export async function createCesiumBasemapProviderAsync(
  Cesium: any,
  mode: BasemapMode
): Promise<any> {
  const token = getCesiumIonToken();
  if (token && mode === 'satellite' && typeof Cesium.IonImageryProvider?.fromAssetId === 'function') {
    Cesium.Ion.defaultAccessToken = token;
    try {
      return await Cesium.IonImageryProvider.fromAssetId(CESIUM_ION_ASSETS.bingAerialLabels);
    } catch {
      try {
        return await Cesium.IonImageryProvider.fromAssetId(CESIUM_ION_ASSETS.sentinel2);
      } catch {
        // fall through to zero-key EOX Sentinel-2 Cloudless
      }
    }
  }
  return createCesiumBasemapProvider(Cesium, mode);
}

export async function createCesiumWorldTerrain(Cesium: any): Promise<any | null> {
  const token = getCesiumIonToken();
  if (!token) return null;
  Cesium.Ion.defaultAccessToken = token;
  if (typeof Cesium.createWorldTerrainAsync === 'function') {
    return Cesium.createWorldTerrainAsync({
      requestVertexNormals: true,
      requestWaterMask: true,
    });
  }
  if (typeof Cesium.CesiumTerrainProvider?.fromIonAssetId === 'function') {
    return Cesium.CesiumTerrainProvider.fromIonAssetId(CESIUM_ION_ASSETS.worldTerrain, {
      requestVertexNormals: true,
      requestWaterMask: true,
    });
  }
  return null;
}

export async function createCesiumOsmBuildings(Cesium: any): Promise<any | null> {
  const token = getCesiumIonToken();
  if (!token) return null;
  Cesium.Ion.defaultAccessToken = token;
  if (typeof Cesium.createOsmBuildingsAsync === 'function') {
    return Cesium.createOsmBuildingsAsync();
  }
  if (typeof Cesium.Cesium3DTileset?.fromIonAssetId === 'function') {
    return Cesium.Cesium3DTileset.fromIonAssetId(CESIUM_ION_ASSETS.osmBuildings);
  }
  return null;
}

export async function searchCesiumGeocoder(query: string): Promise<GeocoderResultItem[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const token = getCesiumIonToken();
  if (token) {
    try {
      const url = `https://api.cesium.com/v1/geocode/search?text=${encodeURIComponent(trimmed)}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          features?: Array<{
            properties?: { label?: string };
            bbox?: [number, number, number, number];
            geometry?: { coordinates?: [number, number] };
          }>;
        };
        if (Array.isArray(data.features) && data.features.length > 0) {
          const items = data.features
            .map((feat) => {
              const bbox =
                Array.isArray(feat.bbox) &&
                feat.bbox.length === 4 &&
                feat.bbox.every((n) => Number.isFinite(n))
                  ? (feat.bbox as [number, number, number, number])
                  : undefined;
              const coords = feat.geometry?.coordinates;
              const lon =
                Array.isArray(coords) && Number.isFinite(coords[0])
                  ? coords[0]
                  : bbox
                  ? (bbox[0] + bbox[2]) / 2
                  : NaN;
              const lat =
                Array.isArray(coords) && Number.isFinite(coords[1])
                  ? coords[1]
                  : bbox
                  ? (bbox[1] + bbox[3]) / 2
                  : NaN;
              if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
              return {
                displayName: feat.properties?.label || `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
                lon,
                lat,
                extent: bbox,
              } as GeocoderResultItem;
            })
            .filter((x): x is GeocoderResultItem => Boolean(x));
          if (items.length > 0) return items;
        }
      }
    } catch {
      // fall back to Nominatim below
    }
  }
  return searchNominatimGeocoder(trimmed);
}

export async function searchNominatimGeocoder(query: string): Promise<GeocoderResultItem[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const params = new URLSearchParams({
    q: trimmed,
    format: 'jsonv2',
    limit: '6',
    viewbox: '10,-7,42,-36',
    bounded: '0',
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`OpenStreetMap Nominatim geocoder failed (HTTP ${res.status})`);
  }
  const rows = (await res.json()) as Array<{
    display_name?: string;
    lon?: string;
    lat?: string;
    boundingbox?: [string, string, string, string];
  }>;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => {
      const lon = Number(row.lon);
      const lat = Number(row.lat);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
      let extent: [number, number, number, number] | undefined;
      if (Array.isArray(row.boundingbox) && row.boundingbox.length === 4) {
        const s = Number(row.boundingbox[0]);
        const n = Number(row.boundingbox[1]);
        const w = Number(row.boundingbox[2]);
        const e = Number(row.boundingbox[3]);
        if ([w, s, e, n].every(Number.isFinite)) extent = [w, s, e, n];
      }
      return {
        displayName: row.display_name || `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
        lon,
        lat,
        extent,
      } as GeocoderResultItem;
    })
    .filter((x): x is GeocoderResultItem => Boolean(x));
}

export function isCesiumViewerAlive(viewer: any): boolean {
  return Boolean(viewer && typeof viewer.isDestroyed === 'function' && !viewer.isDestroyed());
}

export function zoomToAltitudeM(zoom: number): number {
  const safe = Math.max(2, Math.min(18, Number.isFinite(zoom) ? zoom : 6));
  return Math.max(250, Math.min(18_000_000, Math.round(40_075_000 / Math.pow(2, safe - 1))));
}

export function flyCesiumToBotswana(Cesium: any, viewer: any, duration = 1.2): void {
  if (!isCesiumViewerAlive(viewer)) return;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 2_250_000),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-90),
      roll: 0,
    },
    duration,
  });
}

/** Frames the 16 official SADC member states including Comoros, Madagascar, Mauritius, and Seychelles. */
export function flyCesiumToSadc(Cesium: any, viewer: any, duration = 1.4): void {
  if (!isCesiumViewerAlive(viewer)) return;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(31.5, -16.5, 8_400_000),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-90),
      roll: 0,
    },
    duration,
  });
}

export function flyCesiumToBbox(
  Cesium: any,
  viewer: any,
  bbox: [number, number, number, number],
  duration = 1.1
): void {
  if (!isCesiumViewerAlive(viewer)) return;
  const [west, south, east, north] = bbox;
  if (![west, south, east, north].every(Number.isFinite)) return;
  const padLon = Math.max(0.015, (east - west) * 0.25);
  const padLat = Math.max(0.015, (north - south) * 0.25);
  viewer.camera.flyTo({
    destination: Cesium.Rectangle.fromDegrees(
      Math.max(-180, west - padLon),
      Math.max(-89, south - padLat),
      Math.min(180, east + padLon),
      Math.min(89, north + padLat)
    ),
    duration,
  });
}

export function flyCesiumToDam(Cesium: any, viewer: any): void {
  const bbox = computeGeometryBbox(DE_AFRICA_GABORONE_DAM_WATERBODY.geometry);
  if (bbox) flyCesiumToBbox(Cesium, viewer, bbox, 1.2);
}

export function flyCesiumToCatchment(Cesium: any, viewer: any): void {
  const aoi = AOI_REGISTRY.find((entry) => entry.id === 'hydrosheds-notwane-catchment');
  if (aoi?.bbox) {
    flyCesiumToBbox(Cesium, viewer, aoi.bbox, 1.2);
  }
}

export function flyCesiumToWofsAoi(Cesium: any, viewer: any, aoiId: WofsAoiId): void {
  const aoi = AOI_REGISTRY.find((entry) => entry.id === aoiId);
  if (aoi?.bbox) flyCesiumToBbox(Cesium, viewer, aoi.bbox, 1.2);
}

export function flyCesiumToAsset(
  Cesium: any,
  viewer: any,
  target: {
    id?: string;
    lon: number;
    lat: number;
    sector?: string;
    type?: string;
    bbox?: [number, number, number, number] | null;
    aoiBbox?: [number, number, number, number] | null;
    footprintBbox?: [number, number, number, number] | null;
  }
): boolean {
  if (!isCesiumViewerAlive(viewer)) return false;
  const plan = resolveAssetNavigationPlan(target);
  if (!plan) return false;
  const altM = zoomToAltitudeM(plan.zoom3D);
  const is3D = viewer.scene.mode === Cesium.SceneMode.SCENE3D;
  if (is3D) {
    const pitchDeg = -58;
    const offsetLatDeg = (Math.cos((Math.abs(pitchDeg) * Math.PI) / 180) * altM * 0.4) / 111_320;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(plan.lon, plan.lat - offsetLatDeg, altM),
      orientation: {
        heading: 0,
        pitch: Cesium.Math.toRadians(pitchDeg),
        roll: 0,
      },
      duration: 1.2,
    });
  } else {
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(plan.lon, plan.lat, altM),
      duration: 1.0,
    });
  }
  return true;
}

export function flyCesiumToFire(
  Cesium: any,
  viewer: any,
  fire: { lon: number; lat: number }
): boolean {
  if (!isCesiumViewerAlive(viewer)) return false;
  if (!Number.isFinite(fire.lon) || !Number.isFinite(fire.lat)) return false;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(fire.lon, fire.lat, 55_000),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-90),
      roll: 0,
    },
    duration: 1.1,
  });
  return true;
}

export function flyCesiumToModel(
  Cesium: any,
  viewer: any,
  lon: number,
  lat: number,
  heightOffsetM = 0
): void {
  if (!isCesiumViewerAlive(viewer) || !Number.isFinite(lon) || !Number.isFinite(lat)) return;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat - 0.0025, Math.max(250, heightOffsetM + 350)),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-45),
      roll: 0,
    },
    duration: 1.1,
  });
}

export function applyCesiumSceneMode(Cesium: any, viewer: any, mode: GlobeSceneMode): void {
  if (!isCesiumViewerAlive(viewer)) return;
  if (mode === '2d') {
    if (viewer.scene.mode !== Cesium.SceneMode.SCENE2D) {
      viewer.scene.morphTo2D(0.6);
    }
  } else if (viewer.scene.mode !== Cesium.SceneMode.SCENE3D) {
    viewer.scene.morphTo3D(0.6);
  }
}

export function readCesiumAltitudeKm(Cesium: any, viewer: any): number {
  if (!isCesiumViewerAlive(viewer)) return 1800;
  try {
    const carto = Cesium.Cartographic.fromCartesian(viewer.camera.positionWC);
    if (carto && Number.isFinite(carto.height)) {
      return Math.max(0, Math.round(carto.height / 1000));
    }
  } catch {
    // ignore
  }
  return 1800;
}
