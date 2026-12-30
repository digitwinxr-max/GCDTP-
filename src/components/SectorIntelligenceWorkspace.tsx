import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Compass,
  Download,
  Globe,
  Layers,
  MapPin,
  Mountain,
  Play,
  Radar,
  RefreshCw,
  ShieldAlert,
  Sun,
  Waves,
  Pickaxe,
  Sprout,
} from 'lucide-react';
import type {
  Cmip6CatalogPayload,
  SectorAnalysisPayload,
  SectorId,
  TwinAsset,
} from '../types/gcdtp';
import type { ExternalLayerRequest } from './CesiumGlobe';
import { ChirpsPrecipitationCard } from './ChirpsPrecipitationCard';
import {
  getAssetCoverageLimitations,
  getAssetTier,
  isRegionalAsset,
} from '../data/assetMetadata';
import {
  DEFAULT_SECTOR_SECTION,
  applyAssetSelection,
  isSectionVisible,
  type SectorWorkspaceSection,
} from '../utils/sectorIntelligence';

interface SectorIntelligenceWorkspaceProps {
  sector: SectorId;
  /** Active sub-workspace for consolidated sectors; 'overview' renders every module. */
  section?: SectorWorkspaceSection;
  assets: TwinAsset[];
  selectedAssetId?: string | null;
  onAssetChange?: (assetId: string) => void;
  onFocusAssetOnGlobe: (assetId: string) => void;
  onActivateGlobeLayer?: (request: Omit<ExternalLayerRequest, 'nonce'>) => void;
  onHighlightNativeGridCell: (
    bounds: [number, number, number, number],
    label: string,
    subtitle?: string
  ) => void;
  onApplyStressPreset: (preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  }) => Promise<void> | void;
}

const DEFAULT_ASSET_BY_SECTOR: Record<SectorId, string> = {
  mining: 'MIN-006',
  agriculture: 'AGR-001',
  energy: 'ENG-002',
  water: 'WAT-002',
};

const SSP_LABELS: Record<string, string> = {
  ssp126: 'SSP1-2.6 (Low)',
  ssp245: 'SSP2-4.5 (Moderate)',
  ssp370: 'SSP3-7.0 (High)',
  ssp585: 'SSP5-8.5 (Very High)',
};

function sectorIcon(sector: SectorId) {
  switch (sector) {
    case 'mining':
      return <Pickaxe className="w-4 h-4 text-amber-300 shrink-0" />;
    case 'agriculture':
      return <Sprout className="w-4 h-4 text-emerald-300 shrink-0" />;
    case 'energy':
      return <Sun className="w-4 h-4 text-sky-300 shrink-0" />;
    case 'water':
      return <Waves className="w-4 h-4 text-cyan-300 shrink-0" />;
  }
}

function qualityLabel(status: 'available' | 'partial' | 'unavailable'): {
  text: string;
  cls: string;
} {
  if (status === 'available') {
    return { text: 'Available', cls: 'text-emerald-300' };
  }
  if (status === 'partial') {
    return { text: 'Partial / Screening', cls: 'text-amber-300' };
  }
  return { text: 'Unavailable', cls: 'text-rose-300' };
}

function toneClass(tone?: 'neutral' | 'good' | 'warn' | 'alert'): string {
  switch (tone) {
    case 'good':
      return 'text-emerald-300';
    case 'warn':
      return 'text-amber-300';
    case 'alert':
      return 'text-rose-300';
    default:
      return 'text-slate-100';
  }
}

export const SectorIntelligenceWorkspace: React.FC<SectorIntelligenceWorkspaceProps> = ({
  sector,
  section = DEFAULT_SECTOR_SECTION,
  assets,
  selectedAssetId,
  onAssetChange,
  onFocusAssetOnGlobe,
  onActivateGlobeLayer,
  onHighlightNativeGridCell,
  onApplyStressPreset,
}) => {
  const showSection = useCallback(
    (candidate: SectorWorkspaceSection) => isSectionVisible(section, candidate),
    [section]
  );
  const defaultAssetId = useMemo(() => {
    if (selectedAssetId && assets.some((a) => a.id === selectedAssetId)) {
      return selectedAssetId;
    }
    const preferred = DEFAULT_ASSET_BY_SECTOR[sector];
    if (assets.some((a) => a.id === preferred)) return preferred;
    return assets[0]?.id ?? preferred;
  }, [sector, assets, selectedAssetId]);

  const [assetId, setAssetId] = useState<string>(defaultAssetId);
  const [modelId, setModelId] = useState<string>('EC-Earth3-CC');
  const [ssp, setSsp] = useState<string>('ssp245');
  const [includeEnsemble, setIncludeEnsemble] = useState<boolean>(true);
  const [catalog, setCatalog] = useState<Cmip6CatalogPayload | null>(null);
  const [data, setData] = useState<SectorAnalysisPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [profileAxis, setProfileAxis] = useState<'we' | 'sn'>('we');
  const [applyingStress, setApplyingStress] = useState<boolean>(false);

  const hillshadeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setAssetId(defaultAssetId);
  }, [sector, defaultAssetId]);

  const handleAssetSelection = useCallback(
    (nextAssetId: string) => {
      applyAssetSelection(nextAssetId, {
        updateLocalAsset: setAssetId,
        notifyParent: onAssetChange,
      });
    },
    [onAssetChange]
  );

  const selectedTwinAsset = useMemo(
    () => assets.find((a) => a.id === assetId) ?? null,
    [assets, assetId]
  );
  const groupedAssets = useMemo(() => {
    const botswanaPrimary: TwinAsset[] = [];
    const regionalSadc: TwinAsset[] = [];
    const secondary: TwinAsset[] = [];
    for (const a of assets) {
      if (isRegionalAsset(a)) {
        regionalSadc.push(a);
      } else if (getAssetTier(a) === 'secondary') {
        secondary.push(a);
      } else {
        botswanaPrimary.push(a);
      }
    }
    return { botswanaPrimary, regionalSadc, secondary };
  }, [assets]);
  const regionalLimitations = useMemo(
    () => getAssetCoverageLimitations(selectedTwinAsset),
    [selectedTwinAsset]
  );

  useEffect(() => {
    let active = true;
    fetch('/api/destine/cmip6/catalog')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: Cmip6CatalogPayload | null) => {
        if (active && payload?.models?.length) {
          setCatalog(payload);
        }
      })
      .catch(() => {
        // non-fatal, fallback defaults handle controls
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedModelInfo = useMemo(
    () => catalog?.models.find((m) => m.modelId === modelId) ?? null,
    [catalog, modelId]
  );

  const availableSsps = useMemo(() => {
    const list = selectedModelInfo?.ssps ?? ['ssp126', 'ssp245', 'ssp370', 'ssp585'];
    return list;
  }, [selectedModelInfo]);

  useEffect(() => {
    if (availableSsps.length > 0 && !availableSsps.includes(ssp)) {
      setSsp(availableSsps.includes('ssp245') ? 'ssp245' : availableSsps[0]);
    }
  }, [availableSsps, ssp]);

  const fetchSectorData = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          assetId,
          model: modelId,
          ssp,
          ensemble: includeEnsemble ? '1' : '0',
        });
        if (forceRefresh) qs.set('refresh', '1');
        const res = await fetch(`/api/destine/sector/${sector}?${qs.toString()}`);
        const json = (await res.json().catch(() => null)) as
          | (SectorAnalysisPayload & { error?: string })
          | null;
        if (!res.ok || !json?.cmip6 || !json?.terrain || !json?.era5) {
          throw new Error(json?.error || `Sector analysis failed (HTTP ${res.status}).`);
        }
        setData(json);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load sector intelligence.');
      } finally {
        setLoading(false);
      }
    },
    [sector, assetId, modelId, ssp, includeEnsemble]
  );

  useEffect(() => {
    void fetchSectorData(false);
  }, [fetchSectorData]);

  // Draw Copernicus DEM GLO-90 Hillshade + D8 Drainage Channels on canvas
  useEffect(() => {
    const canvas = hillshadeCanvasRef.current;
    const terrain = data?.terrain;
    if (!canvas || !terrain?.hillshadeGrid?.length) return;
    const rows = terrain.hillshadeGrid.length;
    const cols = terrain.hillshadeGrid[0]?.length ?? 0;
    if (rows === 0 || cols === 0) return;

    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(cols, rows);
    const maxAccum = Math.max(1, terrain.stats.maxFlowAccumCells);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = (r * cols + c) * 4;
        const shade = Math.max(0, Math.min(255, Math.round(terrain.hillshadeGrid[r]?.[c] ?? 128)));
        const accum = terrain.flowAccumGrid?.[r]?.[c] ?? 1;
        // Subtle cyan channel tint for cells accumulating upstream drainage
        if (accum >= 6) {
          const strength = Math.min(1, Math.log10(accum) / Math.log10(Math.max(8, maxAccum)));
          img.data[idx] = Math.round(shade * (1 - 0.72 * strength) + 22 * strength);
          img.data[idx + 1] = Math.round(shade * (1 - 0.3 * strength) + 211 * strength);
          img.data[idx + 2] = Math.round(shade * (1 - 0.1 * strength) + 238 * strength);
          img.data[idx + 3] = 255;
        } else {
          img.data[idx] = Math.round(shade * 0.86);
          img.data[idx + 1] = Math.round(shade * 0.91);
          img.data[idx + 2] = Math.round(shade * 0.96);
          img.data[idx + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [data?.terrain]);

  const cmip6ChartData = useMemo(() => {
    if (!data?.cmip6?.annualSeries?.length) return [];
    const step = data.cmip6.annualSeries.length > 75 ? 2 : 1;
    return data.cmip6.annualSeries
      .filter((_, idx) => idx % step === 0 || idx === data.cmip6.annualSeries.length - 1)
      .map((pt) => ({
        year: pt.year,
        periodType: pt.periodType,
        histTasC: pt.periodType === 'historical' ? pt.tasC : null,
        projTasC: pt.periodType === 'projection' ? pt.tasC : null,
        histPrMm: pt.periodType === 'historical' ? pt.prMm : null,
        projPrMm: pt.periodType === 'projection' ? pt.prMm : null,
        tasC: pt.tasC,
        prMm: pt.prMm,
        tempAnomC: pt.tempAnomalyVsHistC,
      }));
  }, [data?.cmip6]);

  const era5ChartData = useMemo(() => {
    if (!data?.era5?.months?.length) return [];
    return data.era5.months.map((m) => ({
      month: m.month.slice(2),
      tempC: m.tempC,
      precipMm: m.precipMm,
      runoffMm: m.runoffMm,
      soilMoisturePct: m.soilMoistureM3m3 !== null ? Number((m.soilMoistureM3m3 * 100).toFixed(1)) : null,
      solarKwh: m.solarKwhM2Day,
      windMs: m.windSpeed10mMs,
    }));
  }, [data?.era5]);

  const terrainProfileData = useMemo(() => {
    if (!data?.terrain) return [];
    const pts =
      profileAxis === 'we' ? data.terrain.westEastProfile : data.terrain.southNorthProfile;
    return pts.map((p) => ({
      km: Number((p.distanceM / 1000).toFixed(2)),
      elevationM: p.elevationM,
      slopeDeg: p.slopeDeg,
    }));
  }, [data?.terrain, profileAxis]);

  const handleExportReport = () => {
    if (!data || !data.licenceControl.externalPublicationAllowed) return;
    const report = {
      exportedAt: new Date().toISOString(),
      platform: 'GCDTP — GeoClimate Digital Twin Platform (Sector Intelligence)',
      sector: data.sectorTitle,
      targetAsset: data.targetAsset,
      disclaimers: {
        scopeNotice: data.scopeNotice,
        methodologyNote: data.methodologyNote,
        surfaceModelDisclaimer: data.terrain.surfaceModelDisclaimer,
        cmip6NotClimateDt: data.cmip6.provenance.notClimateDtNotice,
        biasAdjustmentNotice: data.cmip6.provenance.biasAdjustmentNotice,
      },
      licenceControl: data.licenceControl,
      sectorKpis: data.sectorKpis,
      era5Summary: data.era5.summary,
      terrainStats: data.terrain.stats,
      terrainCrs: data.terrain.crsValidation,
      cmip6: {
        modelId: data.cmip6.modelId,
        ssp: data.cmip6.ssp,
        nativeResolution: data.cmip6.nativeResolution,
        nativeGridCellBounds: data.cmip6.nativeGridCellBounds,
        historicalPeriod: data.cmip6.historicalPeriod,
        futurePeriods: data.cmip6.futurePeriods,
        scenarioComparison: data.cmip6.scenarioComparison,
      },
      ensemble: data.ensemble,
      radarDiscovery: data.radarDiscovery,
      siteComparison: data.siteComparison,
      hydroContext: data.hydroContext,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gcdtp-${sector}-${data.targetAsset.assetId}-${modelId}-${ssp}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Control Strip */}
      <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            {sectorIcon(sector)}
            <div className="min-w-0">
              <h2 className="text-sm font-display font-semibold text-white truncate">
                {data?.sectorTitle ?? `${sector.charAt(0).toUpperCase() + sector.slice(1)} Intelligence`}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                GCDTP Sector Analytics · Reanalysis (~11 km) · Climate Projections (~78–185 km) · Terrain Surface (~90 m)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            {data && (
              <span className="text-slate-300">
                {data.cmip6.cached && data.era5.cached && data.terrain.cached ? 'Cached' : 'Live Zarr'} ·{' '}
                {data.fetchedAt.slice(11, 19)} UTC
              </span>
            )}
            <button
              type="button"
              onClick={() => void fetchSectorData(true)}
              disabled={loading}
              className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] disabled:opacity-50 text-slate-200 flex items-center gap-1 cursor-pointer font-sans"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Streaming...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="space-y-1">
            <label htmlFor="sector-asset-select" className="text-slate-300 block text-[11px]">
              Regional Context Asset
            </label>
            <select
              id="sector-asset-select"
              value={assetId}
              onChange={(e) => handleAssetSelection(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 cursor-pointer"
            >
              {groupedAssets.botswanaPrimary.length > 0 && (
                <optgroup label="Botswana priority assets">
                  {groupedAssets.botswanaPrimary.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id} — {a.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedAssets.regionalSadc.length > 0 && (
                <optgroup label="SADC regional assets">
                  {groupedAssets.regionalSadc.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id} — {a.name} ({a.country ?? 'SADC'})
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedAssets.secondary.length > 0 && (
                <optgroup label="Secondary reference assets">
                  {groupedAssets.secondary.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id} — {a.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="sector-cmip6-model" className="text-slate-300 block text-[11px]">
              CMIP6 GCM ({selectedModelInfo?.nativeResolution ?? '~80–185 km'})
            </label>
            <select
              id="sector-cmip6-model"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 cursor-pointer"
            >
              {(catalog?.models ?? [
                { modelId: 'EC-Earth3-CC', nativeResolution: '~78 km (0.70°)' },
                { modelId: 'DKRZ-MPI-ESM1-2-HR', nativeResolution: '~104 km (0.94°)' },
                { modelId: 'NCC-NorESM2-MM', nativeResolution: '~104 km (0.94° × 1.25°)' },
                { modelId: 'IPSL-CM6A-LR', nativeResolution: '~140 km (1.27° × 2.5°)' },
                { modelId: 'CMCC-CM2-SR5', nativeResolution: '~104 km (0.94° × 1.25°)' },
                { modelId: 'NCAR-CESM2', nativeResolution: '~104 km (0.94° × 1.25°)' },
              ]).map((m) => (
                <option key={m.modelId} value={m.modelId}>
                  {m.modelId} ({m.nativeResolution})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="sector-cmip6-ssp" className="text-slate-300 block text-[11px]">
              Projection Pathway (SSP)
            </label>
            <select
              id="sector-cmip6-ssp"
              value={ssp}
              onChange={(e) => setSsp(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 cursor-pointer"
            >
              {availableSsps.map((s) => (
                <option key={s} value={s}>
                  {SSP_LABELS[s] ?? s.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeEnsemble}
              onChange={(e) => setIncludeEnsemble(e.target.checked)}
              className="accent-[#1B7F79] cursor-pointer"
            />
            <span>Compare multi-model CMIP6 ensemble spread</span>
          </label>

          {data && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onHighlightNativeGridCell(
                    data.cmip6.nativeGridCellBounds,
                    `${data.cmip6.modelId} Native Cell (${data.cmip6.nativeResolution})`,
                    `${data.targetAsset.assetId} · ${data.cmip6.ssp.toUpperCase()} grid footprint`
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-sky-500/40 hover:border-sky-400 text-sky-200 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <Layers className="w-3 h-3" />
                <span>Show Native Grid Cell</span>
              </button>
              <button
                type="button"
                onClick={() => onFocusAssetOnGlobe(data.targetAsset.assetId)}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <MapPin className="w-3 h-3 text-teal-400" />
                <span>Focus Asset</span>
              </button>
              {onActivateGlobeLayer && (
                <>
                  {(data.sector === 'water' || data.sector === 'agriculture') && (
                    <button
                      type="button"
                      onClick={() =>
                        onActivateGlobeLayer({
                          layers: ['chirps-rainfall'],
                          flyTo: 'botswana',
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-cyan-500/40 hover:border-cyan-400 text-cyan-200 hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      <Globe className="w-3 h-3" />
                      <span>CHIRPS on Globe</span>
                    </button>
                  )}
                  {data.sector === 'agriculture' && (
                    <button
                      type="button"
                      onClick={() =>
                        onActivateGlobeLayer({
                          layers: ['sentinel-2-l2a'],
                          s2Mode: 'ndvi',
                          flyTo: data.targetAsset.assetId,
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-lime-500/40 hover:border-lime-400 text-lime-200 hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      <Sprout className="w-3 h-3" />
                      <span>NDVI on Globe</span>
                    </button>
                  )}
                  {data.sector === 'water' && (
                    <button
                      type="button"
                      onClick={() =>
                        onActivateGlobeLayer({
                          layers: ['wofs-observed-water', 'hydro-extent'],
                          flyTo: 'gaborone-dam',
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-teal-500/40 hover:border-teal-400 text-teal-200 hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      <Waves className="w-3 h-3" />
                      <span>WOfS on Globe</span>
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                disabled={applyingStress}
                onClick={async () => {
                  setApplyingStress(true);
                  try {
                    await onApplyStressPreset(data.recommendedStressPreset);
                  } finally {
                    setApplyingStress(false);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-white font-medium flex items-center gap-1 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                <span>{applyingStress ? 'Applying...' : 'Apply to Stress Sim'}</span>
              </button>
              <button
                type="button"
                disabled={!data.licenceControl.externalPublicationAllowed}
                onClick={handleExportReport}
                title={
                  data.licenceControl.externalPublicationAllowed
                    ? 'Export attributed analytical report (JSON)'
                    : 'External publication locked for restricted items'
                }
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>Export Report</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            <span className="break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchSectorData(true)}
            className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 text-xs text-slate-100 cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !data && (
        <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-8 flex flex-col items-center justify-center gap-2 text-slate-300">
          <RefreshCw className="w-5 h-5 animate-spin text-sky-400" />
          <div className="font-medium text-white">
            Loading GCDTP climate &amp; terrain intelligence for {assetId}...
          </div>
          <div className="text-[11px] text-slate-400 text-center max-w-md">
            Extracting 9-variable ERA5-Land climatology, Copernicus GLO-90 DSM patch + D8 drainage, and CMIP6 {modelId} ({ssp.toUpperCase()}) Zarr cubes.
          </div>
        </div>
      )}

      {data && (
        <>
          {/* Regional Context & Scientific Scope Disclaimer */}
          <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-3 space-y-1.5 text-[11px] text-slate-300 leading-relaxed">
            <div className="flex flex-wrap items-center gap-2 text-slate-100 font-medium">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>
                {data.targetAsset.assetId} ({data.targetAsset.assetName}) · Regional Grid &amp; DSM Context
              </span>
            </div>
            <p className="text-slate-300">{data.targetAsset.regionalContextNote}</p>
            {regionalLimitations.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-500/35 text-amber-200 space-y-1">
                <div className="font-semibold">
                  Regional data-coverage limitations ({selectedTwinAsset?.country ?? 'SADC'})
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                  {regionalLimitations.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-amber-200/90">{data.scopeNotice}</p>
            <div className="pt-1 border-t border-slate-800/80 text-slate-400">
              {data.methodologyNote}
            </div>
          </div>

          {/* 6 Sector KPIs */}
          <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
            <div className="grid grid-cols-2 md:grid-cols-3 divide-y md:divide-y-0 divide-x divide-slate-800/80">
              {data.sectorKpis.map((kpi) => (
                <div key={kpi.label} className="p-3 space-y-1">
                  <div className="text-[11px] text-slate-400">{kpi.label}</div>
                  <div className={`text-sm font-mono font-semibold tabular-nums ${toneClass(kpi.tone)}`}>
                    {kpi.value}
                    {kpi.unit ? <span className="text-xs font-normal text-slate-400 ml-1">{kpi.unit}</span> : null}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate" title={kpi.provenance}>
                    {kpi.provenance}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Mining: Sentinel-1 ARD Coverage Discovery */}
          {data.sector === 'mining' && data.radarDiscovery && (
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div className="flex items-center gap-2">
                  <Radar className="w-4 h-4 text-amber-300 shrink-0" />
                  <div>
                    <h3 className="text-xs font-display font-semibold text-white">
                      Sentinel-1 ARD STAC Coverage Discovery ({data.radarDiscovery.collectionId})
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Inspected {data.radarDiscovery.itemsInspected} EDH STAC items ·{' '}
                      <span className="text-amber-300 font-medium">
                        {data.radarDiscovery.botswanaItemsFound} Botswana items found
                      </span>
                    </p>
                  </div>
                </div>
                <span className="font-mono text-[11px] text-amber-300">
                  {data.radarDiscovery.statusLabel}
                </span>
              </div>

              <p className="text-[11px] text-amber-200/90 leading-relaxed">
                {data.radarDiscovery.insarNotice}
              </p>

              {data.radarDiscovery.sampleAvailableRegions.length > 0 && (
                <div className="overflow-x-auto border border-slate-800 rounded-lg">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="bg-slate-900/90 border-b border-slate-800 text-slate-300">
                      <tr>
                        <th className="py-1.5 px-2.5 font-medium">Available EDH Item</th>
                        <th className="py-1.5 px-2.5 font-medium">Geographic Coverage</th>
                        <th className="py-1.5 px-2.5 font-medium">BBox [w, s, e, n]</th>
                        <th className="py-1.5 px-2.5 font-medium">Time Window</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                      {data.radarDiscovery.sampleAvailableRegions.slice(0, 5).map((item) => (
                        <tr key={item.itemId} className="hover:bg-slate-900/40">
                          <td className="py-1.5 px-2.5 text-slate-200 font-sans">{item.itemId}</td>
                          <td className="py-1.5 px-2.5 text-slate-300 font-sans">{item.region}</td>
                          <td className="py-1.5 px-2.5 text-slate-400">
                            [{item.bbox.map((v) => v.toFixed(1)).join(', ')}]
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-400">
                            {item.startDate?.slice(0, 10) ?? '—'} → {item.endDate?.slice(0, 10) ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Water & Hydrology Context */}
          {showSection('water') && data.sector === 'water' && data.hydroContext && (
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <span className="font-display font-semibold text-white">
                  Basin &amp; Infrastructure Exposure Context
                </span>
                <span className="font-mono text-[11px] text-cyan-300">
                  Catchment: {data.hydroContext.catchmentId ?? 'unmapped'} · AOI:{' '}
                  {data.hydroContext.aoiStatus ?? 'pending'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                <div>
                  <div className="font-sans text-[11px] text-slate-400">SQLite Composite Risk</div>
                  <div className="text-slate-100">
                    {data.hydroContext.latestCompositeRisk !== null
                      ? `${data.hydroContext.latestCompositeRisk}/100`
                      : 'n/a'}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-slate-400">Drought / Flood Index</div>
                  <div className="text-slate-100">
                    {data.hydroContext.latestDroughtIndex ?? '—'} / {data.hydroContext.latestFloodIndex ?? '—'}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-slate-400">ERA5 Runoff Ratio</div>
                  <div className="text-sky-300">
                    {data.hydroContext.runoffToRainRatioPct !== null
                      ? `${data.hydroContext.runoffToRainRatioPct}%`
                      : 'n/a'}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-slate-400">Net Moisture (P−E−RO)</div>
                  <div className="text-slate-100">
                    {data.era5.summary.netWaterBalanceMm !== null
                      ? `${data.era5.summary.netWaterBalanceMm} mm/yr`
                      : 'n/a'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* CHIRPS v2.0 Observed Precipitation Intelligence (Climate/Hydrology + Agriculture) */}
          {((data.sector === 'water' && (showSection('water') || showSection('climate'))) ||
            data.sector === 'agriculture') && (
            <ChirpsPrecipitationCard
              assetId={data.targetAsset.assetId}
              assets={assets}
              compact={data.sector === 'agriculture'}
              onSelectAsset={(nextId) => handleAssetSelection(nextId)}
              onViewOnGlobe={() =>
                onActivateGlobeLayer?.({
                  layers: ['chirps-rainfall'],
                  flyTo: 'botswana',
                })
              }
              onRunPrecipitationScenario={(preset) => void onApplyStressPreset(preset)}
            />
          )}

          {/* Renewable Energy: Multi-Site Comparison Table */}
          {data.sector === 'energy' && data.siteComparison && data.siteComparison.length > 0 && (
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-display font-semibold text-white">
                    Botswana Multi-Site Solar, Wind (10 m Preliminary) &amp; Terrain Screening
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Click any candidate site to reload regional ERA5-Land, GLO-90 DSM, and CMIP6 projections.
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-300">
                    <tr>
                      <th className="py-2 px-3 font-medium">Site</th>
                      <th className="py-2 px-2.5 font-medium">Solar (kWh/m²/d)</th>
                      <th className="py-2 px-2.5 font-medium">10m Wind (m/s)</th>
                      <th className="py-2 px-2.5 font-medium">T2m (°C)</th>
                      <th className="py-2 px-2.5 font-medium">DSM Slope / Elev</th>
                      <th className="py-2 px-2.5 font-medium">Mid-Century ΔT / ΔP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                    {data.siteComparison.map((row) => {
                      const activeRow = row.assetId === data.targetAsset.assetId;
                      return (
                        <tr
                          key={row.assetId}
                          onClick={() => handleAssetSelection(row.assetId)}
                          className={`cursor-pointer transition ${
                            activeRow ? 'bg-[#1B7F79]/20 text-white' : 'hover:bg-slate-900/50 text-slate-200'
                          }`}
                        >
                          <td className="py-2 px-3 font-sans">
                            <div className="font-medium text-white">{row.assetId}</div>
                            <div className="text-slate-400 truncate max-w-[160px]">{row.assetName}</div>
                          </td>
                          <td className="py-2 px-2.5 text-amber-300">
                            {row.meanSolarKwhM2Day ?? '—'}
                          </td>
                          <td className="py-2 px-2.5 text-sky-300">{row.meanWind10mMs ?? '—'}</td>
                          <td className="py-2 px-2.5">{row.meanTempC}</td>
                          <td className="py-2 px-2.5">
                            {row.meanSlopeDeg !== null ? `${row.meanSlopeDeg}°` : '—'} ·{' '}
                            {row.elevationM !== null ? `${row.elevationM} m` : '—'}
                          </td>
                          <td className="py-2 px-2.5">
                            {row.futureTempDeltaC !== null
                              ? `${row.futureTempDeltaC >= 0 ? '+' : ''}${row.futureTempDeltaC} °C`
                              : '—'}{' '}
                            /{' '}
                            {row.futurePrecipDeltaPct !== null
                              ? `${row.futurePrecipDeltaPct >= 0 ? '+' : ''}${row.futurePrecipDeltaPct}%`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Chart 1: CMIP6 Historical vs SSP Trajectory + Scenario & Ensemble Comparison */}
          {showSection('projections') && (
          <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div>
                <h3 className="text-xs font-display font-semibold text-white">
                  CMIP6 {data.cmip6.modelId} · Historical Baseline (1995–2014) vs {data.cmip6.ssp.toUpperCase()} Projections
                </h3>
                <p className="text-[11px] text-slate-400">
                  Native grid {data.cmip6.nativeResolution} ({data.cmip6.gridLat}°, {data.cmip6.gridLon}°) · Coarse-grid projection · Not bias-adjusted to ERA5-Land
                </p>
              </div>
              <div className="font-mono text-[11px] text-amber-300 tabular-nums">
                {data.cmip6.futurePeriods[1] && (
                  <span>
                    Mid-Century: {data.cmip6.futurePeriods[1].tempDeltaVsHistC !== null
                      ? `${data.cmip6.futurePeriods[1].tempDeltaVsHistC >= 0 ? '+' : ''}${data.cmip6.futurePeriods[1].tempDeltaVsHistC} °C`
                      : '—'}{' '}
                    ·{' '}
                    {data.cmip6.futurePeriods[1].precipDeltaVsHistPct !== null
                      ? `${data.cmip6.futurePeriods[1].precipDeltaVsHistPct >= 0 ? '+' : ''}${data.cmip6.futurePeriods[1].precipDeltaVsHistPct}% rain`
                      : '—'}
                  </span>
                )}
              </div>
            </div>

            {cmip6ChartData.length > 0 && (
              <div className="w-full h-48 select-none">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={cmip6ChartData} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis dataKey="year" stroke="#94a3b8" fontSize={10} />
                    <YAxis yAxisId="precip" orientation="left" stroke="#38bdf8" fontSize={10} domain={[0, 'auto']} />
                    <YAxis yAxisId="temp" orientation="right" stroke="#fbbf24" fontSize={10} domain={['auto', 'auto']} />
                    <Tooltip
                      contentStyle={{
                        background: '#080d19',
                        border: '1px solid rgba(56,189,248,0.35)',
                        borderRadius: '8px',
                        fontSize: '11px',
                        color: '#f1f5f9',
                      }}
                    />
                    <ReferenceLine yAxisId="temp" x={2014} stroke="#64748b" strokeDasharray="3 3" />
                    <Bar
                      yAxisId="precip"
                      dataKey="histPrMm"
                      name="CMIP6 Historical Precip (mm/yr)"
                      fill="#0284c7"
                      fillOpacity={0.45}
                      barSize={5}
                    />
                    <Bar
                      yAxisId="precip"
                      dataKey="projPrMm"
                      name={`CMIP6 ${data.cmip6.ssp.toUpperCase()} Precip (mm/yr)`}
                      fill="#38bdf8"
                      fillOpacity={0.75}
                      barSize={5}
                    />
                    <Line
                      yAxisId="temp"
                      type="monotone"
                      dataKey="histTasC"
                      stroke="#94a3b8"
                      strokeDasharray="4 3"
                      dot={false}
                      strokeWidth={1.8}
                      name="Historical Tas (°C)"
                      connectNulls={false}
                    />
                    <Line
                      yAxisId="temp"
                      type="monotone"
                      dataKey="projTasC"
                      stroke="#f59e0b"
                      dot={false}
                      strokeWidth={2}
                      name={`${data.cmip6.ssp.toUpperCase()} Tas (°C)`}
                      connectNulls={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}

            {/* Scenario Comparison Row */}
            {data.cmip6.scenarioComparison.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono tabular-nums">
                {data.cmip6.scenarioComparison.map((sc) => (
                  <button
                    key={sc.ssp}
                    type="button"
                    onClick={() => setSsp(sc.ssp)}
                    className={`text-left p-2 rounded-lg border transition cursor-pointer ${
                      sc.ssp === ssp
                        ? 'bg-[#1B7F79]/20 border-[#1B7F79] text-white'
                        : 'bg-slate-900/50 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="font-sans text-[11px] font-medium text-slate-200">
                      {sc.ssp.toUpperCase()}
                    </div>
                    <div className="text-amber-300 mt-0.5">
                      Mid: {sc.midCenturyTempDeltaC !== null ? `${sc.midCenturyTempDeltaC >= 0 ? '+' : ''}${sc.midCenturyTempDeltaC}°C` : '—'} ·{' '}
                      {sc.midCenturyPrecipDeltaPct !== null ? `${sc.midCenturyPrecipDeltaPct >= 0 ? '+' : ''}${sc.midCenturyPrecipDeltaPct}%` : '—'}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Late: {sc.lateCenturyTempDeltaC !== null ? `${sc.lateCenturyTempDeltaC >= 0 ? '+' : ''}${sc.lateCenturyTempDeltaC}°C` : '—'}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Multi-Model Ensemble Comparison */}
            {data.ensemble && data.ensemble.members.length > 0 && (
              <div className="pt-2 border-t border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-200 font-medium">
                    Multi-Model Spread ({data.ensemble.modelsEvaluated} CMIP6 models · {data.ensemble.ssp.toUpperCase()})
                  </span>
                  {data.ensemble.ensembleSummary.midCenturyTempDeltaRangeC && (
                    <span className="font-mono text-sky-300 tabular-nums">
                      Mid ΔT spread: +{data.ensemble.ensembleSummary.midCenturyTempDeltaRangeC[0]} to +
                      {data.ensemble.ensembleSummary.midCenturyTempDeltaRangeC[1]} °C
                      {data.ensemble.ensembleSummary.midCenturyPrecipDeltaRangePct &&
                        ` · ΔP: ${data.ensemble.ensembleSummary.midCenturyPrecipDeltaRangePct[0]}% to ${data.ensemble.ensembleSummary.midCenturyPrecipDeltaRangePct[1]}%`}
                    </span>
                  )}
                </div>
                <div className="overflow-x-auto border border-slate-800 rounded-lg">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-300">
                      <tr>
                        <th className="py-1.5 px-2.5 font-medium">GCM</th>
                        <th className="py-1.5 px-2.5 font-medium">Grid</th>
                        <th className="py-1.5 px-2.5 font-medium">Hist Tas / Pr</th>
                        <th className="py-1.5 px-2.5 font-medium">2041–60 ΔT / ΔP</th>
                        <th className="py-1.5 px-2.5 font-medium">2081–00 ΔT / ΔP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                      {data.ensemble.members.map((m) => (
                        <tr
                          key={m.modelId}
                          onClick={() => setModelId(m.modelId)}
                          className={`cursor-pointer ${
                            m.modelId === modelId ? 'bg-sky-950/40 text-white' : 'hover:bg-slate-900/40 text-slate-300'
                          }`}
                        >
                          <td className="py-1.5 px-2.5 font-sans font-medium text-slate-100">{m.modelId}</td>
                          <td className="py-1.5 px-2.5 text-slate-400">{m.nativeResolution}</td>
                          <td className="py-1.5 px-2.5">
                            {m.historicalMeanTasC}°C · {m.historicalAnnualPrMm} mm
                          </td>
                          <td className="py-1.5 px-2.5 text-amber-300">
                            {m.midCenturyTempDeltaC !== null ? `+${m.midCenturyTempDeltaC}°C` : '—'} ·{' '}
                            {m.midCenturyPrecipDeltaPct !== null ? `${m.midCenturyPrecipDeltaPct >= 0 ? '+' : ''}${m.midCenturyPrecipDeltaPct}%` : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-rose-300">
                            {m.lateCenturyTempDeltaC !== null ? `+${m.lateCenturyTempDeltaC}°C` : '—'} ·{' '}
                            {m.lateCenturyPrecipDeltaPct !== null ? `${m.lateCenturyPrecipDeltaPct >= 0 ? '+' : ''}${m.lateCenturyPrecipDeltaPct}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Chart 2: ERA5-Land 12-Month Multi-Variable Reanalysis */}
          {showSection('climate') && (
          <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div>
                <h3 className="text-xs font-display font-semibold text-white">
                  {data.sector === 'energy'
                    ? 'ERA5-Land 12-Month Solar Irradiance, Ambient Heat & 10 m Wind'
                    : 'ERA5-Land 12-Month Hydro-Climate (Precipitation, Soil Moisture & Runoff)'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Historical reanalysis ({data.era5.gridLat}°, {data.era5.gridLon}° · Baseline {data.era5.baselinePeriod}) · Wet Oct–Mar: {data.era5.summary.wetSeasonPrecipMm} mm · Dry Apr–Sep: {data.era5.summary.drySeasonPrecipMm} mm
                </p>
              </div>
              <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                {data.era5.latestMonth}
              </span>
            </div>

            {era5ChartData.length > 0 && (
              <div className="w-full h-44 select-none">
                <ResponsiveContainer width="100%" height="100%">
                  {data.sector === 'energy' ? (
                    <ComposedChart data={era5ChartData} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                      <XAxis dataKey="month" stroke="#94a3b8" fontSize={10} />
                      <YAxis yAxisId="solar" orientation="left" stroke="#fbbf24" fontSize={10} domain={[0, 'auto']} />
                      <YAxis yAxisId="temp" orientation="right" stroke="#38bdf8" fontSize={10} domain={['auto', 'auto']} />
                      <Tooltip
                        contentStyle={{
                          background: '#080d19',
                          border: '1px solid rgba(56,189,248,0.35)',
                          borderRadius: '8px',
                          fontSize: '11px',
                          color: '#f1f5f9',
                        }}
                      />
                      <Bar
                        yAxisId="solar"
                        dataKey="solarKwh"
                        name="GHI Solar (kWh/m²/day)"
                        fill="#f59e0b"
                        fillOpacity={0.75}
                        barSize={10}
                      />
                      <Line
                        yAxisId="temp"
                        type="monotone"
                        dataKey="tempC"
                        name="2m Temp (°C)"
                        stroke="#fb7185"
                        strokeWidth={2}
                        dot={{ r: 2 }}
                      />
                      <Line
                        yAxisId="temp"
                        type="monotone"
                        dataKey="windMs"
                        name="10m Wind (m/s)"
                        stroke="#38bdf8"
                        strokeWidth={1.8}
                        dot={false}
                      />
                    </ComposedChart>
                  ) : (
                    <ComposedChart data={era5ChartData} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                      <XAxis dataKey="month" stroke="#94a3b8" fontSize={10} />
                      <YAxis yAxisId="mm" orientation="left" stroke="#38bdf8" fontSize={10} domain={[0, 'auto']} />
                      <YAxis yAxisId="sm" orientation="right" stroke="#34d399" fontSize={10} domain={[0, 45]} />
                      <Tooltip
                        contentStyle={{
                          background: '#080d19',
                          border: '1px solid rgba(56,189,248,0.35)',
                          borderRadius: '8px',
                          fontSize: '11px',
                          color: '#f1f5f9',
                        }}
                      />
                      <Bar yAxisId="mm" dataKey="precipMm" name="Rain (mm)" fill="#38bdf8" barSize={9} />
                      <Bar yAxisId="mm" dataKey="runoffMm" name="Runoff (mm)" fill="#0284c7" barSize={5} />
                      <Line
                        yAxisId="sm"
                        type="monotone"
                        dataKey="soilMoisturePct"
                        name="Soil Moisture (%)"
                        stroke="#34d399"
                        strokeWidth={2}
                        dot={{ r: 2 }}
                      />
                      <Line
                        yAxisId="sm"
                        type="monotone"
                        dataKey="tempC"
                        name="2m Temp (°C)"
                        stroke="#fbbf24"
                        strokeWidth={1.6}
                        dot={false}
                      />
                    </ComposedChart>
                  )}
                </ResponsiveContainer>
              </div>
            )}
          </div>
          )}

          {/* Shared Copernicus DEM GLO-90 Terrain Intelligence */}
          {showSection('terrain') && (
          <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <Mountain className="w-4 h-4 text-teal-400 shrink-0" />
                <div>
                  <h3 className="text-xs font-display font-semibold text-white">
                    Shared Terrain Intelligence · {data.terrain.datasetLabel}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {data.terrain.crsValidation.sourceCrs} → {data.terrain.crsValidation.projectedZoneCode} ({data.terrain.crsValidation.cellSpacingXM} m × {data.terrain.crsValidation.cellSpacingYM} m) · Not engineering bare-earth DTM
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-teal-300 tabular-nums">
                  {data.terrain.gridSize}×{data.terrain.gridSize} DSM patch
                </span>
                {onActivateGlobeLayer && (
                  <button
                    type="button"
                    onClick={() =>
                      onActivateGlobeLayer({
                        layers: ['terrain-3d'],
                        flyTo: data.targetAsset.assetId,
                      })
                    }
                    className="px-2 py-0.5 rounded bg-slate-900 border border-teal-500/40 hover:border-teal-400 text-[11px] text-teal-200 hover:text-white cursor-pointer"
                  >
                    View 3D Terrain
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
              {/* Hillshade + D8 Flow Channels Canvas */}
              <div className="md:col-span-5 space-y-2">
                <div className="relative aspect-square w-full max-w-[220px] mx-auto rounded-lg overflow-hidden border border-slate-700 bg-slate-950">
                  <canvas
                    ref={hillshadeCanvasRef}
                    aria-label="Copernicus GLO-90 DSM Hillshade and D8 drainage map"
                    className="w-full h-full object-cover"
                    style={{ imageRendering: 'auto' }}
                  />
                  {/* Center asset crosshair */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-4 h-4 rounded-full border-2 border-amber-400 shadow" />
                  </div>
                  <div className="pointer-events-none absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between text-[10px] font-mono text-slate-100 bg-slate-950/80 px-1.5 py-0.5 rounded">
                    <span>Hillshade 315°/45°</span>
                    <span className="text-cyan-300">D8 channels</span>
                  </div>
                </div>
                <p className="text-[10px] text-slate-400 leading-relaxed text-center">
                  {data.terrain.processingEngine}
                </p>
              </div>

              {/* Terrain Metrics & Elevation Profile */}
              <div className="md:col-span-7 space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                  <div>
                    <div className="font-sans text-slate-400">DSM Elevation</div>
                    <div className="text-slate-100 font-semibold">{data.terrain.stats.centerElevationM} m</div>
                    <div className="text-[10px] text-slate-400">
                      {data.terrain.stats.minElevationM}–{data.terrain.stats.maxElevationM} m
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-slate-400">Horn Slope</div>
                    <div className="text-amber-300 font-semibold">
                      {data.terrain.stats.meanSlopeDeg}° mean ({data.terrain.stats.maxSlopeDeg}° max)
                    </div>
                    <div className="text-[10px] text-slate-400 capitalize">
                      {data.terrain.stats.dominantSlopeClass} ({data.terrain.stats.meanSlopePct}%)
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-slate-400">Aspect &amp; D8 Flow</div>
                    <div className="text-cyan-300 font-semibold flex items-center gap-1">
                      <Compass className="w-3 h-3 shrink-0" />
                      <span>
                        {data.terrain.stats.dominantAspectCardinal} · {data.terrain.stats.maxFlowAccumCells} cells
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Pour: {data.terrain.stats.pourPointDirection} ({data.terrain.stats.drainageChannelFractionPct}% ch)
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-300 font-medium">DSM Elevation Profile</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setProfileAxis('we')}
                      className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                        profileAxis === 'we'
                          ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                      }`}
                    >
                      West → East
                    </button>
                    <button
                      type="button"
                      onClick={() => setProfileAxis('sn')}
                      className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                        profileAxis === 'sn'
                          ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                      }`}
                    >
                      South → North
                    </button>
                  </div>
                </div>

                <div className="w-full h-32 select-none">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={terrainProfileData} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                      <XAxis dataKey="km" stroke="#94a3b8" fontSize={10} unit=" km" />
                      <YAxis stroke="#14b8a6" fontSize={10} domain={['auto', 'auto']} />
                      <Tooltip
                        contentStyle={{
                          background: '#080d19',
                          border: '1px solid rgba(20,184,166,0.35)',
                          borderRadius: '8px',
                          fontSize: '11px',
                          color: '#f1f5f9',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="elevationM"
                        name="DSM Elevation (m)"
                        stroke="#14b8a6"
                        fill="#14b8a6"
                        fillOpacity={0.22}
                        strokeWidth={1.8}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>

                <p className="text-[10px] text-amber-200/80 leading-relaxed">
                  {data.terrain.surfaceModelDisclaimer}
                </p>
              </div>
            </div>
          </div>
          )}

          {/* Data Quality & Licence Publication Footer */}
          <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-display font-semibold text-white">
                Data Quality &amp; Missing-Data Transparency
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                Restricted excluded: {data.licenceControl.restrictedItemsExcluded.join(', ')}
              </span>
            </div>

            <div className="divide-y divide-slate-800/70">
              {data.dataQualityIndicators.map((ind) => {
                const badge = qualityLabel(ind.status);
                return (
                  <div key={ind.label} className="py-1.5 flex flex-wrap items-baseline justify-between gap-2 text-[11px]">
                    <div className="font-medium text-slate-200">{ind.label}</div>
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className={`font-mono ${badge.cls}`}>{badge.text}</span>
                      <span className="text-slate-400">· {ind.detail}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-400 space-y-1">
              <div>
                <span className="text-slate-200 font-medium">Licence &amp; Publication:</span>{' '}
                {data.licenceControl.licenseSummary} ·{' '}
                <span className={data.licenceControl.externalPublicationAllowed ? 'text-emerald-300' : 'text-rose-300'}>
                  {data.licenceControl.externalPublicationAllowed
                    ? 'Attribution-compliant export enabled'
                    : 'External publication restricted'}
                </span>
              </div>
              <div className="truncate" title={data.licenceControl.attributionText}>
                {data.licenceControl.attributionText}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
