/* eslint-disable @typescript-eslint/no-explicit-any */
import { AOI_REGISTRY, computeGeometryBbox } from '../data/aoiRegistry';
import { DE_AFRICA_GABORONE_DAM_WATERBODY } from '../data/gaboroneNotwaneHydro';
import { buildPlanetaryComputerTileUrl } from '../data/sentinel2Config';
import {
  createPolygonClippedImageryProvider,
  createPolygonClippedRasterGridProvider,
} from '../utils/polygonClippedImagery';
import type {
  AoiBoundaryRecord,
  DataSourceStatus,
  FireHotspotFilterState,
  FireHotspotRecord,
  GaboroneNotwaneHydroStatus,
  Sentinel2Mode,
  Sentinel2SceneMetadata,
  WofsAoiId,
} from '../types/gcdtp';
import {
  flyCameraToBbox,
  flyCameraToCatchment,
  flyCameraToDam,
  flyCameraToWofsAoi,
  getCesium,
} from './viewer';
import { flyCameraToFireHotspots } from './fires';
import { getBoundedOsmBbox } from './osm';
import type {
  DbWeatherNodesPayload,
  LayerManagerDrawerProps,
} from '../components/LayerManagerDrawer';
import type { usePlanetaryComputerSentinel2 } from '../hooks/usePlanetaryComputerSentinel2';
import type { useGaboroneNotwaneHydro } from '../hooks/useGaboroneNotwaneHydro';

export function mountSentinel2Imagery(params: {
  viewer: any;
  currentLayer: any;
  showRealS2: boolean;
  s2Scene: Sentinel2SceneMetadata | null;
  s2Mode: Sentinel2Mode;
  selectedAoi: AoiBoundaryRecord | null;
  overlayOpacity: number;
  onTileStatus: (status: 'ok' | 'throttled' | 'network-error', detail?: string) => void;
}): any {
  const {
    viewer,
    currentLayer,
    showRealS2,
    s2Scene,
    s2Mode,
    selectedAoi,
    overlayOpacity,
    onTileStatus,
  } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return null;

  if (currentLayer && viewer.imageryLayers.contains(currentLayer)) {
    viewer.imageryLayers.remove(currentLayer, true);
  }

  if (!showRealS2 || !s2Scene || !selectedAoi?.geometry || !selectedAoi?.bbox) {
    viewer.scene.requestRender();
    return null;
  }

  const urlTemplate = buildPlanetaryComputerTileUrl(s2Scene, s2Mode);
  const provider = createPolygonClippedImageryProvider({
    Cesium,
    urlTemplate,
    geometry: selectedAoi.geometry,
    bbox: selectedAoi.bbox,
    creditText: `Microsoft Planetary Computer Sentinel-2 L2A (${s2Scene.id}) | Boundary: ${selectedAoi.attribution}`,
    onTileStatus,
  });

  const layer = viewer.imageryLayers.addImageryProvider(provider);
  layer.alpha = overlayOpacity;
  viewer.scene.requestRender();
  return layer;
}

export function mountChirpsImagery(params: {
  viewer: any;
  currentLayer: any;
  showChirpsRainfall: boolean;
  hydroStatus: GaboroneNotwaneHydroStatus | null;
  overlayOpacity: number;
}): any {
  const { viewer, currentLayer, showChirpsRainfall, hydroStatus, overlayOpacity } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return null;

  if (currentLayer && viewer.imageryLayers.contains(currentLayer)) {
    viewer.imageryLayers.remove(currentLayer, true);
  }

  const chirps = hydroStatus?.chirpsRamp;
  if (
    !showChirpsRainfall ||
    !chirps ||
    chirps.status === 'unavailable' ||
    !chirps.cells ||
    chirps.cells.length === 0
  ) {
    viewer.scene.requestRender();
    return null;
  }

  const catchmentAoi = AOI_REGISTRY.find((aoi) => aoi.id === 'hydrosheds-notwane-catchment');
  if (!catchmentAoi?.geometry || !catchmentAoi?.bbox) return null;

  const provider = createPolygonClippedRasterGridProvider({
    Cesium,
    cells: chirps.cells,
    geometry: catchmentAoi.geometry,
    bbox: catchmentAoi.bbox,
    creditText: `UCSB CHC CHIRPS v3.0 Prelim SAT (${chirps.observationDate || ''})`,
  });

  const layer = viewer.imageryLayers.addImageryProvider(provider);
  layer.alpha = Math.min(0.88, overlayOpacity + 0.12);
  viewer.scene.requestRender();
  return layer;
}

export function mountWofsImagery(params: {
  viewer: any;
  currentLayer: any;
  showWofsObservedWater: boolean;
  wofsAoiId: WofsAoiId;
  hydroStatus: GaboroneNotwaneHydroStatus | null;
  overlayOpacity: number;
  onTileStatus: (status: 'ok' | 'throttled' | 'network-error', detail?: string) => void;
}): any {
  const {
    viewer,
    currentLayer,
    showWofsObservedWater,
    wofsAoiId,
    hydroStatus,
    overlayOpacity,
    onTileStatus,
  } = params;
  const Cesium = getCesium();
  if (!viewer || !Cesium || viewer.isDestroyed()) return null;

  if (currentLayer && viewer.imageryLayers.contains(currentLayer)) {
    viewer.imageryLayers.remove(currentLayer, true);
  }

  const wmsTemplate = hydroStatus?.wofs.wmsGetMapTemplate;
  const wofsDate = hydroStatus?.wofs.renderableWmsScene?.date;
  if (!showWofsObservedWater || !wmsTemplate || !wofsDate) {
    viewer.scene.requestRender();
    return null;
  }

  const activeWofsAoiId = hydroStatus?.wofs.aoiId || wofsAoiId;
  const activeWofsAoi =
    AOI_REGISTRY.find((aoi) => aoi.id === activeWofsAoiId) ||
    AOI_REGISTRY.find((aoi) => aoi.id === 'dea-wb-ked7m5wwuf');
  const clipGeometry = activeWofsAoi?.geometry || DE_AFRICA_GABORONE_DAM_WATERBODY.geometry;
  const clipBbox = activeWofsAoi?.bbox || computeGeometryBbox(clipGeometry);

  const provider = createPolygonClippedImageryProvider({
    Cesium,
    urlTemplate: wmsTemplate,
    geometry: clipGeometry,
    bbox: clipBbox,
    maximumLevel: 14,
    creditText: `Digital Earth Africa WOfS (wofs_ls · ${wofsDate}) · Clipped to ${activeWofsAoi?.name || 'AOI'}`,
    onTileStatus,
  });

  const layer = viewer.imageryLayers.addImageryProvider(provider);
  layer.alpha = Math.min(0.9, overlayOpacity + 0.15);
  viewer.scene.requestRender();
  return layer;
}

export function buildLayerDrawerProps(params: {
  viewer: any;
  onClose: () => void;
  s2: ReturnType<typeof usePlanetaryComputerSentinel2>;
  hydro: ReturnType<typeof useGaboroneNotwaneHydro>;
  overlayOpacity: number;
  onChangeOpacity: (alpha: number) => void;
  showWeatherNodes: boolean;
  onToggleWeatherNodes: () => void;
  weatherNodes: DbWeatherNodesPayload | null;
  weatherStatus: 'loading' | 'synced' | 'unavailable';
  activeLayers: string[];
  onToggleLayer: (layerId: string) => void;
  extrudePolygons: boolean;
  onToggleExtrudePolygons: () => void;
  activeH3Resolution: 4 | 5;
  polygonCountLoaded: number;
  showFires: boolean;
  onToggleFires: () => void;
  fireFilters: FireHotspotFilterState;
  onChangeFireFilters: (next: FireHotspotFilterState) => void;
  filteredFires: FireHotspotRecord[];
  fireTotalCount: number;
  fireAvailableSources: string[];
  fireConnectorStatus: DataSourceStatus | null;
  fireLastSyncAt: string | null;
  fireLastError: string | null;
  fireRefreshing: boolean;
  fireNotice: string | null;
  onRefreshFirms: () => void;
  showFirmsWms: boolean;
  onToggleFirmsWms: () => void;
  firmsWmsLayer: string;
  onChangeFirmsWmsLayer: (layerId: string) => void;
  firmsWmsWarning: string | null;
}): LayerManagerDrawerProps {
  const { viewer, s2, hydro, ...rest } = params;
  return {
    onClose: rest.onClose,
    onZoomDam: () => flyCameraToDam(viewer),
    onZoomCatchment: () => flyCameraToCatchment(viewer),
    showRealS2: s2.showRealS2,
    onToggleRealS2: s2.toggleRealS2,
    verifiedAois: s2.verifiedAois,
    selectedAoi: s2.selectedAoi,
    onSelectAoi: s2.selectAoi,
    unconfiguredAois: s2.unconfiguredAois,
    s2Mode: s2.s2Mode,
    onChangeS2Mode: s2.setS2Mode,
    s2Status: s2.s2Status,
    s2StatusMessage: s2.s2StatusMessage,
    s2Scene: s2.s2Scene,
    s2TileWarning: s2.s2TileWarning,
    onRefreshStac: () => s2.fetchSentinel2Scene(s2.selectedAoi?.id),
    onZoomS2Aoi: () => flyCameraToBbox(viewer, s2.selectedAoi?.bbox),
    overlayOpacity: rest.overlayOpacity,
    onChangeOpacity: rest.onChangeOpacity,
    showHistoricalWaterExtent: hydro.showHistoricalWaterExtent,
    onToggleHistoricalWaterExtent: () => hydro.setShowHistoricalWaterExtent((v) => !v),
    showNotwaneRiverAndCatchment: hydro.showNotwaneRiverAndCatchment,
    onToggleNotwaneRiverAndCatchment: () => hydro.setShowNotwaneRiverAndCatchment((v) => !v),
    wofsAoiId: hydro.wofsAoiId,
    onSelectWofsAoi: hydro.selectWofsAoi,
    onZoomWofsAoi: (id) => flyCameraToWofsAoi(viewer, id),
    showWofsObservedWater: hydro.showWofsObservedWater,
    onToggleWofsObservedWater: () => {
      const next = !hydro.showWofsObservedWater;
      hydro.setShowWofsObservedWater(next);
      if (next && !hydro.hydroStatus && !hydro.hydroLoading) hydro.fetchHydroStatus(hydro.wofsAoiId);
    },
    showChirpsRainfall: hydro.showChirpsRainfall,
    onToggleChirpsRainfall: () => {
      const next = !hydro.showChirpsRainfall;
      hydro.setShowChirpsRainfall(next);
      if (next && !hydro.hydroStatus && !hydro.hydroLoading) hydro.fetchHydroStatus(hydro.wofsAoiId);
    },
    wofsTileWarning: hydro.wofsTileWarning,
    hydroStatus: hydro.hydroStatus,
    hydroLoading: hydro.hydroLoading,
    hydroError: hydro.hydroError,
    onRefreshHydro: () => hydro.fetchHydroStatus(hydro.wofsAoiId),
    onInspectInSentinel2: (aoiId) => {
      s2.setShowRealS2(true);
      s2.selectAoi(aoiId);
    },
    showWeatherNodes: rest.showWeatherNodes,
    onToggleWeatherNodes: rest.onToggleWeatherNodes,
    weatherNodes: rest.weatherNodes,
    weatherStatus: rest.weatherStatus,
    showOsmContext: hydro.showOsmContext,
    osmStatus: hydro.osmStatus,
    osmData: hydro.osmData,
    osmMessage: hydro.osmMessage,
    onFetchOsmContext: () => hydro.fetchOsmContext(getBoundedOsmBbox(viewer)),
    onClearOsmContext: hydro.clearOsmContext,
    activeLayers: rest.activeLayers,
    onToggleLayer: rest.onToggleLayer,
    extrudePolygons: rest.extrudePolygons,
    onToggleExtrudePolygons: rest.onToggleExtrudePolygons,
    activeH3Resolution: rest.activeH3Resolution,
    polygonCountLoaded: rest.polygonCountLoaded,
    showFires: rest.showFires,
    onToggleFires: rest.onToggleFires,
    fireFilters: rest.fireFilters,
    onChangeFireFilters: rest.onChangeFireFilters,
    fireVisibleCount: rest.filteredFires.length,
    fireTotalCount: rest.fireTotalCount,
    fireAvailableSources: rest.fireAvailableSources,
    fireConnectorStatus: rest.fireConnectorStatus,
    fireLastSyncAt: rest.fireLastSyncAt,
    fireLastError: rest.fireLastError,
    fireRefreshing: rest.fireRefreshing,
    fireNotice: rest.fireNotice,
    onRefreshFirms: rest.onRefreshFirms,
    onZoomFires: () => flyCameraToFireHotspots(viewer, rest.filteredFires),
    showFirmsWms: rest.showFirmsWms,
    onToggleFirmsWms: rest.onToggleFirmsWms,
    firmsWmsLayer: rest.firmsWmsLayer,
    onChangeFirmsWmsLayer: rest.onChangeFirmsWmsLayer,
    firmsWmsWarning: rest.firmsWmsWarning,
  };
}
