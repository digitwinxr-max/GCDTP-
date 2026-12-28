/* eslint-disable @typescript-eslint/no-explicit-any */
import { computeGeometryBbox } from '../data/aoiRegistry';
import type { GeoJsonPolygonGeometry } from '../types/gcdtp';

export type BasemapMode = 'satellite' | 'topo' | 'dark' | 'light';

export type GlobeSceneMode = '3d' | '2d';

export interface GlobeEnvironmentOptions {
  enableLighting: boolean;
  enableShadows: boolean;
  enableAtmosphere: boolean;
  verticalExaggeration: number;
  clockIso?: string | null;
}

export interface GeocoderResultItem {
  displayName: string;
  lon: number;
  lat: number;
  extent?: [number, number, number, number];
}

export interface CursorCoords {
  lat: number;
  lon: number;
  elevationM: number | null;
}

export interface MeasurePoint {
  lat: number;
  lon: number;
  elevationM: number | null;
}

export const DEFAULT_CAMERA_LIMITS = {
  minZoomM: 150,
  maxZoomM: 24_000_000,
} as const;

export function isViewAlive(view: any): boolean {
  if (!view) return false;
  if (typeof view.isDestroyed === 'function') return !view.isDestroyed();
  return !view.destroyed;
}

export function isValidGeoCoordinate(lon: unknown, lat: unknown): boolean {
  return (
    typeof lon === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    lon >= -180 &&
    lon <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function isValidBbox(bbox: unknown): bbox is [number, number, number, number] {
  if (!Array.isArray(bbox) || bbox.length !== 4) return false;
  const [west, south, east, north] = bbox;
  return (
    isValidGeoCoordinate(west, south) &&
    isValidGeoCoordinate(east, north) &&
    west <= east &&
    south <= north
  );
}

export function altitudeMetersToZoom(altM: number): number {
  const safe = Math.max(250, Math.min(20_000_000, Number.isFinite(altM) ? altM : 2_250_000));
  const raw = Math.log2(40_075_000 / safe) + 1;
  return Number(Math.max(2, Math.min(18, raw)).toFixed(2));
}

export function scaleToAltitudeKm(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1800;
  return Math.max(0, Math.round(scale / 3500));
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

function haversineMeters(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6_371_008.8;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function computeGeodesicDistanceMeters(points: MeasurePoint[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(points[i - 1].lon, points[i - 1].lat, points[i].lon, points[i].lat);
  }
  return total;
}

export function flyCameraToBotswana(view: any): void {
  if (!isViewAlive(view) || typeof view.goTo !== 'function') return;
  void view
    .goTo(
      view.type === '2d'
        ? { center: [23.8, -22.3], zoom: 6 }
        : { center: [23.8, -22.3], zoom: 5.5, tilt: 0, heading: 0 },
      { duration: 1200 }
    )
    .catch(() => {});
}

export function flyCameraToBbox(view: any, bbox?: [number, number, number, number]): void {
  if (!isViewAlive(view) || typeof view.goTo !== 'function' || !isValidBbox(bbox)) return;
  const [west, south, east, north] = bbox;
  const spanDeg = Math.max(east - west, north - south, 0.05);
  const zoom = Math.max(4, Math.min(14, Math.round(9 - Math.log2(spanDeg))));
  void view
    .goTo(
      view.type === '2d'
        ? { center: [(west + east) / 2, (south + north) / 2], zoom }
        : { center: [(west + east) / 2, (south + north) / 2], zoom, tilt: 28, heading: 0 },
      { duration: 1100 }
    )
    .catch(() => {});
}

function distancePointToBboxMeters(
  lon: number,
  lat: number,
  bbox: [number, number, number, number]
): number {
  const [west, south, east, north] = bbox;
  const cLon = Math.max(west, Math.min(east, lon));
  const cLat = Math.max(south, Math.min(north, lat));
  return haversineMeters(lon, lat, cLon, cLat);
}

function bboxBoundingRadiusFromPointMeters(
  lon: number,
  lat: number,
  bbox: [number, number, number, number]
): number {
  const [west, south, east, north] = bbox;
  const corners: Array<[number, number]> = [
    [west, south],
    [east, south],
    [west, north],
    [east, north],
  ];
  let maxDist = 0;
  for (const [cLon, cLat] of corners) {
    const d = haversineMeters(lon, lat, cLon, cLat);
    if (d > maxDist) maxDist = d;
  }
  return maxDist;
}

export interface AssetNavigationTarget {
  lon?: number | null;
  lat?: number | null;
  id?: string;
  sector?: string | null;
  type?: string | null;
  bbox?: [number, number, number, number] | null;
  footprintGeometry?: GeoJsonPolygonGeometry | null;
  aoiBbox?: [number, number, number, number] | null;
}

export interface AssetNavigationPlan {
  lon: number;
  lat: number;
  radiusM: number;
  range3DM: number;
  range2DM: number;
  tilt3DDeg: number;
  headingDeg: number;
  zoom3D: number;
  zoom2D: number;
  durationMs: number;
  basis: 'bbox' | 'footprint' | 'aoi' | 'sector' | 'default';
}

export function resolveAssetNavigationPlan(
  target: AssetNavigationTarget
): AssetNavigationPlan | null {
  if (!target || !isValidGeoCoordinate(target.lon, target.lat)) {
    return null;
  }
  const lon = target.lon as number;
  const lat = target.lat as number;
  const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

  const candidates: Array<{
    basis: 'bbox' | 'footprint' | 'aoi';
    bbox: [number, number, number, number] | null;
    requireProximity: boolean;
  }> = [
    { basis: 'bbox', bbox: isValidBbox(target.bbox) ? target.bbox : null, requireProximity: false },
    {
      basis: 'footprint',
      bbox: target.footprintGeometry ? computeGeometryBbox(target.footprintGeometry) : null,
      requireProximity: true,
    },
    {
      basis: 'aoi',
      bbox: isValidBbox(target.aoiBbox) ? target.aoiBbox : null,
      requireProximity: true,
    },
  ];

  for (const cand of candidates) {
    if (!isValidBbox(cand.bbox)) continue;
    if (cand.requireProximity && distancePointToBboxMeters(lon, lat, cand.bbox) > 15_000) {
      continue;
    }
    const rawRadius = bboxBoundingRadiusFromPointMeters(lon, lat, cand.bbox);
    if (rawRadius > 0) {
      const radiusM = clamp(Math.round(rawRadius), 150, 75_000);
      const range3DM = clamp(Math.round(radiusM * 2.6), 1_500, 180_000);
      const range2DM = clamp(Math.round(radiusM * 3.0), 2_000, 250_000);
      return {
        lon,
        lat,
        radiusM,
        range3DM,
        range2DM,
        tilt3DDeg: 48,
        headingDeg: 0,
        zoom3D: altitudeMetersToZoom(range3DM),
        zoom2D: altitudeMetersToZoom(range2DM),
        durationMs: 1200,
        basis: cand.basis,
      };
    }
  }

  const descriptor = `${target.sector ?? ''} ${target.type ?? ''}`.toLowerCase();
  let range3DM = 5_000;
  let range2DM = 6_800;
  let radiusM = 600;
  let basis: 'sector' | 'default' = 'default';

  if (/energy|power|mining|transport|bridge|border/.test(descriptor)) {
    range3DM = 4_500;
    range2DM = 6_000;
    radiusM = 500;
    basis = 'sector';
  } else if (/reservoir|dam/.test(descriptor)) {
    range3DM = 6_000;
    range2DM = 8_000;
    radiusM = 800;
    basis = 'sector';
  } else if (/urban|city|district|logistics/.test(descriptor)) {
    range3DM = 8_000;
    range2DM = 11_000;
    radiusM = 1_200;
    basis = 'sector';
  } else if (/basin|catchment|ecology|wetland|floodplain|river/.test(descriptor)) {
    range3DM = 18_000;
    range2DM = 24_000;
    radiusM = 3_000;
    basis = 'sector';
  }

  return {
    lon,
    lat,
    radiusM,
    range3DM,
    range2DM,
    tilt3DDeg: 48,
    headingDeg: 0,
    zoom3D: altitudeMetersToZoom(range3DM),
    zoom2D: altitudeMetersToZoom(range2DM),
    durationMs: 1200,
    basis,
  };
}

export function flyCameraToAsset(
  view: any,
  targetOrLon: AssetNavigationTarget | number,
  latArg?: number
): boolean {
  if (!isViewAlive(view) || typeof view.goTo !== 'function') return false;
  const target: AssetNavigationTarget =
    typeof targetOrLon === 'number' ? { lon: targetOrLon, lat: latArg } : targetOrLon;
  const plan = resolveAssetNavigationPlan(target);
  if (!plan) return false;

  const is2D = view.type === '2d';
  void view
    .goTo(
      is2D
        ? { center: [plan.lon, plan.lat], zoom: plan.zoom2D }
        : {
            center: [plan.lon, plan.lat],
            zoom: plan.zoom3D,
            tilt: plan.tilt3DDeg,
            heading: plan.headingDeg,
          },
      { duration: plan.durationMs }
    )
    .catch(() => {});
  return true;
}
