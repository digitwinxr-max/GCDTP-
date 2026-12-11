/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Model3DFormat, Model3DRecord } from '../types/gcdtp';
import { getCesium } from './viewer';

export function isMeshFormat(format: Model3DFormat): boolean {
  return format === 'glb' || format === 'gltf';
}

export function isSplatFormat(format: Model3DFormat): boolean {
  return format === 'ply' || format === 'splat' || format === 'ksplat' || format === 'spz';
}

export interface MountedModelsRegistry {
  primitivesById: Map<string, any>;
  entityIds: Set<string>;
}

export function createMountedModelsRegistry(): MountedModelsRegistry {
  return {
    primitivesById: new Map<string, any>(),
    entityIds: new Set<string>(),
  };
}

export function clearMountedModels(viewer: any, registry: MountedModelsRegistry): void {
  if (!viewer || viewer.isDestroyed()) {
    registry.primitivesById.clear();
    registry.entityIds.clear();
    return;
  }

  for (const prim of registry.primitivesById.values()) {
    try {
      if (viewer.scene?.primitives?.contains?.(prim)) {
        viewer.scene.primitives.remove(prim);
      } else if (typeof prim?.destroy === 'function' && !prim.isDestroyed?.()) {
        prim.destroy();
      }
    } catch {
      // Ignore cleanup errors on destroyed primitives
    }
  }
  registry.primitivesById.clear();

  for (const entityId of registry.entityIds) {
    const ent = viewer.entities.getById(entityId);
    if (ent) viewer.entities.remove(ent);
  }
  registry.entityIds.clear();

  viewer.scene.requestRender();
}

export function computeModelEnuMatrix(Cesium: any, model: Model3DRecord): any {
  const origin = Cesium.Cartesian3.fromDegrees(model.lon, model.lat, model.heightOffsetM);
  const hpr = new Cesium.HeadingPitchRoll(
    Cesium.Math.toRadians(model.headingDeg),
    Cesium.Math.toRadians(model.pitchDeg),
    Cesium.Math.toRadians(model.rollDeg)
  );
  const hprTransform = Cesium.Transforms.headingPitchRollToFixedFrame(origin, hpr);
  const safeScale = Number.isFinite(model.scale) && model.scale > 0 ? model.scale : 1;
  return Cesium.Matrix4.multiplyByUniformScale(
    hprTransform,
    safeScale,
    new Cesium.Matrix4()
  );
}

export function flyCameraToModel(
  viewer: any,
  lon: number,
  lat: number,
  heightOffsetM = 0
): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;
  const targetHeight = Math.max(250, heightOffsetM + 350);
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat - 0.0025, targetHeight),
    duration: 1.4,
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-42),
      roll: 0,
    },
  });
  viewer.scene.requestRender();
}

export async function syncModelsOnGlobe(params: {
  viewer: any;
  registry: MountedModelsRegistry;
  models: Model3DRecord[];
  isCancelled: () => boolean;
}): Promise<void> {
  const { viewer, registry, models, isCancelled } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  clearMountedModels(viewer, registry);

  for (const model of models) {
    if (isCancelled() || viewer.isDestroyed()) return;

    const position = Cesium.Cartesian3.fromDegrees(
      model.lon,
      model.lat,
      model.heightOffsetM + 4
    );

    if (isSplatFormat(model.format)) {
      const splatEntityId = `splat-${model.id}`;
      registry.entityIds.add(splatEntityId);
      viewer.entities.add({
        id: splatEntityId,
        name: `SPLAT ${model.name}`,
        position,
        point: {
          pixelSize: 13,
          color: Cesium.Color.fromCssColorString('#D9A441'),
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `SPLAT ${model.name}`,
          font: '600 12px "DM Sans", sans-serif',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          fillColor: Cesium.Color.fromCssColorString('#fde68a'),
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.84)'),
          backgroundPadding: new Cesium.Cartesian2(6, 4),
          pixelOffset: new Cesium.Cartesian2(0, -18),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: {
          splatModelId: model.id,
        },
      });
      continue;
    }

    if (isMeshFormat(model.format)) {
      const modelUrl = `/api/models/${encodeURIComponent(model.id)}/file`;
      try {
        const modelMatrix = computeModelEnuMatrix(Cesium, model);
        const primitive = await Cesium.Model.fromGltfAsync({
          url: modelUrl,
          modelMatrix,
          scale: 1.0,
        });
        if (isCancelled() || viewer.isDestroyed()) {
          if (typeof primitive?.destroy === 'function' && !primitive.isDestroyed?.()) {
            primitive.destroy();
          }
          return;
        }
        viewer.scene.primitives.add(primitive);
        registry.primitivesById.set(model.id, primitive);

        // Anchor marker label so georeferenced GLB remains discoverable at national zoom
        const anchorEntityId = `glb-pin-${model.id}`;
        registry.entityIds.add(anchorEntityId);
        viewer.entities.add({
          id: anchorEntityId,
          name: `GLB ${model.name}`,
          position,
          point: {
            pixelSize: 10,
            color: Cesium.Color.fromCssColorString('#1B7F79'),
            outlineColor: Cesium.Color.fromCssColorString('#ffffff'),
            outlineWidth: 1.5,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `3D ${model.name}`,
            font: '600 12px "DM Sans", sans-serif',
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            fillColor: Cesium.Color.fromCssColorString('#99f6e4'),
            outlineColor: Cesium.Color.fromCssColorString('#020617'),
            outlineWidth: 3,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('rgba(2, 6, 23, 0.8)'),
            backgroundPadding: new Cesium.Cartesian2(6, 3),
            pixelOffset: new Cesium.Cartesian2(0, -16),
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 600000),
          },
          properties: {
            glbModelId: model.id,
          },
        });
      } catch {
        if (isCancelled() || viewer.isDestroyed()) return;
        const errEntityId = `glb-err-${model.id}`;
        registry.entityIds.add(errEntityId);
        viewer.entities.add({
          id: errEntityId,
          name: `GLB Error: ${model.name}`,
          position,
          point: {
            pixelSize: 11,
            color: Cesium.Color.fromCssColorString('#ec4899'),
            outlineColor: Cesium.Color.fromCssColorString('#020617'),
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `GLB ERR: ${model.name}`,
            font: '600 12px "DM Sans", sans-serif',
            fillColor: Cesium.Color.fromCssColorString('#fbcfe8'),
            outlineColor: Cesium.Color.fromCssColorString('#020617'),
            outlineWidth: 3,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('rgba(80, 7, 36, 0.88)'),
            backgroundPadding: new Cesium.Cartesian2(6, 4),
            pixelOffset: new Cesium.Cartesian2(0, -18),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }
    }
  }

  if (!viewer.isDestroyed()) {
    viewer.scene.requestRender();
  }
}
