export type ScenarioCategoryId =
  | 'stress-sim'
  | 'precipitation'
  | 'hydrology'
  | 'climate-reanalysis'
  | 'wildfire'
  | 'terrain'
  | 'solar-wind'
  | 'agriculture'
  | 'cmip6-projections'
  | 'ensemble-forecast'
  | 'infrastructure';

export type ScenarioClassification = 'observed' | 'forecast' | 'projection' | 'hypothetical';

export type ColorRampId = 'viridis' | 'cividis' | 'ylgnbu' | 'puor' | 'rdbu';

export interface ScenarioCategoryDefinition {
  id: ScenarioCategoryId;
  label: string;
  shortLabel: string;
  classification: ScenarioClassification;
  datasetOptions: Array<{ id: string; label: string; endpoint: string }>;
  defaultRamp: ColorRampId;
  defaultUnit: string;
  summary: string;
  honestyBanner: string;
  supportsTimelineScrub: boolean;
  supportsBeforeAfter: boolean;
  supportsAbComparison: boolean;
}

export const CLASSIFICATION_META: Record<
  ScenarioClassification,
  { badge: string; toneClass: string; description: string }
> = {
  observed: {
    badge: 'OBSERVED DATA',
    toneClass: 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200',
    description: 'Derived from satellite, gauge, or reanalysis observations; interactive perturbations are explicitly flagged.',
  },
  forecast: {
    badge: 'FORECAST DATA',
    toneClass: 'bg-sky-950/70 border-sky-500/40 text-sky-200',
    description: 'Numerical weather or hydrological ensemble forecast (16-day horizon); non-observed future spread.',
  },
  projection: {
    badge: 'MODELLED PROJECTION',
    toneClass: 'bg-indigo-950/70 border-indigo-500/40 text-indigo-200',
    description: 'Coarse-grid CMIP6 global climate model pathway (~78–185 km); not dynamical Climate DT or bias-adjusted.',
  },
  hypothetical: {
    badge: 'HYPOTHETICAL SCENARIO — NOT LIVE',
    toneClass: 'bg-amber-950/70 border-amber-500/50 text-amber-200',
    description: 'User-defined stress scenario executed against the portfolio water-balance & thermal engine.',
  },
};

export const SCENARIO_CATEGORIES: ScenarioCategoryDefinition[] = [
  {
    id: 'stress-sim',
    label: 'Hydrological & Thermal Stress Sim',
    shortLabel: 'Stress Sim',
    classification: 'hypothetical',
    datasetOptions: [
      { id: 'sim-engine', label: 'GCDTP Water-Balance & Thermal Engine', endpoint: '/api/simulate' },
    ],
    defaultRamp: 'viridis',
    defaultUnit: 'risk /100',
    summary: 'Multi-day rainfall, heat delta, and storm duration shock across Botswana critical infrastructure.',
    honestyBanner: 'User-defined hypothetical stress test anchored to live persisted baseline scores.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'precipitation',
    label: 'Precipitation & Drought Anomaly',
    shortLabel: 'Precipitation',
    classification: 'observed',
    datasetOptions: [
      { id: 'chirps-v2', label: 'CHIRPS v2.0 Daily/Monthly COG (0.05°)', endpoint: '/api/chirps/rainfall' },
    ],
    defaultRamp: 'ylgnbu',
    defaultUnit: 'mm',
    summary: 'Live CHIRPS v2.0 rainfall accumulation vs 2019–2024 baseline with interactive rainfall scaling.',
    honestyBanner: 'Baseline uses observed CHIRPS v2.0 COG data; scaling slider models hypothetical scenario shifts.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'hydrology',
    label: 'Catchment Runoff & Flood Exposure',
    shortLabel: 'Hydrology',
    classification: 'forecast',
    datasetOptions: [
      { id: 'glofas-wofs', label: 'GloFAS Discharge + DE Africa WOfS + Polygon Series', endpoint: '/api/hydro/gaborone-notwane' },
    ],
    defaultRamp: 'ylgnbu',
    defaultUnit: 'm³/s & risk',
    summary: 'Notwane catchment inflow, Gaborone Dam extent, and basin flood-exposure scaling.',
    honestyBanner: 'Combines live WOfS/HydroBASINS geometry with GloFAS discharge and scenario storm multipliers.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'climate-reanalysis',
    label: 'ERA5-Land Heat & Moisture Anomalies',
    shortLabel: 'ERA5-Land',
    classification: 'observed',
    datasetOptions: [
      { id: 'era5-land-zarr', label: 'ERA5-Land 0.5° Botswana Grid + Site Zarr', endpoint: '/api/destine/grid' },
    ],
    defaultRamp: 'rdbu',
    defaultUnit: '°C anomaly',
    summary: '12-month ERA5-Land Botswana grid temperature & precipitation anomalies vs 30-year baseline.',
    honestyBanner: 'Observed ERA5-Land reanalysis; ΔT slider applies a diagnostic sensitivity perturbation.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'wildfire',
    label: 'Wildfire Proximity & Thermal Buffer',
    shortLabel: 'Wildfire',
    classification: 'observed',
    datasetOptions: [
      { id: 'firms-eonet', label: 'NASA FIRMS NRT (VIIRS/MODIS) + EONET', endpoint: '/api/overview' },
    ],
    defaultRamp: 'viridis',
    defaultUnit: 'km / detections',
    summary: 'Distance & radiative power screening between active Botswana thermal hotspots and critical assets.',
    honestyBanner: 'Hotspots are live satellite thermal anomalies; buffer radius (km) is a user screening threshold.',
    supportsTimelineScrub: false,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'terrain',
    label: 'Terrain Slope & D8 Flow Screening',
    shortLabel: 'Terrain GLO-90',
    classification: 'observed',
    datasetOptions: [
      { id: 'copernicus-glo90', label: 'Copernicus DEM GLO-90 DSM (90 m)', endpoint: '/api/destine/terrain' },
    ],
    defaultRamp: 'cividis',
    defaultUnit: 'deg slope',
    summary: 'Site Horn slope, relief, and D8 upstream flow accumulation screening at 90 m DSM resolution.',
    honestyBanner: 'GLO-90 is a Digital Surface Model (not bare-earth DTM); runoff threshold highlights drainage channels.',
    supportsTimelineScrub: false,
    supportsBeforeAfter: true,
    supportsAbComparison: false,
  },
  {
    id: 'solar-wind',
    label: 'Solar Irradiance & Wind Screening',
    shortLabel: 'Solar & Wind',
    classification: 'observed',
    datasetOptions: [
      { id: 'era5-energy', label: 'ERA5-Land GHI Solar & 10 m Wind', endpoint: '/api/destine/sector/energy' },
    ],
    defaultRamp: 'cividis',
    defaultUnit: 'kWh/m²/d',
    summary: 'Multi-site PV irradiance & thermal derating sensitivity across Botswana energy corridors.',
    honestyBanner: 'Screening reanalysis values with thermal derating sensitivity — not bankable P50/P90 yield.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'agriculture',
    label: 'Agriculture Moisture & Heat Stress',
    shortLabel: 'Agriculture',
    classification: 'observed',
    datasetOptions: [
      { id: 'era5-chirps-agri', label: 'ERA5 Soil Moisture + CHIRPS Rainfall', endpoint: '/api/destine/sector/agriculture' },
    ],
    defaultRamp: 'ylgnbu',
    defaultUnit: 'moisture / mm',
    summary: 'Topsoil moisture (0–7 cm), dry-spell risk, and heat-stress exposure for agricultural corridors.',
    honestyBanner: 'Observed soil moisture & CHIRPS precipitation with hypothetical dry-spell perturbation.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'cmip6-projections',
    label: 'CMIP6 Multi-Model Projections',
    shortLabel: 'CMIP6',
    classification: 'projection',
    datasetOptions: [
      { id: 'cmip6-ensemble', label: '6-Model CMIP6 Ensemble (SSP1-2.6 to SSP5-8.5)', endpoint: '/api/destine/cmip6/ensemble' },
    ],
    defaultRamp: 'rdbu',
    defaultUnit: '°C / % Δ',
    summary: 'Decadal warming and rainfall percentage shift across 6 global climate models and 4 SSP pathways.',
    honestyBanner: 'Coarse-grid GCM projections (~78–185 km). Climate DT collection remains restricted on current tier.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'ensemble-forecast',
    label: '40-Member Weather Ensemble Spread',
    shortLabel: 'Ensemble',
    classification: 'forecast',
    datasetOptions: [
      { id: 'open-meteo-ensemble', label: 'Open-Meteo 40-Member Forecast Spread', endpoint: '/api/ensemble' },
    ],
    defaultRamp: 'viridis',
    defaultUnit: 'mm or °C',
    summary: 'Explore 16-day meteorological uncertainty across P10, P50 median, and P90 extreme tails.',
    honestyBanner: 'Live 40-member numerical weather ensemble forecast; P10–P90 represents model spread.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'infrastructure',
    label: 'Infrastructure Vulnerability & A/B Compare',
    shortLabel: 'Infrastructure A/B',
    classification: 'hypothetical',
    datasetOptions: [
      { id: 'portfolio-ab', label: '10-Asset Portfolio Vulnerability Comparator', endpoint: '/api/simulate' },
    ],
    defaultRamp: 'puor',
    defaultUnit: 'Δ risk pts',
    summary: 'Side-by-side Scenario A vs Scenario B hazard stress delta across all 10 Botswana infrastructure assets.',
    honestyBanner: 'Hypothetical A/B comparison showing asset sensitivity amplification under competing scenarios.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
];

export function getScenarioCategory(id: string): ScenarioCategoryDefinition {
  return SCENARIO_CATEGORIES.find((c) => c.id === id) ?? SCENARIO_CATEGORIES[0];
}

const RAMP_STOPS: Record<ColorRampId, Array<[number, number, number]>> = {
  viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ],
  cividis: [
    [0, 32, 76],
    [42, 63, 109],
    [124, 123, 120],
    [187, 173, 108],
    [253, 234, 69],
  ],
  ylgnbu: [
    [247, 252, 240],
    [168, 221, 181],
    [67, 162, 202],
    [8, 104, 172],
    [8, 48, 107],
  ],
  puor: [
    [127, 59, 8],
    [241, 163, 64],
    [247, 247, 247],
    [153, 142, 195],
    [45, 0, 75],
  ],
  rdbu: [
    [33, 102, 172],
    [146, 197, 222],
    [247, 247, 247],
    [244, 165, 130],
    [178, 24, 43],
  ],
};

export const COLOR_RAMP_LABELS: Record<ColorRampId, string> = {
  viridis: 'Viridis (Perceptual)',
  cividis: 'Cividis (CVD-Safe)',
  ylgnbu: 'YlGnBu (Hydro/Precip)',
  puor: 'PuOr (Diverging A/B)',
  rdbu: 'RdBu (Temp Anomaly)',
};

export function sampleColorRampCss(rampId: ColorRampId, normalized01: number): string {
  const stops = RAMP_STOPS[rampId] ?? RAMP_STOPS.viridis;
  const t = Math.max(0, Math.min(1, Number.isFinite(normalized01) ? normalized01 : 0));
  const scaled = t * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  const r = Math.round(a[0] + (b[0] - a[0]) * frac);
  const g = Math.round(a[1] + (b[1] - a[1]) * frac);
  const bl = Math.round(a[2] + (b[2] - a[2]) * frac);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function buildRampGradientCss(rampId: ColorRampId): string {
  const parts = [0, 0.25, 0.5, 0.75, 1].map((t) => `${sampleColorRampCss(rampId, t)} ${Math.round(t * 100)}%`);
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const rKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return rKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface ScenarioAssetImpactRow {
  assetId: string;
  assetName: string;
  sector: string;
  baselineValue: number;
  scenarioValue: number;
  scenarioBValue?: number;
  delta: number;
  unit: string;
  status: 'low' | 'moderate' | 'high' | 'critical';
}

export function computeScenarioAbDelta(
  rows: ScenarioAssetImpactRow[]
): Array<ScenarioAssetImpactRow & { abDiff: number }> {
  return rows.map((row) => ({
    ...row,
    abDiff: Number(((row.scenarioBValue ?? row.baselineValue) - row.scenarioValue).toFixed(2)),
  }));
}

export function buildScenarioCsv(
  category: ScenarioCategoryDefinition,
  rows: ScenarioAssetImpactRow[],
  abMode: boolean
): string {
  const header = abMode
    ? 'category,classification,asset_id,asset_name,sector,baseline,scenario_a,scenario_b,delta_vs_baseline,unit,status'
    : 'category,classification,asset_id,asset_name,sector,baseline,scenario,delta_vs_baseline,unit,status';
  const lines = rows.map((r) => {
    const safeName = `"${r.assetName.replace(/"/g, '""')}"`;
    const safeSector = `"${r.sector.replace(/"/g, '""')}"`;
    if (abMode) {
      return [
        category.id,
        category.classification,
        r.assetId,
        safeName,
        safeSector,
        r.baselineValue,
        r.scenarioValue,
        r.scenarioBValue ?? r.baselineValue,
        r.delta,
        `"${r.unit}"`,
        r.status,
      ].join(',');
    }
    return [
      category.id,
      category.classification,
      r.assetId,
      safeName,
      safeSector,
      r.baselineValue,
      r.scenarioValue,
      r.delta,
      `"${r.unit}"`,
      r.status,
    ].join(',');
  });
  return [header, ...lines].join('\n');
}
