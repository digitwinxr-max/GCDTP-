/* eslint-disable @typescript-eslint/no-explicit-any */
import { cellToParent } from 'h3-js';
import { useRef, type MutableRefObject } from 'react';
import {
  createPolygonGroundPrimitive,
  createRiversGroundPolylinePrimitive,
  loadStaticGeoJson,
  recolorPolygonPrimitive,
  syncExtrudedPolygonOverlay,
  type ManagedPolygonPrimitive,
} from '../utils/cesiumPolygonPrimitives';
import type { PolygonColorMetric } from '../utils/colorRamps';
import type {
  AssetRecord,
  InspectedPolygonInfo,
  PolygonLayerId,
  PolygonRiskRecord,
  SimulationRunRecord,
} from '../types/gcdtp';
import { getCesium } from './viewer';

export interface SimulationPolygonPoint {
  layer: 'h3-res4' | 'catchments';
  polygonId: string;
  day: number;
  composite: number;
  drought: number;
  flood: number;
  heat: number;
}

export type SimulationRunWithPolygons = SimulationRunRecord & {
  polygonResults?: SimulationPolygonPoint[];
};

export interface PolygonPrimitiveRefs {
  h3Res4: MutableRefObject<ManagedPolygonPrimitive | null>;
  h3Res5: MutableRefObject<ManagedPolygonPrimitive | null>;
  catchments: MutableRefObject<ManagedPolygonPrimitive | null>;
  adm1: MutableRefObject<ManagedPolygonPrimitive | null>;
  footprints: MutableRefObject<ManagedPolygonPrimitive | null>;
  rivers: MutableRefObject<any>;
  featureMeta: MutableRefObject<Map<string, Record<string, unknown>>>;
  latestRecordsByLayer: MutableRefObject<{
    h3: Map<string, PolygonRiskRecord>;
    catchments: Map<string, PolygonRiskRecord>;
    adm1: Map<string, PolygonRiskRecord>;
  }>;
}

export function usePolygonPrimitiveRefs(): PolygonPrimitiveRefs {
  return {
    h3Res4: useRef<ManagedPolygonPrimitive | null>(null),
    h3Res5: useRef<ManagedPolygonPrimitive | null>(null),
    catchments: useRef<ManagedPolygonPrimitive | null>(null),
    adm1: useRef<ManagedPolygonPrimitive | null>(null),
    footprints: useRef<ManagedPolygonPrimitive | null>(null),
    rivers: useRef<any>(null),
    featureMeta: useRef<Map<string, Record<string, unknown>>>(new Map()),
    latestRecordsByLayer: useRef({
      h3: new Map<string, PolygonRiskRecord>(),
      catchments: new Map<string, PolygonRiskRecord>(),
      adm1: new Map<string, PolygonRiskRecord>(),
    }),
  };
}

export function resolveScenarioPolygonRecords(params: {
  layer: PolygonLayerId;
  baseRecords: Map<string, PolygonRiskRecord>;
  simRun: SimulationRunWithPolygons;
  simDayIndex: number;
  res5PolygonIds?: string[];
}): Map<string, PolygonRiskRecord> {
  const { layer, baseRecords, simRun, simDayIndex, res5PolygonIds } = params;
  const polyPoints = simRun.polygonResults;
  if (!Array.isArray(polyPoints) || polyPoints.length === 0) {
    return baseRecords;
  }

  const targetSimLayer: 'h3-res4' | 'catchments' | null =
    layer === 'h3-res4' || layer === 'h3-res5'
      ? 'h3-res4'
      : layer === 'catchments'
      ? 'catchments'
      : null;

  if (!targetSimLayer) return baseRecords;

  const byId = new Map<string, SimulationPolygonPoint>();
  for (const pt of polyPoints) {
    if (pt.layer === targetSimLayer && pt.day === simDayIndex) {
      byId.set(pt.polygonId, pt);
    }
  }
  if (byId.size === 0) return baseRecords;

  const out = new Map<string, PolygonRiskRecord>();
  const simLabel = `SCENARIO: ${simRun.name} (Day ${simDayIndex + 1})`;

  if (layer === 'h3-res5' && res5PolygonIds && res5PolygonIds.length > 0) {
    for (const res5Id of res5PolygonIds) {
      const base = baseRecords.get(res5Id);
      let simPt: SimulationPolygonPoint | undefined;
      try {
        simPt = byId.get(cellToParent(res5Id, 4));
      } catch {
        simPt = undefined;
      }
      if (base && simPt) {
        out.set(res5Id, {
          ...base,
          flood: simPt.flood,
          drought: simPt.drought,
          heat: simPt.heat,
          composite: simPt.composite,
          source: `${simLabel} (H3 res-5 view)`,
        });
      } else if (base) {
        out.set(res5Id, base);
      }
    }
    return out;
  }

  for (const [id, base] of baseRecords.entries()) {
    const simPt = byId.get(id);
    if (simPt) {
      out.set(id, {
        ...base,
        flood: simPt.flood,
        drought: simPt.drought,
        heat: simPt.heat,
        composite: simPt.composite,
        source: simLabel,
      });
    } else {
      out.set(id, base);
    }
  }
  return out;
}

export function mountOrTogglePolygonPrimitives(params: {
  viewer: any;
  refs: PolygonPrimitiveRefs;
  showH3: boolean;
  activeH3Resolution: 4 | 5;
  showCatchments: boolean;
  showAdm1: boolean;
  showFootprints: boolean;
  showRivers: boolean;
  onPolygonCountDelta: (delta: number) => void;
}): () => void {
  const {
    viewer,
    refs,
    showH3,
    activeH3Resolution,
    showCatchments,
    showAdm1,
    showFootprints,
    showRivers,
    onPolygonCountDelta,
  } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return () => {};

  let cancelled = false;

  const registerFeatures = (managed: ManagedPolygonPrimitive) => {
    for (const [id, f] of managed.featuresById.entries()) {
      refs.featureMeta.current.set(id, f.properties || {});
    }
    onPolygonCountDelta(managed.featuresById.size);
  };

  const ensurePrimitive = async (
    ref: MutableRefObject<ManagedPolygonPrimitive | null>,
    layerKey: PolygonLayerId | 'asset-footprints',
    visible: boolean
  ) => {
    if (ref.current) {
      if (ref.current.groundPrimitive) {
        ref.current.groundPrimitive.show = visible;
        viewer.scene.requestRender();
      }
      return;
    }
    if (!visible) return;
    try {
      const managed = await createPolygonGroundPrimitive({ Cesium, viewer, layerKey });
      if (cancelled || viewer.isDestroyed()) {
        managed.disposed = true;
        return;
      }
      if (!managed.groundPrimitive) {
        return;
      }
      managed.groundPrimitive.show = visible;
      ref.current = managed;
      registerFeatures(managed);
      viewer.scene.requestRender();
    } catch {
      // ignore static GeoJSON failure
    }
  };

  void ensurePrimitive(refs.h3Res4, 'h3-res4', showH3 && activeH3Resolution === 4);
  void ensurePrimitive(refs.h3Res5, 'h3-res5', showH3 && activeH3Resolution === 5);
  void ensurePrimitive(refs.catchments, 'catchments', showCatchments);
  void ensurePrimitive(refs.adm1, 'adm1', showAdm1);
  void ensurePrimitive(refs.footprints, 'asset-footprints', showFootprints);

  if (refs.rivers.current) {
    refs.rivers.current.show = showRivers;
    viewer.scene.requestRender();
  } else if (showRivers) {
    createRiversGroundPolylinePrimitive({ Cesium, viewer })
      .then((prim) => {
        if (!prim || cancelled || viewer.isDestroyed()) return;
        prim.show = showRivers;
        refs.rivers.current = prim;
        viewer.scene.requestRender();
      })
      .catch(() => {});
  }

  if (showFootprints) {
    void loadStaticGeoJson('asset-footprints').catch(() => {});
  }

  return () => {
    cancelled = true;
  };
}

export function recolorAllPolygonLayers(params: {
  viewer: any;
  refs: PolygonPrimitiveRefs;
  showH3: boolean;
  showCatchments: boolean;
  showAdm1: boolean;
  showFootprints: boolean;
  activeH3Resolution: 4 | 5;
  h3Metric: PolygonColorMetric;
  adm1Metric: PolygonColorMetric;
  activeDate: string;
  overlayOpacity: number;
  extrudePolygons: boolean;
  heatThresholdExtrude: boolean;
  selectedPolygonId?: string | null;
  assets: AssetRecord[];
  simulationScoresByAsset?: Record<string, number> | null;
  activeSimRun: SimulationRunWithPolygons | null;
  simDayIndex: number;
  getRecordsForLayerDate: (
    layer: PolygonLayerId,
    date: string,
    res5PolygonIds?: string[],
    simRun?: SimulationRunRecord | null,
    simDayIndex?: number
  ) => Map<string, PolygonRiskRecord>;
}): void {
  const {
    viewer,
    refs,
    showH3,
    showCatchments,
    showAdm1,
    showFootprints,
    activeH3Resolution,
    h3Metric,
    adm1Metric,
    activeDate,
    overlayOpacity,
    extrudePolygons,
    heatThresholdExtrude,
    selectedPolygonId,
    assets,
    simulationScoresByAsset,
    activeSimRun,
    simDayIndex,
    getRecordsForLayerDate,
  } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  const h3Raw4 = showH3
    ? getRecordsForLayerDate('h3-res4', activeDate, undefined, activeSimRun, simDayIndex)
    : new Map<string, PolygonRiskRecord>();
  const h3Records4 = activeSimRun
    ? resolveScenarioPolygonRecords({
        layer: 'h3-res4',
        baseRecords: h3Raw4,
        simRun: activeSimRun,
        simDayIndex,
      })
    : h3Raw4;

  const res5Ids = refs.h3Res5.current?.polygonIds ?? [];
  const h3Raw5 =
    showH3 && activeH3Resolution === 5 && res5Ids.length > 0
      ? getRecordsForLayerDate('h3-res5', activeDate, res5Ids, activeSimRun, simDayIndex)
      : new Map<string, PolygonRiskRecord>();
  const h3Records5 = activeSimRun
    ? resolveScenarioPolygonRecords({
        layer: 'h3-res5',
        baseRecords: h3Raw5,
        simRun: activeSimRun,
        simDayIndex,
        res5PolygonIds: res5Ids,
      })
    : h3Raw5;

  const catRaw = showCatchments
    ? getRecordsForLayerDate('catchments', activeDate, undefined, activeSimRun, simDayIndex)
    : new Map<string, PolygonRiskRecord>();
  const catRecords = activeSimRun
    ? resolveScenarioPolygonRecords({
        layer: 'catchments',
        baseRecords: catRaw,
        simRun: activeSimRun,
        simDayIndex,
      })
    : catRaw;

  const adm1Records = showAdm1
    ? getRecordsForLayerDate('adm1', activeDate, undefined, activeSimRun, simDayIndex)
    : new Map<string, PolygonRiskRecord>();

  refs.latestRecordsByLayer.current = {
    h3: activeH3Resolution === 5 && h3Records5.size > 0 ? h3Records5 : h3Records4,
    catchments: catRecords,
    adm1: adm1Records,
  };

  if (refs.h3Res4.current && showH3 && activeH3Resolution === 4) {
    recolorPolygonPrimitive({
      viewer,
      managed: refs.h3Res4.current,
      recordsById: h3Records4,
      metric: h3Metric,
      alpha: overlayOpacity,
      selectedPolygonId,
    });
  }
  if (refs.h3Res5.current && showH3 && activeH3Resolution === 5) {
    recolorPolygonPrimitive({
      viewer,
      managed: refs.h3Res5.current,
      recordsById: h3Records5,
      metric: h3Metric,
      alpha: overlayOpacity,
      selectedPolygonId,
    });
  }
  if (refs.catchments.current && showCatchments) {
    recolorPolygonPrimitive({
      viewer,
      managed: refs.catchments.current,
      recordsById: catRecords,
      metric: 'flood',
      alpha: overlayOpacity,
      selectedPolygonId,
    });
  }
  if (refs.adm1.current && showAdm1) {
    recolorPolygonPrimitive({
      viewer,
      managed: refs.adm1.current,
      recordsById: adm1Records,
      metric: adm1Metric,
      alpha: Math.max(0.28, overlayOpacity * 0.65),
      selectedPolygonId,
    });
  }
  if (refs.footprints.current && showFootprints) {
    const fpRecords = new Map<string, PolygonRiskRecord>();
    const nowIso = new Date().toISOString();
    for (const a of assets) {
      const risk = simulationScoresByAsset?.[a.asset.id] ?? a.score?.compositeRisk ?? 0;
      fpRecords.set(a.asset.id, {
        polygonId: a.asset.id,
        layer: 'adm1',
        date: activeDate,
        flood: risk,
        drought: risk,
        heat: risk,
        composite: risk,
        precipMm: null,
        tempMaxC: null,
        et0Mm: null,
        soilMoisture: null,
        dischargeM3s: null,
        anomalyC: null,
        spi: null,
        inflowM3s: null,
        waterStoreMm: null,
        source: 'asset-footprints',
        fetchedAt: nowIso,
      });
    }
    recolorPolygonPrimitive({
      viewer,
      managed: refs.footprints.current,
      recordsById: fpRecords,
      metric: 'composite',
      alpha: Math.min(0.92, overlayOpacity + 0.2),
      selectedPolygonId,
    });
  }

  const activeH3Managed =
    activeH3Resolution === 5 ? refs.h3Res5.current : refs.h3Res4.current;
  const activeH3Recs = activeH3Resolution === 5 ? h3Records5 : h3Records4;

  if (activeH3Managed && showH3) {
    syncExtrudedPolygonOverlay({
      Cesium,
      viewer,
      managed: activeH3Managed,
      recordsById: activeH3Recs,
      metric: h3Metric,
      alpha: overlayOpacity,
      enabled: extrudePolygons,
      heatThresholdMode: heatThresholdExtrude && !extrudePolygons,
    });
  } else if (activeH3Managed?.extrudedPrimitive) {
    syncExtrudedPolygonOverlay({
      Cesium,
      viewer,
      managed: activeH3Managed,
      recordsById: activeH3Recs,
      metric: h3Metric,
      alpha: overlayOpacity,
      enabled: false,
      heatThresholdMode: false,
    });
  }

  if (refs.catchments.current) {
    syncExtrudedPolygonOverlay({
      Cesium,
      viewer,
      managed: refs.catchments.current,
      recordsById: catRecords,
      metric: 'flood',
      alpha: overlayOpacity,
      enabled: extrudePolygons && showCatchments,
      heatThresholdMode: false,
    });
  }
}

export function buildInspectedPolygonFromPick(
  pickedId: string,
  refs: PolygonPrimitiveRefs
): InspectedPolygonInfo {
  let rawId = pickedId;
  if (rawId.startsWith('ext__')) {
    rawId = rawId.replace(/^ext__/, '').replace(/__\d+$/, '');
  }
  if (rawId.includes('__part')) {
    rawId = rawId.split('__part')[0];
  }

  const props = refs.featureMeta.current.get(rawId) || {};
  const { h3, catchments, adm1 } = refs.latestRecordsByLayer.current;
  const rec = h3.get(rawId) || catchments.get(rawId) || adm1.get(rawId) || null;

  const layerType: InspectedPolygonInfo['layer'] = rawId.startsWith('HYBAS-')
    ? 'catchments'
    : rawId.startsWith('BWA-') || props.shapeID
    ? 'adm1'
    : props.assetId
    ? 'asset-footprints'
    : h3.get(rawId)?.layer || 'h3-res4';

  const title = String(
    props.name || props.shapeName || props.basinGroup || props.adm1Name || rawId
  );
  const areaKm2 =
    typeof props.subAreaKm2 === 'number'
      ? props.subAreaKm2
      : typeof props.areaKm2 === 'number'
      ? props.areaKm2
      : undefined;
  const isOkavango =
    /okavango|ngamiland/i.test(title) ||
    /okavango/i.test(String(props.basinGroup || '')) ||
    rawId === 'ECO-008';

  return {
    polygonId: rawId,
    layer: layerType,
    title,
    subtitle: props.adm1Name ? `District: ${String(props.adm1Name)}` : undefined,
    record: rec,
    areaKm2,
    isOkavango,
  };
}

export function computeViewReadouts(params: {
  getRecordsForLayerDate: (
    layer: PolygonLayerId,
    date: string,
    res5PolygonIds?: string[],
    simRun?: SimulationRunRecord | null,
    simDayIndex?: number
  ) => Map<string, PolygonRiskRecord>;
  activeDate: string;
  effectiveSimRun: SimulationRunRecord | null;
  simDayIndex: number;
  simulationScoresByAsset?: Record<string, number> | null;
  assets: AssetRecord[];
}) {
  const {
    getRecordsForLayerDate,
    activeDate,
    effectiveSimRun,
    simDayIndex,
    simulationScoresByAsset,
    assets,
  } = params;

  const adm1Ranking = Array.from(
    getRecordsForLayerDate('adm1', activeDate, undefined, effectiveSimRun, simDayIndex).values()
  ).sort((a, b) => b.drought - a.drought);

  const catRecs = Array.from(
    getRecordsForLayerDate('catchments', activeDate, undefined, effectiveSimRun, simDayIndex).values()
  );
  const catchmentSummary =
    catRecs.length > 0
      ? {
          count: catRecs.length,
          peak: [...catRecs].sort((a, b) => (b.inflowM3s ?? 0) - (a.inflowM3s ?? 0))[0],
          avgStore: Number(
            (catRecs.reduce((acc, r) => acc + (r.waterStoreMm ?? 0), 0) / catRecs.length).toFixed(1)
          ),
        }
      : null;

  const h3Recs = Array.from(
    getRecordsForLayerDate('h3-res4', activeDate, undefined, effectiveSimRun, simDayIndex).values()
  );
  const hotHexCount = h3Recs.filter((r) => (r.anomalyC ?? 0) > 5.0).length;
  const peakAnom = h3Recs.reduce((mx, r) => Math.max(mx, r.anomalyC ?? -99), -99);
  const engScore =
    simulationScoresByAsset?.['ENG-001'] ??
    assets.find((a) => a.asset.id === 'ENG-001')?.score?.compositeRisk ??
    45;
  const estTmax = peakAnom > -50 ? Number((32.5 + Math.max(0, peakAnom)).toFixed(1)) : 35.0;
  const deratePct = estTmax > 35 ? Number(Math.min(18, (estTmax - 35) * 1.45).toFixed(1)) : 0;

  return {
    adm1Ranking,
    catchmentSummary,
    heatAdvisory: {
      hotHexCount,
      peakAnom: peakAnom > -50 ? peakAnom : 0,
      estTmax,
      deratePct,
      engScore,
    },
  };
}

export function buildRenderedLayersList(params: {
  showH3: boolean;
  h3Metric: PolygonColorMetric;
  activeH3Resolution: 4 | 5;
  effectiveSimRun: SimulationRunRecord | null;
  simDayIndex: number;
  activeDate: string;
  h3Source?: string | null;
  showCatchments: boolean;
  catchmentsSource?: string | null;
  showAdm1: boolean;
  adm1Metric: PolygonColorMetric;
  adm1Source?: string | null;
  showRivers: boolean;
  showFootprints: boolean;
  footprintCount?: number;
  showRealS2: boolean;
  s2SceneReady: boolean;
  s2Mode: 'visual' | 'ndvi';
  showWofsObservedWater: boolean;
  wofsDate?: string | null;
  hasWofsTemplate: boolean;
  showChirpsRainfall: boolean;
  chirpsDate?: string | null;
  chirpsReady: boolean;
  showOsmContext: boolean;
  osmOk: boolean;
  osmCached?: boolean;
  showHistoricalWaterExtent: boolean;
  showNotwaneRiverAndCatchment: boolean;
  showWeatherNodes: boolean;
  weatherDate?: string | null;
  weatherSourceNote?: string;
  showFires?: boolean;
  fireVisibleCount?: number;
  fireTotalCount?: number;
  fireStatus?: string | null;
}) {
  const items: Array<{
    id: string;
    kind:
      | 's2'
      | 'wofs'
      | 'chirps'
      | 'osm'
      | 'water-extent'
      | 'river-catchment'
      | 'weather'
      | 'polygon-risk'
      | 'hydro-rivers'
      | 'asset-footprints'
      | 'fires';
    name: string;
    category: string;
    statusLabel: string;
    metricMode?: PolygonColorMetric;
    sourceNote?: string;
  }> = [];

  if (params.showH3) {
    items.push({
      id: params.h3Metric === 'heat' ? 'h3-heat-anomaly' : 'h3-drought',
      kind: 'polygon-risk',
      name: params.h3Metric === 'heat' ? 'ERA5 Heat Anomaly' : 'H3 Drought Grid',
      category: 'DB Polygons',
      statusLabel: `Res-${params.activeH3Resolution} · ${
        params.effectiveSimRun ? `Sim D${params.simDayIndex + 1}` : params.activeDate
      }`,
      metricMode: params.h3Metric,
      sourceNote: params.h3Source || 'SQLite polygon_risk',
    });
  }
  if (params.showCatchments) {
    items.push({
      id: 'catchments-flood',
      kind: 'polygon-risk',
      name: 'Catchments Flood Risk',
      category: 'HydroBASINS L7',
      statusLabel: params.effectiveSimRun ? `Sim D${params.simDayIndex + 1}` : params.activeDate,
      metricMode: 'flood',
      sourceNote: params.catchmentsSource || 'HydroBASINS L7 + GloFAS',
    });
  }
  if (params.showAdm1) {
    items.push({
      id: 'adm1-choropleth',
      kind: 'polygon-risk',
      name: 'ADM1 Districts',
      category: 'Boundaries',
      statusLabel: `10 districts · ${params.activeDate}`,
      metricMode: params.adm1Metric,
      sourceNote: params.adm1Source || 'geoBoundaries + Open-Meteo',
    });
  }
  if (params.showRivers) {
    items.push({
      id: 'rivers-hydrorivers',
      kind: 'hydro-rivers',
      name: 'HydroRIVERS',
      category: 'Hydrology',
      statusLabel: '3,000 reaches',
    });
  }
  if (params.showFootprints) {
    items.push({
      id: 'asset-footprints',
      kind: 'asset-footprints',
      name: 'Asset Footprints',
      category: 'OSM Polygons (DB)',
      statusLabel:
        typeof params.footprintCount === 'number' && params.footprintCount > 0
          ? `${params.footprintCount} footprints`
          : 'DB footprints',
    });
  }
  if (params.showRealS2 && params.s2SceneReady) {
    items.push({
      id: 'sentinel-2-l2a',
      kind: 's2',
      name: 'Sentinel-2 L2A',
      category: 'Earth observation',
      statusLabel: params.s2Mode === 'ndvi' ? 'NDVI' : 'True Color',
    });
  }
  if (params.showWofsObservedWater && params.hasWofsTemplate && params.wofsDate) {
    items.push({
      id: 'wofs-observed-water',
      kind: 'wofs',
      name: 'Observed surface water',
      category: 'Hydrology',
      statusLabel: params.wofsDate,
    });
  }
  if (params.showChirpsRainfall && params.chirpsReady) {
    items.push({
      id: 'chirps-rainfall',
      kind: 'chirps',
      name: 'CHIRPS rainfall',
      category: 'Rainfall',
      statusLabel: params.chirpsDate || 'Catchment',
    });
  }
  if (params.showOsmContext && params.osmOk) {
    items.push({
      id: 'osm-context',
      kind: 'osm',
      name: 'Local OSM context',
      category: 'Infrastructure',
      statusLabel: params.osmCached ? 'Cached' : 'Loaded',
    });
  }
  if (params.showHistoricalWaterExtent) {
    items.push({
      id: 'historical-water-extent',
      kind: 'water-extent',
      name: 'Dam historical extent',
      category: 'Hydrology',
      statusLabel: 'Historical',
    });
  }
  if (params.showNotwaneRiverAndCatchment) {
    items.push({
      id: 'notwane-river-catchment',
      kind: 'river-catchment',
      name: 'Notwane catchment',
      category: 'Hydrology',
      statusLabel: 'Static',
    });
  }
  if (params.showWeatherNodes && params.weatherDate) {
    items.push({
      id: 'db-weather-stations',
      kind: 'weather',
      name: 'Weather stations',
      category: 'Weather',
      statusLabel: params.weatherDate,
      sourceNote: params.weatherSourceNote,
    });
  }
  if (params.showFires) {
    const visible = params.fireVisibleCount ?? 0;
    const total = params.fireTotalCount ?? 0;
    const fireLabel =
      params.fireStatus === 'error' || params.fireStatus === 'failed'
        ? 'Error'
        : total === 0 && params.fireStatus === 'live'
        ? '0 detections'
        : total === 0
        ? 'None stored'
        : `${visible.toLocaleString()} of ${total.toLocaleString()}`;
    items.push({
      id: 'active-fires',
      kind: 'fires',
      name: 'Active fires',
      category: 'Thermal / Wildfire',
      statusLabel: fireLabel,
      sourceNote: 'NASA FIRMS (VIIRS/MODIS) / EONET',
    });
  }
  return items;
}

export function buildGlobeRenderedLayers(args: {
  showH3: boolean;
  h3Metric: PolygonColorMetric;
  activeH3Resolution: 4 | 5;
  effectiveSimRun: SimulationRunRecord | null;
  simDayIndex: number;
  activeDate: string;
  h3Source?: string | null;
  showCatchments: boolean;
  catchmentsSource?: string | null;
  showAdm1: boolean;
  adm1Metric: PolygonColorMetric;
  adm1Source?: string | null;
  showRivers: boolean;
  showFootprints: boolean;
  footprintCount?: number;
  s2: { showRealS2: boolean; s2Scene: any; selectedAoi: any; s2Mode: 'visual' | 'ndvi' };
  hydro: {
    showWofsObservedWater: boolean;
    hydroStatus: any;
    showChirpsRainfall: boolean;
    showOsmContext: boolean;
    osmData: any;
    showHistoricalWaterExtent: boolean;
    showNotwaneRiverAndCatchment: boolean;
  };
  showWeatherNodes: boolean;
  weatherNodes: { date: string; source: string; fetchedAt: string } | null;
  showFires?: boolean;
  fireVisibleCount?: number;
  fireTotalCount?: number;
  fireStatus?: string | null;
}) {
  const { s2, hydro, weatherNodes } = args;
  return buildRenderedLayersList({
    showH3: args.showH3,
    h3Metric: args.h3Metric,
    activeH3Resolution: args.activeH3Resolution,
    effectiveSimRun: args.effectiveSimRun,
    simDayIndex: args.simDayIndex,
    activeDate: args.activeDate,
    h3Source: args.h3Source,
    showCatchments: args.showCatchments,
    catchmentsSource: args.catchmentsSource,
    showAdm1: args.showAdm1,
    adm1Metric: args.adm1Metric,
    adm1Source: args.adm1Source,
    showRivers: args.showRivers,
    showFootprints: args.showFootprints,
    footprintCount: args.footprintCount,
    showRealS2: s2.showRealS2,
    s2SceneReady: Boolean(s2.s2Scene && s2.selectedAoi?.geometry),
    s2Mode: s2.s2Mode,
    showWofsObservedWater: hydro.showWofsObservedWater,
    wofsDate: hydro.hydroStatus?.wofs.renderableWmsScene?.date,
    hasWofsTemplate: Boolean(hydro.hydroStatus?.wofs.wmsGetMapTemplate),
    showChirpsRainfall: hydro.showChirpsRainfall,
    chirpsDate: hydro.hydroStatus?.chirpsRamp?.observationDate,
    chirpsReady: Boolean(
      hydro.hydroStatus?.chirpsRamp &&
        hydro.hydroStatus.chirpsRamp.status !== 'unavailable' &&
        (hydro.hydroStatus.chirpsRamp.cells?.length ?? 0) > 0
    ),
    showOsmContext: hydro.showOsmContext,
    osmOk: hydro.osmData?.status === 'ok',
    osmCached: hydro.osmData?.cached,
    showHistoricalWaterExtent: hydro.showHistoricalWaterExtent,
    showNotwaneRiverAndCatchment: hydro.showNotwaneRiverAndCatchment,
    showWeatherNodes: args.showWeatherNodes,
    weatherDate: weatherNodes?.date,
    weatherSourceNote: weatherNodes
      ? `${weatherNodes.source} · ${weatherNodes.fetchedAt.slice(0, 16).replace('T', ' ')}`
      : undefined,
    showFires: args.showFires,
    fireVisibleCount: args.fireVisibleCount,
    fireTotalCount: args.fireTotalCount,
    fireStatus: args.fireStatus,
  });
}
