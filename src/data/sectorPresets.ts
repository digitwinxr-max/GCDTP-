import type {
  DestineGridMetric,
  GlobeScope,
  SectorId,
  SectorPresetId,
  TwinAsset,
} from '../types/gcdtp';
import { isRegionalAsset } from './assetMetadata';
import { DEFAULT_CLIMATE_OVERLAY_OPACITY } from '../utils/colorRamps';

export interface SectorGlobePreset {
  id: SectorPresetId;
  sectorId: SectorId;
  label: string;
  shortLabel: string;
  description: string;
  targetLayers: string[];
  recommendedDestineMetric: DestineGridMetric | null;
  recommendedOpacity: number;
  enableSadcBoundary?: boolean;
  /** Layers that only cover Botswana and must be excluded for regional Namibia/SA sites. */
  botswanaOnlyLayers: string[];
  recommendedAssetIds: string[];
  dataNote: string;
}

export const SECTOR_GLOBE_PRESETS: SectorGlobePreset[] = [
  {
    id: 'mining-infrastructure',
    sectorId: 'mining',
    label: 'Mining & Infrastructure',
    shortLabel: 'Mining',
    description: 'Terrain context, asset footprints, active thermal monitoring, and site heat exposure.',
    targetLayers: ['asset-footprints', 'destine-era5-grid'],
    recommendedDestineMetric: 'tempAnomaly',
    recommendedOpacity: DEFAULT_CLIMATE_OVERLAY_OPACITY,
    botswanaOnlyLayers: ['destine-era5-grid'],
    recommendedAssetIds: ['MIN-006', 'MIN-007', 'ENG-001'],
    dataNote: 'Activates active fire monitoring, 3D terrain context, and Botswana thermal exposure where eligible.',
  },
  {
    id: 'climate-water',
    sectorId: 'water',
    label: 'Climate & Water',
    shortLabel: 'Climate & Water',
    description: 'Rainfall anomalies, catchment hydrology, rivers, and historical surface water extent.',
    targetLayers: ['catchments-flood', 'rivers-hydrorivers', 'destine-era5-grid'],
    recommendedDestineMetric: 'precipAnomaly',
    recommendedOpacity: DEFAULT_CLIMATE_OVERLAY_OPACITY,
    botswanaOnlyLayers: ['catchments-flood', 'rivers-hydrorivers', 'destine-era5-grid'],
    recommendedAssetIds: ['WAT-002', 'WAT-004', 'ECO-008', 'REG-NAM-001'],
    dataNote: 'Shows HydroBASINS L7 catchments, HydroRIVERS, and rainfall departures within Botswana coverage.',
  },
  {
    id: 'agriculture-food-security',
    sectorId: 'agriculture',
    label: 'Agriculture & Food Security',
    shortLabel: 'Agriculture',
    description: 'Drought stress index, rainfall anomaly, and seasonal moisture indicators for farming zones.',
    targetLayers: ['h3-drought', 'destine-era5-grid'],
    recommendedDestineMetric: 'precipAnomaly',
    recommendedOpacity: DEFAULT_CLIMATE_OVERLAY_OPACITY,
    botswanaOnlyLayers: ['h3-drought', 'destine-era5-grid'],
    recommendedAssetIds: ['AGR-001', 'AGR-002', 'REG-NAM-001'],
    dataNote: 'Pair with Sentinel-2 NDVI on verified AOIs; national H3 drought & CHIRPS masks apply to Botswana sites.',
  },
  {
    id: 'renewable-energy',
    sectorId: 'energy',
    label: 'Renewable Energy',
    shortLabel: 'Energy',
    description: 'Ambient temperature exposure and multi-site solar & wind resource screening context.',
    targetLayers: ['destine-era5-grid'],
    recommendedDestineMetric: 'tempC',
    recommendedOpacity: DEFAULT_CLIMATE_OVERLAY_OPACITY,
    botswanaOnlyLayers: ['destine-era5-grid'],
    recommendedAssetIds: ['ENG-002', 'ENG-003', 'REG-ZAF-001', 'ENG-001'],
    dataNote: 'Point-level solar irradiance & 10 m wind screening remain available in Sector Intelligence for both Botswana and SADC sites.',
  },
];

export interface ResolvedPresetPlan {
  preset: SectorGlobePreset;
  layersToActivate: string[];
  excludedRegionalLayers: string[];
  destineMetric: DestineGridMetric | null;
  opacity: number;
  enableFires: boolean;
  enableWaterExtent: boolean;
  enableNotwaneCatchment: boolean;
  enableChirpsRainfall: boolean;
  enableS2Ndvi: boolean;
  note: string;
}

/**
 * Resolves a sector globe preset against the active geographic scope and selected asset so
 * Botswana-only overlays are never misrepresented as covering regional Namibia/South Africa sites.
 */
export function resolveSectorPresetPlan(
  presetId: SectorPresetId,
  scope: GlobeScope,
  selectedAsset: TwinAsset | null | undefined
): ResolvedPresetPlan {
  const preset =
    SECTOR_GLOBE_PRESETS.find((p) => p.id === presetId) ?? SECTOR_GLOBE_PRESETS[0];
  const regionalFocus = isRegionalAsset(selectedAsset);
  const botswanaOnlySet = new Set(preset.botswanaOnlyLayers);

  const layersToActivate = regionalFocus
    ? preset.targetLayers.filter((id) => !botswanaOnlySet.has(id))
    : [...preset.targetLayers];
  const excludedRegionalLayers = regionalFocus
    ? preset.targetLayers.filter((id) => botswanaOnlySet.has(id))
    : [];

  const note = regionalFocus
    ? `Regional asset selected (${selectedAsset?.name ?? 'SADC site'}): Botswana-only grid overlays (${excludedRegionalLayers.join(', ') || 'none'}) are excluded. Use Sector Intelligence for point-level global reanalysis, terrain, and projections.`
    : scope === 'sadc'
    ? `SADC view active: analytical overlays shown cover Botswana national boundaries only; regional assets outside Botswana display point-level telemetry.`
    : preset.dataNote;

  return {
    preset,
    layersToActivate,
    excludedRegionalLayers,
    destineMetric: layersToActivate.includes('destine-era5-grid')
      ? preset.recommendedDestineMetric
      : null,
    opacity: preset.recommendedOpacity,
    enableFires: presetId === 'mining-infrastructure',
    enableWaterExtent: presetId === 'climate-water' && !regionalFocus,
    enableNotwaneCatchment: presetId === 'climate-water' && !regionalFocus,
    enableChirpsRainfall:
      (presetId === 'climate-water' || presetId === 'agriculture-food-security') && !regionalFocus,
    enableS2Ndvi: presetId === 'agriculture-food-security' && !regionalFocus,
    note,
  };
}
