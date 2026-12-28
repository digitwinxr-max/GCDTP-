import { Sentinel2Mode, Sentinel2SceneMetadata } from '../types/gcdtp';

export const PC_DATA_TILE_BASE_URL =
  'https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x.png';

export const SENTINEL2_NDVI_SPEC = {
  name: 'Normalized Difference Vegetation Index (NDVI)',
  shortLabel: 'NDVI (B08/B04)',
  expression: '(B08-B04)/(B08+B04)',
  displayFormula: '(B08 - B04) / (B08 + B04)',
  units: 'Unitless ratio [-1.0 to +1.0]',
  rescaleRange: [-0.2, 0.8] as const,
  colormapName: 'rdylgn',
  paletteColors: [
    '#a50026',
    '#d73027',
    '#f46d43',
    '#fdae61',
    '#fee08b',
    '#ffffbf',
    '#d9ef8b',
    '#a6d96a',
    '#66bd63',
    '#1a9850',
    '#006837',
  ] as const,
  legendStops: [
    { value: -0.2, label: '-0.20' },
    { value: 0.0, label: '0.00' },
    { value: 0.3, label: '+0.30' },
    { value: 0.6, label: '+0.60' },
    { value: 0.8, label: '+0.80' },
  ] as const,
  anchorLabels: ['Water / Bare', 'Sparse', 'Dense Canopy'] as const,
  nonThermalDisclaimer:
    'Optical/NIR reflectance only — Sentinel-2 L2A is not a thermal or Land Surface Temperature (LST) source.',
} as const;

export function buildPlanetaryComputerTileUrl(
  scene: Pick<Sentinel2SceneMetadata, 'collection' | 'id'>,
  mode: Sentinel2Mode
): string {
  const collectionParam = encodeURIComponent(scene.collection);
  const itemParam = encodeURIComponent(scene.id);

  if (mode === 'ndvi') {
    const rescaleParam = SENTINEL2_NDVI_SPEC.rescaleRange.join(',');
    return `${PC_DATA_TILE_BASE_URL}?collection=${collectionParam}&item=${itemParam}&expression=${encodeURIComponent(
      SENTINEL2_NDVI_SPEC.expression
    )}&asset_as_band=true&rescale=${encodeURIComponent(
      rescaleParam
    )}&colormap_name=${encodeURIComponent(SENTINEL2_NDVI_SPEC.colormapName)}`;
  }

  return `${PC_DATA_TILE_BASE_URL}?collection=${collectionParam}&item=${itemParam}&assets=visual`;
}

export function getNdviLegendGradientCss(): string {
  return `linear-gradient(to right, ${SENTINEL2_NDVI_SPEC.paletteColors.join(', ')})`;
}

export function formatNdviRangeLabel(): string {
  const [minVal, maxVal] = SENTINEL2_NDVI_SPEC.rescaleRange;
  const minText = minVal >= 0 ? `+${minVal.toFixed(2)}` : minVal.toFixed(2);
  const maxText = maxVal >= 0 ? `+${maxVal.toFixed(2)}` : maxVal.toFixed(2);
  return `${minText} to ${maxText}`;
}
