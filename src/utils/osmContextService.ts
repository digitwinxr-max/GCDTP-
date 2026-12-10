import { AOI_REGISTRY } from '../data/aoiRegistry.ts';
import type {
  OsmContextResponse,
  OsmPointFeature,
  OsmRoadFeature,
} from '../types/gcdtp.ts';

export const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

export const MAX_OSM_SPAN_DEG = 0.06; // ~6.7 km max local window per side (~41 km2 max)
export const OSM_ROAD_LIMIT = 80;
export const OSM_BUILDING_LIMIT = 100;
export const OSM_FACILITY_LIMIT = 40;

const APPROVED_AOI_IDS = new Set([
  'bwa-adm2-gaborone',
  'dea-wb-ked7m5wwuf',
  'hydrosheds-notwane-catchment',
]);

export const APPROVED_GABORONE_NOTWANE_BBOX: [number, number, number, number] = (() => {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const aoi of AOI_REGISTRY) {
    if (!APPROVED_AOI_IDS.has(aoi.id) || !aoi.bbox) continue;
    west = Math.min(west, aoi.bbox[0]);
    south = Math.min(south, aoi.bbox[1]);
    east = Math.max(east, aoi.bbox[2]);
    north = Math.max(north, aoi.bbox[3]);
  }
  if (!Number.isFinite(west)) {
    return [25.242, -25.571, 26.1823, -24.442];
  }
  return [
    Number(west.toFixed(4)),
    Number(south.toFixed(4)),
    Number(east.toFixed(4)),
    Number(north.toFixed(4)),
  ];
})();

export const DEFAULT_GABORONE_DAM_OSM_BBOX: [number, number, number, number] = [
  25.88,
  -24.74,
  25.94,
  -24.68,
];

export type BoundedOsmValidation =
  | {
      rejected: true;
      rejectReason: string;
      bbox: [number, number, number, number];
      clampedToLocalWindow: false;
      clampedToApprovedArea: false;
      areaKm2: 0;
    }
  | {
      rejected: false;
      bbox: [number, number, number, number];
      clampedToLocalWindow: boolean;
      clampedToApprovedArea: boolean;
      areaKm2: number;
    };

export function clampToApprovedBoundedOsmBbox(rawBbox?: unknown): BoundedOsmValidation {
  if (rawBbox !== undefined) {
    if (
      !Array.isArray(rawBbox) ||
      rawBbox.length !== 4 ||
      !rawBbox.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      return {
        rejected: true,
        rejectReason: 'Invalid bounding box format; expected [west, south, east, north].',
        bbox: DEFAULT_GABORONE_DAM_OSM_BBOX,
        clampedToLocalWindow: false,
        clampedToApprovedArea: false,
        areaKm2: 0,
      };
    }
  }

  let [west, south, east, north] =
    rawBbox === undefined
      ? DEFAULT_GABORONE_DAM_OSM_BBOX
      : (rawBbox as [number, number, number, number]);

  if (west >= east || south >= north) {
    return {
      rejected: true,
      rejectReason: 'Invalid bounding box coordinates (west must be < east and south < north).',
      bbox: DEFAULT_GABORONE_DAM_OSM_BBOX,
      clampedToLocalWindow: false,
      clampedToApprovedArea: false,
      areaKm2: 0,
    };
  }

  const [appWest, appSouth, appEast, appNorth] = APPROVED_GABORONE_NOTWANE_BBOX;
  const intWest = Math.max(west, appWest);
  const intSouth = Math.max(south, appSouth);
  const intEast = Math.min(east, appEast);
  const intNorth = Math.min(north, appNorth);

  if (intWest >= intEast || intSouth >= intNorth) {
    return {
      rejected: true,
      rejectReason: `Requested area is outside the approved Gaborone–Notwane corridor ([${appWest}, ${appSouth}] to [${appEast}, ${appNorth}]).`,
      bbox: [
        Number(west.toFixed(4)),
        Number(south.toFixed(4)),
        Number(east.toFixed(4)),
        Number(north.toFixed(4)),
      ],
      clampedToLocalWindow: false,
      clampedToApprovedArea: false,
      areaKm2: 0,
    };
  }

  const clampedToApprovedArea =
    intWest > west || intSouth > south || intEast < east || intNorth < north;
  west = intWest;
  south = intSouth;
  east = intEast;
  north = intNorth;

  let clampedToLocalWindow = false;
  if (east - west > MAX_OSM_SPAN_DEG) {
    const midLon = (west + east) / 2;
    west = Math.max(appWest, midLon - MAX_OSM_SPAN_DEG / 2);
    east = Math.min(appEast, west + MAX_OSM_SPAN_DEG);
    clampedToLocalWindow = true;
  }
  if (north - south > MAX_OSM_SPAN_DEG) {
    const midLat = (south + north) / 2;
    south = Math.max(appSouth, midLat - MAX_OSM_SPAN_DEG / 2);
    north = Math.min(appNorth, south + MAX_OSM_SPAN_DEG);
    clampedToLocalWindow = true;
  }

  const rounded: [number, number, number, number] = [
    Number(west.toFixed(4)),
    Number(south.toFixed(4)),
    Number(east.toFixed(4)),
    Number(north.toFixed(4)),
  ];
  const midLatRad = (((rounded[1] + rounded[3]) / 2) * Math.PI) / 180;
  const widthKm = (rounded[2] - rounded[0]) * 111.32 * Math.cos(midLatRad);
  const heightKm = (rounded[3] - rounded[1]) * 110.57;
  const areaKm2 = Number(Math.max(0.01, widthKm * heightKm).toFixed(1));

  return {
    rejected: false,
    bbox: rounded,
    clampedToLocalWindow,
    clampedToApprovedArea,
    areaKm2,
  };
}

export function buildOverpassContextQuery(bbox: [number, number, number, number]): string {
  const [west, south, east, north] = bbox;
  return `[out:json][timeout:14];(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified)$"](${south},${west},${north},${east}););out geom ${OSM_ROAD_LIMIT};(way["building"](${south},${west},${north},${east}););out center ${OSM_BUILDING_LIMIT};(nw["amenity"~"^(hospital|clinic|school|college|university|fire_station|police|community_centre|townhall)$"](${south},${west},${north},${east});nw["man_made"~"^(water_works|reservoir_covered|pumping_station|water_tower|dam|wastewater_plant)$"](${south},${west},${north},${east});nw["waterway"="dam"](${south},${west},${north},${east});nw["power"~"^(substation|plant)$"](${south},${west},${north},${east}););out center ${OSM_FACILITY_LIMIT};`;
}

export interface OverpassAttemptLog {
  endpoint: string;
  httpStatus: number | null;
  outcome: 'ok' | 'throttled' | 'timeout' | 'error';
  detail: string;
  durationMs: number;
}

export async function queryOverpassWithFailover(params: {
  bbox: [number, number, number, number];
  areaKm2: number;
  clampedToLocalWindow: boolean;
  clampedToApprovedArea: boolean;
  endpoints?: string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{
  httpStatus: number;
  payload: OsmContextResponse;
  attempts: OverpassAttemptLog[];
}> {
  const {
    bbox,
    areaKm2,
    clampedToLocalWindow,
    clampedToApprovedArea,
    endpoints = OVERPASS_ENDPOINTS,
    fetchImpl = fetch,
    timeoutMs = 15000,
  } = params;

  const query = buildOverpassContextQuery(bbox);
  const attempts: OverpassAttemptLog[] = [];
  let lastStatusCode = 502;
  let lastErrorType: 'throttled' | 'timeout' | 'error' = 'error';
  let lastErrorMessage = 'OpenStreetMap Overpass query failed.';
  let lastEndpointHost = '';

  for (let idx = 0; idx < endpoints.length; idx++) {
    const endpoint = endpoints[idx];
    const endpointHost = (() => {
      try {
        return new URL(endpoint).host;
      } catch {
        return endpoint;
      }
    })();
    lastEndpointHost = endpointHost;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const t0 = Date.now();

    try {
      const ovRes = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'GCDTP-SpatialContext/1.0 (hydrology-context)',
        },
        signal: controller.signal,
        body: `data=${encodeURIComponent(query)}`,
      });
      clearTimeout(timeoutId);
      const durationMs = Date.now() - t0;

      if (ovRes.status === 429) {
        lastStatusCode = 429;
        lastErrorType = 'throttled';
        lastErrorMessage = `Overpass rate limited on ${endpointHost} (HTTP 429). Please retry shortly.`;
        attempts.push({
          endpoint: endpointHost,
          httpStatus: 429,
          outcome: 'throttled',
          detail: lastErrorMessage,
          durationMs,
        });
        continue;
      }
      if (ovRes.status === 504 || ovRes.status === 502) {
        lastStatusCode = ovRes.status;
        lastErrorType = 'timeout';
        lastErrorMessage = `Overpass capacity/timeout on ${endpointHost} (HTTP ${ovRes.status}).`;
        attempts.push({
          endpoint: endpointHost,
          httpStatus: ovRes.status,
          outcome: 'timeout',
          detail: lastErrorMessage,
          durationMs,
        });
        continue;
      }
      if (!ovRes.ok) {
        lastStatusCode = 502;
        lastErrorType = 'error';
        lastErrorMessage = `Overpass ${endpointHost} returned HTTP ${ovRes.status}.`;
        attempts.push({
          endpoint: endpointHost,
          httpStatus: ovRes.status,
          outcome: 'error',
          detail: lastErrorMessage,
          durationMs,
        });
        continue;
      }

      const rawText = await ovRes.text();
      if (!rawText.trim().startsWith('{')) {
        lastStatusCode = 502;
        lastErrorType = 'error';
        lastErrorMessage = `Overpass mirror ${endpointHost} returned non-JSON error payload.`;
        attempts.push({
          endpoint: endpointHost,
          httpStatus: ovRes.status,
          outcome: 'error',
          detail: lastErrorMessage,
          durationMs,
        });
        continue;
      }

      const parsed = JSON.parse(rawText) as {
        remark?: string;
        elements?: Array<{
          id: number;
          type: 'node' | 'way' | 'relation';
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          geometry?: Array<{ lat: number; lon: number }>;
          tags?: Record<string, string>;
        }>;
      };

      if (
        typeof parsed.remark === 'string' &&
        /timed out|timeout|runtime error|rate_limited|too many/i.test(parsed.remark)
      ) {
        const isTimeoutRemark = /timed out|timeout/i.test(parsed.remark);
        lastStatusCode = isTimeoutRemark ? 504 : 502;
        lastErrorType = isTimeoutRemark ? 'timeout' : 'error';
        lastErrorMessage = `Overpass ${endpointHost} returned runtime remark: ${parsed.remark}`;
        attempts.push({
          endpoint: endpointHost,
          httpStatus: ovRes.status,
          outcome: lastErrorType,
          detail: lastErrorMessage,
          durationMs,
        });
        continue;
      }

      const elements = Array.isArray(parsed.elements) ? parsed.elements : [];
      const roads: OsmRoadFeature[] = [];
      const buildings: OsmPointFeature[] = [];
      const facilities: OsmPointFeature[] = [];

      for (const el of elements) {
        const tags = el.tags || {};
        if (tags.highway && Array.isArray(el.geometry) && el.geometry.length >= 2) {
          if (roads.length < OSM_ROAD_LIMIT) {
            roads.push({
              id: el.id,
              highway: tags.highway,
              name: tags.name,
              coordinates: el.geometry.map((pt) => [
                Number(pt.lon.toFixed(6)),
                Number(pt.lat.toFixed(6)),
              ]),
            });
          }
        } else if (tags.building) {
          const lon = el.lon ?? el.center?.lon;
          const lat = el.lat ?? el.center?.lat;
          if (
            typeof lon === 'number' &&
            typeof lat === 'number' &&
            buildings.length < OSM_BUILDING_LIMIT
          ) {
            buildings.push({
              id: el.id,
              kind: 'building',
              category: tags.building,
              name: tags.name,
              lon: Number(lon.toFixed(6)),
              lat: Number(lat.toFixed(6)),
            });
          }
        } else {
          const lon = el.lon ?? el.center?.lon;
          const lat = el.lat ?? el.center?.lat;
          const cat =
            tags.man_made || tags.waterway || tags.power || tags.amenity || 'facility';
          if (
            typeof lon === 'number' &&
            typeof lat === 'number' &&
            facilities.length < OSM_FACILITY_LIMIT
          ) {
            facilities.push({
              id: el.id,
              kind: 'facility',
              category: cat,
              name: tags.name,
              lon: Number(lon.toFixed(6)),
              lat: Number(lat.toFixed(6)),
            });
          }
        }
      }

      const total = roads.length + buildings.length + facilities.length;
      const truncated =
        roads.length >= OSM_ROAD_LIMIT ||
        buildings.length >= OSM_BUILDING_LIMIT ||
        facilities.length >= OSM_FACILITY_LIMIT;

      attempts.push({
        endpoint: endpointHost,
        httpStatus: ovRes.status,
        outcome: 'ok',
        detail: `HTTP ${ovRes.status} (${total} features)`,
        durationMs,
      });

      const payload: OsmContextResponse = {
        status: total === 0 ? 'empty' : 'ok',
        message:
          total === 0
            ? `No mapped OSM roads, building centers, or facilities returned in this ${areaKm2} km² local window.`
            : `Loaded bounded local OSM context from ${endpointHost} (${areaKm2} km² window${
                truncated ? ', capped at query limits' : ''
              }). Map context only.`,
        retrievedAt: new Date().toISOString(),
        cached: false,
        queriedBbox: bbox,
        queriedAreaKm2: areaKm2,
        clampedToLocalWindow,
        clampedToApprovedArea,
        endpointHost,
        failoverUsed: idx > 0,
        truncated,
        attribution: '© OpenStreetMap contributors',
        licenseName: 'ODbL',
        licenseUrl: 'https://www.openstreetmap.org/copyright',
        counts: {
          roads: roads.length,
          buildings: buildings.length,
          facilities: facilities.length,
        },
        roads,
        buildings,
        facilities,
      };

      return { httpStatus: 200, payload, attempts };
    } catch (err) {
      clearTimeout(timeoutId);
      const durationMs = Date.now() - t0;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastStatusCode = 504;
      lastErrorType = isAbort ? 'timeout' : 'error';
      lastErrorMessage = isAbort
        ? `Overpass request to ${endpointHost} timed out after ${Math.round(timeoutMs / 1000)}s.`
        : err instanceof Error
        ? `Overpass network error (${endpointHost}): ${err.message}`
        : `Overpass network error (${endpointHost}).`;
      attempts.push({
        endpoint: endpointHost,
        httpStatus: null,
        outcome: lastErrorType,
        detail: lastErrorMessage,
        durationMs,
      });
    }
  }

  return {
    httpStatus: lastStatusCode,
    attempts,
    payload: {
      status: lastErrorType,
      message: lastErrorMessage,
      retrievedAt: new Date().toISOString(),
      cached: false,
      queriedBbox: bbox,
      queriedAreaKm2: areaKm2,
      clampedToLocalWindow,
      clampedToApprovedArea,
      endpointHost: lastEndpointHost || undefined,
      failoverUsed: endpoints.length > 1,
      truncated: false,
      attribution: '© OpenStreetMap contributors',
      licenseName: 'ODbL',
      licenseUrl: 'https://www.openstreetmap.org/copyright',
      counts: { roads: 0, buildings: 0, facilities: 0 },
      roads: [],
      buildings: [],
      facilities: [],
    },
  };
}
