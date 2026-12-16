/* eslint-disable @typescript-eslint/no-explicit-any */
import { DE_AFRICA_GABORONE_DAM_WATERBODY } from '../data/gaboroneNotwaneHydro';
import { AOI_REGISTRY, computeGeometryBbox } from '../data/aoiRegistry';
import type { WofsAoiId } from '../types/gcdtp';

export type BasemapMode = 'ion-aerial' | 'satellite' | 'dark' | 'light';

export function getCesium(): any {
  return (window as unknown as { Cesium?: any }).Cesium;
}

export function hasCesiumIonToken(): boolean {
  const token = (import.meta as unknown as { env?: Record<string, string> }).env
    ?.VITE_CESIUM_ION_TOKEN?.trim();
  return Boolean(token);
}

export interface InitViewerResult {
  viewer: any;
  ellipsoidProvider: any;
  worldTerrainPromise: Promise<any> | null;
}

export function createCesiumViewer(container: HTMLElement): InitViewerResult | null {
  const Cesium = getCesium();
  if (!Cesium) return null;

  (window as unknown as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
    'https://cesium.com/downloads/cesiumjs/releases/1.118/Build/Cesium/';

  const ellipsoidProvider = new Cesium.EllipsoidTerrainProvider();

  const viewer = new Cesium.Viewer(container, {
    animation: false,
    baseLayer: false,
    baseLayerPicker: false,
    fullscreenButton: false,
    geocoder: false,
    homeButton: false,
    infoBox: false,
    sceneModePicker: false,
    selectionIndicator: false,
    timeline: false,
    navigationHelpButton: false,
    navigationInstructionsInitiallyVisible: false,
    scene3DOnly: true,
    requestRenderMode: true,
    maximumRenderTimeChange: Number.POSITIVE_INFINITY,
    terrainProvider: ellipsoidProvider,
    creditContainer: document.createElement('div'),
    contextOptions: {
      webgl: {
        preserveDrawingBuffer: true,
      },
    },
  });

  viewer.shadows = false;
  viewer.scene.globe.enableLighting = false;
  viewer.scene.globe.depthTestAgainstTerrain = false;
  viewer.scene.fog.enabled = true;
  viewer.scene.globe.showGroundAtmosphere = true;
  if (viewer.scene.screenSpaceCameraController) {
    viewer.scene.screenSpaceCameraController.enableCollisionDetection = true;
    viewer.scene.screenSpaceCameraController.minimumZoomDistance = 150;
  }
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
  });

  const ionToken = (import.meta as unknown as { env?: Record<string, string> }).env
    ?.VITE_CESIUM_ION_TOKEN?.trim();

  let worldTerrainPromise: Promise<any> | null = null;
  if (ionToken) {
    Cesium.Ion.defaultAccessToken = ionToken;
    if (typeof Cesium.createWorldTerrainAsync === 'function') {
      worldTerrainPromise = Cesium.createWorldTerrainAsync({ requestVertexNormals: true });
    }
  }

  viewer.scene.requestRender();
  return { viewer, ellipsoidProvider, worldTerrainPromise };
}

function createUrlTemplateBasemapProvider(Cesium: any, basemapMode: BasemapMode) {
  let url =
    'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  let subdomains: string[] = [];
  let label = 'ArcGIS Imagery';

  if (basemapMode === 'light') {
    url = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
    subdomains = ['a', 'b', 'c', 'd'];
    label = 'Carto Light';
  } else if (basemapMode === 'dark') {
    url = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
    subdomains = ['a', 'b', 'c', 'd'];
    label = 'Carto Dark';
  }

  const opts: Record<string, unknown> = { url, minimumLevel: 0, maximumLevel: 20 };
  if (subdomains.length > 0) opts.subdomains = subdomains;
  return { provider: new Cesium.UrlTemplateImageryProvider(opts), label };
}

export async function applyBasemapImageryAsync(params: {
  viewer: any;
  currentLayer: any;
  basemapMode: BasemapMode;
  isCancelled?: () => boolean;
  onStatus?: (status: 'ok' | 'fallback', label: string, warning?: string | null) => void;
}): Promise<any> {
  const { viewer, currentLayer, basemapMode, isCancelled, onStatus } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return currentLayer;

  let provider: any = null;
  let label = 'ArcGIS Imagery';
  let status: 'ok' | 'fallback' = 'ok';
  let warning: string | null = null;

  if (
    basemapMode === 'ion-aerial' &&
    hasCesiumIonToken() &&
    typeof Cesium.IonImageryProvider?.fromAssetId === 'function'
  ) {
    try {
      const ionToken = (import.meta as unknown as { env?: Record<string, string> }).env
        ?.VITE_CESIUM_ION_TOKEN?.trim();
      if (ionToken && !Cesium.Ion.defaultAccessToken) {
        Cesium.Ion.defaultAccessToken = ionToken;
      }
      provider = await Cesium.IonImageryProvider.fromAssetId(2);
      label = 'Cesium ion Aerial';
    } catch {
      const fb = createUrlTemplateBasemapProvider(Cesium, 'satellite');
      provider = fb.provider;
      label = fb.label;
      status = 'fallback';
      warning = 'Cesium ion aerial imagery failed to load; showing ArcGIS World Imagery.';
    }
  } else {
    const mode = basemapMode === 'ion-aerial' ? 'satellite' : basemapMode;
    const built = createUrlTemplateBasemapProvider(Cesium, mode);
    provider = built.provider;
    label = built.label;
    if (basemapMode === 'ion-aerial') {
      status = 'fallback';
      warning = 'Cesium ion token unavailable; showing ArcGIS World Imagery.';
    }
  }

  if (isCancelled?.() || viewer.isDestroyed()) {
    return currentLayer;
  }

  if (currentLayer && viewer.imageryLayers.contains(currentLayer)) {
    viewer.imageryLayers.remove(currentLayer, true);
  }
  const nextLayer = viewer.imageryLayers.addImageryProvider(provider, 0);
  if (basemapMode === 'ion-aerial' && status === 'ok' && provider?.errorEvent?.addEventListener) {
    let tileErrorCount = 0;
    provider.errorEvent.addEventListener(() => {
      tileErrorCount++;
      if (tileErrorCount === 3) {
        onStatus?.('fallback', 'Cesium ion Aerial', 'Some Cesium ion imagery tiles returned errors.');
      }
    });
  }
  onStatus?.(status, label, warning);
  viewer.scene.requestRender();
  return nextLayer;
}

export function mountAdm0Outlines(viewer: any): () => void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return () => {};

  let cancelled = false;
  const addedIds: string[] = [];
  const colorByIso: Record<string, string> = {
    BWA: 'rgba(59, 130, 246, 0.85)',
    NAM: 'rgba(148, 163, 184, 0.42)',
    ZAF: 'rgba(148, 163, 184, 0.42)',
    ZMB: 'rgba(16, 185, 129, 0.42)',
    ZWE: 'rgba(245, 158, 11, 0.42)',
    MOZ: 'rgba(239, 68, 68, 0.36)',
  };

  fetch('/geo/botswana-adm0.geojson')
    .then((res) => (res.ok ? res.json() : null))
    .then(
      (
        fc: {
          features?: Array<{
            properties?: { shapeISO?: string; shapeName?: string };
            geometry?: { type?: string; coordinates?: unknown };
          }>;
        } | null
      ) => {
        if (cancelled || !fc?.features || viewer.isDestroyed()) return;
        for (const feat of fc.features) {
          const iso = String(feat.properties?.shapeISO || 'UNK');
          const name = String(feat.properties?.shapeName || iso);
          const geom = feat.geometry;
          if (!geom?.coordinates) continue;
          const polygons =
            geom.type === 'Polygon'
              ? [geom.coordinates as number[][][]]
              : geom.type === 'MultiPolygon'
              ? (geom.coordinates as number[][][][])
              : [];
          polygons.forEach((rings, idx) => {
            const rawRing = rings[0];
            if (!Array.isArray(rawRing) || rawRing.length < 4) return;
            const cleanRing: number[][] = [];
            for (const pt of rawRing) {
              if (!Array.isArray(pt) || pt.length < 2) continue;
              const lon = Number(pt[0]);
              const lat = Number(pt[1]);
              if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
              const prev = cleanRing[cleanRing.length - 1];
              if (prev && Math.abs(prev[0] - lon) < 1e-7 && Math.abs(prev[1] - lat) < 1e-7) continue;
              cleanRing.push([lon, lat]);
            }
            if (cleanRing.length < 3) return;
            const id = `adm0-${iso}-${idx}`;
            if (viewer.entities.getById(id)) return;
            addedIds.push(id);
            viewer.entities.add({
              id,
              name: `${name} Boundary`,
              polyline: {
                positions: Cesium.Cartesian3.fromDegreesArray(
                  cleanRing.flatMap(([lon, lat]) => [lon, lat])
                ),
                width: iso === 'BWA' ? 2.2 : 1.5,
                material: new Cesium.PolylineDashMaterialProperty({
                  color: Cesium.Color.fromCssColorString(
                    colorByIso[iso] ?? 'rgba(148, 163, 184, 0.4)'
                  ),
                  dashLength: 10,
                }),
                clampToGround: true,
              },
            });
          });
        }
        viewer.scene.requestRender();
      }
    )
    .catch(() => {});

  return () => {
    cancelled = true;
    if (!viewer.isDestroyed()) {
      addedIds.forEach((id) => {
        const e = viewer.entities.getById(id);
        if (e) viewer.entities.remove(e);
      });
    }
  };
}

export function flyCameraToBotswana(viewer: any): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(23.8, -22.3, 1800000),
    duration: 1.5,
  });
  viewer.scene.requestRender();
}

export function flyCameraToBbox(
  viewer: any,
  bbox?: [number, number, number, number]
): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || !bbox || viewer.isDestroyed()) return;
  const [west, south, east, north] = bbox;
  const spanDeg = Math.max(east - west, north - south);
  const height = spanDeg < 0.15 ? 24000 : spanDeg > 0.7 ? 185000 : 115000;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees((west + east) / 2, (south + north) / 2, height),
    duration: 1.5,
  });
  viewer.scene.requestRender();
}

export function flyCameraToDam(viewer: any): void {
  flyCameraToBbox(viewer, computeGeometryBbox(DE_AFRICA_GABORONE_DAM_WATERBODY.geometry));
}

export function flyCameraToCatchment(viewer: any): void {
  flyCameraToBbox(viewer, [25.24, -25.57, 26.15, -24.44]);
}

export function flyCameraToWofsAoi(viewer: any, targetAoiId: WofsAoiId): void {
  const aoi = AOI_REGISTRY.find((item) => item.id === targetAoiId);
  if (aoi) flyCameraToBbox(viewer, aoi.bbox);
}

export function flyCameraToAsset(viewer: any, lon: number, lat: number): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat - 0.95, 140000),
    duration: 1.6,
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-38),
      roll: 0,
    },
  });
  viewer.scene.requestRender();
}

export function captureMapSnapshotPng(
  viewer: any,
  meta: { label: string; filename: string }
): boolean {
  if (!viewer || viewer.isDestroyed()) return false;
  try {
    viewer.scene.render();
    const glCanvas = viewer.canvas as HTMLCanvasElement;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = glCanvas.width || 1280;
    outCanvas.height = glCanvas.height || 720;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return false;

    ctx.drawImage(glCanvas, 0, 0, outCanvas.width, outCanvas.height);

    // Subtle HUD provenance watermark in bottom-left of exported PNG
    const padX = 16;
    const barH = 34;
    const text = `DigiTwin XR — GCDTP | ${meta.label}`;
    ctx.font = '600 13px "DM Sans", sans-serif';
    const textW = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(2, 6, 23, 0.86)';
    ctx.fillRect(14, outCanvas.height - barH - 14, textW + padX * 2, barH);
    ctx.strokeStyle = 'rgba(27, 127, 121, 0.7)';
    ctx.lineWidth = 1;
    ctx.strokeRect(14, outCanvas.height - barH - 14, textW + padX * 2, barH);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(text, 14 + padX, outCanvas.height - 14 - 12);

    const dataUrl = outCanvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = meta.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  }
}

export function attachViewerInteractionHandlers(params: {
  viewer: any;
  onPickStringId: (pickedId: string) => void;
  onPickAssetData: (assetData: any) => void;
  onPickFireHotspot?: (fireData: any) => void;
  onPickSplatModelId?: (modelId: string) => void;
  onHoverAsset: (assetData: any, pos: { x: number; y: number } | null) => void;
  onCursorCoords: (coords: { lat: number; lon: number }) => void;
  onCameraAltitudeKm: (km: number) => void;
  onDeclutter: () => void;
}): () => void {
  const {
    viewer,
    onPickStringId,
    onPickAssetData,
    onPickFireHotspot,
    onPickSplatModelId,
    onHoverAsset,
    onCursorCoords,
    onCameraAltitudeKm,
    onDeclutter,
  } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return () => {};

  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  handler.setInputAction((movement: { position: unknown }) => {
    const picked = viewer.scene.pick(movement.position);
    if (Cesium.defined(picked) && picked.id) {
      if (typeof picked.id === 'string') {
        onPickStringId(picked.id);
        return;
      }
      const splatModelId = picked.id.properties?.splatModelId?.getValue?.();
      if (typeof splatModelId === 'string' && splatModelId) {
        onPickSplatModelId?.(splatModelId);
        return;
      }
      const fireData = picked.id.properties?.fireHotspotData?.getValue?.();
      if (fireData) {
        onPickFireHotspot?.(fireData);
        return;
      }
      const assetData = picked.id.properties?.assetData?.getValue?.();
      if (assetData) onPickAssetData(assetData);
    }
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  handler.setInputAction((movement: { endPosition: { x: number; y: number } }) => {
    const ray = viewer.camera.getPickRay(movement.endPosition);
    const pos = viewer.scene.globe.pick(ray, viewer.scene);
    if (Cesium.defined(pos)) {
      const carto = Cesium.Cartographic.fromCartesian(pos);
      onCursorCoords({
        lat: Number(Cesium.Math.toDegrees(carto.latitude).toFixed(4)),
        lon: Number(Cesium.Math.toDegrees(carto.longitude).toFixed(4)),
      });
    }
    const picked = viewer.scene.pick(movement.endPosition);
    if (Cesium.defined(picked) && picked.id && typeof picked.id !== 'string') {
      const assetData = picked.id.properties?.assetData?.getValue?.();
      if (assetData) {
        onHoverAsset(assetData, { x: movement.endPosition.x, y: movement.endPosition.y });
        return;
      }
    }
    onHoverAsset(null, null);
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

  let rafId = 0;
  const onCamChange = () => {
    const carto = viewer.camera.positionCartographic;
    if (carto) onCameraAltitudeKm(Math.round(carto.height / 1000));
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => onDeclutter());
  };
  viewer.camera.changed.addEventListener(onCamChange);

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    handler.destroy();
    if (!viewer.isDestroyed()) {
      viewer.camera.changed.removeEventListener(onCamChange);
    }
  };
}

export function flyToNamedTarget(
  viewer: any,
  targetName: string,
  onSelectAssetMatch: (targetLower: string) => void
): void {
  const target = targetName.toLowerCase();
  if (target === 'botswana' || target === 'regional') {
    flyCameraToBotswana(viewer);
    return;
  }
  if (target === 'gaborone-dam') {
    flyCameraToDam(viewer);
    return;
  }
  if (target === 'notwane' || target === 'catchment') {
    flyCameraToCatchment(viewer);
    return;
  }
  onSelectAssetMatch(target);
}
