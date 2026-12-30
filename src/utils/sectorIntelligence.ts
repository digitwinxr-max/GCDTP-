import type {
  ConnectorStatusItem,
  OverviewPayload,
  SectorId,
  TopLevelTab,
} from '../types/gcdtp';

export type SectorWorkspaceSection = 'overview' | 'climate' | 'projections' | 'water' | 'terrain';

export interface SectorSectionDefinition {
  id: SectorWorkspaceSection;
  label: string;
  description: string;
}

/** Sub-workspace organisation for the consolidated Climate Intelligence sector. */
export const CONSOLIDATED_SECTIONS: SectorSectionDefinition[] = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'All Climate Intelligence modules in one continuous view.',
  },
  {
    id: 'climate',
    label: 'Climate & anomalies',
    description: 'ERA5-Land 12-month reanalysis: temperature, rainfall, soil moisture and runoff anomalies.',
  },
  {
    id: 'projections',
    label: 'CMIP6 projections',
    description: 'Coarse-grid CMIP6 trajectories, SSP comparison and multi-model ensemble spread.',
  },
  {
    id: 'water',
    label: 'Water & hydrology',
    description: 'Catchment context, GloFAS runoff-to-rainfall ratio and persistence risk indices.',
  },
  {
    id: 'terrain',
    label: 'Terrain & exposure',
    description: 'Copernicus GLO-90 DSM hillshade, slope profiles and D8 drainage accumulation.',
  },
];

export const DEFAULT_SECTOR_SECTION: SectorWorkspaceSection = 'overview';

export interface SectorSignalDefinition {
  connectorId: string;
  label: string;
}

export interface SectorCardDefinition {
  sector: SectorId;
  label: string;
  shortLabel: string;
  description: string;
  capabilities: string[];
  signals: SectorSignalDefinition[];
  caveats: string[];
  /** Present only on the consolidated Climate Intelligence sector. */
  sections?: SectorSectionDefinition[];
}

/** Landing order is part of the product contract. */
export const SECTOR_CARDS: SectorCardDefinition[] = [
  {
    sector: 'water',
    label: 'Climate Intelligence',
    shortLabel: 'Climate Intelligence',
    description:
      'Consolidated climate and water screening for Botswana basins: ERA5-Land anomalies, coarse-grid CMIP6 projections, GloFAS discharge and Copernicus DEM catchment exposure in one workspace.',
    capabilities: [
      'ERA5-Land 12-month climate monitoring and anomalies',
      'CMIP6 projections with SSP and multi-model comparison',
      'Catchment hydrology, runoff-to-rainfall and GloFAS discharge',
      'Copernicus GLO-90 DSM slope, profiles and D8 drainage',
    ],
    signals: [
      { connectorId: 'destine-edh', label: 'Climate & elevation data' },
      { connectorId: 'open-meteo-era5', label: 'ERA5-Land baseline' },
      { connectorId: 'open-meteo-flood', label: 'GloFAS discharge' },
      { connectorId: 'hydrosheds', label: 'HydroBASINS / HydroRIVERS' },
      { connectorId: 'dea-wofs', label: 'DE Africa WOfS' },
    ],
    caveats: [
      'CMIP6 is coarse-grid (~78–185 km), not Climate DT and not bias-adjusted to ERA5-Land.',
      'GLO-90 is a surface model (DSM), not an engineering bare-earth DTM.',
    ],
    sections: CONSOLIDATED_SECTIONS,
  },
  {
    sector: 'mining',
    label: 'Mining & Infrastructure Intelligence',
    shortLabel: 'Mining & Infrastructure',
    description:
      'Site-level climate stress, terrain context and Sentinel-1 ARD catalogue discovery for mines, power stations and transboundary transport corridors.',
    capabilities: [
      'Flood, drought and heat stress indicators per asset',
      'GLO-90 site terrain, slope profiles and drainage paths',
      'Sentinel-1 ARD STAC coverage discovery',
      'Asset focus on the shared Cesium globe and native CMIP6 cell footprint',
    ],
    signals: [
      { connectorId: 'destine-edh', label: 'Climate & terrain data' },
      { connectorId: 'pc-sentinel2', label: 'Sentinel-2 L2A' },
      { connectorId: 'osm-overpass', label: 'OSM footprints' },
      { connectorId: 'cesium-ion', label: 'Cesium terrain' },
    ],
    caveats: [
      'Sentinel-1 discovery is catalogue-level only — no interferometric displacement (InSAR) products.',
      'Results are screening indicators, not engineering-grade or bankable assessments.',
    ],
  },
  {
    sector: 'energy',
    label: 'Renewable Energy Intelligence',
    shortLabel: 'Renewable Energy',
    description:
      'Solar irradiance, ambient heat and 10 m wind screening across candidate sites, with side-by-side multi-site comparison of modelled yield drivers.',
    capabilities: [
      'ERA5-Land solar irradiance, ambient heat and wind series',
      'Multi-site comparison across portfolio assets',
      'Ensemble forecast spread for operational planning',
      'Stress presets applied to the shared Simulation Lab',
    ],
    signals: [
      { connectorId: 'open-meteo-era5', label: 'ERA5-Land reanalysis' },
      { connectorId: 'open-meteo-forecast', label: 'Weather & ET₀' },
      { connectorId: 'open-meteo-ensemble', label: '40-member ensemble' },
      { connectorId: 'destine-edh', label: 'Solar, wind & climate grid' },
    ],
    caveats: [
      'Irradiance and wind are reanalysis/forecast screening values, not bankable energy yield studies.',
    ],
  },
  {
    sector: 'agriculture',
    label: 'Agriculture & Food Security Intelligence',
    shortLabel: 'Agriculture',
    description:
      'Rainfall, soil moisture, evapotranspiration and heat exposure screening for agricultural assets and upstream catchments that supply them.',
    capabilities: [
      'Precipitation and soil-moisture seasonality per asset',
      'Heat and drought exposure indicators',
      'Upstream catchment rainfall context (CHIRPS prelim)',
      'Scenario stress runs through the Simulation Lab',
    ],
    signals: [
      { connectorId: 'open-meteo-forecast', label: 'Weather & ET₀' },
      { connectorId: 'open-meteo-era5', label: 'ERA5-Land baseline' },
      { connectorId: 'chirps-prelim', label: 'CHIRPS prelim rainfall' },
      { connectorId: 'polygon-risk', label: 'Polygon risk grid' },
    ],
    caveats: [
      'Indicators support screening only — not agronomic advisories, irrigation design or bankable assessments.',
    ],
  },
];

export const TOP_LEVEL_TABS: { id: TopLevelTab; label: string }[] = [
  { id: 'command-centre', label: 'Command Centre' },
  { id: 'sector-intelligence', label: 'Sector Intelligence' },
  { id: 'simulation-lab', label: 'Simulation Lab' },
  { id: 'data-integration', label: 'Data Integration' },
  { id: 'platform-audit', label: 'Platform Audit' },
];

const SECTOR_IDS: SectorId[] = ['mining', 'agriculture', 'energy', 'water'];

const WORKSPACE_SECTIONS: SectorWorkspaceSection[] = [
  'overview',
  'climate',
  'projections',
  'water',
  'terrain',
];

export function isSectorId(value: string | null | undefined): value is SectorId {
  return !!value && (SECTOR_IDS as string[]).includes(value);
}

export function parseTopLevelTab(raw: string | null | undefined): TopLevelTab {
  const match = TOP_LEVEL_TABS.find((tab) => tab.id === raw);
  return match ? match.id : 'command-centre';
}

export function parseSectorId(raw: string | null | undefined): SectorId | null {
  return isSectorId(raw) ? raw : null;
}

export function sectorCard(sector: SectorId): SectorCardDefinition {
  const card = SECTOR_CARDS.find((item) => item.sector === sector);
  if (!card) {
    throw new Error(`Unknown sector: ${sector}`);
  }
  return card;
}

export function isSectionVisible(
  active: SectorWorkspaceSection,
  candidate: SectorWorkspaceSection
): boolean {
  return active === 'overview' || active === candidate;
}

export function sectorSectionsFor(sector: SectorId | null): SectorSectionDefinition[] {
  return sector ? sectorCard(sector).sections ?? [] : [];
}

export function parseSectorSection(
  raw: string | null | undefined,
  sector: SectorId | null
): SectorWorkspaceSection {
  if (!sector || sectorSectionsFor(sector).length === 0) {
    return DEFAULT_SECTOR_SECTION;
  }
  const allowed = sectorSectionsFor(sector).map((section) => section.id);
  return allowed.includes(raw as SectorWorkspaceSection)
    ? (raw as SectorWorkspaceSection)
    : DEFAULT_SECTOR_SECTION;
}

export interface WorkspaceUrlState {
  tab: TopLevelTab;
  assetId: string | null;
  sector: SectorId | null;
  section: SectorWorkspaceSection;
}

/**
 * Resolves the workspace target from a query string so direct links and browser
 * refresh restore the same tab, sector, sub-workspace and asset context.
 */
export function parseWorkspaceUrl(search: string): WorkspaceUrlState {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawTab = q.get('tab');
  const sector = parseSectorId(q.get('sector'));
  const tab: TopLevelTab =
    rawTab === null && sector ? 'sector-intelligence' : parseTopLevelTab(rawTab);
  const activeSector = tab === 'sector-intelligence' ? sector : null;
  return {
    tab,
    assetId: q.get('asset') || null,
    sector: activeSector,
    section: parseSectorSection(q.get('section'), activeSector),
  };
}

export interface AssetSelectionHandlers {
  /** Workspace-local selection that drives the sector analysis request. */
  updateLocalAsset: (assetId: string) => void;
  /** Mirrors the selection into the application context (chip, URL, return path). */
  notifyParent?: (assetId: string) => void;
}

/**
 * Every asset pick must reach both the workspace and the parent context. Updating
 * only the workspace leaves the context chip, deep link and Command Centre return
 * pinned to the previously selected asset.
 */
export function applyAssetSelection(
  assetId: string,
  { updateLocalAsset, notifyParent }: AssetSelectionHandlers
): void {
  updateLocalAsset(assetId);
  notifyParent?.(assetId);
}

export function buildWorkspaceQuery(state: {
  tab: TopLevelTab;
  assetId: string | null;
  sector: SectorId | null;
  section: SectorWorkspaceSection;
  layers?: string[];
  demo?: string;
  date?: string | null;
}): string {
  const params = new URLSearchParams();
  if (state.tab !== 'command-centre') params.set('tab', state.tab);
  if (state.assetId) params.set('asset', state.assetId);
  if (state.tab === 'sector-intelligence' && state.sector) params.set('sector', state.sector);
  if (state.tab === 'sector-intelligence' && state.section !== DEFAULT_SECTOR_SECTION) {
    params.set('section', state.section);
  }
  const layers = state.layers ?? [];
  if (layers.length > 0) params.set('layers', layers.join(','));
  if (state.demo && state.demo !== 'none') params.set('demo', state.demo);
  if (state.date) params.set('date', state.date);
  return params.toString();
}

export type AvailabilityState = 'live' | 'on-demand' | 'partial' | 'unavailable';

export interface SectorAvailabilitySignal {
  label: string;
  state: AvailabilityState;
  detail: string;
}

const AVAILABILITY_STATE_MAP: Record<string, AvailabilityState> = {
  live: 'live',
  'on-demand': 'on-demand',
  partial: 'partial',
  stalled: 'partial',
  planned: 'unavailable',
  offline: 'unavailable',
  error: 'unavailable',
};

function formatRecords(count?: number): string {
  if (typeof count !== 'number' || count <= 0) return 'no records yet';
  return `${count.toLocaleString('en-US')} records`;
}

/**
 * Derives card indicators from the connector registry already loaded by the
 * overview hook — no extra API calls and no invented values.
 */
export function resolveSectorAvailability(
  card: SectorCardDefinition,
  connectors: ConnectorStatusItem[] | null | undefined
): SectorAvailabilitySignal[] {
  const byId = new Map((connectors ?? []).map((connector) => [connector.id, connector]));
  return card.signals.map((signal) => {
    const connector = byId.get(signal.connectorId);
    if (!connector) {
      return {
        label: signal.label,
        state: 'unavailable' as AvailabilityState,
        detail: 'Not registered on this deployment',
      };
    }
    const state = AVAILABILITY_STATE_MAP[connector.status] ?? 'unavailable';
    const detail =
      state === 'unavailable'
        ? connector.lastError || 'Connector reports no usable data'
        : `${connector.mode ?? 'on-demand'} · ${formatRecords(connector.recordCount)}`;
    return { label: signal.label, state, detail };
  });
}

export function sectorAvailabilityFromOverview(
  card: SectorCardDefinition,
  overview: OverviewPayload | null
): SectorAvailabilitySignal[] {
  return resolveSectorAvailability(card, overview?.connectors);
}
