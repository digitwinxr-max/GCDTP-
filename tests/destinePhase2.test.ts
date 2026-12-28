import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bboxOverlapsBotswana,
  clearDestineRegistryCaches,
  discoverDestineCapabilities,
  getSentinel1BotswanaDiscovery,
} from '../server/destineRegistry.ts';
import { clearCmip6Caches, timeValueToYear } from '../server/destineCmip6.ts';
import { clearTerrainCaches, computeTerrainDerivatives } from '../server/destineTerrain.ts';

test('bboxOverlapsBotswana: separates Botswana/UTM bboxes from European/Italy bboxes', () => {
  // Italy Sentinel-1 ARD bbox
  assert.equal(bboxOverlapsBotswana([6.6, 36.6, 18.5, 47.1]), false);
  // Botswana UTM 35S zone bbox (24E..30E, 80S..0N)
  assert.equal(bboxOverlapsBotswana([24, -80, 30, 0]), true);
  // Global ERA5 / CMIP6 / Copernicus DEM bbox
  assert.equal(bboxOverlapsBotswana([-180, -90, 180, 90]), true);
  // Far-east Australia
  assert.equal(bboxOverlapsBotswana([112, -44, 154, -10]), false);
  assert.equal(bboxOverlapsBotswana(null), false);
});

test('timeValueToYear: handles both noleap (365_day) and proleptic_gregorian calendars accurately', () => {
  // noleap 2015-01-01 + 10 * 365 days = 2025
  assert.equal(timeValueToYear(365 * 10 + 180, 'days since 2015-01-01', '365_day'), 2025);
  assert.equal(timeValueToYear(0, 'days since 1995-01-01', 'noleap'), 1995);
  // proleptic_gregorian 1950-01-01 -> 2050-07-01
  const dt2050 = Date.UTC(2050, 6, 1);
  const dt1950 = Date.UTC(1950, 0, 1);
  const diffDays = (dt2050 - dt1950) / 86400000;
  assert.equal(
    timeValueToYear(diffDays, 'days since 1950-01-01 00:00:00', 'proleptic_gregorian'),
    2050
  );
});

test('computeTerrainDerivatives: verifies Horn 3x3 slope/aspect and D8 drainage accumulation on analytical DEMs', () => {
  // 1. Flat 7x7 plane -> 0 deg slope everywhere
  const flat = Array.from({ length: 7 }, () => new Array(7).fill(1000));
  const flatOut = computeTerrainDerivatives(flat, 90, 90);
  assert.equal(flatOut.stats.meanSlopeDeg, 0);
  assert.equal(flatOut.stats.maxSlopeDeg, 0);
  assert.equal(flatOut.stats.reliefM, 0);
  assert.equal(flatOut.stats.dominantSlopeClass, 'flat');

  // 2. Uniform eastward-sloping ramp: dz/dx = -1 (100 m drop per 100 m east step) -> 45° slope, Aspect 90° (E)
  const ramp = Array.from({ length: 7 }, () =>
    Array.from({ length: 7 }, (_, c) => 1500 - c * 100)
  );
  const rampOut = computeTerrainDerivatives(ramp, 100, 100);
  assert.ok(Math.abs(rampOut.slopeDegGrid[3][3] - 45) < 0.05);
  assert.ok(Math.abs(rampOut.aspectDegGrid[3][3] - 90) < 0.1);
  assert.equal(rampOut.stats.pourPointDirection, 'E');

  // 3. V-valley sloping inward toward col=3 and southward (increasing row)
  const valley = Array.from({ length: 9 }, (_, r) =>
    Array.from({ length: 9 }, (_, c) => 1200 + Math.abs(c - 4) * 30 - r * 5)
  );
  const valleyOut = computeTerrainDerivatives(valley, 90, 90);
  // All cells drain into col=4 and flow down to row=8, so bottom center cell accumulates significant drainage
  assert.ok(valleyOut.flowAccumGrid[8][4] >= 25);
  assert.equal(valleyOut.stats.pourPointDirection, 'S');
});

test('getSentinel1BotswanaDiscovery: reports 0 Botswana items and blocks InSAR claims on Italy-only STAC', async () => {
  clearDestineRegistryCaches();
  const fakeFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        features: [
          {
            id: 'S1A_IW_GRDH_ITALY_NORTH',
            bbox: [7.0, 43.0, 13.5, 46.5],
            properties: { start_datetime: '2024-01-01T00:00:00Z', end_datetime: '2024-12-31T00:00:00Z' },
          },
          {
            id: 'S1A_IW_GRDH_ITALY_SOUTH',
            bbox: [12.0, 36.5, 18.2, 41.8],
            properties: { start_datetime: '2024-01-01T00:00:00Z', end_datetime: '2024-12-31T00:00:00Z' },
          },
        ],
      }),
      { status: 200 }
    );

  const res = await getSentinel1BotswanaDiscovery({
    forceRefresh: true,
    fetchImpl: fakeFetch,
  });

  assert.equal(res.itemsInspected, 2);
  assert.equal(res.botswanaItemsFound, 0);
  assert.equal(res.botswanaCoverage, false);
  assert.equal(res.historicalRadarAvailable, false);
  assert.match(res.insarNotice, /GRD.*backscatter/i);
  clearDestineRegistryCaches();
});

test('discoverDestineCapabilities: enforces publication locks on restricted climate-dt-2 and non-Botswana SAR', async () => {
  clearDestineRegistryCaches();
  clearCmip6Caches();
  clearTerrainCaches();

  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('hda.data.destination-earth.eu')) {
      return new Response(JSON.stringify({ collections: [{ id: 'EO.ECMWF.DAT.DT_CLIMATE' }] }), {
        status: 200,
      });
    }
    if (url.endsWith('/api/stac/v1/collections')) {
      return new Response(
        JSON.stringify({
          collections: [
            { id: 'era5', title: 'ERA5', license: 'CC-BY-4.0' },
            { id: 'cmip6', title: 'CMIP6', license: 'CC-BY-4.0' },
            { id: 'copernicus-dem', title: 'Copernicus DEM', license: 'Copernicus' },
            { id: 'sentinel-1-ard', title: 'Sentinel-1 ARD', license: 'Copernicus' },
            { id: 'climate-dt-2', title: 'Climate DT Gen 2', license: 'Restricted' },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes('/collections/era5/items')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              id: 'reanalysis-era5-land-monthly-means',
              bbox: [-180, -90, 180, 90],
              properties: { title: 'ERA5-Land Monthly', 'edh:zarr_variables': ['t2m', 'tp'] },
              assets: { data: { href: 'https://data.earthdatahub.destine.eu/era5/era5-land-monthly-v0.zarr' } },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes('/collections/sentinel-1-ard/items')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              id: 'S1_ITALY_2024',
              bbox: [8.0, 41.0, 12.0, 45.0],
              properties: { title: 'Italy ARD' },
              assets: { data: { href: 'https://data.earthdatahub.destine.eu/sentinel-1-ard/italy.zarr' } },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes('/collections/climate-dt-2/items')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              id: 'climate-dt-ssp370',
              bbox: [-180, -90, 180, 90],
              properties: { title: 'Climate DT SSP3-7.0' },
              assets: { data: { href: 'https://data.earthdatahub.destine.eu/climate-dt-2/ssp370.zarr' } },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes('/collections/') && url.includes('/items')) {
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }
    if (url.includes('climate-dt-2')) {
      return new Response('Forbidden', { status: 403 });
    }
    return new Response(
      JSON.stringify({
        zarr_format: 3,
        consolidated_metadata: {
          metadata: {
            t2m: { attributes: { units: 'K', long_name: '2m temperature' } },
            tp: { attributes: { units: 'm', long_name: 'Total precipitation' } },
          },
        },
      }),
      { status: 200 }
    );
  };

  const registry = await discoverDestineCapabilities({
    forceRefresh: true,
    apiKey: 'edh_key_mock_registry_test',
    fetchImpl: fakeFetch,
  });

  const era5 = registry.datasets.find((d) => d.collectionId === 'era5');
  assert.ok(era5);
  assert.equal(era5.accessStatus, 'accessible-botswana');
  assert.equal(era5.coversBotswana, true);
  assert.equal(era5.externalPublicationAllowed, true);

  const s1 = registry.datasets.find((d) => d.collectionId === 'sentinel-1-ard');
  assert.ok(s1);
  assert.equal(s1.accessStatus, 'accessible-no-botswana-coverage');
  assert.equal(s1.coversBotswana, false);
  assert.equal(s1.externalPublicationAllowed, false);

  const dt = registry.datasets.find((d) => d.collectionId === 'climate-dt-2');
  assert.ok(dt);
  assert.equal(dt.accessStatus, 'restricted-upgraded-access');
  assert.equal(dt.externalPublicationAllowed, false);
  assert.equal(registry.edenProbe.reachable, true);

  clearDestineRegistryCaches();
});
