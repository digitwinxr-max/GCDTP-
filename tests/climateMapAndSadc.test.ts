import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  DEFAULT_CLIMATE_OVERLAY_OPACITY,
  getPolygonRampMeta,
  getPolygonRgbaBytes,
} from '../src/utils/colorRamps.ts';
import {
  ASSET_METADATA_BY_ID,
  getAssetCoverageLimitations,
  getAssetTier,
  isRegionalAsset,
} from '../src/data/assetMetadata.ts';
import {
  SECTOR_GLOBE_PRESETS,
  resolveSectorPresetPlan,
} from '../src/data/sectorPresets.ts';
import type { TwinAsset } from '../src/types/gcdtp.ts';

test('default climate overlay opacity is 35% (0.35)', () => {
  assert.equal(DEFAULT_CLIMATE_OVERLAY_OPACITY, 0.35);
});

test('missing, invalid, and zero-alpha values render completely transparent', () => {
  for (const metric of ['heat', 'precipAnomaly', 'tempC', 'drought', 'flood', 'inflow', 'composite'] as const) {
    assert.deepEqual(getPolygonRgbaBytes(metric, null, 0.35), [0, 0, 0, 0]);
    assert.deepEqual(getPolygonRgbaBytes(metric, undefined, 0.35), [0, 0, 0, 0]);
    assert.deepEqual(getPolygonRgbaBytes(metric, Number.NaN, 0.35), [0, 0, 0, 0]);
    assert.deepEqual(getPolygonRgbaBytes(metric, Number.POSITIVE_INFINITY, 0.35), [0, 0, 0, 0]);
    assert.deepEqual(getPolygonRgbaBytes(metric, 2.5, 0), [0, 0, 0, 0]);
  }
});

test('near-zero climate anomalies stay subtle and never paint an opaque grey blanket', () => {
  const nearZeroTemp = getPolygonRgbaBytes('heat', -0.33, DEFAULT_CLIMATE_OVERLAY_OPACITY);
  const strongHot = getPolygonRgbaBytes('heat', 3.5, DEFAULT_CLIMATE_OVERLAY_OPACITY);
  assert.ok(nearZeroTemp[3] < 45, `expected near-zero temp anomaly alpha < 45, got ${nearZeroTemp[3]}`);
  assert.ok(strongHot[3] > nearZeroTemp[3], 'strong anomaly must have higher opacity than near-zero');
  assert.ok(strongHot[3] <= Math.round(DEFAULT_CLIMATE_OVERLAY_OPACITY * 255) + 1);

  const zeroPrecip = getPolygonRgbaBytes('precipAnomaly', 0, DEFAULT_CLIMATE_OVERLAY_OPACITY);
  const wetPrecip = getPolygonRgbaBytes('precipAnomaly', 65, DEFAULT_CLIMATE_OVERLAY_OPACITY);
  assert.ok(zeroPrecip[3] < 35, `expected zero precip anomaly alpha < 35, got ${zeroPrecip[3]}`);
  assert.ok(wetPrecip[3] > zeroPrecip[3]);

  assert.match(getPolygonRampMeta('heat').note, /transparent/i);
});

test('SADC perimeter GeoJSON dissolves all 16 official member states including islands', async () => {
  const raw = await readFile(
    new URL('../public/geo/sadc-perimeter.geojson', import.meta.url),
    'utf8'
  );
  const geo = JSON.parse(raw) as {
    type: string;
    features: Array<{
      properties: {
        memberCount: number;
        memberIsoCodes: string[];
        displayBbox: [number, number, number, number];
      };
      geometry: {
        type: string;
        coordinates: number[][][][];
      };
    }>;
  };
  assert.equal(geo.type, 'FeatureCollection');
  assert.equal(geo.features.length, 1);

  const feature = geo.features[0];
  const expectedIso = [
    'AGO', 'BWA', 'COD', 'COM', 'LSO', 'MDG', 'MOZ', 'MUS',
    'MWI', 'NAM', 'SWZ', 'SYC', 'TZA', 'ZAF', 'ZMB', 'ZWE',
  ];
  assert.equal(feature.properties.memberCount, 16);
  assert.deepEqual([...feature.properties.memberIsoCodes].sort(), expectedIso);
  assert.equal(feature.geometry.type, 'MultiPolygon');
  // Must have multiple polygons (mainland + Madagascar, Comoros, Mauritius, Seychelles) — never a bbox.
  assert.ok(
    feature.geometry.coordinates.length >= 5,
    `expected dissolved mainland + island polygons (>=5), got ${feature.geometry.coordinates.length}`
  );
  const [w, s, e, n] = feature.properties.displayBbox;
  assert.ok(w < 13 && e > 55 && s < -34 && n > 4, 'displayBbox must span mainland SADC + island nations');
});

test('strategic asset metadata registers 6 new priority assets and demotes 3 secondary sites', async () => {
  const dbSrc = await readFile(new URL('../server/db.ts', import.meta.url), 'utf8');
  const expectedNew = [
    'AGR-001',
    'AGR-002',
    'ENG-002',
    'ENG-003',
    'REG-NAM-001',
    'REG-ZAF-001',
  ];
  for (const id of expectedNew) {
    assert.ok(ASSET_METADATA_BY_ID[id], `missing metadata for ${id}`);
    assert.equal(ASSET_METADATA_BY_ID[id].assetTier, 'primary');
    assert.ok(dbSrc.includes(`id: '${id}'`), `server/db.ts must seed ${id}`);
  }

  // Regional assets marked outside Botswana national grids
  assert.equal(isRegionalAsset({ id: 'REG-NAM-001' }), true);
  assert.equal(isRegionalAsset({ id: 'REG-ZAF-001' }), true);
  assert.equal(ASSET_METADATA_BY_ID['REG-NAM-001'].coverageEligibility.botswanaClimateGrid, false);
  assert.equal(ASSET_METADATA_BY_ID['REG-ZAF-001'].coverageEligibility.chirpsBotswanaMask, false);
  assert.ok(getAssetCoverageLimitations({ id: 'REG-NAM-001' } as TwinAsset).length >= 2);

  // Secondary reference sites preserved for continuity
  for (const id of ['TRN-010', 'URB-003', 'URB-005']) {
    assert.equal(getAssetTier({ id }), 'secondary');
    assert.ok(dbSrc.includes(`id: '${id}'`), `secondary asset ${id} must remain in SEEDED_ASSETS`);
  }
});

test('sector globe presets strip Botswana-only overlays when a regional SADC asset is selected', () => {
  assert.equal(SECTOR_GLOBE_PRESETS.length, 4);
  const namibiaSite = {
    id: 'REG-NAM-001',
    name: 'Hardap Irrigation Scheme',
    regionScope: 'sadc',
  } as TwinAsset;
  const botswanaSite = {
    id: 'AGR-001',
    name: 'Pandamatenga Agricultural Zone',
    regionScope: 'botswana',
  } as TwinAsset;

  const regionalAg = resolveSectorPresetPlan('agriculture-food-security', 'sadc', namibiaSite);
  assert.equal(regionalAg.layersToActivate.includes('destine-era5-grid'), false);
  assert.equal(regionalAg.layersToActivate.includes('h3-drought'), false);
  assert.equal(regionalAg.enableChirpsRainfall, false);
  assert.equal(regionalAg.enableS2Ndvi, false);
  assert.ok(regionalAg.excludedRegionalLayers.length >= 2);

  const localAg = resolveSectorPresetPlan('agriculture-food-security', 'botswana', botswanaSite);
  assert.equal(localAg.layersToActivate.includes('destine-era5-grid'), true);
  assert.equal(localAg.layersToActivate.includes('h3-drought'), true);
  assert.equal(localAg.enableChirpsRainfall, true);
  assert.equal(localAg.opacity, DEFAULT_CLIMATE_OVERLAY_OPACITY);
});
