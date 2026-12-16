/* eslint-disable @typescript-eslint/no-explicit-any */
import type { AssetRecord } from '../types/gcdtp';
import { getCesium } from './viewer';

function buildCircleRingPositions(
  Cesium: any,
  lon: number,
  lat: number,
  radiusKm = 24,
  segments = 24
) {
  const pts: number[] = [];
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    pts.push(lon + dLon * Math.cos(theta), lat + dLat * Math.sin(theta));
  }
  return Cesium.Cartesian3.fromDegreesArray(pts);
}

/**
 * Sprint 3.5 camera-height top-N rule:
 * < 800 km -> 10 labels
 * 800..2,000 km -> 5 labels
 * > 2,000 km -> 3 labels
 */
export function getMaxAssetLabelsForHeight(camKm: number): number {
  if (camKm < 800) return 10;
  if (camKm <= 2000) return 5;
  return 3;
}

export function syncAssetEntities(params: {
  viewer: any;
  assets: AssetRecord[];
  selectedAssetId: string | null;
  simulationScoresByAsset?: Record<string, number> | null;
}): void {
  const { viewer, assets, selectedAssetId, simulationScoresByAsset } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  const validIds = new Set(
    assets.flatMap((a) => [
      `asset-${a.asset.id}`,
      `asset-ring-${a.asset.id}`,
      `asset-leader-${a.asset.id}`,
    ])
  );

  const toRemove: unknown[] = [];
  viewer.entities.values.forEach((ent: { id?: string }) => {
    if (
      (ent.id?.startsWith('asset-') ||
        ent.id?.startsWith('asset-ring-') ||
        ent.id?.startsWith('asset-leader-')) &&
      !validIds.has(ent.id)
    ) {
      toRemove.push(ent);
    }
  });
  toRemove.forEach((ent) => viewer.entities.remove(ent));

  assets.forEach((record) => {
    const { asset, score } = record;
    const isSelected = selectedAssetId === asset.id;
    const entityId = `asset-${asset.id}`;
    const ringId = `asset-ring-${asset.id}`;
    const leaderId = `asset-leader-${asset.id}`;

    const existing = viewer.entities.getById(entityId);
    if (existing) viewer.entities.remove(existing);
    const existingRing = viewer.entities.getById(ringId);
    if (existingRing) viewer.entities.remove(existingRing);
    const existingLeader = viewer.entities.getById(leaderId);
    if (existingLeader) viewer.entities.remove(existingLeader);

    const effectiveRisk = simulationScoresByAsset?.[asset.id] ?? score?.compositeRisk ?? 0;

    const colorHex =
      effectiveRisk >= 75
        ? '#ef4444'
        : effectiveRisk >= 55
        ? '#f59e0b'
        : effectiveRisk >= 30
        ? '#38bdf8'
        : '#10b981';

    const anchorPos = Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, 0);
    if (!Number.isFinite(asset.lon) || !Number.isFinite(asset.lat)) return;

    viewer.entities.add({
      id: entityId,
      name: asset.name,
      position: anchorPos,
      point: {
        pixelSize: isSelected ? 14 : 9,
        color: Cesium.Color.fromCssColorString(colorHex),
        outlineColor: Cesium.Color.fromCssColorString(isSelected ? '#ffffff' : '#020617'),
        outlineWidth: isSelected ? 3.5 : 1.5,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: `${asset.name} (${effectiveRisk})`,
        font: isSelected ? 'bold 12px "DM Sans", sans-serif' : '500 12px "DM Sans", sans-serif',
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        outlineColor: Cesium.Color.fromCssColorString('#020617'),
        outlineWidth: 3,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.86)'),
        backgroundPadding: new Cesium.Cartesian2(7, 4),
        fillColor: Cesium.Color.fromCssColorString(isSelected ? '#38bdf8' : '#f1f5f9'),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -16),
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
          0,
          isSelected ? 6000000 : 3500000
        ),
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      properties: {
        assetData: {
          asset,
          score: score ? { ...score, compositeRisk: effectiveRisk } : undefined,
        },
      },
    });

    // Polyline ring for critical assets (>=75) — zero ellipses
    if (effectiveRisk >= 75) {
      viewer.entities.add({
        id: ringId,
        polyline: {
          positions: buildCircleRingPositions(Cesium, asset.lon, asset.lat, 24, 24),
          width: 2.0,
          material: new Cesium.PolylineDashMaterialProperty({
            color: Cesium.Color.fromCssColorString('#ef4444'),
            dashLength: 10,
          }),
          clampToGround: true,
        },
      });
    }
  });

  viewer.scene.requestRender();
}

export function declutterAssetLabels(params: {
  viewer: any;
  assets: AssetRecord[];
  selectedAssetId: string | null;
  simulationScoresByAsset?: Record<string, number> | null;
  fallbackAltitudeKm?: number;
}): void {
  const {
    viewer,
    assets,
    selectedAssetId,
    simulationScoresByAsset,
    fallbackAltitudeKm = 1800,
  } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  const camCarto = viewer.camera.positionCartographic;
  const camKm = camCarto ? Math.round(camCarto.height / 1000) : fallbackAltitudeKm;
  const maxLabels = getMaxAssetLabelsForHeight(camKm);

  const ranked = [...assets].sort((a, b) => {
    if (selectedAssetId === a.asset.id) return -1;
    if (selectedAssetId === b.asset.id) return 1;
    const ra = simulationScoresByAsset?.[a.asset.id] ?? a.score?.compositeRisk ?? 0;
    const rb = simulationScoresByAsset?.[b.asset.id] ?? b.score?.compositeRisk ?? 0;
    return rb - ra;
  });

  const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const candidateOffsets: Array<[number, number]> = [
    [0, -16],
    [28, -32],
    [-28, -32],
    [34, 22],
    [-34, 22],
    [54, -14],
    [-54, -14],
    [0, -52],
    [0, 38],
  ];

  const canvasW = viewer.scene.canvas?.clientWidth || 1200;
  const canvasH = viewer.scene.canvas?.clientHeight || 720;

  let visibleCount = 0;
  for (const asset of ranked) {
    const entity = viewer.entities.getById(`asset-${asset.asset.id}`);
    const leaderId = `asset-leader-${asset.asset.id}`;
    const existingLeader = viewer.entities.getById(leaderId);
    if (!entity?.label) continue;

    const isSelected = selectedAssetId === asset.asset.id;
    if (!isSelected && visibleCount >= maxLabels) {
      entity.label.show = false;
      if (existingLeader) viewer.entities.remove(existingLeader);
      continue;
    }

    const sampledHeight =
      viewer.scene.globe?.getHeight?.(
        Cesium.Cartographic.fromDegrees(asset.asset.lon, asset.asset.lat)
      ) ?? 0;
    const pos = Cesium.Cartesian3.fromDegrees(asset.asset.lon, asset.asset.lat, sampledHeight);
    const winPos = Cesium.SceneTransforms.wgs84ToWindowCoordinates(viewer.scene, pos);
    if (!winPos || !Number.isFinite(winPos.x) || !Number.isFinite(winPos.y)) {
      entity.label.show = false;
      if (existingLeader) viewer.entities.remove(existingLeader);
      continue;
    }

    const effectiveScore =
      simulationScoresByAsset?.[asset.asset.id] ?? asset.score?.compositeRisk ?? 0;
    const textStr = `${asset.asset.name} (${effectiveScore})`;
    const approxW = Math.max(106, Math.min(240, textStr.length * 6.9 + 18));
    const approxH = 24;

    let chosenOffset: [number, number] | null = null;
    for (const [ox, oy] of candidateOffsets) {
      const cx = winPos.x + ox;
      const cy = winPos.y + oy;
      const box = {
        x1: cx - approxW / 2 - 4,
        x2: cx + approxW / 2 + 4,
        y1: cy - approxH - 3,
        y2: cy + 3,
      };
      const outOfBounds =
        box.x1 < 6 || box.x2 > canvasW - 6 || box.y1 < 6 || box.y2 > canvasH - 6;
      if (outOfBounds) continue;

      const overlaps = placedBoxes.some(
        (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
      );
      if (!overlaps) {
        chosenOffset = [ox, oy];
        placedBoxes.push(box);
        break;
      }
    }

    if (chosenOffset || isSelected) {
      const [ox, oy] = chosenOffset ?? [0, -16];
      entity.label.show = true;
      entity.label.pixelOffset = new Cesium.Cartesian2(ox, oy);
      visibleCount++;

      const movedFar = Math.abs(ox) > 6 || Math.abs(oy + 16) > 6;
      let leaderPositions: [any, any] | null = null;
      if (movedFar) {
        const targetScreen = new Cesium.Cartesian2(winPos.x + ox, winPos.y + oy - 6);
        const ray = viewer.camera.getPickRay(targetScreen);
        const worldTarget = ray
          ? viewer.scene.globe.pick(ray, viewer.scene) ??
            viewer.camera.pickEllipsoid(targetScreen, Cesium.Ellipsoid.WGS84)
          : null;
        if (
          worldTarget &&
          Number.isFinite(worldTarget.x) &&
          Number.isFinite(worldTarget.y) &&
          Number.isFinite(worldTarget.z) &&
          Cesium.Cartesian3.distance(pos, worldTarget) > 25
        ) {
          leaderPositions = [pos, worldTarget];
        }
      }

      if (leaderPositions) {
        if (existingLeader?.polyline) {
          existingLeader.polyline.positions = leaderPositions;
          existingLeader.show = true;
        } else {
          viewer.entities.add({
            id: leaderId,
            show: true,
            polyline: {
              positions: leaderPositions,
              width: 1.4,
              material: Cesium.Color.fromCssColorString(
                isSelected ? 'rgba(56, 189, 248, 0.9)' : 'rgba(148, 163, 184, 0.78)'
              ),
              clampToGround: true,
            },
          });
        }
      } else if (existingLeader) {
        viewer.entities.remove(existingLeader);
      }
    } else {
      entity.label.show = false;
      if (existingLeader) viewer.entities.remove(existingLeader);
    }
  }

  viewer.scene.requestRender();
}
