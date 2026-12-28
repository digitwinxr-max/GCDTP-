/* eslint-disable @typescript-eslint/no-explicit-any */
import type {
  FireConfidenceFilter,
  FireHotspotFilterState,
  FireHotspotRecord,
  FirePeriodFilter,
  FirmsWmsLayerOption,
} from '../types/gcdtp';
import { isValidGeoCoordinate, isViewAlive } from './viewer';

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

export function flyCameraToFire(view: any, fire: FireHotspotRecord): boolean {
  if (!isViewAlive(view) || typeof view.goTo !== 'function') return false;
  if (!fire || !isValidGeoCoordinate(fire.lon, fire.lat)) return false;

  void view
    .goTo(
      view.type === '3d'
        ? { center: [fire.lon, fire.lat], zoom: 11, tilt: 45, heading: 0 }
        : { center: [fire.lon, fire.lat], zoom: 11 },
      { duration: 1200 }
    )
    .catch(() => {});
  return true;
}

export function flyCameraToFireHotspots(view: any, hotspots: FireHotspotRecord[]): void {
  if (!isViewAlive(view) || typeof view.goTo !== 'function' || hotspots.length === 0) return;
  if (hotspots.length === 1) {
    flyCameraToFire(view, hotspots[0]);
    return;
  }
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const f of hotspots) {
    if (!isValidGeoCoordinate(f.lon, f.lat)) continue;
    if (f.lon < west) west = f.lon;
    if (f.lon > east) east = f.lon;
    if (f.lat < south) south = f.lat;
    if (f.lat > north) north = f.lat;
  }
  if (!Number.isFinite(west)) return;
  const spanDeg = Math.max(east - west, north - south, 0.25);
  const zoom = spanDeg < 0.5 ? 10 : spanDeg < 1.5 ? 8 : spanDeg < 4 ? 7 : 6;
  void view
    .goTo(
      view.type === '3d'
        ? { center: [(west + east) / 2, (south + north) / 2], zoom, tilt: 15, heading: 0 }
        : { center: [(west + east) / 2, (south + north) / 2], zoom },
      { duration: 1200 }
    )
    .catch(() => {});
}
