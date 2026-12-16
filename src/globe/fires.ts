/* eslint-disable @typescript-eslint/no-explicit-any */
import type {
  FireConfidenceFilter,
  FireHotspotFilterState,
  FireHotspotRecord,
  FirePeriodFilter,
  FirmsWmsLayerOption,
} from '../types/gcdtp';
import { getCesium } from './viewer';

export const FIRMS_WMS_LAYER_OPTIONS: readonly FirmsWmsLayerOption[] = [
  { id: 'fires_viirs_noaa20_24', label: 'VIIRS NOAA-20 (24 h)', windowLabel: '24 h' },
  { id: 'fires_viirs_noaa21_24', label: 'VIIRS NOAA-21 (24 h)', windowLabel: '24 h' },
  { id: 'fires_viirs_24', label: 'All VIIRS combined (24 h)', windowLabel: '24 h' },
  { id: 'fires_modis_24', label: 'MODIS Aqua/Terra (24 h)', windowLabel: '24 h' },
  { id: 'fires_viirs_noaa20_7', label: 'VIIRS NOAA-20 (7 days)', windowLabel: '7 d' },
  { id: 'fires_viirs_noaa21_7', label: 'VIIRS NOAA-21 (7 days)', windowLabel: '7 d' },
  { id: 'fires_modis_7', label: 'MODIS Aqua/Terra (7 days)', windowLabel: '7 d' },
  { id: 'fires_landsat_24', label: 'Landsat thermal (24 h)', windowLabel: '24 h' },
] as const;

export function normalizeFireConfidence(
  raw: string | null | undefined
): 'high' | 'nominal' | 'low' | 'unknown' {
  if (!raw) return 'unknown';
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'h' || trimmed === 'high') return 'high';
  if (trimmed === 'n' || trimmed === 'nominal') return 'nominal';
  if (trimmed === 'l' || trimmed === 'low') return 'low';
  const num = Number(trimmed);
  if (Number.isFinite(num)) {
    if (num >= 80) return 'high';
    if (num >= 30) return 'nominal';
    if (num >= 0) return 'low';
  }
  return 'unknown';
}

export function formatFireConfidenceLabel(raw: string | null | undefined): string {
  if (!raw) return 'Not reported';
  const norm = normalizeFireConfidence(raw);
  if (norm === 'unknown') return raw;
  const cap = norm.charAt(0).toUpperCase() + norm.slice(1);
  if (/^\d+(\.\d+)?$/.test(raw.trim())) {
    return `${cap} (${raw.trim()}%)`;
  }
  return `${cap} (${raw.trim()})`;
}

export function formatSatelliteName(sat: string | null | undefined): string {
  if (!sat) return 'Not reported';
  const s = sat.trim();
  const upper = s.toUpperCase();
  if (upper === 'N20' || upper === '1') return 'NOAA-20 (N20)';
  if (upper === 'N21' || upper === '2') return 'NOAA-21 (N21)';
  if (upper === 'N' || upper === 'SNPP') return 'Suomi NPP (N)';
  if (upper === 'T' || upper === 'TERRA') return 'Terra';
  if (upper === 'A' || upper === 'AQUA') return 'Aqua';
  return s;
}

export function formatFireProductLabel(
  source: string | null | undefined,
  provider?: string
): string {
  const key = source || provider || '';
  switch (key) {
    case 'VIIRS_SNPP_NRT':
      return 'VIIRS Suomi NPP (NRT)';
    case 'VIIRS_NOAA20_NRT':
      return 'VIIRS NOAA-20 (NRT)';
    case 'VIIRS_NOAA21_NRT':
      return 'VIIRS NOAA-21 (NRT)';
    case 'MODIS_NRT':
      return 'MODIS Aqua/Terra (NRT)';
    case 'nasa-eonet':
      return 'NASA EONET Wildfires';
    case 'nasa-firms-viirs':
      return 'NASA FIRMS VIIRS';
    case 'nasa-firms-modis':
      return 'NASA FIRMS MODIS';
    default:
      return key || 'Unknown source';
  }
}

export function formatObservationAge(
  detectedAt: string,
  nowMs = Date.now()
): { label: string; isRecent: boolean; hours: number | null } {
  const ts = Date.parse(detectedAt);
  if (Number.isNaN(ts)) {
    return { label: 'Unknown age', isRecent: false, hours: null };
  }
  const diffMs = Math.max(0, nowMs - ts);
  const hours = diffMs / 3600000;
  const isRecent = hours <= 24;
  if (hours < 1) {
    const mins = Math.max(1, Math.round(diffMs / 60000));
    return { label: `${mins} min ago`, isRecent: true, hours };
  }
  if (hours < 48) {
    return { label: `${Math.round(hours)} h ago`, isRecent, hours };
  }
  const days = Math.floor(hours / 24);
  const remHours = Math.round(hours - days * 24);
  return {
    label: remHours > 0 ? `${days}d ${remHours}h ago` : `${days}d ago`,
    isRecent: false,
    hours,
  };
}

const PERIOD_HOURS: Record<Exclude<FirePeriodFilter, 'all'>, number> = {
  '24h': 24,
  '48h': 48,
  '5d': 120,
};

export function filterFireHotspots(
  hotspots: FireHotspotRecord[],
  filters: FireHotspotFilterState,
  nowMs = Date.now()
): FireHotspotRecord[] {
  const cutoffMs =
    filters.period === 'all' ? null : nowMs - PERIOD_HOURS[filters.period] * 3600000;
  const confFilter: FireConfidenceFilter = filters.confidence;

  return hotspots.filter((fire) => {
    if (cutoffMs !== null) {
      const ts = Date.parse(fire.detectedAt);
      if (Number.isNaN(ts) || ts < cutoffMs) return false;
    }
    if (filters.source !== 'all') {
      if (fire.source !== filters.source && fire.provider !== filters.source) return false;
    }
    if (confFilter !== 'all') {
      const norm = normalizeFireConfidence(fire.confidence);
      if (norm !== confFilter) return false;
    }
    return true;
  });
}

function getConfidenceFillHex(conf: string | null | undefined): string {
  const norm = normalizeFireConfidence(conf);
  if (norm === 'high') return '#ef4444';
  if (norm === 'nominal') return '#f97316';
  if (norm === 'low') return '#eab308';
  return '#fb923c';
}

function getSourceOutlineHex(source: string | null | undefined): string {
  switch (source) {
    case 'VIIRS_SNPP_NRT':
      return '#fef08a';
    case 'VIIRS_NOAA20_NRT':
      return '#fed7aa';
    case 'VIIRS_NOAA21_NRT':
      return '#fecaca';
    case 'MODIS_NRT':
      return '#93c5fd';
    case 'nasa-eonet':
      return '#e2e8f0';
    default:
      return '#fde68a';
  }
}

function getAgeAlpha(detectedAt: string, nowMs: number): number {
  const ts = Date.parse(detectedAt);
  if (Number.isNaN(ts)) return 0.72;
  const hours = Math.max(0, (nowMs - ts) / 3600000);
  if (hours <= 24) return 0.95;
  if (hours <= 48) return 0.78;
  if (hours <= 120) return 0.62;
  return 0.45;
}

function getFrpPixelSize(frp: number | null | undefined, isSelected: boolean): number {
  const base =
    typeof frp === 'number' && Number.isFinite(frp)
      ? Math.max(6, Math.min(15, 5.2 + Math.sqrt(Math.max(0, frp)) * 1.05))
      : 7;
  return isSelected ? Math.min(19, base + 4) : base;
}

export const FIRE_LEGEND_CONFIDENCE = [
  { label: 'High', color: '#ef4444' },
  { label: 'Nominal', color: '#f97316' },
  { label: 'Low', color: '#eab308' },
] as const;

export const FIRE_LEGEND_SOURCES = [
  { id: 'VIIRS_NOAA20_NRT', label: 'NOAA-20', ring: '#fed7aa' },
  { id: 'VIIRS_NOAA21_NRT', label: 'NOAA-21', ring: '#fecaca' },
  { id: 'VIIRS_SNPP_NRT', label: 'Suomi NPP', ring: '#fef08a' },
  { id: 'MODIS_NRT', label: 'MODIS', ring: '#93c5fd' },
] as const;

export function syncFireHotspotEntities(params: {
  viewer: any;
  hotspots: FireHotspotRecord[];
  visible: boolean;
  selectedFireId: string | null;
}): void {
  const { viewer, hotspots, visible, selectedFireId } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;

  const nowMs = Date.now();
  const nextByEntityId = new Map<string, FireHotspotRecord>();
  if (visible) {
    for (const fire of hotspots) {
      if (!Number.isFinite(fire.lat) || !Number.isFinite(fire.lon)) continue;
      nextByEntityId.set(`fire-${fire.id}`, fire);
    }
  }

  viewer.entities.suspendEvents();
  try {
    const toRemove: unknown[] = [];
    for (const ent of viewer.entities.values) {
      if (typeof ent.id === 'string' && ent.id.startsWith('fire-') && !nextByEntityId.has(ent.id)) {
        toRemove.push(ent);
      }
    }
    for (const ent of toRemove) {
      viewer.entities.remove(ent);
    }

    const showCloseLabels = nextByEntityId.size <= 10;

    for (const [entityId, fire] of nextByEntityId.entries()) {
      const isSelected = selectedFireId === fire.id;
      const fillColor = Cesium.Color.fromCssColorString(getConfidenceFillHex(fire.confidence)).withAlpha(
        isSelected ? 1.0 : getAgeAlpha(fire.detectedAt, nowMs)
      );
      const outlineColor = Cesium.Color.fromCssColorString(
        isSelected ? '#ffffff' : getSourceOutlineHex(fire.source || fire.provider)
      ).withAlpha(isSelected ? 1.0 : 0.85);
      const pixelSize = getFrpPixelSize(fire.frp, isSelected);
      const outlineWidth = isSelected ? 3.5 : 1.5;

      const existing = viewer.entities.getById(entityId);
      const satShort = fire.satellite || (fire.provider === 'nasa-eonet' ? 'EONET' : 'FIRMS');
      const timeShort = fire.detectedAt ? fire.detectedAt.slice(11, 16) : '';
      const frpShort = fire.frp !== null && Number.isFinite(fire.frp) ? `${fire.frp} MW` : 'FRP n/a';
      const labelText = `${satShort} · ${frpShort}${timeShort ? ` · ${timeShort}Z` : ''}`;

      if (existing && existing.point) {
        existing.point.pixelSize = pixelSize;
        existing.point.color = fillColor;
        existing.point.outlineColor = outlineColor;
        existing.point.outlineWidth = outlineWidth;
        if (existing.label) {
          existing.label.show = isSelected || showCloseLabels;
          existing.label.text = labelText;
          existing.label.distanceDisplayCondition = new Cesium.DistanceDisplayCondition(
            0,
            isSelected ? 4000000 : 180000
          );
        }
        existing.properties = { fireHotspotData: fire };
        continue;
      }

      viewer.entities.add({
        id: entityId,
        name: fire.title,
        position: Cesium.Cartesian3.fromDegrees(fire.lon, fire.lat, 0),
        point: {
          pixelSize,
          color: fillColor,
          outlineColor,
          outlineWidth,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          show: isSelected || showCloseLabels,
          text: labelText,
          font: isSelected
            ? '600 12px "JetBrains Mono", monospace'
            : '500 12px "JetBrains Mono", monospace',
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString('#020617'),
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(15, 23, 42, 0.9)'),
          backgroundPadding: new Cesium.Cartesian2(6, 4),
          fillColor: Cesium.Color.fromCssColorString('#fed7aa'),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -14),
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
            0,
            isSelected ? 4000000 : 180000
          ),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: {
          fireHotspotData: fire,
        },
      });
    }
  } finally {
    viewer.entities.resumeEvents();
  }

  viewer.scene.requestRender();
}

export function flyCameraToFire(viewer: any, fire: FireHotspotRecord): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return;
  if (!Number.isFinite(fire.lat) || !Number.isFinite(fire.lon)) return;
  const is2D = viewer.scene.mode === Cesium.SceneMode.SCENE2D;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(fire.lon, is2D ? fire.lat : fire.lat - 0.25, 42000),
    duration: 1.4,
    orientation: is2D
      ? undefined
      : {
          heading: Cesium.Math.toRadians(0),
          pitch: Cesium.Math.toRadians(-45),
          roll: 0,
        },
  });
  viewer.scene.requestRender();
}

export function flyCameraToFireHotspots(viewer: any, hotspots: FireHotspotRecord[]): void {
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed() || hotspots.length === 0) return;
  if (hotspots.length === 1) {
    flyCameraToFire(viewer, hotspots[0]);
    return;
  }
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const f of hotspots) {
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lon)) continue;
    if (f.lon < west) west = f.lon;
    if (f.lon > east) east = f.lon;
    if (f.lat < south) south = f.lat;
    if (f.lat > north) north = f.lat;
  }
  if (!Number.isFinite(west)) return;
  const spanDeg = Math.max(east - west, north - south, 0.25);
  const height = Math.max(48000, Math.min(1650000, spanDeg * 165000));
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees((west + east) / 2, (south + north) / 2, height),
    duration: 1.5,
  });
  viewer.scene.requestRender();
}

export function mountFirmsWmsImagery(params: {
  viewer: any;
  currentLayer: any;
  enabled: boolean;
  layerId: string;
  overlayOpacity: number;
  onTileStatus?: (status: 'ok' | 'throttled' | 'error', message?: string) => void;
}): any {
  const { viewer, currentLayer, enabled, layerId, overlayOpacity, onTileStatus } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return null;

  if (currentLayer) {
    try {
      viewer.imageryLayers.remove(currentLayer, true);
    } catch {
      // Ignore already removed layer
    }
  }

  if (!enabled) {
    onTileStatus?.('ok');
    viewer.scene.requestRender();
    return null;
  }

  const validLayer = FIRMS_WMS_LAYER_OPTIONS.some((l) => l.id === layerId)
    ? layerId
    : FIRMS_WMS_LAYER_OPTIONS[0].id;

  const provider = new Cesium.WebMapServiceImageryProvider({
    url: '/api/firms/wms',
    layers: validLayer,
    parameters: {
      service: 'WMS',
      version: '1.1.1',
      format: 'image/png',
      transparent: 'true',
      styles: '',
    },
    tilingScheme: new Cesium.GeographicTilingScheme(),
    rectangle: Cesium.Rectangle.fromDegrees(10, -36, 42, -7),
    tileWidth: 256,
    tileHeight: 256,
    maximumLevel: 10,
    enablePickFeatures: false,
    credit: new Cesium.Credit('NASA FIRMS WMS (server proxy)'),
  });

  if (onTileStatus && provider.errorEvent?.addEventListener) {
    provider.errorEvent.addEventListener((err: { error?: { statusCode?: number } }) => {
      const code = err?.error?.statusCode;
      if (code === 429) {
        onTileStatus(
          'throttled',
          'NASA FIRMS WMS quota reached or rate-limited; retry after the 10-minute window resets.'
        );
      } else if (code === 503) {
        onTileStatus('error', 'FIRMS_MAP_KEY is not configured on the server for WMS tiles.');
      } else {
        onTileStatus('error', 'Unable to load one or more NASA FIRMS WMS tiles.');
      }
    });
  }

  const layer = viewer.imageryLayers.addImageryProvider(provider);
  layer.alpha = Math.min(0.95, overlayOpacity + 0.25);
  viewer.scene.requestRender();
  return layer;
}
