import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHIRPS_RAINFALL_RAMP,
  buildChirpsAssetUrl,
  getChirpsColorCss,
} from '../src/data/chirpsConfig.ts';
import {
  CLASSIFICATION_META,
  SCENARIO_CATEGORIES,
  buildScenarioCsv,
  computeScenarioAbDelta,
  getScenarioCategory,
  haversineKm,
  sampleColorRampCss,
} from '../src/data/simulationScenarios.ts';
import { resolveActiveWorkflowStage } from '../src/components/WorkflowPipelineBar.tsx';

test('CHIRPS v2.0 config: official DE Africa S3 COG URLs and colourblind-safe YlGnBu ramp', () => {
  assert.ok(CHIRPS_RAINFALL_RAMP.length >= 6);
  const dailyUrl = buildChirpsAssetUrl('rainfall_chirps_daily', '2026-11-30');
  assert.ok(dailyUrl.includes('deafrica-input-datasets.s3.af-south-1.amazonaws.com'));
  assert.ok(dailyUrl.endsWith('/2026/11/chirps-v2.0_2026.11.30.tif'));

  const monthlyUrl = buildChirpsAssetUrl('rainfall_chirps_monthly', '2026-11');
  assert.ok(monthlyUrl.endsWith('/chirps-v2.0_2026.11.tif'));

  assert.equal(getChirpsColorCss(0), CHIRPS_RAINFALL_RAMP[0].color);
  assert.equal(
    getChirpsColorCss(250),
    CHIRPS_RAINFALL_RAMP[CHIRPS_RAINFALL_RAMP.length - 1].color
  );
});

test('Simulation Lab catalog: covers all 11 scenario categories with valid classifications and CSV/A-B helpers', () => {
  assert.equal(SCENARIO_CATEGORIES.length, 11);
  const ids = new Set(SCENARIO_CATEGORIES.map((c) => c.id));
  assert.equal(ids.size, 11);

  for (const cat of SCENARIO_CATEGORIES) {
    assert.ok(CLASSIFICATION_META[cat.classification], `Missing meta for ${cat.id}`);
    assert.ok(cat.datasetOptions.length >= 1, `Missing datasets for ${cat.id}`);
    assert.ok(cat.honestyBanner.length > 10);
  }

  // Colour ramp clamping & RGB output
  assert.match(sampleColorRampCss('viridis', -0.5), /^rgb\(\d+, \d+, \d+\)$/);
  assert.match(sampleColorRampCss('cividis', 0.5), /^rgb\(\d+, \d+, \d+\)$/);
  assert.match(sampleColorRampCss('puor', 2), /^rgb\(\d+, \d+, \d+\)$/);

  // A/B delta + CSV serialization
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

  const csv = buildScenarioCsv(cat, rows, true);
  assert.ok(csv.includes('scenario_a,scenario_b'));
  assert.ok(csv.includes('WAT-002'));
  assert.ok(csv.includes('hypothetical'));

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
