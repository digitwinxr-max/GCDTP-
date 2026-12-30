import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHIRPS_RAINFALL_RAMP,
  CHIRPS_V2_CONFIG,
  CHIRPS_V3_CONFIG,
  buildChirpsAssetUrl,
  getChirpsColorCss,
  resolveActiveChirpsConfig,
} from '../src/data/chirpsConfig.ts';
import {
  CLASSIFICATION_META,
  SCENARIO_CATEGORIES,
  buildScenarioCsv,
  computeScenarioAbDelta,
  computeStressPreviewScore,
  getScenarioCategory,
  haversineKm,
  resolveScenarioOutputClassification,
  sampleColorRampCss,
} from '../src/data/simulationScenarios.ts';
import {
  computeAreaWeightedMean,
  cosineLatWeight,
  isIncompleteCalendarMonth,
  unpredictFloat32Predictor3,
} from '../src/utils/chirpsPrelimService.ts';
import { resolveActiveWorkflowStage } from '../src/components/WorkflowPipelineBar.tsx';

test('CHIRPS v2.0 & v3.0 config: flat v2 monthly URL, verified v3 daily SAT URL, and version resolver', () => {
  assert.ok(CHIRPS_RAINFALL_RAMP.length >= 6);
  const dailyUrl = buildChirpsAssetUrl('rainfall_chirps_daily', '2026-11-30', 'v2.0');
  assert.ok(dailyUrl.includes('deafrica-input-datasets.s3.af-south-1.amazonaws.com'));
  assert.ok(dailyUrl.endsWith('/2026/11/chirps-v2.0_2026.11.30.tif'));

  // DE Africa monthly COGs are flat (no /YYYY/ directory)
  const monthlyUrl = buildChirpsAssetUrl('rainfall_chirps_monthly', '2026-11', 'v2.0');
  assert.ok(monthlyUrl.endsWith('rainfall_chirps_monthly/chirps-v2.0_2026.11.tif'));
  assert.ok(!monthlyUrl.includes('/2026/chirps-v2.0_'));

  // Verified CHIRPS v3.0 daily SAT mirror URL
  const v3DailyUrl = buildChirpsAssetUrl('rainfall_chirps_daily', '2026-11-25', 'v3.0');
  assert.ok(v3DailyUrl.includes('data.source.coop/wfp/chirps-sat-daily/v3.0/'));
  assert.ok(v3DailyUrl.endsWith('/2026/11/25/chirps-v3.0.sat.2026.11.25.tif'));
  assert.equal(CHIRPS_V2_CONFIG.version, 'v2.0');
  assert.equal(CHIRPS_V3_CONFIG.version, 'v3.0');

  // Resolver defaults to operational v2.0 and supports explicit v3.0
  assert.equal(resolveActiveChirpsConfig('v2.0').version, 'v2.0');
  assert.equal(resolveActiveChirpsConfig('v3.0').version, 'v3.0');

  assert.equal(getChirpsColorCss(0), CHIRPS_RAINFALL_RAMP[0].color);
  assert.equal(
    getChirpsColorCss(250),
    CHIRPS_RAINFALL_RAMP[CHIRPS_RAINFALL_RAMP.length - 1].color
  );
});

test('CHIRPS raster math: predictor=3 float32 unshuffle, cos(lat) weighting, and incomplete month check', () => {
  // Round-trip test for TIFF floating-point horizontal differencing predictor=3
  const width = 4;
  const height = 2;
  const orig = new Float32Array([1.5, 12.25, -9999, 0, 5.75, 5.75, 18.125, 0.5]);
  const origBytes = new Uint8Array(orig.buffer);
  const shuffled = new Uint8Array(origBytes.length);
  const rowByteLen = width * 4;
  for (let r = 0; r < height; r++) {
    const rOff = r * rowByteLen;
    // Byte-plane interleave (big-endian plane ordering as in GeoTIFF predictor=3)
    const planar = new Uint8Array(rowByteLen);
    for (let px = 0; px < width; px++) {
      planar[px] = origBytes[rOff + px * 4 + 3]; // MSB
      planar[width + px] = origBytes[rOff + px * 4 + 2];
      planar[width * 2 + px] = origBytes[rOff + px * 4 + 1];
      planar[width * 3 + px] = origBytes[rOff + px * 4 + 0]; // LSB
    }
    // Horizontal differencing
    shuffled[rOff] = planar[0];
    for (let i = 1; i < rowByteLen; i++) {
      shuffled[rOff + i] = (planar[i] - planar[i - 1]) & 0xff;
    }
  }
  const decoded = unpredictFloat32Predictor3(Buffer.from(shuffled), width, height);
  assert.equal(decoded.length, orig.length);
  for (let i = 0; i < orig.length; i++) {
    assert.equal(decoded[i], orig[i], `predictor=3 mismatch at index ${i}`);
  }

  // Cosine-latitude area weighting gives lower weight at higher latitude magnitude
  assert.ok(cosineLatWeight(-18) > cosineLatWeight(-26));
  const weighted = computeAreaWeightedMean([
    { value: 10, latDeg: -18 },
    { value: 20, latDeg: -26 },
  ]);
  assert.ok(weighted !== null);
  assert.ok(weighted < 15, `Expected cos(lat)-weighted mean < 15, got ${weighted}`);

  // Incomplete calendar month detection
  assert.equal(isIncompleteCalendarMonth('2026-11', '2026-11-30'), false);
  assert.equal(isIncompleteCalendarMonth('2026-11', '2026-11-18'), true);
  assert.equal(isIncompleteCalendarMonth('2026-12', '2026-12-10'), true);
  assert.equal(isIncompleteCalendarMonth('2026-10', '2026-11-10'), false);
});

test('Simulation Lab 6-value classification taxonomy never labels perturbed outputs as observed-data', () => {
  assert.equal(SCENARIO_CATEGORIES.length, 11);
  const ids = new Set(SCENARIO_CATEGORIES.map((c) => c.id));
  assert.equal(ids.size, 11);

  for (const cat of SCENARIO_CATEGORIES) {
    assert.ok(CLASSIFICATION_META[cat.classification], `Missing meta for ${cat.id}`);
    assert.ok(CLASSIFICATION_META[cat.inputClassification], `Missing input meta for ${cat.id}`);
    assert.ok(cat.datasetOptions.length >= 1, `Missing datasets for ${cat.id}`);
    assert.ok(cat.analyticalMethod.length > 5);
    assert.ok(cat.spatialResolution.length > 3);
    assert.ok(cat.temporalCoverage.length > 3);
    assert.ok(cat.limitations.length > 10);
  }

  // Dynamic classification shift rules
  assert.equal(resolveScenarioOutputClassification('precipitation', { precipScalePct: 0 }), 'observed-data');
  assert.equal(resolveScenarioOutputClassification('precipitation', { precipScalePct: 25 }), 'sensitivity-analysis');
  assert.equal(resolveScenarioOutputClassification('climate-reanalysis', { era5TempOffset: 0 }), 'observed-data');
  assert.equal(resolveScenarioOutputClassification('climate-reanalysis', { era5TempOffset: 1.5 }), 'sensitivity-analysis');
  assert.equal(resolveScenarioOutputClassification('hydrology', { hydroMultiplier: 1.0 }), 'derived-analytical-screening');
  assert.equal(resolveScenarioOutputClassification('hydrology', { hydroMultiplier: 1.8 }), 'hypothetical-scenario');
  assert.equal(resolveScenarioOutputClassification('solar-wind', { solarDeratePct: 0 }), 'derived-analytical-screening');
  assert.equal(resolveScenarioOutputClassification('solar-wind', { solarDeratePct: -8 }), 'sensitivity-analysis');
  assert.equal(resolveScenarioOutputClassification('agriculture', { agriDrySpellDays: 0 }), 'derived-analytical-screening');
  assert.equal(resolveScenarioOutputClassification('agriculture', { agriDrySpellDays: 14 }), 'hypothetical-scenario');
  assert.equal(resolveScenarioOutputClassification('wildfire', { fireBufferKm: 60 }), 'derived-analytical-screening');
  assert.equal(resolveScenarioOutputClassification('terrain', { slopeThresholdDeg: 4 }), 'derived-analytical-screening');
  assert.equal(resolveScenarioOutputClassification('cmip6-projections'), 'modelled-projection');
  assert.equal(resolveScenarioOutputClassification('ensemble-forecast'), 'forecast-data');
  assert.equal(resolveScenarioOutputClassification('stress-sim'), 'hypothetical-scenario');
  assert.equal(resolveScenarioOutputClassification('infrastructure'), 'hypothetical-scenario');
});

test('Simulation Lab symmetric stress formula, A/B delta, color ramps, and metadata-rich CSV export', () => {
  // Identical A & B inputs must produce zero difference
  const sA = computeStressPreviewScore(40, 1.1, 0.9, 55, 2, 5);
  const sB = computeStressPreviewScore(40, 1.1, 0.9, 55, 2, 5);
  assert.equal(sA, sB);

  // Monotonic sensitivity checks
  const sHigherRain = computeStressPreviewScore(40, 1.1, 0.9, 90, 2, 5);
  assert.ok(sHigherRain > sA, 'Higher rainfall must increase stress score');
  const sHigherTemp = computeStressPreviewScore(40, 1.1, 0.9, 55, 6, 5);
  assert.ok(sHigherTemp > sA, 'Higher temperature delta must increase stress score');

  // Colour ramp clamping & RGB output
  assert.match(sampleColorRampCss('viridis', -0.5), /^rgb\(\d+, \d+, \d+\)$/);
  assert.match(sampleColorRampCss('cividis', 0.5), /^rgb\(\d+, \d+, \d+\)$/);
  assert.match(sampleColorRampCss('puor', 2), /^rgb\(\d+, \d+, \d+\)$/);

  // A/B delta + metadata-rich CSV serialization
  const cat = getScenarioCategory('infrastructure');
  const rows = computeScenarioAbDelta([
    {
      assetId: 'WAT-002',
      assetName: 'Gaborone Dam',
      sector: 'Water',
      baselineValue: 40,
      scenarioValue: 55,
      scenarioBValue: 72,
      delta: 15,
      unit: 'risk/100',
      status: 'high',
    },
  ]);
  assert.equal(rows[0].abDiff, 17);

  const csv = buildScenarioCsv(cat, rows, true, {
    outputClassification: 'hypothetical-scenario',
    assumptions: 'Test A vs B comparison',
  });
  assert.ok(csv.includes('input_classification,output_classification,analytical_method'));
  assert.ok(csv.includes('scenario_a,scenario_b,ab_diff'));
  assert.ok(csv.includes('WAT-002'));
  assert.ok(csv.includes('hypothetical-scenario'));
  assert.ok(csv.includes('Test A vs B comparison'));

  // Botswana Gaborone-to-Maun distance sanity (~570 km)
  const dist = haversineKm(-24.65, 25.91, -19.98, 23.42);
  assert.ok(dist > 500 && dist < 650, `Expected ~570 km, got ${dist}`);
});

test('5-stage workflow pipeline resolves stage cleanly across all workspace combinations', () => {
  assert.equal(resolveActiveWorkflowStage('data-integration', false), 'data');
  assert.equal(resolveActiveWorkflowStage('command-centre', false), 'visualisation');
  assert.equal(resolveActiveWorkflowStage('sector-intelligence', false), 'analysis');
  assert.equal(resolveActiveWorkflowStage('simulation-lab', false), 'simulation');
  assert.equal(resolveActiveWorkflowStage('command-centre', true), 'decision');
});
