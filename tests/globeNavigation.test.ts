import assert from 'node:assert/strict';
import test from 'node:test';
import { CESIUM_BASEMAP_OPTIONS } from '../src/globe/cesiumEngine.ts';
import {
  altitudeMetersToZoom,
  computeGeodesicDistanceMeters,
  flyCameraToAsset,
  flyCameraToBbox,
  flyCameraToBotswana,
  isValidGeoCoordinate,
  resolveAssetNavigationPlan,
  scaleToAltitudeKm,
} from '../src/globe/viewer.ts';
import { flyCameraToFire, flyCameraToFireHotspots } from '../src/globe/fires.ts';
import type { FireHotspotRecord } from '../src/types/gcdtp.ts';

function createMockView(type: '3d' | '2d' = '3d') {
  const goToCalls: Array<{ target: unknown; options?: unknown }> = [];
  const view = {
    type,
    destroyed: false,
    goTo(target: unknown, options?: unknown) {
      goToCalls.push({ target, options });
      return Promise.resolve();
    },
  };
  return { view, goToCalls };
}

test('CESIUM_BASEMAP_OPTIONS provides public basemaps', () => {
  const ids = CESIUM_BASEMAP_OPTIONS.map((b) => b.id);
  assert.deepEqual(ids, ['satellite', 'topo', 'dark', 'light']);
  for (const opt of CESIUM_BASEMAP_OPTIONS) {
    assert.ok(opt.url.startsWith('https://'));
  }
});

test('isValidGeoCoordinate validates finite lon/lat bounds', () => {
  assert.equal(isValidGeoCoordinate(25.91, -24.65), true);
  assert.equal(isValidGeoCoordinate(-180, -90), true);
  assert.equal(isValidGeoCoordinate(180, 90), true);
  assert.equal(isValidGeoCoordinate(181, 0), false);
  assert.equal(isValidGeoCoordinate(0, -91), false);
  assert.equal(isValidGeoCoordinate(NaN, -24), false);
  assert.equal(isValidGeoCoordinate(null, -24), false);
});

test('resolveAssetNavigationPlan preserves exact asset coordinates and picks sensible zoom', () => {
  const dam = resolveAssetNavigationPlan({
    id: 'WAT-001',
    lon: 25.916,
    lat: -24.716,
    sector: 'water',
    type: 'reservoir',
  });
  assert.ok(dam);
  assert.equal(dam.lon, 25.916);
  assert.equal(dam.lat, -24.716);
  assert.equal(dam.basis, 'sector');
  assert.ok(dam.zoom3D >= 10 && dam.zoom3D <= 16);

  const farAoi = resolveAssetNavigationPlan({
    id: 'MIN-006',
    lon: 25.37,
    lat: -21.31,
    aoiBbox: [25.88, -24.76, 25.94, -24.68],
  });
  assert.ok(farAoi);
  assert.equal(farAoi.basis, 'default');
  assert.equal(farAoi.lon, 25.37);
  assert.equal(farAoi.lat, -21.31);
});

test('flyCameraToAsset navigates to exact coordinates in 3D SceneView and 2D MapView', () => {
  const v3 = createMockView('3d');
  assert.equal(flyCameraToAsset(v3.view, { id: 'TRN-010', lon: 25.257, lat: -17.789, sector: 'transport' }), true);
  assert.equal(v3.goToCalls.length, 1);
  const t3 = v3.goToCalls[0].target as { center: [number, number]; zoom: number; tilt: number };
  assert.deepEqual(t3.center, [25.257, -17.789]);
  assert.ok(t3.tilt > 0);

  const v2 = createMockView('2d');
  assert.equal(flyCameraToAsset(v2.view, { id: 'TRN-010', lon: 25.257, lat: -17.789, sector: 'transport' }), true);
  const t2 = v2.goToCalls[0].target as { center: [number, number]; zoom: number };
  assert.deepEqual(t2.center, [25.257, -17.789]);
  assert.equal('tilt' in t2, false);
});

test('flyCameraToFire navigates without latitude offset in both 3D and 2D', () => {
  const sampleFire: FireHotspotRecord = {
    id: 'fire-test-1',
    provider: 'nasa-firms-viirs',
    title: 'Test hotspot',
    lat: -19.1234,
    lon: 23.5678,
    detectedAt: '2026-12-27T12:00:00Z',
    fetchedAt: '2026-12-27T12:05:00Z',
    confidence: 'high',
    frp: 24.5,
  };
  const v3 = createMockView('3d');
  assert.equal(flyCameraToFire(v3.view, sampleFire), true);
  const t3 = v3.goToCalls[0].target as { center: [number, number]; zoom: number };
  assert.deepEqual(t3.center, [23.5678, -19.1234]);

  const v2 = createMockView('2d');
  assert.equal(flyCameraToFire(v2.view, sampleFire), true);
  const t2 = v2.goToCalls[0].target as { center: [number, number]; zoom: number };
  assert.deepEqual(t2.center, [23.5678, -19.1234]);

  flyCameraToFireHotspots(v3.view, [sampleFire]);
  assert.equal(v3.goToCalls.length, 2);
});

test('flyCameraToBotswana and flyCameraToBbox handle valid/invalid extents safely', () => {
  const v3 = createMockView('3d');
  flyCameraToBotswana(v3.view);
  assert.equal(v3.goToCalls.length, 1);

  flyCameraToBbox(v3.view, [25.88, -24.75, 25.95, -24.67]);
  assert.equal(v3.goToCalls.length, 2);

  flyCameraToBbox(v3.view, [999, -24, 25, -23]);
  assert.equal(v3.goToCalls.length, 2);
});

test('computeGeodesicDistanceMeters computes realistic Gaborone–Francistown distance', () => {
  const distM = computeGeodesicDistanceMeters([
    { lat: -24.6282, lon: 25.9231, elevationM: null },
    { lat: -21.1699, lon: 27.5084, elevationM: null },
  ]);
  // Straight-line geodesic distance Gaborone -> Francistown is ~417 km
  assert.ok(distM > 400_000 && distM < 440_000, `Unexpected distance: ${distM}`);
});

test('altitude/zoom conversion helpers stay bounded', () => {
  assert.ok(altitudeMetersToZoom(2_250_000) >= 4 && altitudeMetersToZoom(2_250_000) <= 7);
  assert.ok(altitudeMetersToZoom(4_500) >= 12);
  assert.ok(scaleToAltitudeKm(10_000_000) >= 1000);
});
