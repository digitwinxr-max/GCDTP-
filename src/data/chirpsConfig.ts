export const CHIRPS_PRELIM_BASE_URL =
  'https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/prelim/sat/';

export const CHIRPS_PRELIM_SPEC = {
  productName: 'CHIRPS v3.0 Preliminary Satellite Rainfall (SAT)',
  shortLabel: 'CHIRPS v3 Prelim (SAT)',
  source: 'UCSB Climate Hazards Center (CHIRPS v3.0 daily/prelim/sat)',
  attribution: 'Climate Hazards Center, UCSB (CC BY 4.0)',
  resolution: '0.05° (~5.5 km grid)',
  units: 'mm/day' as const,
  staleAgeDays: 7,
  methodologyNote:
    'CHIRPS preliminary satellite estimate: daily values distribute 5-day (pentad) totals using NASA IMERG and are not local rain-gauge measurements. Separate from Open-Meteo point forecasts, WOfS observed water, and flood forecasts — rainfall alone does not indicate flood risk.',
} as const;

export const CHIRPS_RAINFALL_RAMP = [
  {
    minMm: 0,
    maxMm: 0.1,
    color: 'rgba(148, 163, 184, 0.25)',
    swatch: '#475569',
    label: '0 mm/d (Dry)',
  },
  {
    minMm: 0.1,
    maxMm: 2,
    color: 'rgba(125, 211, 252, 0.72)',
    swatch: '#7dd3fc',
    label: '0.1–2',
  },
  {
    minMm: 2,
    maxMm: 10,
    color: 'rgba(56, 189, 248, 0.80)',
    swatch: '#38bdf8',
    label: '2–10',
  },
  {
    minMm: 10,
    maxMm: 25,
    color: 'rgba(37, 99, 235, 0.86)',
    swatch: '#2563eb',
    label: '10–25',
  },
  {
    minMm: 25,
    maxMm: 50,
    color: 'rgba(124, 58, 237, 0.90)',
    swatch: '#7c3aed',
    label: '25–50',
  },
  {
    minMm: 50,
    maxMm: Infinity,
    color: 'rgba(219, 39, 119, 0.92)',
    swatch: '#db2777',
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
