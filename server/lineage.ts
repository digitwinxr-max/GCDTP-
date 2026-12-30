import fs from 'fs';
import path from 'path';
import { booleanPointInPolygon, point } from '@turf/turf';
import { latLngToCell } from 'h3-js';
import { AOI_REGISTRY } from '../src/data/aoiRegistry.ts';
import type {
  AssetFootprintRecord,
  AssetLinkRecord,
  GeoJsonPolygonGeometry,
  TwinAsset,
} from '../src/types/gcdtp.ts';
import { getDbAdapter } from './db.ts';
import { findNearestAdm1Name } from './riskEngine.ts';

interface StaticFeature {
  type: 'Feature';
  properties?: Record<string, unknown>;
  geometry?: GeoJsonPolygonGeometry | null;
}

interface StaticGeoCache {
  h3Res4: StaticFeature[];
  h3Res5: StaticFeature[];
  catchments: StaticFeature[];
  adm1: StaticFeature[];
  adm2: StaticFeature[];
}

let cachedGeo: StaticGeoCache | null = null;

function readGeoFeatures(fileName: string): StaticFeature[] {
  const fullPath = path.resolve(process.cwd(), 'public', 'geo', fileName);
  if (!fs.existsSync(fullPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as {
      features?: StaticFeature[];
    };
    return Array.isArray(parsed.features) ? parsed.features : [];
  } catch {
    return [];
  }
}

function getLineageGeoCache(): StaticGeoCache {
  if (cachedGeo) return cachedGeo;
  cachedGeo = {
    h3Res4: readGeoFeatures('h3-botswana-res4.geojson'),
    h3Res5: readGeoFeatures('h3-botswana-res5.geojson'),
    catchments: readGeoFeatures('catchments-hydrobasins.geojson'),
    adm1: readGeoFeatures('botswana-adm1.geojson'),
    adm2: readGeoFeatures('botswana-adm2.geojson'),
  };
  return cachedGeo;
}

function findContainingFeatureId(
  lon: number,
  lat: number,
  features: StaticFeature[],
  idExtractor: (props: Record<string, unknown>) => string | null
): string | null {
  const pt = point([lon, lat]);
  for (const feat of features) {
    if (!feat.geometry) continue;
    try {
      if (booleanPointInPolygon(pt, feat as Parameters<typeof booleanPointInPolygon>[1])) {
        const id = idExtractor(feat.properties ?? {});
        if (id) return id;
      }
    } catch {
      // Skip malformed geometry ring
    }
  }
  return null;
}

const HARD_VERIFIED_AOI_BY_ASSET: Record<string, string> = {
  'WAT-002': 'dea-wb-ked7m5wwuf',
  'WAT-004': 'hydrosheds-notwane-catchment',
  'URB-003': 'bwa-adm2-gaborone',
};

const NEEDED_BOUNDARY_BY_ASSET: Record<string, string> = {
  'ENG-001':
    'Botswana Power Corporation (BPC) / Dept. of Surveys & Mapping plant lease parcel GeoJSON',
  'WAT-002':
    'Water Utilities Corporation (WUC) / Dept. of Water & Sanitation official reservoir high-water shoreline Polygon GeoJSON',
  'WAT-004': 'Verified via HydroSHEDS HydroBASINS Level 7 upstream topology',
  'URB-003': 'Verified via geoBoundaries Botswana ADM2 sub-district polygon',
  'URB-005': 'Francistown City Council / Dept. of Surveys & Mapping urban municipal boundary GeoJSON',
  'MIN-006': 'Debswana / Botswana Dept. of Mines Orapa mining license parcel GeoJSON',
  'MIN-007': 'Debswana / Botswana Dept. of Mines Jwaneng mining license parcel GeoJSON',
  'ECO-008':
    'Botswana Dept. of Environmental Affairs / Okavango Delta Ramsar core boundary GeoJSON',
  'ECO-009': 'Chobe District Council / Dept. of Water Affairs riparian floodplain boundary GeoJSON',
  'TRN-010': 'Kazungula Bridge Authority / Ministry of Transport bridge reserve parcel GeoJSON',
  'AGR-001': 'Ministry of Agricultural Development / Pandamatenga Commercial Farming Zone parcel GeoJSON',
  'AGR-002': 'Tuli Block / Kwanantle Farms irrigated block boundary GeoJSON (approximate point registered)',
  'ENG-002': 'Scatec ASA / BPC Mmadinare Solar Complex site boundary GeoJSON',
  'ENG-003': 'Sinotswana Green Energy / BPC Jwaneng Solar Power Station site boundary GeoJSON',
  'REG-NAM-001': 'NamWater / Hardap Irrigation Scheme boundary GeoJSON (regional SADC benchmark)',
  'REG-ZAF-001': 'De Aar Wind Energy Facility site boundary GeoJSON (regional SADC benchmark)',
};

export async function computeAssetLinks(assetsInput?: TwinAsset[]): Promise<AssetLinkRecord[]> {
  const db = getDbAdapter();
  const assets = assetsInput ?? (await db.listAssets());
  const existingLinks = await db.listAssetLinks();
  const existingByAsset = new Map(existingLinks.map((l) => [l.assetId, l]));
  const footprints = await db.listAssetFootprints();
  const footprintByAsset = new Map(footprints.map((f) => [f.assetId, f]));

  const geo = getLineageGeoCache();
  const hydroEligible = new Set(['WAT-002', 'WAT-004', 'ECO-008', 'ECO-009', 'TRN-010', 'AGR-001', 'AGR-002', 'REG-NAM-001']);
  const nowIso = new Date().toISOString();

  const computed: AssetLinkRecord[] = assets.map((asset) => {
    const prev = existingByAsset.get(asset.id);
    const footprint = footprintByAsset.get(asset.id);

    const h3Res4FromGeo = findContainingFeatureId(asset.lon, asset.lat, geo.h3Res4, (p) =>
      p.h3Index ? String(p.h3Index) : p.polygonId ? String(p.polygonId) : null
    );
    const h3Res5FromGeo = findContainingFeatureId(asset.lon, asset.lat, geo.h3Res5, (p) =>
      p.h3Index ? String(p.h3Index) : p.polygonId ? String(p.polygonId) : null
    );

    const h3Res4 = h3Res4FromGeo ?? latLngToCell(asset.lat, asset.lon, 4);
    const h3Res5 = h3Res5FromGeo ?? latLngToCell(asset.lat, asset.lon, 5);

    const catchmentId = findContainingFeatureId(asset.lon, asset.lat, geo.catchments, (p) =>
      p.polygonId ? String(p.polygonId) : p.hybasId ? `HYBAS-${p.hybasId}` : null
    );

    const adm1Id = findContainingFeatureId(asset.lon, asset.lat, geo.adm1, (p) => {
      const name = p.shapeName ? String(p.shapeName) : '';
      const id = p.shapeID ? String(p.shapeID) : p.polygonId ? String(p.polygonId) : '';
      return name ? `${name} (${id})` : id || null;
    });

    const adm2Id = findContainingFeatureId(asset.lon, asset.lat, geo.adm2, (p) => {
      const name = p.shapeName ? String(p.shapeName) : '';
      const id = p.shapeID ? String(p.shapeID) : p.polygonId ? String(p.polygonId) : '';
      return name ? `${name} (${id})` : id || null;
    });

    const hardAoiId = HARD_VERIFIED_AOI_BY_ASSET[asset.id] ?? null;
    const registryUnconfigured = AOI_REGISTRY.find(
      (a) => a.assetId === asset.id && a.verificationStatus === 'unconfigured'
    );

    let aoiId: string | null = hardAoiId;
    let aoiStatus: AssetLinkRecord['aoiStatus'] = 'pending';

    if (hardAoiId) {
      aoiStatus = 'verified';
    } else if (footprint) {
      aoiId = footprint.osmId;
      aoiStatus = 'osm-unofficial';
    } else if (registryUnconfigured) {
      aoiId = registryUnconfigured.id;
      aoiStatus = 'pending';
    }

    const neededBoundarySource =
      NEEDED_BOUNDARY_BY_ASSET[asset.id] ?? registryUnconfigured?.neededBoundarySource ?? null;

    return {
      assetId: asset.id,
      h3Res4,
      h3Res5,
      catchmentId,
      adm1Id,
      adm2Id,
      aoiId,
      aoiStatus,
      neededBoundarySource,
      openMeteoLat: Number(asset.lat.toFixed(4)),
      openMeteoLon: Number(asset.lon.toFixed(4)),
      glofasLat: hydroEligible.has(asset.id) ? Number(asset.lat.toFixed(4)) : null,
      glofasLon: hydroEligible.has(asset.id) ? Number(asset.lon.toFixed(4)) : null,
      era5Zone: findNearestAdm1Name(asset.lat, asset.lon),
      latestS2SceneId: prev?.latestS2SceneId ?? null,
      latestWofsSceneId: prev?.latestWofsSceneId ?? null,
      updatedAt: nowIso,
    };
  });

  await db.upsertAssetLinks(computed);
  return computed;
}

interface OsmFootprintQuerySpec {
  assetId: string;
  tagKey: string;
  tagValue: string;
  radiusMeters: number;
  nameHint: RegExp;
}

const OSM_FOOTPRINT_SPECS: OsmFootprintQuerySpec[] = [
  {
    assetId: 'ENG-001',
    tagKey: 'power',
    tagValue: 'plant',
    radiusMeters: 15000,
    nameHint: /morupule/i,
  },
  {
    assetId: 'MIN-006',
    tagKey: 'landuse',
    tagValue: 'quarry',
    radiusMeters: 10000,
    nameHint: /orapa/i,
  },
  {
    assetId: 'MIN-007',
    tagKey: 'landuse',
    tagValue: 'quarry',
    radiusMeters: 15000,
    nameHint: /jwaneng/i,
  },
  {
    assetId: 'TRN-010',
    tagKey: 'man_made',
    tagValue: 'bridge',
    radiusMeters: 8000,
    nameHint: /kazungula/i,
  },
];

const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

interface OverpassGeomElement {
  type: 'way' | 'relation' | 'node';
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lon: number; lat: number }>;
  members?: Array<{
    type: string;
    role: string;
    geometry?: Array<{ lon: number; lat: number }>;
  }>;
}

function elementToClosedPolygonRing(el: OverpassGeomElement): number[][] | null {
  let rawPts: Array<{ lon: number; lat: number }> | undefined;
  if (el.type === 'way' && Array.isArray(el.geometry)) {
    rawPts = el.geometry;
  } else if (el.type === 'relation' && Array.isArray(el.members)) {
    const outer = el.members.find((m) => m.role === 'outer' && Array.isArray(m.geometry) && m.geometry.length >= 4);
    rawPts = outer?.geometry;
  }
  if (!rawPts || rawPts.length < 4) return null;

  const ring = rawPts.map((pt) => [Number(pt.lon.toFixed(6)), Number(pt.lat.toFixed(6))]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }
  return ring.length >= 4 ? ring : null;
}

function pickBestFootprintMatch(
  elements: OverpassGeomElement[],
  nameHint: RegExp
): { osmId: string; geometry: GeoJsonPolygonGeometry } | null {
  const candidates: Array<{
    osmId: string;
    ring: number[][];
    nameMatches: boolean;
    vertexCount: number;
  }> = [];

  for (const el of elements) {
    const ring = elementToClosedPolygonRing(el);
    if (!ring) continue;
    const name = el.tags?.name || '';
    candidates.push({
      osmId: `${el.type}/${el.id}`,
      ring,
      nameMatches: nameHint.test(name),
      vertexCount: ring.length,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (a.nameMatches !== b.nameMatches) return a.nameMatches ? -1 : 1;
    return b.vertexCount - a.vertexCount;
  });

  const best = candidates[0];
  return {
    osmId: best.osmId,
    geometry: {
      type: 'Polygon',
      coordinates: [best.ring],
    },
  };
}

async function queryOverpassElements(ql: string): Promise<OverpassGeomElement[]> {
  let lastErr: Error | null = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': 'GCDTP-SpatialContext/1.0',
        },
        signal: controller.signal,
        body: `data=${encodeURIComponent(ql)}`,
      });
      clearTimeout(tid);
      if (!res.ok) {
        lastErr = new Error(`Overpass ${new URL(endpoint).hostname} HTTP ${res.status}`);
        continue;
      }
      const parsed = (await res.json()) as { elements?: OverpassGeomElement[] };
      return Array.isArray(parsed.elements) ? parsed.elements : [];
    } catch (err) {
      clearTimeout(tid);
      lastErr = err instanceof Error ? err : new Error('Overpass request failed');
    }
  }
  throw lastErr ?? new Error('All Overpass endpoints failed');
}

export async function syncOsmAssetFootprints(options?: {
  force?: boolean;
  assetIds?: string[];
}): Promise<{ synced: number; skipped: number; failed: number }> {
  const db = getDbAdapter();
  const assets = await db.listAssets();
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const existing = await db.listAssetFootprints();
  const existingSet = new Set(existing.map((e) => e.assetId));

  const targetSpecs = OSM_FOOTPRINT_SPECS.filter((s) =>
    options?.assetIds ? options.assetIds.includes(s.assetId) : true
  );

  let synced = 0;
  let skipped = 0;
  let failed = 0;
  const startedMs = Date.now();
  let lastError: string | null = null;

  for (const spec of targetSpecs) {
    if (!options?.force && existingSet.has(spec.assetId)) {
      skipped += 1;
      continue;
    }
    const asset = assetMap.get(spec.assetId);
    if (!asset) {
      failed += 1;
      continue;
    }

    const ql = `[out:json][timeout:18];(way["${spec.tagKey}"="${spec.tagValue}"](around:${spec.radiusMeters},${asset.lat},${asset.lon});relation["${spec.tagKey}"="${spec.tagValue}"](around:${spec.radiusMeters},${asset.lat},${asset.lon}););out geom;`;
    try {
      const elements = await queryOverpassElements(ql);
      const best = pickBestFootprintMatch(elements, spec.nameHint);
      if (best) {
        await db.upsertAssetFootprint({
          assetId: asset.id,
          source: 'osm',
          osmId: best.osmId,
          geometry: best.geometry,
          fetchedAt: new Date().toISOString(),
        });
        synced += 1;
      } else {
        failed += 1;
        lastError = `No closed OSM polygon found for ${asset.id} (${spec.tagKey}=${spec.tagValue})`;
      }
    } catch (err) {
      failed += 1;
      lastError = err instanceof Error ? err.message : `Overpass sync failed for ${asset.id}`;
    }
  }

  const allFootprints = await db.listAssetFootprints();
  const latencyMs = Date.now() - startedMs;
  if (synced > 0) {
    await db.updateDataSourceState('osm-overpass', {
      status: 'live',
      lastSyncAt: new Date().toISOString(),
      lastError: null,
      recordCount: allFootprints.length,
      latencyMs,
    });
  } else if (failed > 0 && allFootprints.length === 0) {
    await db.updateDataSourceState('osm-overpass', {
      status: 'error',
      lastError,
      latencyMs,
    });
  }

  await computeAssetLinks(assets);
  return { synced, skipped, failed };
}
