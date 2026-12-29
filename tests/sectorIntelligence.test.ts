import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { ConnectorStatusItem, SectorId } from '../src/types/gcdtp.ts';
import {
  CONSOLIDATED_SECTIONS,
  DEFAULT_SECTOR_SECTION,
  SECTOR_CARDS,
  TOP_LEVEL_TABS,
  applyAssetSelection,
  buildWorkspaceQuery,
  isSectionVisible,
  parseSectorSection,
  parseWorkspaceUrl,
  resolveSectorAvailability,
  sectorCard,
  sectorSectionsFor,
} from '../src/utils/sectorIntelligence.ts';

test('sector landing exposes the four cards in the required order', () => {
  assert.deepEqual(
    SECTOR_CARDS.map((card) => card.label),
    [
      'Climate & Water Intelligence',
      'Mining & Infrastructure Intelligence',
      'Renewable Energy Intelligence',
      'Agriculture & Food Security Intelligence',
    ]
  );
  assert.equal(SECTOR_CARDS.length, 4);
});

test('each card maps to an existing backend sector identifier', () => {
  const expected: Array<[string, SectorId]> = [
    ['Climate & Water Intelligence', 'water'],
    ['Mining & Infrastructure Intelligence', 'mining'],
    ['Renewable Energy Intelligence', 'energy'],
    ['Agriculture & Food Security Intelligence', 'agriculture'],
  ];
  for (const [label, sector] of expected) {
    const card = SECTOR_CARDS.find((item) => item.label === label);
    assert.ok(card, `missing card ${label}`);
    assert.equal(card.sector, sector);
    assert.equal(sectorCard(sector).label, label);
  }
  // Identifiers stay the ones the /api/destine/sector/:sector route already serves.
  assert.deepEqual(
    SECTOR_CARDS.map((card) => card.sector),
    ['water', 'mining', 'energy', 'agriculture']
  );
});

test('every card opens the sector workspace via the sector-intelligence tab', () => {
  for (const card of SECTOR_CARDS) {
    const state = parseWorkspaceUrl(`?tab=sector-intelligence&sector=${card.sector}`);
    assert.equal(state.tab, 'sector-intelligence');
    assert.equal(state.sector, card.sector);
    assert.equal(state.section, DEFAULT_SECTOR_SECTION);
  }
});

test('climate and water functionality is consolidated with four sub-workspaces', () => {
  assert.deepEqual(
    CONSOLIDATED_SECTIONS.map((section) => section.id),
    ['overview', 'climate', 'projections', 'water', 'terrain']
  );
  const water = sectorCard('water');
  assert.equal(water.sections?.length, CONSOLIDATED_SECTIONS.length);
  assert.match(
    String(water.sections?.find((section) => section.id === 'projections')?.description),
    /CMIP6/
  );
  assert.match(String(water.sections?.find((section) => section.id === 'terrain')?.description), /GLO-90/);
  assert.deepEqual(
    sectorSectionsFor('water').map((section) => section.label),
    ['Overview', 'Climate & anomalies', 'CMIP6 projections', 'Water & hydrology', 'Terrain & exposure']
  );
});

test('only the consolidated sector carries sub-workspaces', () => {
  for (const sector of ['mining', 'energy', 'agriculture'] as SectorId[]) {
    assert.deepEqual(sectorSectionsFor(sector), []);
    assert.equal(parseSectorSection('terrain', sector), DEFAULT_SECTOR_SECTION);
  }
});

test('sub-workspace gating shows one module at a time and everything in overview', () => {
  for (const candidate of ['climate', 'projections', 'water', 'terrain'] as const) {
    assert.equal(isSectionVisible('overview', candidate), true);
  }
  assert.equal(isSectionVisible('climate', 'climate'), true);
  assert.equal(isSectionVisible('climate', 'projections'), false);
  assert.equal(isSectionVisible('projections', 'terrain'), false);
  assert.equal(isSectionVisible('water', 'overview'), false);
});

test('agriculture stays independently accessible', () => {
  const agriculture = sectorCard('agriculture');
  assert.equal(agriculture.sector, 'agriculture');
  assert.equal(agriculture.shortLabel, 'Agriculture');
  assert.equal(agriculture.sections, undefined);
  assert.ok(TOP_LEVEL_TABS.some((tab) => tab.id === 'sector-intelligence'));

  const state = parseWorkspaceUrl('?sector=agriculture');
  assert.equal(state.tab, 'sector-intelligence');
  assert.equal(state.sector, 'agriculture');
  assert.equal(state.section, DEFAULT_SECTOR_SECTION);
});

test('selected asset context survives sector navigation and the return path', () => {
  const sectorState = parseWorkspaceUrl('?tab=sector-intelligence&sector=mining&asset=MIN-006');
  assert.equal(sectorState.assetId, 'MIN-006');
  assert.equal(sectorState.sector, 'mining');

  const sectorQuery = buildWorkspaceQuery({
    tab: sectorState.tab,
    assetId: sectorState.assetId,
    sector: sectorState.sector,
    section: sectorState.section,
  });
  assert.deepEqual(parseWorkspaceUrl(sectorQuery), sectorState);

  const returnQuery = buildWorkspaceQuery({
    tab: 'command-centre',
    assetId: sectorState.assetId,
    sector: sectorState.sector,
    section: sectorState.section,
  });
  const returnState = parseWorkspaceUrl(returnQuery);
  assert.equal(returnState.tab, 'command-centre');
  assert.equal(returnState.assetId, 'MIN-006');
  assert.equal(returnState.sector, null);
});

test('every asset pick reaches the workspace and the parent context', () => {
  const calls: string[] = [];
  applyAssetSelection('MIN-007', {
    updateLocalAsset: (assetId) => calls.push(`local:${assetId}`),
    notifyParent: (assetId) => calls.push(`parent:${assetId}`),
  });
  assert.deepEqual(calls, ['local:MIN-007', 'parent:MIN-007']);

  const localOnly: string[] = [];
  applyAssetSelection('URB-005', { updateLocalAsset: (assetId) => localOnly.push(assetId) });
  assert.deepEqual(localOnly, ['URB-005']);
});

test('renewable energy site picks sync context, not just the local workspace', async () => {
  const source = await readFile(
    new URL('../src/components/SectorIntelligenceWorkspace.tsx', import.meta.url),
    'utf8'
  );

  // Both entry points (Regional Context selector, energy multi-site table) share one handler.
  assert.match(source, /onChange=\{\(e\) => handleAssetSelection\(e\.target\.value\)\}/);
  assert.match(source, /onClick=\{\(\) => handleAssetSelection\(row\.assetId\)\}/);
  assert.equal(source.includes('onClick={() => setAssetId('), false);
  assert.equal(source.includes('setAssetId(e.target.value)'), false);
  assert.match(source, /notifyParent: onAssetChange/);
});

test('deep links round-trip every sector and sub-workspace', () => {
  for (const card of SECTOR_CARDS) {
    const sections = card.sections?.map((section) => section.id) ?? [DEFAULT_SECTOR_SECTION];
    for (const section of sections) {
      const query = buildWorkspaceQuery({
        tab: 'sector-intelligence',
        assetId: 'WAT-002',
        sector: card.sector,
        section,
      });
      const parsed = parseWorkspaceUrl(query);
      assert.equal(parsed.tab, 'sector-intelligence');
      assert.equal(parsed.sector, card.sector);
      assert.equal(parsed.section, section);
      assert.equal(parsed.assetId, 'WAT-002');
    }
  }
});

test('unknown sector or section falls back without breaking navigation', () => {
  const state = parseWorkspaceUrl('?tab=sector-intelligence&sector=forestry&section=bogus');
  assert.equal(state.tab, 'sector-intelligence');
  assert.equal(state.sector, null);
  assert.equal(state.section, DEFAULT_SECTOR_SECTION);

  // 'water' sub-workspace is not valid for mining, so it degrades to overview.
  assert.equal(parseSectorSection('water', 'mining'), DEFAULT_SECTOR_SECTION);
  assert.equal(parseSectorSection('terrain', 'water'), 'terrain');
});

test('existing top-level tabs remain available alongside the new entry', () => {
  assert.deepEqual(
    TOP_LEVEL_TABS.map((tab) => tab.id),
    ['command-centre', 'sector-intelligence', 'simulation-lab', 'data-integration', 'platform-audit']
  );
  assert.deepEqual(
    TOP_LEVEL_TABS.map((tab) => tab.label),
    ['Command Centre', 'Sector Intelligence', 'Simulation Lab', 'Data Integration', 'Platform Audit']
  );
});

test('availability indicators come from the connector registry, never invented', () => {
  const connectors: ConnectorStatusItem[] = [
    {
      id: 'destine-edh',
      name: 'DestinE Earth Data Hub (EDH)',
      category: 'Climate',
      status: 'live',
      mode: 'on-demand',
      lastSync: '2026-12-29T18:28:31.000Z',
      recordCount: 5,
      url: 'https://earthdatahub.destine.eu/api/stac/v1',
      detail: 'STAC v1 catalog',
    },
    {
      id: 'hydrosheds',
      name: 'HydroSHEDS Basins & Rivers',
      category: 'Hydrology',
      status: 'live',
      mode: 'manual',
      lastSync: null,
      recordCount: 3150,
      url: 'https://www.hydrosheds.org',
      detail: '150 HydroBASINS L7 catchments',
    },
    {
      id: 'open-meteo-flood',
      name: 'Open-Meteo GloFAS Flood API',
      category: 'Flood',
      status: 'error',
      mode: 'scheduled',
      lastSync: null,
      lastError: 'HTTP 503',
      url: 'https://flood-api.open-meteo.com/v1/flood',
      detail: 'GloFAS river discharge',
    },
  ];
  const water = resolveSectorAvailability(sectorCard('water'), connectors);
  assert.deepEqual(
    water.map((signal) => signal.state),
    ['live', 'unavailable', 'unavailable', 'live', 'unavailable']
  );
  assert.equal(water[0].detail, 'on-demand · 5 records');
  assert.equal(water[1].detail, 'Not registered on this deployment');
  assert.equal(water[2].detail, 'HTTP 503');
  assert.equal(water[3].detail, 'manual · 3,150 records');

  // No registry loaded yet: every signal reports unavailable instead of guessing.
  assert.equal(
    resolveSectorAvailability(sectorCard('energy'), null).every((signal) => signal.state === 'unavailable'),
    true
  );
});

test('scientific caveats stay attached to the affected sectors', () => {
  const water = sectorCard('water');
  assert.ok(water.caveats.some((caveat) => /not Climate DT/.test(caveat)));
  assert.ok(water.caveats.some((caveat) => /GLO-90/.test(caveat)));
  const mining = sectorCard('mining');
  assert.ok(mining.caveats.some((caveat) => /InSAR/.test(caveat)));
  assert.ok(mining.caveats.some((caveat) => /screening indicators/.test(caveat)));
  assert.ok(sectorCard('agriculture').caveats.some((caveat) => /screening only/.test(caveat)));
});
