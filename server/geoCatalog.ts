import fs from 'fs';
import path from 'path';
import * as turf from '@turf/turf';
import { cellToParent } from 'h3-js';

export interface GeoPolygonCentroid {
  polygonId: string;
  layer: 'h3-res4' | 'h3-res5' | 'catchments' | 'adm1';
  name: string;
  lat: number;
  lon: number;
  adm1Name: string;
  subAreaKm2?: number;
  upAreaKm2?: number;
  basinGroup?: string;
  parentH3Res4?: string;
}

let cachedCatalog: {
  h3Res4: GeoPolygonCentroid[];
  h3Res5: GeoPolygonCentroid[];
  catchments: GeoPolygonCentroid[];
  adm1: GeoPolygonCentroid[];
  res5ToRes4: Map<string, string>;
} | null = null;

function readGeoJsonSafe(relPath: string): {
  features: Array<{
    type: string;
    properties?: Record<string, unknown>;
    geometry?: { type: string; coordinates: unknown } | null;
  }>;
} {
  const fullPath = path.resolve(process.cwd(), 'public', 'geo', relPath);
  if (!fs.existsSync(fullPath)) {
    return { features: [] };
  }
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function getCentroidLatLon(feature: {
  geometry?: { type: string; coordinates: unknown } | null;
}): { lat: number; lon: number } | null {
  if (!feature.geometry) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c = turf.centroid(feature as any);
    const [lon, lat] = c.geometry.coordinates;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) };
    }
  } catch {
    return null;
  }
  return null;
}

export function getGeoCatalog() {
  if (cachedCatalog) return cachedCatalog;

  const adm1Raw = readGeoJsonSafe('botswana-adm1.geojson');
  const adm1: GeoPolygonCentroid[] = [];
  for (const f of adm1Raw.features) {
    const props = f.properties || {};
    const polygonId = String(props.shapeID || props.polygonId || props.shapeName || '');
    const name = String(props.shapeName || props.name || polygonId);
    const pt = getCentroidLatLon(f);
    if (!polygonId || !pt) continue;
    adm1.push({
      polygonId,
      layer: 'adm1',
      name,
      lat: pt.lat,
      lon: pt.lon,
      adm1Name: name,
    });
  }

  const findNearestAdm1 = (lat: number, lon: number): string => {
    if (adm1.length === 0) return 'Botswana';
    let best = adm1[0].name;
    let bestDist = Infinity;
    for (const d of adm1) {
      const dist = (d.lat - lat) ** 2 + (d.lon - lon) ** 2;
      if (dist < bestDist) {
        bestDist = dist;
        best = d.name;
      }
    }
    return best;
  };

  const h3Res4Raw = readGeoJsonSafe('h3-botswana-res4.geojson');
  const h3Res4: GeoPolygonCentroid[] = [];
  for (const f of h3Res4Raw.features) {
    const props = f.properties || {};
    const polygonId = String(props.h3Index || props.polygonId || '');
    const lat = Number(props.centroidLat);
    const lon = Number(props.centroidLon);
    if (!polygonId || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    h3Res4.push({
      polygonId,
      layer: 'h3-res4',
      name: `${String(props.adm1Name || 'Botswana')} (${polygonId.slice(-5)})`,
      lat,
      lon,
      adm1Name: String(props.adm1Name || findNearestAdm1(lat, lon)),
    });
  }

  const h3Res5Raw = readGeoJsonSafe('h3-botswana-res5.geojson');
  const h3Res5: GeoPolygonCentroid[] = [];
  const res5ToRes4 = new Map<string, string>();
  for (const f of h3Res5Raw.features) {
    const props = f.properties || {};
    const polygonId = String(props.h3Index || props.polygonId || '');
    const lat = Number(props.centroidLat);
    const lon = Number(props.centroidLon);
    if (!polygonId || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    let parentH3Res4 = '';
    try {
      parentH3Res4 = cellToParent(polygonId, 4);
      res5ToRes4.set(polygonId, parentH3Res4);
    } catch {
      parentH3Res4 = '';
    }
    h3Res5.push({
      polygonId,
      layer: 'h3-res5',
      name: `${String(props.adm1Name || 'Botswana')} (${polygonId.slice(-5)})`,
      lat,
      lon,
      adm1Name: String(props.adm1Name || findNearestAdm1(lat, lon)),
      parentH3Res4,
    });
  }

  const catchRaw = readGeoJsonSafe('catchments-hydrobasins.geojson');
  const catchments: GeoPolygonCentroid[] = [];
  for (const f of catchRaw.features) {
    const props = f.properties || {};
    const polygonId = String(props.polygonId || `HYBAS-${props.hybasId || ''}`);
    const pt = getCentroidLatLon(f);
    if (!polygonId || !pt) continue;
    catchments.push({
      polygonId,
      layer: 'catchments',
      name: `${String(props.basinGroup || 'Catchment')} · ${polygonId}`,
      lat: pt.lat,
      lon: pt.lon,
      adm1Name: findNearestAdm1(pt.lat, pt.lon),
      subAreaKm2: Number(props.subAreaKm2) || 450,
      upAreaKm2: Number(props.upAreaKm2) || 1200,
      basinGroup: String(props.basinGroup || 'Basin'),
    });
  }

  cachedCatalog = { h3Res4, h3Res5, catchments, adm1, res5ToRes4 };
  return cachedCatalog;
}

export function clearGeoCatalogCache(): void {
  cachedCatalog = null;
}
