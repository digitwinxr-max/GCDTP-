import type { PolygonLayerId, PolygonRiskRecord } from '../types/gcdtp';
import { getPolygonRgbaBytes, type PolygonColorMetric } from './colorRamps';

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

function sanitizeLonLatSequence(raw: unknown, isClosedRing: boolean): number[][] {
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
  if (isClosedRing && cleaned.length >= 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.abs(first[0] - last[0]) < 1e-7 && Math.abs(first[1] - last[1]) < 1e-7) {
      cleaned.pop();
    }
  }
  return cleaned;
}

function hasNonZeroSpan(coords: number[][]): boolean {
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
  return maxLon - minLon > 1e-7 || maxLat - minLat > 1e-7;
}

function polygonRingsToCesiumHierarchy(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Cesium: any,
  rings: number[][][]
) {
  if (!rings || rings.length === 0) return null;
  const outerCoords = sanitizeLonLatSequence(rings[0], true);
  if (outerCoords.length < 3 || !hasNonZeroSpan(outerCoords)) return null;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of outerCoords) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  if (maxLon - minLon < 1e-7 || maxLat - minLat < 1e-7) return null;

  const outer = Cesium.Cartesian3.fromDegreesArray(outerCoords.flatMap(([lon, lat]) => [lon, lat]));
  const holes = rings
    .slice(1)
    .map((r) => sanitizeLonLatSequence(r, true))
    .filter((r) => r.length >= 3 && hasNonZeroSpan(r))
    .map(
      (r) => new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(r.flatMap(([lon, lat]) => [lon, lat])))
    );
  return new Cesium.PolygonHierarchy(outer, holes);
}

export interface ManagedPolygonPrimitive {
  layerKey: PolygonLayerId | 'asset-footprints';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  groundPrimitive: any | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  extrudedPrimitive: any | null;
  polygonIds: string[];
  featuresById: Map<string, StaticGeoFeature>;
  disposed: boolean;
}

export async function createPolygonGroundPrimitive(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Cesium: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  viewer: any;
  layerKey: PolygonLayerId | 'asset-footprints';
  initialColorBytes?: [number, number, number, number];
}): Promise<ManagedPolygonPrimitive> {
  const { Cesium, viewer, layerKey, initialColorBytes = [71, 85, 105, 130] } = params;
  const fc = await loadStaticGeoJson(layerKey);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const instances: any[] = [];
  const polygonIds: string[] = [];
  const featuresById = new Map<string, StaticGeoFeature>();

  for (const feature of fc.features) {
    if (!feature.geometry) continue;
    const polygonId = getFeaturePolygonId(layerKey, feature.properties || {});
    if (!polygonId) continue;
    featuresById.set(polygonId, feature);

    const polys: number[][][][] =
      feature.geometry.type === 'Polygon'
        ? [feature.geometry.coordinates as number[][][]]
        : feature.geometry.type === 'MultiPolygon'
        ? (feature.geometry.coordinates as number[][][][])
        : [];

    for (let pIdx = 0; pIdx < polys.length; pIdx++) {
      const hierarchy = polygonRingsToCesiumHierarchy(Cesium, polys[pIdx]);
      if (!hierarchy) continue;
      const instanceId = polys.length === 1 ? polygonId : `${polygonId}__part${pIdx}`;
      polygonIds.push(instanceId);
      instances.push(
        new Cesium.GeometryInstance({
          id: instanceId,
          geometry: new Cesium.PolygonGeometry({
            polygonHierarchy: hierarchy,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          attributes: {
            color: new Cesium.ColorGeometryInstanceAttribute(
              initialColorBytes[0] / 255,
              initialColorBytes[1] / 255,
              initialColorBytes[2] / 255,
              initialColorBytes[3] / 255
            ),
          },
        })
      );
    }
  }

  if (instances.length === 0) {
    return {
      layerKey,
      groundPrimitive: null,
      extrudedPrimitive: null,
      polygonIds,
      featuresById,
      disposed: false,
    };
  }

  const groundPrimitive = new Cesium.GroundPrimitive({
    geometryInstances: instances,
    appearance: new Cesium.PerInstanceColorAppearance({
      flat: true,
      translucent: true,
    }),
    asynchronous: true,
    allowPicking: true,
  });

  if (!viewer.isDestroyed()) {
    viewer.scene.groundPrimitives.add(groundPrimitive);
    viewer.scene.requestRender();
  }

  return {
    layerKey,
    groundPrimitive,
    extrudedPrimitive: null,
    polygonIds,
    featuresById,
    disposed: false,
  };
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

export function recolorPolygonPrimitive(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  viewer: any;
  managed: ManagedPolygonPrimitive | null;
  recordsById: Map<string, PolygonRiskRecord>;
  metric: PolygonColorMetric;
  alpha: number;
  selectedPolygonId?: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Cesium?: any;
}): void {
  const { viewer, managed, recordsById, metric, alpha, selectedPolygonId } = params;
  if (!viewer || viewer.isDestroyed() || !managed || managed.disposed) return;

  const prim = managed.groundPrimitive;
  if (!prim) return;

  const applyColors = () => {
    if (managed.disposed || viewer.isDestroyed() || !prim.ready) return;
    for (const instanceId of managed.polygonIds) {
      const baseId = instanceId.includes('__part') ? instanceId.split('__part')[0] : instanceId;
      const rec = recordsById.get(baseId);
      const val = extractRecordMetricValue(rec, metric);
      const bytes = getPolygonRgbaBytes(metric, val, alpha);
      if (selectedPolygonId && baseId === selectedPolygonId) {
        bytes[3] = Math.min(255, Math.max(bytes[3], 225));
      }
      try {
        const attrs = prim.getGeometryInstanceAttributes(instanceId);
        if (attrs) {
          attrs.color = bytes;
        }
      } catch {
        // Primitive may not yet have finalized attribute table on first frame
      }
    }
    viewer.scene.requestRender();
  };

  if (prim.ready) {
    applyColors();
  } else if (prim.readyPromise && typeof prim.readyPromise.then === 'function') {
    prim.readyPromise.then(applyColors).catch(() => {});
  }
}

export function syncExtrudedPolygonOverlay(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Cesium: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  viewer: any;
  managed: ManagedPolygonPrimitive | null;
  recordsById: Map<string, PolygonRiskRecord>;
  metric: PolygonColorMetric;
  alpha: number;
  enabled: boolean;
  heatThresholdMode: boolean; // true for Phase 12.3: extrude hexes where anomalyC > 5 C
}): void {
  const { Cesium, viewer, managed, recordsById, metric, alpha, enabled, heatThresholdMode } = params;
  if (!viewer || viewer.isDestroyed() || !managed || managed.disposed) return;

  if (managed.extrudedPrimitive) {
    try {
      viewer.scene.primitives.remove(managed.extrudedPrimitive);
    } catch {
      // ignore
    }
    managed.extrudedPrimitive = null;
  }

  if (!enabled && !heatThresholdMode) {
    viewer.scene.requestRender();
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const instances: any[] = [];
  for (const [polygonId, feature] of managed.featuresById.entries()) {
    if (!feature.geometry) continue;
    const rec = recordsById.get(polygonId);
    if (!rec) continue;

    if (heatThresholdMode && (rec.anomalyC === null || rec.anomalyC <= 5.0)) {
      if (!enabled) continue;
    }

    const val = extractRecordMetricValue(rec, metric) ?? 0;
    const heightM =
      metric === 'heat'
        ? Math.max(2500, Math.min(48000, Math.max(0, rec.anomalyC ?? 0) * 5200))
        : metric === 'inflow'
        ? Math.max(2000, Math.min(42000, Math.log10(1 + Math.max(0, rec.inflowM3s ?? 0)) * 16000))
        : Math.max(1500, Math.min(45000, Math.max(0, val) * 420));

    const bytes = getPolygonRgbaBytes(metric, val, Math.min(0.88, alpha + 0.15));
    const polys: number[][][][] =
      feature.geometry.type === 'Polygon'
        ? [feature.geometry.coordinates as number[][][]]
        : feature.geometry.type === 'MultiPolygon'
        ? (feature.geometry.coordinates as number[][][][])
        : [];

    for (let pIdx = 0; pIdx < polys.length; pIdx++) {
      const hierarchy = polygonRingsToCesiumHierarchy(Cesium, polys[pIdx]);
      if (!hierarchy) continue;
      instances.push(
        new Cesium.GeometryInstance({
          id: `ext__${polygonId}__${pIdx}`,
          geometry: new Cesium.PolygonGeometry({
            polygonHierarchy: hierarchy,
            height: 0,
            extrudedHeight: heightM,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          attributes: {
            color: new Cesium.ColorGeometryInstanceAttribute(
              bytes[0] / 255,
              bytes[1] / 255,
              bytes[2] / 255,
              bytes[3] / 255
            ),
          },
        })
      );
    }
  }

  if (instances.length > 0) {
    const extPrim = new Cesium.Primitive({
      geometryInstances: instances,
      appearance: new Cesium.PerInstanceColorAppearance({
        translucent: true,
        closed: true,
      }),
      asynchronous: true,
      allowPicking: true,
    });
    viewer.scene.primitives.add(extPrim);
    managed.extrudedPrimitive = extPrim;
  }
  viewer.scene.requestRender();
}

export async function createRiversGroundPolylinePrimitive(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Cesium: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  viewer: any;
  pulsePhase?: number;
}) {
  const { Cesium, viewer } = params;
  const fc = await loadStaticGeoJson('rivers');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const instances: any[] = [];

  for (let i = 0; i < fc.features.length; i++) {
    const f = fc.features[i];
    if (!f.geometry) continue;
    const ord = Number(f.properties?.ordStra ?? f.properties?.ORD_STRA ?? 2);
    const lines: number[][][] =
      f.geometry.type === 'LineString'
        ? [f.geometry.coordinates as number[][]]
        : f.geometry.type === 'MultiLineString'
        ? (f.geometry.coordinates as number[][][])
        : [];

    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      const coords = sanitizeLonLatSequence(lines[lIdx], false);
      if (coords.length < 2 || !hasNonZeroSpan(coords)) continue;
      const positions = Cesium.Cartesian3.fromDegreesArray(coords.flatMap(([lon, lat]) => [lon, lat]));
      const width = Math.max(1.2, Math.min(4.5, ord * 0.72));
      const color =
        ord >= 5
          ? new Cesium.Color(0.22, 0.74, 0.97, 0.92)
          : ord >= 3
          ? new Cesium.Color(0.15, 0.65, 0.94, 0.78)
          : new Cesium.Color(0.38, 0.78, 0.95, 0.56);

      instances.push(
        new Cesium.GeometryInstance({
          id: `hydroriver_${i}_${lIdx}`,
          geometry: new Cesium.GroundPolylineGeometry({
            positions,
            width,
          }),
          attributes: {
            color: Cesium.ColorGeometryInstanceAttribute.fromColor(color),
          },
        })
      );
    }
  }

  if (instances.length === 0) {
    return null;
  }

  const primitive = new Cesium.GroundPolylinePrimitive({
    geometryInstances: instances,
    appearance: new Cesium.PolylineColorAppearance(),
    asynchronous: true,
    allowPicking: false,
  });

  if (!viewer.isDestroyed()) {
    viewer.scene.groundPrimitives.add(primitive);
    viewer.scene.requestRender();
  }
  return primitive;
}
