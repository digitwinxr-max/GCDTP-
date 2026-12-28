import type { PolygonLayerId, PolygonRiskRecord } from '../types/gcdtp';
import type { PolygonColorMetric } from './colorRamps';

export interface StaticGeoFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: {
    type: 'Polygon' | 'MultiPolygon' | 'LineString' | 'MultiLineString';
    coordinates: unknown;
  } | null;
}

export interface StaticGeoCollection {
  type: 'FeatureCollection';
  features: StaticGeoFeature[];
}

export type StaticGeoFileKey =
  | 'h3-res4'
  | 'h3-res5'
  | 'catchments'
  | 'adm1'
  | 'rivers'
  | 'asset-footprints';

const FILE_PATHS: Record<StaticGeoFileKey, string> = {
  'h3-res4': '/geo/h3-botswana-res4.geojson',
  'h3-res5': '/geo/h3-botswana-res5.geojson',
  catchments: '/geo/catchments-hydrobasins.geojson',
  adm1: '/geo/botswana-adm1.geojson',
  rivers: '/geo/rivers-hydrorivers.geojson',
  'asset-footprints': '/api/footprints',
};

const geoJsonCache = new Map<StaticGeoFileKey, Promise<StaticGeoCollection>>();

export function invalidateStaticGeoJsonCache(key: StaticGeoFileKey): void {
  geoJsonCache.delete(key);
}

export function loadStaticGeoJson(key: StaticGeoFileKey): Promise<StaticGeoCollection> {
  const existing = geoJsonCache.get(key);
  if (existing) return existing;

  const p = fetch(FILE_PATHS[key])
    .then(async (res) => {
      if (!res.ok) throw new Error(`Failed loading ${FILE_PATHS[key]} (HTTP ${res.status})`);
      const fc = (await res.json()) as StaticGeoCollection;
      if (key === 'asset-footprints' && (!fc.features || fc.features.length === 0)) {
        geoJsonCache.delete(key);
      }
      return fc;
    })
    .catch((err) => {
      geoJsonCache.delete(key);
      throw err;
    });
  geoJsonCache.set(key, p);
  return p;
}

export function getFeaturePolygonId(
  key: PolygonLayerId | 'asset-footprints',
  props: Record<string, unknown>
): string {
  if (key === 'h3-res4' || key === 'h3-res5') {
    return String(props.h3Index || props.polygonId || '');
  }
  if (key === 'catchments') {
    return String(props.polygonId || `HYBAS-${props.hybasId || ''}`);
  }
  if (key === 'adm1') {
    return String(props.shapeID || props.polygonId || props.shapeName || '');
  }
  return String(props.assetId || props.polygonId || '');
}

export function sanitizeLonLatSequence(raw: unknown, ensureClosed = false): number[][] {
  if (!Array.isArray(raw)) return [];
  const cleaned: number[][] = [];
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue;
    const prev = cleaned[cleaned.length - 1];
    if (prev && Math.abs(prev[0] - lon) < 1e-7 && Math.abs(prev[1] - lat) < 1e-7) continue;
    cleaned.push([lon, lat]);
  }
  if (ensureClosed && cleaned.length >= 3) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.abs(first[0] - last[0]) > 1e-7 || Math.abs(first[1] - last[1]) > 1e-7) {
      cleaned.push([first[0], first[1]]);
    }
  }
  return cleaned;
}

export function hasNonZeroSpan(coords: number[][]): boolean {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of coords) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return maxLon - minLon > 1e-7 && maxLat - minLat > 1e-7;
}

export function extractRecordMetricValue(
  rec: PolygonRiskRecord | undefined,
  metric: PolygonColorMetric
): number | null {
  if (!rec) return null;
  if (metric === 'drought') return rec.drought;
  if (metric === 'flood') return rec.flood;
  if (metric === 'heat') return rec.anomalyC ?? 0;
  if (metric === 'inflow') return rec.inflowM3s ?? 0;
  return rec.composite;
}
