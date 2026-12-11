/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  DE_AFRICA_GABORONE_DAM_WATERBODY,
  NOTWANE_RIVER_REACHES,
  NOTWANE_UPSTREAM_SUBBASINS,
} from '../data/gaboroneNotwaneHydro';
import type { AoiBoundaryRecord, FireHotspotRecord } from '../types/gcdtp';
import type { DbWeatherNodesPayload } from '../components/LayerManagerDrawer';
import { getCesium } from './viewer';

export function clearHydroAndStationEntities(viewer: any): void {
  if (!viewer || viewer.isDestroyed()) return;
  const fireIds = viewer.entities.values
    .map((e: { id?: string }) => e.id)
    .filter((id: unknown): id is string => typeof id === 'string' && id.startsWith('fire-'));
  const dynamicIds = [
    'sensor-gaborone',
    'sensor-maun',
    'sensor-kasane',
    'aoi-boundary-outline',
    'hydro-dam-historical-outline',
    ...[0, 1, 2, 3, 4].map((idx) => `aoi-boundary-outline-${idx}`),
    ...NOTWANE_UPSTREAM_SUBBASINS.map((sb) => `hydro-basin-${sb.hybasId}`),
    ...NOTWANE_RIVER_REACHES.map((r) => `hydro-river-${r.hyrivId}`),
    ...fireIds,
    'story-highlight',
  ];
  dynamicIds.forEach((id) => {
    const e = viewer.entities.getById(id);
    if (e) viewer.entities.remove(e);
  });
}

export function syncHydroAndStationEntities(params: {
  viewer: any;
  showRealS2: boolean;
  selectedAoi: AoiBoundaryRecord | null;
  showHistoricalWaterExtent: boolean;
  showNotwaneRiverAndCatchment: boolean;
  showWeatherNodes: boolean;
  weatherNodes: DbWeatherNodesPayload | null;
  fireHotspots?: FireHotspotRecord[];
}): void {
  const {
    viewer,
    showRealS2,
    selectedAoi,
    showHistoricalWaterExtent,
    showNotwaneRiverAndCatchment,
    showWeatherNodes,
    weatherNodes,
    fireHotspots,
  } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  clearHydroAndStationEntities(viewer);

  if (showRealS2 && selectedAoi?.geometry) {
    const polygons =
      selectedAoi.geometry.type === 'Polygon'
        ? [selectedAoi.geometry.coordinates]
        : selectedAoi.geometry.coordinates;
    polygons.forEach((rings, polyIdx) => {
      const outerRing = rings[0] || [];
      if (outerRing.length >= 3) {
        const closedRing =
          outerRing[0][0] === outerRing[outerRing.length - 1][0] &&
          outerRing[0][1] === outerRing[outerRing.length - 1][1]
            ? outerRing
            : [...outerRing, outerRing[0]];
        viewer.entities.add({
          id: `aoi-boundary-outline-${polyIdx}`,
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
    });
  }

  if (showHistoricalWaterExtent) {
    const damOuter =
      DE_AFRICA_GABORONE_DAM_WATERBODY.geometry.type === 'Polygon'
        ? DE_AFRICA_GABORONE_DAM_WATERBODY.geometry.coordinates[0]
        : DE_AFRICA_GABORONE_DAM_WATERBODY.geometry.coordinates[0]?.[0] || [];
    if (damOuter.length >= 3) {
      viewer.entities.add({
        id: 'hydro-dam-historical-outline',
        name: 'Gaborone Dam — Historical water extent (DE Africa)',
        polygon: {
          hierarchy: Cesium.Cartesian3.fromDegreesArray(
            damOuter.flatMap(([lon, lat]) => [lon, lat])
          ),
          material: Cesium.Color.fromCssColorString('rgba(34, 211, 238, 0.14)'),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('#22d3ee'),
          outlineWidth: 2,
          height: 0,
          clampToGround: true,
        },
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArray(
            damOuter.flatMap(([lon, lat]) => [lon, lat])
          ),
          width: 2.2,
          material: Cesium.Color.fromCssColorString('#22d3ee'),
          clampToGround: true,
        },
      });
    }
  }

  if (showNotwaneRiverAndCatchment) {
    NOTWANE_UPSTREAM_SUBBASINS.forEach((sb) => {
      const ring =
        sb.geometry.type === 'Polygon'
          ? sb.geometry.coordinates[0]
          : sb.geometry.coordinates[0]?.[0] || [];
      if (ring.length >= 3) {
        viewer.entities.add({
          id: `hydro-basin-${sb.hybasId}`,
          name: `HydroBASINS L7 ${sb.hybasId}`,
          polyline: {
            positions: Cesium.Cartesian3.fromDegreesArray(ring.flatMap(([lon, lat]) => [lon, lat])),
            width: 1.8,
            material: new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString('rgba(125, 211, 252, 0.78)'),
              dashLength: 12,
            }),
            clampToGround: true,
          },
        });
      }
    });

    NOTWANE_RIVER_REACHES.forEach((reach) => {
      if (reach.coordinates.length >= 2) {
        viewer.entities.add({
          id: `hydro-river-${reach.hyrivId}`,
          name: `Notwane Reach HYRIV_ID ${reach.hyrivId}`,
          polyline: {
            positions: Cesium.Cartesian3.fromDegreesArray(
              reach.coordinates.flatMap(([lon, lat]) => [lon, lat])
            ),
            width: Math.max(1.8, reach.ordStra * 0.65),
            material: Cesium.Color.fromCssColorString('#38bdf8'),
            clampToGround: true,
          },
        });
      }
    });
  }

  if (showWeatherNodes && weatherNodes) {
    [
      {
        id: 'sensor-gaborone',
        name: 'Gaborone',
        lon: 25.91,
        lat: -24.65,
        data: weatherNodes.gaborone,
      },
      {
        id: 'sensor-maun',
        name: 'Maun',
        lon: 23.42,
        lat: -19.98,
        data: weatherNodes.maun,
      },
      {
        id: 'sensor-kasane',
        name: 'Kasane',
        lon: 25.15,
        lat: -17.82,
        data: weatherNodes.kasane,
      },
    ].forEach((node) => {
      const tempStr = node.data.tempMaxC !== null ? `${node.data.tempMaxC}°C` : 'n/a';
      const precipStr = node.data.precipMm !== null ? `${node.data.precipMm} mm` : 'n/a';
      viewer.entities.add({
        id: node.id,
        position: Cesium.Cartesian3.fromDegrees(node.lon, node.lat, 0),
        point: {
          pixelSize: 7,
          color: Cesium.Color.fromCssColorString('#14b8a6'),
          outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
          outlineWidth: 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `${node.name}: ${tempStr} · ${precipStr}`,
          font: '500 12px "JetBrains Mono", monospace',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString('#090d16'),
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.82)'),
          backgroundPadding: new Cesium.Cartesian2(5, 3),
          fillColor: Cesium.Color.fromCssColorString('#5eead4'),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, 16),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 1100000),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    });
  }

  if (Array.isArray(fireHotspots) && fireHotspots.length > 0) {
    fireHotspots.forEach((fire) => {
      const dateStr = fire.detectedAt ? fire.detectedAt.slice(0, 10) : 'active';
      const provLabel = fire.provider === 'nasa-firms-viirs' ? 'VIIRS' : 'EONET';
      viewer.entities.add({
        id: `fire-${fire.id}`,
        name: `${fire.title} (${provLabel})`,
        position: Cesium.Cartesian3.fromDegrees(fire.lon, fire.lat, 0),
        point: {
          pixelSize: 9,
          color: Cesium.Color.fromCssColorString('#f97316'),
          outlineColor: Cesium.Color.fromCssColorString('#fef08a'),
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `FIRE: ${fire.title} (${provLabel} · ${dateStr})`,
          font: '500 12px "JetBrains Mono", monospace',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString('#090d16'),
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(67, 20, 7, 0.88)'),
          backgroundPadding: new Cesium.Cartesian2(5, 3),
          fillColor: Cesium.Color.fromCssColorString('#fdba74'),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, 16),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 1500000),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    });
  }

  viewer.scene.requestRender();
}

export function deriveWeatherNodes(
  overview: { observationsByAsset?: Record<string, Array<{
    date: string;
    isForecast: boolean;
    tempMaxC: number | null;
    tempMinC: number | null;
    precipMm: number | null;
    windMaxKmh: number | null;
    source: string;
    fetchedAt: string;
  }>> } | null | undefined,
  todayStr: string
): DbWeatherNodesPayload | null {
  const obsMap = overview?.observationsByAsset;
  if (!obsMap) return null;
  const pick = (assetId: string, label: string) => {
    const rows = obsMap[assetId];
    if (!rows || rows.length === 0) return null;
    const row =
      rows.find((o) => o.date === todayStr) ??
      [...rows].filter((o) => !o.isForecast).sort((a, b) => b.date.localeCompare(a.date))[0] ??
      rows[0];
    if (!row) return null;
    return {
      assetId,
      label,
      date: row.date,
      tempMaxC: row.tempMaxC,
      tempMinC: row.tempMinC,
      precipMm: row.precipMm,
      windMaxKmh: row.windMaxKmh,
      source: row.source,
      fetchedAt: row.fetchedAt,
    };
  };
  const gaborone = pick('URB-003', 'Gaborone');
  const maun = pick('ECO-008', 'Maun / Okavango');
  const kasane = pick('ECO-009', 'Kasane / Chobe');
  if (!gaborone || !maun || !kasane) return null;
  return {
    gaborone,
    maun,
    kasane,
    date: gaborone.date,
    source: gaborone.source,
    fetchedAt: gaborone.fetchedAt,
  };
}
