import type {
  AssetCoverageEligibility,
  AssetTier,
  RegionScope,
  SectorId,
  TwinAsset,
} from '../types/gcdtp';

export type MetadataSourceAuthority = 'authoritative' | 'secondary' | 'unverified';

export interface AssetRegistryMetadata {
  country: string;
  regionScope: RegionScope;
  assetTier: AssetTier;
  sectorTags: SectorId[];
  operationalStatus: string;
  capacityLabel?: string;
  coordinateSource: string;
  coordinateSourceAuthority: MetadataSourceAuthority;
  /** Enforces approximate flag even when an existing database row still holds coordApprox = false. */
  forceCoordApprox?: boolean;
  coverageEligibility: AssetCoverageEligibility;
}

const BOTSWANA_COVERAGE: AssetCoverageEligibility = {
  botswanaClimateGrid: true,
  chirpsBotswanaMask: true,
  botswanaPolygonRisk: true,
  gaboroneWaterbodyWfs: false,
  globalReanalysisPoint: true,
  globalCmip6Point: true,
  globalTerrainDem: true,
  globalWeatherForecast: true,
};

const REGIONAL_SADC_COVERAGE: AssetCoverageEligibility = {
  botswanaClimateGrid: false,
  chirpsBotswanaMask: false,
  botswanaPolygonRisk: false,
  gaboroneWaterbodyWfs: false,
  globalReanalysisPoint: true,
  globalCmip6Point: true,
  globalTerrainDem: true,
  globalWeatherForecast: true,
};

/**
 * Shared registry metadata for all GCDTP demonstration assets (10 existing + 6 strategic additions).
 * Sources are explicitly classified as authoritative, secondary, or unverified; operational statuses
 * and capacities derived from secondary press/wiki references remain subject to operator confirmation.
 */
export const ASSET_METADATA_BY_ID: Record<string, AssetRegistryMetadata> = {
  'AGR-001': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['agriculture', 'water'],
    operationalStatus: 'Operational (commercial rain-fed zone; secondary reference)',
    coordinateSource: 'Secondary: FAO / AfDB summaries & Wikipedia Pandamatenga commercial farming block (18°32\'35"S, 25°38\'35"E)',
    coordinateSourceAuthority: 'secondary',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'AGR-002': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['agriculture', 'water'],
    operationalStatus: 'Operational (irrigated Tuli Block farm; vendor-reported)',
    coordinateSource: 'Authoritative (vendor spec): Agrico / AgroSynergy project specification (22.237706°S, 28.996540°E; Motloutse–Limpopo corridor)',
    coordinateSourceAuthority: 'authoritative',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'ENG-002': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['energy'],
    operationalStatus: 'Operational (unverified COD dates pending operator registry confirmation)',
    capacityLabel: '100 MWac / 120 MWp Solar PV (secondary-reported)',
    coordinateSource: 'Secondary (reconciliation pending — ~5.6 km offset between DB seed and wiki ref): GEM Wiki / Wikipedia Mmadinare Solar Complex (21°51\'43"S, 27°41\'55"E)',
    coordinateSourceAuthority: 'secondary',
    forceCoordApprox: true,
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'ENG-003': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['energy'],
    operationalStatus: 'Operational (unverified COD/inauguration dates pending utility confirmation)',
    capacityLabel: '100 MW Utility Solar PV (secondary-reported)',
    coordinateSource: 'Secondary: Wikipedia / Southern African Times Jwaneng Solar Power Station (24°38\'35"S, 24°39\'55"E)',
    coordinateSourceAuthority: 'secondary',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'REG-NAM-001': {
    country: 'Namibia',
    regionScope: 'sadc',
    assetTier: 'primary',
    sectorTags: ['agriculture', 'water'],
    operationalStatus: 'Operational (regional irrigation scheme; secondary reference)',
    coordinateSource: 'Secondary: GeoNames / Mapcarta Hardap Irrigation Scheme, Mariental (24°37\'11"S, 17°57\'09"E)',
    coordinateSourceAuthority: 'secondary',
    coverageEligibility: REGIONAL_SADC_COVERAGE,
  },
  'REG-ZAF-001': {
    country: 'South Africa',
    regionScope: 'sadc',
    assetTier: 'primary',
    sectorTags: ['energy'],
    operationalStatus: 'Operational (commissioning date secondary-reported)',
    capacityLabel: '244.5 MW Combined Wind (secondary-reported)',
    coordinateSource: 'Secondary: GEM Wiki / Engineering News / Wikipedia De Aar Wind Energy Facility (30°45\'04"S, 23°51\'43"E)',
    coordinateSourceAuthority: 'secondary',
    coverageEligibility: REGIONAL_SADC_COVERAGE,
  },
  'MIN-006': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['mining'],
    operationalStatus: 'Operational (unverified mine boundary)',
    coordinateSource: 'Unverified: GCDTP internal mine reference centroid (approx.)',
    coordinateSourceAuthority: 'unverified',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'MIN-007': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['mining'],
    operationalStatus: 'Operational (unverified mine boundary)',
    coordinateSource: 'Unverified: GCDTP internal mine reference centroid (approx.)',
    coordinateSourceAuthority: 'unverified',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'WAT-002': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['water', 'agriculture'],
    operationalStatus: 'Operational',
    coordinateSource: 'Authoritative: DE Africa Waterbodies / GCDTP reservoir reference',
    coordinateSourceAuthority: 'authoritative',
    coverageEligibility: {
      ...BOTSWANA_COVERAGE,
      gaboroneWaterbodyWfs: true,
    },
  },
  'WAT-004': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['water', 'agriculture'],
    operationalStatus: 'Monitored catchment',
    coordinateSource: 'Authoritative: HydroSHEDS HydroBASINS Level 7 upstream sub-basin',
    coordinateSourceAuthority: 'authoritative',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'ENG-001': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['energy', 'mining'],
    operationalStatus: 'Operational (capacity secondary-reported)',
    capacityLabel: '600 MW Thermal (air-cooled; unverified unit status)',
    coordinateSource: 'Unverified: GCDTP asset registry reference (approx.)',
    coordinateSourceAuthority: 'unverified',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'ECO-008': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['water'],
    operationalStatus: 'Monitored wetland basin',
    coordinateSource: 'Unverified: GCDTP wetland gateway reference (approx.)',
    coordinateSourceAuthority: 'unverified',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'ECO-009': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'primary',
    sectorTags: ['water'],
    operationalStatus: 'Monitored riparian corridor',
    coordinateSource: 'Unverified: GCDTP riparian reference (approx.)',
    coordinateSourceAuthority: 'unverified',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  // Secondary demonstration assets (demoted from priority tier while preserved for continuity)
  'URB-003': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'secondary',
    sectorTags: ['water', 'mining'],
    operationalStatus: 'Secondary urban reference',
    coordinateSource: 'Authoritative: geoBoundaries ADM2 Gaborone centroid',
    coordinateSourceAuthority: 'authoritative',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'URB-005': {
    country: 'Botswana',
    regionScope: 'botswana',
    assetTier: 'secondary',
    sectorTags: ['mining'],
    operationalStatus: 'Secondary logistics reference',
    coordinateSource: 'Unverified: GCDTP urban hub reference (approx.)',
    coordinateSourceAuthority: 'unverified',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
  'TRN-010': {
    country: 'Botswana / Zambia',
    regionScope: 'botswana',
    assetTier: 'secondary',
    sectorTags: ['mining', 'water'],
    operationalStatus: 'Secondary border crossing reference',
    coordinateSource: 'Unverified: GCDTP transboundary corridor reference (approx.)',
    coordinateSourceAuthority: 'unverified',
    coverageEligibility: BOTSWANA_COVERAGE,
  },
};

export function getAssetMetadata(assetId: string): AssetRegistryMetadata {
  return (
    ASSET_METADATA_BY_ID[assetId] ?? {
      country: 'Botswana',
      regionScope: 'botswana',
      assetTier: 'secondary',
      sectorTags: ['water'],
      operationalStatus: 'Unclassified reference',
      coordinateSource: 'Unverified: GCDTP registry',
      coordinateSourceAuthority: 'unverified',
      coverageEligibility: BOTSWANA_COVERAGE,
    }
  );
}

export function enrichTwinAsset(asset: TwinAsset): TwinAsset {
  const meta = ASSET_METADATA_BY_ID[asset.id];
  if (!meta) return asset;
  return {
    ...asset,
    coordApprox: meta.forceCoordApprox ? true : asset.coordApprox,
    country: asset.country ?? meta.country,
    regionScope: asset.regionScope ?? meta.regionScope,
    assetTier: asset.assetTier ?? meta.assetTier,
    sectorTags: asset.sectorTags ?? meta.sectorTags,
    operationalStatus: asset.operationalStatus ?? meta.operationalStatus,
    capacityLabel: asset.capacityLabel ?? meta.capacityLabel,
    coordinateSource: asset.coordinateSource ?? meta.coordinateSource,
    coordinateSourceAuthority: asset.coordinateSourceAuthority ?? meta.coordinateSourceAuthority,
    coverageEligibility: asset.coverageEligibility ?? meta.coverageEligibility,
  };
}

export function isRegionalAsset(asset: Pick<TwinAsset, 'id' | 'regionScope'> | null | undefined): boolean {
  if (!asset) return false;
  if (asset.regionScope) return asset.regionScope === 'sadc';
  return ASSET_METADATA_BY_ID[asset.id]?.regionScope === 'sadc';
}

export function getAssetTier(asset: Pick<TwinAsset, 'id' | 'assetTier'>): AssetTier {
  return asset.assetTier ?? ASSET_METADATA_BY_ID[asset.id]?.assetTier ?? 'secondary';
}

export function getAssetCoverageLimitations(asset: TwinAsset | null | undefined): string[] {
  if (!asset) return [];
  const meta = getAssetMetadata(asset.id);
  const notes: string[] = [];
  if (!meta.coverageEligibility.botswanaClimateGrid) {
    notes.push('National 0.5° Botswana Climate Reanalysis grid overlay does not cover this regional site; point-level reanalysis extraction remains available.');
  }
  if (!meta.coverageEligibility.chirpsBotswanaMask) {
    notes.push('ADM0-masked Botswana CHIRPS rainfall layer and Notwane catchment summary exclude sites outside Botswana.');
  }
  if (!meta.coverageEligibility.botswanaPolygonRisk) {
    notes.push('Botswana H3 drought, ADM1 district, and HydroBASINS L7 risk polygons do not cover this regional site.');
  }
  if (asset.id === 'ENG-002') {
    notes.push('ENG-002 coordinates are flagged approximate pending reconciliation of a ~5.6 km offset between the seeded database point and secondary reference coordinates.');
  }
  if (meta.coordinateSourceAuthority !== 'authoritative') {
    notes.push(`Asset coordinate metadata relies on a ${meta.coordinateSourceAuthority} source pending authoritative registry verification.`);
  }
  return notes;
}
