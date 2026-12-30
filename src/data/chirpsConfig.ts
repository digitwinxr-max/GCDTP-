export const CHIRPS_PRELIM_BASE_URL =
  'https://explorer.digitalearth.africa/stac/search';

export const CHIRPS_DEA_S3_HTTPS_BASE =
  'https://deafrica-input-datasets.s3.af-south-1.amazonaws.com/';

export const CHIRPS_PRELIM_SPEC = {
  productName: 'CHIRPS v2.0 Africa Daily & Monthly Rainfall',
  shortLabel: 'CHIRPS Precipitation',
  source: 'UCSB Climate Hazards Center (CHIRPS v2.0) via Digital Earth Africa Open Data',
  attribution: 'Climate Hazards Center, UCSB (CC BY 4.0) · Mirror: Digital Earth Africa',
  resolution: '0.05° (~5.5 km grid)',
  temporalCoverage: '1981-01-01 to latest published pentad',
  units: 'mm/day' as const,
  staleAgeDays: 45,
  methodologyNote:
    'CHIRPS blends infrared Cold Cloud Duration satellite rainfall estimates with station observations on a 0.05° Africa grid. Separate from Open-Meteo point forecasts, DE Africa WOfS observed surface water, and GloFAS river discharge — rainfall alone does not confirm flooding.',
} as const;

// Colourblind-safe Cividis/YlGnBu-inspired sequential precipitation ramp (mm/day)
export const CHIRPS_RAINFALL_RAMP = [
  {
    minMm: 0,
    maxMm: 0.1,
    color: 'rgba(71, 85, 105, 0.24)',
    swatch: '#475569',
    label: '0 mm/d (Dry)',
  },
  {
    minMm: 0.1,
    maxMm: 2,
    color: 'rgba(186, 230, 253, 0.72)',
    swatch: '#bae6fd',
    label: '0.1–2',
  },
  {
    minMm: 2,
    maxMm: 10,
    color: 'rgba(56, 189, 248, 0.78)',
    swatch: '#38bdf8',
    label: '2–10',
  },
  {
    minMm: 10,
    maxMm: 25,
    color: 'rgba(2, 132, 199, 0.84)',
    swatch: '#0284c7',
    label: '10–25',
  },
  {
    minMm: 25,
    maxMm: 50,
    color: 'rgba(29, 78, 216, 0.88)',
    swatch: '#1d4ed8',
    label: '25–50',
  },
  {
    minMm: 50,
    maxMm: Infinity,
    color: 'rgba(245, 158, 11, 0.92)',
    swatch: '#f59e0b',
    label: '> 50 mm/d',
  },
] as const;

export function getChirpsColorCss(valueMm: number): string {
  if (!Number.isFinite(valueMm) || valueMm < 0.1) {
    return CHIRPS_RAINFALL_RAMP[0].color;
  }
  for (let i = 1; i < CHIRPS_RAINFALL_RAMP.length; i++) {
    const bin = CHIRPS_RAINFALL_RAMP[i];
    if (valueMm < bin.maxMm) {
      return bin.color;
    }
  }
  return CHIRPS_RAINFALL_RAMP[CHIRPS_RAINFALL_RAMP.length - 1].color;
}

export function buildChirpsAssetUrl(
  collection: 'rainfall_chirps_daily' | 'rainfall_chirps_monthly',
  dateStr: string
): string {
  if (collection === 'rainfall_chirps_daily') {
    const [year = '2026', month = '01', day = '01'] = dateStr.split('-');
    return `${CHIRPS_DEA_S3_HTTPS_BASE}rainfall_chirps_daily/${year}/${month}/chirps-v2.0_${year}.${month}.${day}.tif`;
  }
  const [year = '2026', month = '01'] = dateStr.split('-');
  return `${CHIRPS_DEA_S3_HTTPS_BASE}rainfall_chirps_monthly/${year}/chirps-v2.0_${year}.${month}.tif`;
}

