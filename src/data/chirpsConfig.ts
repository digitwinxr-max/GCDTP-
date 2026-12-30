export type ChirpsDatasetVersion = 'v2.0' | 'v3.0';

export interface ChirpsDistributionConfig {
  version: ChirpsDatasetVersion;
  productName: string;
  productType: string;
  shortLabel: string;
  source: string;
  attribution: string;
  license: string;
  stacSearchUrl: string | null;
  dailyBaseUrl: string;
  monthlyBaseUrl: string | null;
  dailyCollection: string | null;
  monthlyCollection: string | null;
  nativeResolution: string;
  nativeResolutionDeg: number;
  analysisResolution: string;
  analysisResolutionDeg: number;
  spatialExtentLabel: string;
  temporalCoverage: string;
  publicationStatus: 'operational-verified' | 'candidate-verified-partial' | 'unverified';
  retirementScheduleNote: string;
  units: 'mm' | 'mm/day';
  staleAgeDays: number;
  baselineYears: readonly number[];
  baselineMethodology: string;
  methodologyNote: string;
}

export const CHIRPS_PRELIM_BASE_URL =
  'https://explorer.digitalearth.africa/stac/search';

export const CHIRPS_DEA_S3_HTTPS_BASE =
  'https://deafrica-input-datasets.s3.af-south-1.amazonaws.com/';

export const CHIRPS_V3_SOURCE_COOP_BASE =
  'https://data.source.coop/wfp/chirps-sat-daily/v3.0/';

export const CHIRPS_V2_CONFIG: ChirpsDistributionConfig = {
  version: 'v2.0',
  productName: 'CHIRPS v2.0 Africa Daily & Monthly Rainfall',
  productType: 'daily/monthly infrared+station blend (Africa domain)',
  shortLabel: 'CHIRPS v2.0',
  source: 'UCSB Climate Hazards Center (CHIRPS v2.0) via Digital Earth Africa Open Data',
  attribution: 'Climate Hazards Center, UCSB (CC BY 4.0) · Mirror: Digital Earth Africa',
  license: 'CC BY 4.0',
  stacSearchUrl: CHIRPS_PRELIM_BASE_URL,
  dailyBaseUrl: `${CHIRPS_DEA_S3_HTTPS_BASE}rainfall_chirps_daily/`,
  monthlyBaseUrl: `${CHIRPS_DEA_S3_HTTPS_BASE}rainfall_chirps_monthly/`,
  dailyCollection: 'rainfall_chirps_daily',
  monthlyCollection: 'rainfall_chirps_monthly',
  nativeResolution: '0.05° (~5.5 km at equator, ~5.1 km E–W at 22°S)',
  nativeResolutionDeg: 0.05,
  analysisResolution: '0.25° (~27.5 km derived 5×5 block mean, cos(lat)-weighted)',
  analysisResolutionDeg: 0.25,
  spatialExtentLabel: 'Africa (-20°E to 55°E, 40°S to 40°N; 1500×1600 px, EPSG:4326)',
  temporalCoverage: '1981-01-01 to latest published month/day (~4–6 week lag)',
  publicationStatus: 'operational-verified',
  retirementScheduleNote:
    'CHIRPS v2.0 production is scheduled by UCSB CHC to end after December 2026 following parallel transition with CHIRPS v3.0 (released Jan 2025).',
  units: 'mm/day',
  staleAgeDays: 45,
  baselineYears: [2019, 2020, 2021, 2022, 2023, 2024],
  baselineMethodology:
    '6-year recent monthly mean (2019–2024) from the same CHIRPS v2.0 Africa collection; NOT a WMO 30-year climatological normal (1991–2020).',
  methodologyNote:
    'CHIRPS v2.0 blends infrared Cold Cloud Duration satellite rainfall estimates with station observations on a native 0.05° Africa grid. Separate from point weather forecasts, observed surface water extent, and hydrological river discharge — rainfall depth alone does not confirm flooding.',
};

export const CHIRPS_V3_CONFIG: ChirpsDistributionConfig = {
  version: 'v3.0',
  productName: 'CHIRPS v3.0 SAT Daily Rainfall (IMERG Late V07 downscaled)',
  productType: 'daily satellite-partitioned (DAILY_SAT, quasi-global 60°N–60°S)',
  shortLabel: 'CHIRPS v3.0 SAT',
  source: 'UCSB Climate Hazards Center (CHIRPS v3.0) via WFP / Source Cooperative Open Data',
  attribution: 'Climate Hazards Center, UCSB (CC BY 4.0) · Cloud mirror: WFP / Source Cooperative',
  license: 'CC BY 4.0',
  stacSearchUrl: null,
  dailyBaseUrl: CHIRPS_V3_SOURCE_COOP_BASE,
  monthlyBaseUrl: null,
  dailyCollection: 'chirps-sat-daily',
  monthlyCollection: null,
  nativeResolution: '0.05° (~5.5 km at equator, ~5.1 km E–W at 22°S)',
  nativeResolutionDeg: 0.05,
  analysisResolution: '0.25° (~27.5 km derived 5×5 block mean, cos(lat)-weighted)',
  analysisResolutionDeg: 0.25,
  spatialExtentLabel: 'Quasi-global (-180° to 180°, 60°S to 60°N; 7200×2400 px, EPSG:4326)',
  temporalCoverage: '1998-01-01 to latest published pentad (no monthly COG mirror verified yet)',
  publicationStatus: 'candidate-verified-partial',
  retirementScheduleNote:
    'Official CHIRPS v3.0 daily SAT COG mirror verified live (float32 DEFLATE predictor=3). Direct data.chc.ucsb.edu HTTP timed out from this runtime, and no v3.0 monthly climatology mirror is yet verified — v2.0 remains default until monthly v3.0 parity is available.',
  units: 'mm/day',
  staleAgeDays: 45,
  baselineYears: [],
  baselineMethodology:
    'Monthly v3.0 climatology mirror not yet provisioned on the verified cloud endpoint; daily depth extraction only.',
  methodologyNote:
    'CHIRPS v3.0 uses CHPclim2 climatology, expanded station network with undercatch corrections, and NASA IMERG Late V07 daily disaggregation (DAILY_SAT) on a native 0.05° quasi-global grid.',
};

export function resolveActiveChirpsConfig(overrideVersion?: string): ChirpsDistributionConfig {
  const requested = (
    overrideVersion ??
    (typeof process !== 'undefined' ? process.env?.CHIRPS_VERSION : undefined) ??
    'v2.0'
  )
    .trim()
    .toLowerCase();
  if (requested === 'v3' || requested === 'v3.0') {
    const customDailyBase =
      typeof process !== 'undefined' ? process.env?.CHIRPS_V3_BASE_URL?.trim() : '';
    return customDailyBase
      ? { ...CHIRPS_V3_CONFIG, dailyBaseUrl: customDailyBase }
      : CHIRPS_V3_CONFIG;
  }
  const customStac =
    typeof process !== 'undefined' ? process.env?.CHIRPS_STAC_URL?.trim() : '';
  const customS3 =
    typeof process !== 'undefined' ? process.env?.CHIRPS_V2_S3_BASE_URL?.trim() : '';
  return {
    ...CHIRPS_V2_CONFIG,
    ...(customStac ? { stacSearchUrl: customStac } : {}),
    ...(customS3
      ? {
          dailyBaseUrl: `${customS3.replace(/\/?$/, '/')}rainfall_chirps_daily/`,
          monthlyBaseUrl: `${customS3.replace(/\/?$/, '/')}rainfall_chirps_monthly/`,
        }
      : {}),
  };
}

export const CHIRPS_PRELIM_SPEC = CHIRPS_V2_CONFIG;

// Colourblind-safe YlGnBu/Cividis-inspired sequential precipitation ramp (mm/day)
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

/**
 * Builds the exact Cloud-Optimized GeoTIFF URL for CHIRPS v2.0 (DE Africa S3 layout:
 * daily has YYYY/MM/ subdirectories, monthly is flat under rainfall_chirps_monthly/)
 * or CHIRPS v3.0 SAT Daily (WFP Source Cooperative layout: YYYY/MM/DD/).
 */
export function buildChirpsAssetUrl(
  collection: 'rainfall_chirps_daily' | 'rainfall_chirps_monthly',
  dateStr: string,
  version: ChirpsDatasetVersion = 'v2.0'
): string {
  if (version === 'v3.0') {
    if (collection === 'rainfall_chirps_monthly') {
      throw new Error('No verified CHIRPS v3.0 monthly COG endpoint is configured.');
    }
    const [year = '2026', month = '11', day = '30'] = dateStr.split('-');
    return `${CHIRPS_V3_SOURCE_COOP_BASE}${year}/${month}/${day}/chirps-v3.0.sat.${year}.${month}.${day}.tif`;
  }
  if (collection === 'rainfall_chirps_daily') {
    const [year = '2026', month = '01', day = '01'] = dateStr.split('-');
    return `${CHIRPS_DEA_S3_HTTPS_BASE}rainfall_chirps_daily/${year}/${month}/chirps-v2.0_${year}.${month}.${day}.tif`;
  }
  const [year = '2026', month = '01'] = dateStr.split('-');
  return `${CHIRPS_DEA_S3_HTTPS_BASE}rainfall_chirps_monthly/chirps-v2.0_${year}.${month}.tif`;
}
