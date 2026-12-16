/* eslint-disable @typescript-eslint/no-explicit-any */
import type { OsmContextResponse } from '../types/gcdtp';
import { getCesium } from './viewer';

export function getBoundedOsmBbox(viewer: any): [number, number, number, number] {
  const damWindow: [number, number, number, number] = [25.88, -24.74, 25.94, -24.68];
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return damWindow;
  try {
    const rect = viewer.camera.computeViewRectangle(
      Cesium.Ellipsoid.WGS84,
      new Cesium.Rectangle()
    );
    if (rect) {
      const west = Cesium.Math.toDegrees(rect.west);
      const south = Cesium.Math.toDegrees(rect.south);
      const east = Cesium.Math.toDegrees(rect.east);
      const north = Cesium.Math.toDegrees(rect.north);
      const lonSpan = east - west;
      const latSpan = north - south;
      if (
        Number.isFinite(lonSpan) &&
        Number.isFinite(latSpan) &&
        lonSpan > 0 &&
        latSpan > 0 &&
        lonSpan <= 0.35 &&
        latSpan <= 0.35
      ) {
        const centerLon = (west + east) / 2;
        const centerLat = (south + north) / 2;
        const halfLon = Math.min(lonSpan / 2, 0.03);
        const halfLat = Math.min(latSpan / 2, 0.03);
        return [
          Number((centerLon - halfLon).toFixed(5)),
          Number((centerLat - halfLat).toFixed(5)),
          Number((centerLon + halfLon).toFixed(5)),
          Number((centerLat + halfLat).toFixed(5)),
        ];
      }
    }
  } catch {
    // ignore
  }
  return damWindow;
}

export function syncOsmEntities(params: {
  viewer: any;
  showOsmContext: boolean;
  osmData: OsmContextResponse | null;
}): void {
  const { viewer, showOsmContext, osmData } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  const existingOsmIds = viewer.entities.values
    .map((entity: { id: string }) => entity.id)
    .filter((id: string) => typeof id === 'string' && id.startsWith('osm-'));
  existingOsmIds.forEach((id: string) => {
    const e = viewer.entities.getById(id);
    if (e) viewer.entities.remove(e);
  });

  if (showOsmContext && osmData?.status === 'ok') {
    osmData.roads.forEach((road) => {
      const cleanCoords: [number, number][] = [];
      for (const [lon, lat] of road.coordinates) {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        const prev = cleanCoords[cleanCoords.length - 1];
        if (prev && Math.abs(prev[0] - lon) < 1e-7 && Math.abs(prev[1] - lat) < 1e-7) continue;
        cleanCoords.push([lon, lat]);
      }
      if (cleanCoords.length < 2) return;
      viewer.entities.add({
        id: `osm-road-${road.id}`,
        name: road.name ? `OSM Road: ${road.name} (${road.highway})` : `OSM Road (${road.highway})`,
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArray(
            cleanCoords.flatMap(([lon, lat]) => [lon, lat])
          ),
          width: ['motorway', 'trunk', 'primary'].includes(road.highway) ? 2.4 : 1.4,
          material: Cesium.Color.fromCssColorString('rgba(245, 158, 11, 0.85)'),
          clampToGround: true,
        },
      });
    });

    osmData.buildings.forEach((bldg) => {
      viewer.entities.add({
        id: `osm-bldg-${bldg.id}`,
        name: bldg.name
          ? `OSM Building Center: ${bldg.name}`
          : `OSM Building Center (${bldg.category})`,
        position: Cesium.Cartesian3.fromDegrees(bldg.lon, bldg.lat, 0),
        point: {
          pixelSize: 4,
          color: Cesium.Color.fromCssColorString('rgba(226, 232, 240, 0.8)'),
          outlineColor: Cesium.Color.fromCssColorString('#0f172a'),
          outlineWidth: 1,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    });

    osmData.facilities.forEach((fac) => {
      viewer.entities.add({
        id: `osm-fac-${fac.id}`,
        name: fac.name
          ? `OSM Facility: ${fac.name} (${fac.category})`
          : `OSM Facility (${fac.category})`,
        position: Cesium.Cartesian3.fromDegrees(fac.lon, fac.lat, 0),
        point: {
          pixelSize: 7.5,
          color: Cesium.Color.fromCssColorString('#34d399'),
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        ...(fac.name
          ? {
              label: {
                text: fac.name,
                font: '500 12px "JetBrains Mono", monospace',
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                outlineColor: Cesium.Color.fromCssColorString('#020617'),
                outlineWidth: 3,
                fillColor: Cesium.Color.fromCssColorString('#a7f3d0'),
                verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                pixelOffset: new Cesium.Cartesian2(0, -10),
                distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 32000),
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
              },
            }
          : {}),
      });
    });
  }

  viewer.scene.requestRender();
}
