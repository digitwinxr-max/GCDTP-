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

export type DataOrOutputClassification =
  | 'observed-data'
  | 'forecast-data'
  | 'modelled-projection'
  | 'derived-analytical-screening'
  | 'hypothetical-scenario'
  | 'sensitivity-analysis';

/** Backward-compatible alias for the 6-value scientific classification taxonomy. */
export type ScenarioClassification = DataOrOutputClassification;

export type ColorRampId = 'viridis' | 'cividis' | 'ylgnbu' | 'puor' | 'rdbu';

export interface ScenarioCategoryDefinition {
  id: ScenarioCategoryId;
  label: string;
  shortLabel: string;
  /** Default output classification before user parameter overrides. */
  classification: DataOrOutputClassification;
  /** Classification of the underlying input dataset(s). */
  inputClassification: DataOrOutputClassification;
  analyticalMethod: string;
  spatialResolution: string;
  temporalCoverage: string;
  limitations: string;
  isDiagnosticScreening: boolean;
  datasetOptions: Array<{ id: string; label: string; endpoint: string }>;
  defaultRamp: ColorRampId;
  defaultUnit: string;
  summary: string;
  honestyBanner: string;
  supportsTimelineScrub: boolean;
  supportsBeforeAfter: boolean;
  supportsAbComparison: boolean;
}

export interface ScenarioParameterState {
  precipScalePct?: number;
  hydroMultiplier?: number;
  era5TempOffset?: number;
  solarDeratePct?: number;
  agriDrySpellDays?: number;
  fireBufferKm?: number;
  slopeThresholdDeg?: number;
}

export const CLASSIFICATION_META: Record<
  DataOrOutputClassification,
  { badge: string; shortLabel: string; toneClass: string; description: string }
> = {
  'observed-data': {
    badge: 'OBSERVED DATA',
    shortLabel: 'Observed',
    toneClass: 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200',
    description:
      'Unmodified satellite, gauge, or climate reanalysis observations. Any user scaling or offset reclassifies the output as sensitivity analysis or hypothetical scenario.',
  },
  'forecast-data': {
    badge: 'FORECAST DATA',
    shortLabel: 'Forecast',
    toneClass: 'bg-sky-950/70 border-sky-500/40 text-sky-200',
    description:
      'Numerical weather or hydrological ensemble forecast (up to 16-day horizon); non-observed future spread.',
  },
  'modelled-projection': {
    badge: 'MODELLED PROJECTION',
    shortLabel: 'Projection',
    toneClass: 'bg-indigo-950/70 border-indigo-500/40 text-indigo-200',
    description:
      'Coarse-grid CMIP6 global climate model pathway (~78–185 km); not dynamically downscaled or bias-adjusted.',
  },
  'derived-analytical-screening': {
    badge: 'DERIVED ANALYTICAL SCREENING',
    shortLabel: 'Screening',
    toneClass: 'bg-teal-950/70 border-teal-500/40 text-teal-200',
    description:
      'Diagnostic index, spatial proximity count, or threshold exceedance derived from observational inputs for screening rather than engineering design.',
  },
  'hypothetical-scenario': {
    badge: 'HYPOTHETICAL SCENARIO — NOT LIVE',
    shortLabel: 'Hypothetical',
    toneClass: 'bg-amber-950/70 border-amber-500/50 text-amber-200',
    description:
      'User-defined stress scenario or multiplier applied to baseline records. Represents what-if exploration, not observed or forecast conditions.',
  },
  'sensitivity-analysis': {
    badge: 'SENSITIVITY ANALYSIS',
    shortLabel: 'Sensitivity',
    toneClass: 'bg-purple-950/70 border-purple-500/40 text-purple-200',
    description:
      'Controlled perturbation (scaling factor, ΔT offset, or derating) applied to observational or reanalysis baselines to test asset response.',
  },
};

export const SCENARIO_CATEGORIES: ScenarioCategoryDefinition[] = [
  {
    id: 'stress-sim',
    label: 'Hydrological & Thermal Stress Sim',
    shortLabel: 'Stress Sim',
    classification: 'hypothetical-scenario',
    inputClassification: 'observed-data',
    analyticalMethod: 'Additive flood/heat sensitivity index anchored to latest site risk scores',
    spatialResolution: 'Site-level (16 Botswana & SADC assets)',
    temporalCoverage: '7–30 day synthetic stress horizon',
    limitations: 'Simplified linear-damped diagnostic screening model; does not solve 2D hydrodynamics or asset-specific structural failure.',
    isDiagnosticScreening: true,
    datasetOptions: [
      { id: 'sim-engine', label: 'GCDTP Water-Balance & Thermal Engine', endpoint: '/api/simulate' },
    ],
    defaultRamp: 'viridis',
    defaultUnit: 'risk/100',
    summary: 'Multi-day rainfall, heat delta, and storm duration shock across Botswana critical infrastructure.',
    honestyBanner: 'Inputs anchor to live persisted risk baselines; outputs are hypothetical stress-test scenarios.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'precipitation',
    label: 'Precipitation & Drought Anomaly',
    shortLabel: 'Precipitation',
    classification: 'observed-data',
    inputClassification: 'observed-data',
    analyticalMethod: 'Direct CHIRPS v2.0 depth extraction with optional multiplicative scaling factor',
    spatialResolution: '0.05° native COG (~5.5 km); 0.25° display grid',
    temporalCoverage: '14–30 day rolling daily window & 12-month monthly series',
    limitations: 'Scaling percentages ≠ 0% produce sensitivity perturbations, not observations. Incomplete calendar months flagged.',
    isDiagnosticScreening: false,
    datasetOptions: [
      { id: 'chirps-v2', label: 'CHIRPS v2.0 Daily/Monthly COG (0.05°)', endpoint: '/api/chirps/rainfall' },
    ],
    defaultRamp: 'ylgnbu',
    defaultUnit: 'mm',
    summary: 'Live CHIRPS v2.0 rainfall accumulation vs matched-month climatology with optional scaling sensitivity.',
    honestyBanner: 'Baseline uses observed CHIRPS v2.0 COG data; non-zero scaling slider switches output to Sensitivity Analysis.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'hydrology',
    label: 'Catchment Runoff & Flood Exposure',
    shortLabel: 'Hydrology',
    classification: 'derived-analytical-screening',
    inputClassification: 'forecast-data',
    analyticalMethod: 'Site flood-index scaling by runoff multiplier × asset flood sensitivity',
    spatialResolution: 'Catchment polygon (Notwane) & site-level',
    temporalCoverage: 'Latest observation + 14-day exposure horizon',
    limitations: 'Relative flood exposure index (/100), not calibrated hydraulic depth or peak reservoir stage in m³/s.',
    isDiagnosticScreening: true,
    datasetOptions: [
      { id: 'glofas-wofs', label: 'Catchment Hydrology + Observed Surface Water', endpoint: '/api/hydro/gaborone-notwane' },
    ],
    defaultRamp: 'ylgnbu',
    defaultUnit: 'flood/100',
    summary: 'Notwane catchment context, Gaborone Dam extent, and scaled basin flood-exposure screening.',
    honestyBanner: 'Inputs combine observed surface water and river discharge forecast; multiplied outputs are hypothetical screening indices.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'climate-reanalysis',
    label: 'ERA5-Land Heat & Moisture Anomalies',
    shortLabel: 'ERA5-Land',
    classification: 'observed-data',
    inputClassification: 'observed-data',
    analyticalMethod: 'ERA5-Land temperature anomaly extraction with optional additive ΔT offset',
    spatialResolution: '0.5° Botswana grid (~55 km) & site reanalysis',
    temporalCoverage: '12-month reanalysis vs 30-year baseline',
    limitations: 'Non-zero ΔT offsets are diagnostic sensitivity perturbations applied to reanalysis anomalies.',
    isDiagnosticScreening: false,
    datasetOptions: [
      { id: 'era5-land-zarr', label: 'ERA5-Land 0.5° Botswana Grid + Site Series', endpoint: '/api/destine/grid' },
    ],
    defaultRamp: 'rdbu',
    defaultUnit: '°C Δ',
    summary: '12-month ERA5-Land Botswana grid temperature anomalies vs 30-year climatology.',
    honestyBanner: 'Baseline uses ERA5-Land reanalysis; non-zero ΔT offset switches output to Sensitivity Analysis.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'wildfire',
    label: 'Wildfire Proximity & Thermal Buffer',
    shortLabel: 'Wildfire',
    classification: 'derived-analytical-screening',
    inputClassification: 'observed-data',
    analyticalMethod: 'Haversine radial count of active thermal detections around each asset',
    spatialResolution: '375 m–1 km active fire detections; radial buffer (10–150 km)',
    temporalCoverage: 'Near-real-time rolling detections',
    limitations: 'Thermal anomalies include agricultural/controlled burns and are not confirmed wildfires. Buffer count is proximity screening only.',
    isDiagnosticScreening: true,
    datasetOptions: [
      { id: 'firms-eonet', label: 'Satellite Active Thermal & Fire Detections', endpoint: '/api/overview' },
    ],
    defaultRamp: 'viridis',
    defaultUnit: 'fires',
    summary: 'Distance screening between active Botswana thermal hotspots and critical assets.',
    honestyBanner: 'Input detections are near-real-time satellite thermal anomalies; buffered asset counts are derived analytical screening.',
    supportsTimelineScrub: false,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'terrain',
    label: 'Terrain Slope & D8 Flow Screening',
    shortLabel: 'Terrain GLO-90',
    classification: 'derived-analytical-screening',
    inputClassification: 'observed-data',
    analyticalMethod: 'Horn gradient slope & D8 flow accumulation vs user screening threshold',
    spatialResolution: '90 m DSM (~3 arcsec)',
    temporalCoverage: 'Static surface elevation model',
    limitations: 'GLO-90 is a Digital Surface Model (not bare-earth DTM); delta expresses exceedance above selected slope threshold.',
    isDiagnosticScreening: true,
    datasetOptions: [
      { id: 'copernicus-glo90', label: 'Copernicus DEM GLO-90 DSM (90 m)', endpoint: '/api/destine/terrain' },
    ],
    defaultRamp: 'cividis',
    defaultUnit: 'deg',
    summary: 'Site Horn slope, relief, and D8 upstream flow accumulation screening vs slope threshold.',
    honestyBanner: 'Static 90 m DSM input; threshold exceedance values are derived analytical screening outputs.',
    supportsTimelineScrub: false,
    supportsBeforeAfter: true,
    supportsAbComparison: false,
  },
  {
    id: 'solar-wind',
    label: 'Solar Irradiance & Wind Screening',
    shortLabel: 'Solar & Wind',
    classification: 'derived-analytical-screening',
    inputClassification: 'observed-data',
    analyticalMethod: 'Monthly GHI screening with optional proportional thermal/cloud derating',
    spatialResolution: 'Reanalysis site series (~9–28 km native)',
    temporalCoverage: '12-month seasonal reanalysis profile',
    limitations: 'Screening GHI irradiance with linear derating — not bankable P50/P90 solar yield simulation.',
    isDiagnosticScreening: true,
    datasetOptions: [
      { id: 'era5-energy', label: 'ERA5-Land GHI Solar & 10 m Wind', endpoint: '/api/destine/sector/energy' },
    ],
    defaultRamp: 'cividis',
    defaultUnit: 'kWh/m²/d',
    summary: 'Multi-site PV irradiance & thermal derating sensitivity across Botswana energy corridors.',
    honestyBanner: 'Reanalysis screening baseline; non-zero derating slider switches output to Sensitivity Analysis.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'agriculture',
    label: 'Agriculture Moisture & Heat Stress',
    shortLabel: 'Agriculture',
    classification: 'hypothetical-scenario',
    inputClassification: 'observed-data',
    analyticalMethod: 'Drought baseline adjusted by synthetic dry-spell extension & observed rainfall',
    spatialResolution: 'Reanalysis soil moisture + 0.05° CHIRPS precipitation',
    temporalCoverage: '12-month seasonal profile + 0–30 day dry-spell extension',
    limitations: 'Diagnostic moisture-stress proxy (/100); does not model crop phenology, cultivar genetics, or irrigation scheduling.',
    isDiagnosticScreening: true,
    datasetOptions: [
      { id: 'era5-chirps-agri', label: 'Soil Moisture + CHIRPS Precipitation', endpoint: '/api/destine/sector/agriculture' },
    ],
    defaultRamp: 'ylgnbu',
    defaultUnit: 'stress/100',
    summary: 'Topsoil moisture stress screening with optional hypothetical dry-spell extension.',
    honestyBanner: 'Anchored to observed soil moisture and CHIRPS rainfall; dry-spell extensions represent hypothetical scenarios.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'cmip6-projections',
    label: 'CMIP6 Multi-Model Projections',
    shortLabel: 'CMIP6',
    classification: 'modelled-projection',
    inputClassification: 'modelled-projection',
    analyticalMethod: 'CMIP6 GCM temperature anomaly (tas − historical baseline) by SSP & horizon',
    spatialResolution: 'Coarse GCM native grid (~78–185 km)',
    temporalCoverage: 'Historical reference to 2100 (Near/Mid/Late horizons)',
    limitations: 'Unadjusted coarse-grid global climate models; not dynamically downscaled or bias-corrected for local sites.',
    isDiagnosticScreening: false,
    datasetOptions: [
      { id: 'cmip6-ensemble', label: '6-Model CMIP6 Ensemble (SSP1-2.6 to SSP5-8.5)', endpoint: '/api/destine/cmip6/ensemble' },
    ],
    defaultRamp: 'rdbu',
    defaultUnit: '°C Δ',
    summary: 'Decadal warming anomaly shift across 6 global climate models and 4 SSP pathways.',
    honestyBanner: 'Modelled coarse-grid GCM projections (~78–185 km). All values expressed as °C Δ vs model historical baseline.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'ensemble-forecast',
    label: '40-Member Weather Ensemble Spread',
    shortLabel: 'Ensemble',
    classification: 'forecast-data',
    inputClassification: 'forecast-data',
    analyticalMethod: 'Percentile extraction (P10/P50/P90) across 40-member forecast spread',
    spatialResolution: 'Global ensemble NWP grid (~18–28 km)',
    temporalCoverage: '16-day operational forecast horizon',
    limitations: 'Numerical weather ensemble spread represents forecast uncertainty relative to P50 median, not observed rainfall.',
    isDiagnosticScreening: false,
    datasetOptions: [
      { id: 'weather-ensemble', label: '40-Member Numerical Weather Ensemble', endpoint: '/api/ensemble' },
    ],
    defaultRamp: 'viridis',
    defaultUnit: 'mm/d',
    summary: 'Explore 16-day meteorological uncertainty across P10, P50 median, and P90 extreme tails.',
    honestyBanner: 'Live 40-member forecast spread; baseline and chart compare selected percentile against P50 median.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
  {
    id: 'infrastructure',
    label: 'Infrastructure Vulnerability & A/B Compare',
    shortLabel: 'Infrastructure A/B',
    classification: 'hypothetical-scenario',
    inputClassification: 'observed-data',
    analyticalMethod: 'Symmetric dual-scenario stress formula evaluated on identical asset sensitivities',
    spatialResolution: 'Site-level (16 Botswana & SADC assets)',
    temporalCoverage: '7–30 day comparative stress horizon',
    limitations: 'Simplified diagnostic vulnerability screening; equal A and B parameters strictly produce zero B−A difference.',
    isDiagnosticScreening: true,
    datasetOptions: [
      { id: 'portfolio-ab', label: '16-Asset Portfolio Vulnerability Comparator', endpoint: '/api/simulate' },
    ],
    defaultRamp: 'puor',
    defaultUnit: 'risk/100',
    summary: 'Side-by-side Scenario A vs Scenario B hazard stress delta across all 16 Botswana & SADC infrastructure assets.',
    honestyBanner: 'Hypothetical A/B comparison using identical coefficients for Scenario A and Scenario B.',
    supportsTimelineScrub: true,
    supportsBeforeAfter: true,
    supportsAbComparison: true,
  },
];

export function getScenarioCategory(id: string): ScenarioCategoryDefinition {
  return SCENARIO_CATEGORIES.find((c) => c.id === id) ?? SCENARIO_CATEGORIES[0];
}

/**
 * Dynamically resolves the scientific output classification based on category
 * AND whether the user has applied scaling, multipliers, offsets, or extensions.
 * Adjusted observational baselines must NEVER be labelled 'observed-data'.
 */
export function resolveScenarioOutputClassification(
  categoryId: ScenarioCategoryId,
  params: ScenarioParameterState = {}
): DataOrOutputClassification {
  switch (categoryId) {
    case 'stress-sim':
    case 'infrastructure':
      return 'hypothetical-scenario';
    case 'precipitation':
      return (params.precipScalePct ?? 0) === 0 ? 'observed-data' : 'sensitivity-analysis';
    case 'hydrology':
      return Math.abs((params.hydroMultiplier ?? 1) - 1) < 1e-6
        ? 'derived-analytical-screening'
        : 'hypothetical-scenario';
    case 'climate-reanalysis':
      return Math.abs(params.era5TempOffset ?? 0) < 1e-6 ? 'observed-data' : 'sensitivity-analysis';
    case 'wildfire':
    case 'terrain':
      return 'derived-analytical-screening';
    case 'solar-wind':
      return (params.solarDeratePct ?? 0) === 0 ? 'derived-analytical-screening' : 'sensitivity-analysis';
    case 'agriculture':
      return (params.agriDrySpellDays ?? 0) === 0 ? 'derived-analytical-screening' : 'hypothetical-scenario';
    case 'cmip6-projections':
      return 'modelled-projection';
    case 'ensemble-forecast':
      return 'forecast-data';
    default:
      return 'derived-analytical-screening';
  }
}

/**
 * Unified symmetric stress preview scoring formula shared by Scenario A and
 * Scenario B in stress-sim & infrastructure A/B comparison. Guarantees abDiff === 0
 * when Scenario A and Scenario B inputs are identical.
 */
export function computeStressPreviewScore(
  baseScore: number,
  floodSensitivity: number,
  heatSensitivity: number,
  rainMmPerDay: number,
  tempDeltaC: number,
  durationDays = 3
): number {
  const durFactor = 1 + Math.max(0, Math.min(30, durationDays) - 3) * 0.015;
  const rainTerm = Math.max(0, rainMmPerDay) * 0.25 * floodSensitivity * durFactor;
  const heatTerm = tempDeltaC * 3.2 * heatSensitivity * durFactor;
  return Number(Math.min(100, Math.max(0, baseScore + rainTerm + heatTerm)).toFixed(1));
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

function csvCell(value: string | number): string {
  const s = String(value);
  return `"${s.replace(/"/g, '""')}"`;
}

export interface BuildScenarioCsvOptions {
  outputClassification?: DataOrOutputClassification;
  assumptions?: string;
}

export function buildScenarioCsv(
  category: ScenarioCategoryDefinition,
  rows: Array<ScenarioAssetImpactRow & { abDiff?: number }>,
  abMode: boolean,
  options: BuildScenarioCsvOptions = {}
): string {
  const outClass = options.outputClassification ?? category.classification;
  const assumptions = options.assumptions ?? category.honestyBanner;
  const header = abMode
    ? 'category,input_classification,output_classification,analytical_method,spatial_resolution,temporal_coverage,assumptions,limitations,asset_id,asset_name,sector,baseline,scenario_a,scenario_b,ab_diff,delta_vs_baseline,unit,status'
    : 'category,input_classification,output_classification,analytical_method,spatial_resolution,temporal_coverage,assumptions,limitations,asset_id,asset_name,sector,baseline,scenario,delta_vs_baseline,unit,status';

  const lines = rows.map((r) => {
    const commonPrefix = [
      category.id,
      category.inputClassification,
      outClass,
      csvCell(category.analyticalMethod),
      csvCell(category.spatialResolution),
      csvCell(category.temporalCoverage),
      csvCell(assumptions),
      csvCell(category.limitations),
      r.assetId,
      csvCell(r.assetName),
      csvCell(r.sector),
    ];
    if (abMode) {
      const scenB = r.scenarioBValue ?? r.baselineValue;
      const abDiff = r.abDiff ?? Number((scenB - r.scenarioValue).toFixed(2));
      return [...commonPrefix, r.baselineValue, r.scenarioValue, scenB, abDiff, r.delta, csvCell(r.unit), r.status].join(',');
    }
    return [...commonPrefix, r.baselineValue, r.scenarioValue, r.delta, csvCell(r.unit), r.status].join(',');
  });
  return [header, ...lines].join('\n');
}
