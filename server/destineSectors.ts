import type {
  SectorAnalysisPayload,
  SectorId,
  SectorSiteComparisonRow,
  TwinAsset,
} from '../src/types/gcdtp.ts';
import { getDbAdapter } from './db.ts';
import { extractCmip6Ensemble, extractCmip6Projection } from './destineCmip6.ts';
import { extractDestineEra5MultiVar } from './destineEdh.ts';
import { getSentinel1BotswanaDiscovery } from './destineRegistry.ts';
import { analyzeCopernicusTerrain } from './destineTerrain.ts';

const DEFAULT_ASSET_BY_SECTOR: Record<SectorId, string> = {
  mining: 'MIN-006',
  agriculture: 'AGR-001',
  energy: 'ENG-002',
  water: 'WAT-002',
};

const SECTOR_TITLES: Record<SectorId, string> = {
  mining: 'Mining & Extractive Resilience Intelligence',
  agriculture: 'Agriculture & Drought Resilience Intelligence',
  energy: 'Renewable Energy & Thermal Exposure Intelligence',
  water: 'Water & Basin Hydrology Intelligence',
};

function selectTargetAsset(assets: TwinAsset[], sector: SectorId, requestedAssetId?: string): TwinAsset {
  if (requestedAssetId) {
    const found = assets.find((a) => a.id === requestedAssetId);
    if (found) return found;
  }
  const preferredId = DEFAULT_ASSET_BY_SECTOR[sector];
  return assets.find((a) => a.id === preferredId) ?? assets[0];
}

export async function runSectorIntelligence(params: {
  sector: SectorId;
  assetId?: string;
  modelId?: string;
  ssp?: string;
  includeEnsemble?: boolean;
}): Promise<SectorAnalysisPayload> {
  const db = getDbAdapter();
  await db.init();
  const overview = await db.getOverviewPayload();
  const assets = overview.assets;
  const links = overview.assetLinks ?? [];

  if (assets.length === 0) {
    throw new Error('No Botswana twin assets found in database.');
  }

  const asset = selectTargetAsset(assets, params.sector, params.assetId);
  const assetLink = links.find((l) => l.assetId === asset.id) ?? null;
  const assetScore = overview.latestScores?.[asset.id] ?? null;
  const ssp = (params.ssp || 'ssp245').toLowerCase();
  const modelId = params.modelId || 'EC-Earth3-CC';
  const includeEnsemble = params.includeEnsemble !== false;

  const [era5, terrain, cmip6, ensemble, radarDiscovery] = await Promise.all([
    extractDestineEra5MultiVar({
      targetId: asset.id,
      targetName: asset.name,
      lat: asset.lat,
      lon: asset.lon,
    }),
    analyzeCopernicusTerrain({
      targetId: asset.id,
      targetName: asset.name,
      lat: asset.lat,
      lon: asset.lon,
    }),
    extractCmip6Projection({
      modelId,
      ssp,
      targetId: asset.id,
      targetName: asset.name,
      lat: asset.lat,
      lon: asset.lon,
    }),
    includeEnsemble
      ? extractCmip6Ensemble({
          ssp,
          targetId: asset.id,
          targetName: asset.name,
          lat: asset.lat,
          lon: asset.lon,
        }).catch(() => null)
      : Promise.resolve(null),
    params.sector === 'mining' ? getSentinel1BotswanaDiscovery() : Promise.resolve(undefined),
  ]);

  const midFuture = cmip6.futurePeriods[1] ?? cmip6.futurePeriods[0];

  // For Renewable Energy, build multi-site screening comparison across verified solar, thermal, and regional wind hubs
  let siteComparison: SectorSiteComparisonRow[] | undefined;
  if (params.sector === 'energy') {
    const compareIds = ['ENG-002', 'ENG-003', 'ENG-001', 'REG-ZAF-001'];
    if (!compareIds.includes(asset.id)) compareIds[compareIds.length - 1] = asset.id;
    const compareAssets = compareIds
      .map((id) => assets.find((a) => a.id === id))
      .filter((a): a is TwinAsset => Boolean(a));

    siteComparison = await Promise.all(
      compareAssets.map(async (ca) => {
        if (ca.id === asset.id) {
          return {
            assetId: ca.id,
            assetName: ca.name,
            sector: ca.sector,
            lat: ca.lat,
            lon: ca.lon,
            meanTempC: era5.summary.meanTempC,
            annualPrecipMm: era5.summary.annualPrecipMm,
            meanSolarKwhM2Day: era5.summary.meanSolarKwhM2Day,
            meanWind10mMs: era5.summary.meanWindSpeed10mMs,
            meanSlopeDeg: terrain.stats.meanSlopeDeg,
            elevationM: terrain.stats.centerElevationM,
            futureTempDeltaC: midFuture?.tempDeltaVsHistC ?? null,
            futurePrecipDeltaPct: midFuture?.precipDeltaVsHistPct ?? null,
          };
        }
        const [cEra5, cTerr, cCmip] = await Promise.all([
          extractDestineEra5MultiVar({ targetId: ca.id, targetName: ca.name, lat: ca.lat, lon: ca.lon }),
          analyzeCopernicusTerrain({ targetId: ca.id, targetName: ca.name, lat: ca.lat, lon: ca.lon }),
          extractCmip6Projection({ modelId, ssp, targetId: ca.id, targetName: ca.name, lat: ca.lat, lon: ca.lon }),
        ]);
        const cMid = cCmip.futurePeriods[1] ?? cCmip.futurePeriods[0];
        return {
          assetId: ca.id,
          assetName: ca.name,
          sector: ca.sector,
          lat: ca.lat,
          lon: ca.lon,
          meanTempC: cEra5.summary.meanTempC,
          annualPrecipMm: cEra5.summary.annualPrecipMm,
          meanSolarKwhM2Day: cEra5.summary.meanSolarKwhM2Day,
          meanWind10mMs: cEra5.summary.meanWindSpeed10mMs,
          meanSlopeDeg: cTerr.stats.meanSlopeDeg,
          elevationM: cTerr.stats.centerElevationM,
          futureTempDeltaC: cMid?.tempDeltaVsHistC ?? null,
          futurePrecipDeltaPct: cMid?.precipDeltaVsHistPct ?? null,
        };
      })
    );
  }

  const runoffRatio =
    era5.summary.annualRunoffMm !== null && era5.summary.annualPrecipMm > 0
      ? Number(((era5.summary.annualRunoffMm / era5.summary.annualPrecipMm) * 100).toFixed(1))
      : null;

  const hydroContext = {
    catchmentId: assetLink?.catchmentId ?? null,
    aoiId: assetLink?.aoiId ?? null,
    aoiStatus: assetLink?.aoiStatus ?? null,
    latestCompositeRisk: assetScore?.compositeRisk ?? null,
    latestDroughtIndex: assetScore?.droughtIndex ?? null,
    latestFloodIndex: assetScore?.floodIndex ?? null,
    runoffToRainRatioPct: runoffRatio,
  };

  let sectorKpis: SectorAnalysisPayload['sectorKpis'] = [];
  let dataQualityIndicators: SectorAnalysisPayload['dataQualityIndicators'] = [];
  let scopeNotice = '';
  let methodologyNote = '';

  if (params.sector === 'mining') {
    scopeNotice =
      'Mining site terrain, regional reanalysis climate exposure, catchment drainage, and Sentinel-1 coverage audit. Does NOT claim InSAR deformation from GRD backscatter or compensate for unavailable Botswana SAR acquisitions.';
    methodologyNote =
      'Copernicus DEM GLO-90 DSM (~90 m, EGM2008) provides pit/spoil relief, Horn slope, aspect, and D8 drainage convergence. ERA5-Land monthly (0.1°) supplies 12-mo rainfall/runoff/heat exposure; CMIP6 provides mid/late-century SSP deltas.';
    sectorKpis = [
      {
        label: 'Site DSM Elevation',
        value: `${terrain.stats.centerElevationM}`,
        unit: `m (relief ${terrain.stats.reliefM} m)`,
        provenance: 'Copernicus GLO-90 DSM',
      },
      {
        label: 'Mean / Max Slope',
        value: `${terrain.stats.meanSlopeDeg}° / ${terrain.stats.maxSlopeDeg}°`,
        unit: terrain.stats.dominantSlopeClass,
        provenance: `CRS ${terrain.crsValidation.projectedZoneCode}`,
      },
      {
        label: 'D8 Drainage Convergence',
        value: `${terrain.stats.maxFlowAccumCells} cells`,
        unit: `Exit ${terrain.stats.pourPointDirection}`,
        provenance: `${terrain.stats.drainageChannelFractionPct}% channel density`,
      },
      {
        label: 'Thermal & Rain Exposure',
        value: `${era5.summary.meanTempC} °C`,
        unit: `${era5.summary.annualPrecipMm} mm/yr`,
        provenance: 'ERA5-Land 0.1°',
      },
      {
        label: `CMIP6 Mid-Century (${cmip6.ssp.toUpperCase()})`,
        value:
          midFuture?.tempDeltaVsHistC !== null
            ? `${midFuture.tempDeltaVsHistC >= 0 ? '+' : ''}${midFuture.tempDeltaVsHistC} °C`
            : 'n/a',
        unit:
          midFuture?.precipDeltaVsHistPct !== null
            ? `Rain ${midFuture.precipDeltaVsHistPct >= 0 ? '+' : ''}${midFuture.precipDeltaVsHistPct}%`
            : undefined,
        provenance: `${cmip6.modelId} vs 1995–2014`,
        tone: (midFuture?.tempDeltaVsHistC ?? 0) >= 2 ? 'warn' : 'neutral',
      },
      {
        label: 'Sentinel-1 Botswana SAR',
        value: radarDiscovery?.botswanaCoverage ? 'Available' : 'Unavailable (0 scenes)',
        unit: `${radarDiscovery?.itemsInspected ?? 0} SAR items audited`,
        provenance: 'STAC sentinel-1-ard',
        tone: 'warn',
      },
    ];
    dataQualityIndicators = [
      {
        label: 'Copernicus DEM GLO-90 DSM',
        status: 'available',
        detail: `${terrain.gridSize}×${terrain.gridSize} patch verified (${terrain.crsValidation.projectedZoneCode}).`,
      },
      {
        label: 'ERA5-Land Regional Climate Exposure',
        status: 'available',
        detail: `Nearest 0.1° cell (${era5.gridLat}°, ${era5.gridLon}°) through ${era5.latestMonth}.`,
      },
      {
        label: 'CMIP6 Multi-Model Projections',
        status: ensemble && ensemble.modelsEvaluated > 1 ? 'available' : 'partial',
        detail: `${ensemble?.modelsEvaluated ?? 1} GCM(s) evaluated on ${cmip6.ssp.toUpperCase()}.`,
      },
      {
        label: 'Sentinel-1 ARD Historical Radar / InSAR',
        status: 'unavailable',
        detail:
          radarDiscovery?.statusLabel ||
          'Zero Botswana coverage in sentinel-1-ard; InSAR deformation unavailable.',
      },
    ];
  } else if (params.sector === 'agriculture') {
    scopeNotice =
      'Regional agro-climate reanalysis and coarse-grid GCM screening. Does NOT provide field-level irrigation prescriptions or agronomic soil-fertility testing.';
    methodologyNote =
      'ERA5-Land 0.1° volumetric topsoil moisture (swvl1, 0–7 cm), precipitation, evaporation, and runoff anomalies computed against multi-year monthly climatology; paired with Copernicus DEM DSM arable slope class and CMIP6 SSP stress.';
    sectorKpis = [
      {
        label: '12-Mo Rain Anomaly',
        value:
          era5.summary.precipAnomalyPct !== null
            ? `${era5.summary.precipAnomalyPct >= 0 ? '+' : ''}${era5.summary.precipAnomalyPct}%`
            : 'n/a',
        unit: `${era5.summary.annualPrecipMm} mm/yr`,
        provenance: `Wet ${era5.summary.wetSeasonPrecipMm} / Dry ${era5.summary.drySeasonPrecipMm} mm`,
        tone: (era5.summary.precipAnomalyPct ?? 0) < -15 ? 'warn' : 'good',
      },
      {
        label: 'Topsoil Moisture (0–7 cm)',
        value:
          era5.summary.meanSoilMoistureM3m3 !== null
            ? `${era5.summary.meanSoilMoistureM3m3}`
            : 'n/a',
        unit:
          era5.summary.soilMoistureAnomalyPct !== null
            ? `m³/m³ (${era5.summary.soilMoistureAnomalyPct >= 0 ? '+' : ''}${era5.summary.soilMoistureAnomalyPct}%)`
            : 'm³/m³',
        provenance: 'ERA5-Land swvl1 (reanalysis)',
        tone: (era5.summary.soilMoistureAnomalyPct ?? 0) < -10 ? 'warn' : 'neutral',
      },
      {
        label: 'Dry Months (< 15 mm)',
        value: `${era5.summary.dryMonthsLatest12} / 12`,
        unit: 'months',
        provenance: 'Latest 12-mo ERA5-Land',
        tone: era5.summary.dryMonthsLatest12 >= 7 ? 'warn' : 'neutral',
      },
      {
        label: 'Regional Moisture Balance',
        value:
          era5.summary.netWaterBalanceMm !== null
            ? `${era5.summary.netWaterBalanceMm >= 0 ? '+' : ''}${era5.summary.netWaterBalanceMm}`
            : 'n/a',
        unit: 'mm (P − E − RO)',
        provenance: 'ERA5-Land surface flux',
      },
      {
        label: 'Terrain Slope Suitability',
        value: `${terrain.stats.meanSlopeDeg}°`,
        unit: `${terrain.stats.dominantSlopeClass} · ${terrain.stats.dominantAspectCardinal}`,
        provenance: 'Copernicus GLO-90 DSM',
      },
      {
        label: `Future Exposure (${cmip6.ssp.toUpperCase()})`,
        value:
          midFuture?.tempDeltaVsHistC !== null
            ? `${midFuture.tempDeltaVsHistC >= 0 ? '+' : ''}${midFuture.tempDeltaVsHistC} °C`
            : 'n/a',
        unit:
          midFuture?.precipDeltaVsHistPct !== null
            ? `Rain ${midFuture.precipDeltaVsHistPct >= 0 ? '+' : ''}${midFuture.precipDeltaVsHistPct}%`
            : undefined,
        provenance: `${cmip6.modelId} mid-century`,
        tone: (midFuture?.precipDeltaVsHistPct ?? 0) < -10 ? 'alert' : 'warn',
      },
    ];
    dataQualityIndicators = [
      {
        label: 'ERA5-Land Precipitation & Soil Moisture (swvl1)',
        status: era5.availableVariables.includes('swvl1') ? 'available' : 'partial',
        detail: `0.1° (~11 km) regional grid cell (${era5.gridLat}°, ${era5.gridLon}°), baseline ${era5.baselinePeriod}.`,
      },
      {
        label: 'Copernicus DEM Terrain Screening',
        status: 'available',
        detail: `Mean slope ${terrain.stats.meanSlopeDeg}° (${terrain.stats.dominantSlopeClass}).`,
      },
      {
        label: 'Field-Scale Irrigation Telemetry',
        status: 'unavailable',
        detail: 'No farm-parcel ET meters or crop-type masks integrated; regional agro-climate screening only.',
      },
    ];
  } else if (params.sector === 'energy') {
    scopeNotice =
      'Solar irradiance (ERA5-Land ssrd / CMIP6 rsds), thermal derating risk, terrain shading slope, and preliminary 10m wind screening. Does NOT produce bankable energy-yield estimates or hub-height wind assessments.';
    methodologyNote =
      'Monthly surface shortwave downward radiation (ssrd -> kWh/m²/day) & 2m temperature extracted from ERA5-Land reanalysis; future rsds & tas deltas computed from CMIP6; Copernicus DEM DSM screens slope/aspect across 4 Botswana corridors.';
    sectorKpis = [
      {
        label: 'Solar Irradiance (ERA5 ssrd)',
        value:
          era5.summary.meanSolarKwhM2Day !== null
            ? `${era5.summary.meanSolarKwhM2Day}`
            : 'n/a',
        unit: `kWh/m²/day (${era5.summary.annualSolarKwhM2 ?? 'n/a'} yr)`,
        provenance: 'ERA5-Land 0.1°',
        tone: (era5.summary.meanSolarKwhM2Day ?? 0) >= 5.5 ? 'good' : 'neutral',
      },
      {
        label: 'Ambient Thermal Load',
        value: `${era5.summary.meanTempC} °C`,
        unit:
          era5.summary.tempAnomalyC !== null
            ? `${era5.summary.tempAnomalyC >= 0 ? '+' : ''}${era5.summary.tempAnomalyC} °C anomaly`
            : undefined,
        provenance: 'PV/Thermal cooling exposure',
      },
      {
        label: '10m Wind (Preliminary)',
        value:
          era5.summary.meanWindSpeed10mMs !== null
            ? `${era5.summary.meanWindSpeed10mMs}`
            : 'n/a',
        unit: 'm/s @ 10 m (screening only)',
        provenance: 'ERA5 u10/v10 — not hub-height',
        tone: 'warn',
      },
      {
        label: 'Site Terrain & Aspect',
        value: `${terrain.stats.meanSlopeDeg}°`,
        unit: `${terrain.stats.dominantAspectCardinal} facing · ${terrain.stats.centerElevationM} m`,
        provenance: 'Copernicus GLO-90 DSM',
      },
      {
        label: `CMIP6 Warming (${cmip6.ssp.toUpperCase()})`,
        value:
          midFuture?.tempDeltaVsHistC !== null
            ? `${midFuture.tempDeltaVsHistC >= 0 ? '+' : ''}${midFuture.tempDeltaVsHistC} °C`
            : 'n/a',
        unit:
          midFuture?.rsdsDeltaVsHistPct !== null
            ? `Solar ${midFuture.rsdsDeltaVsHistPct >= 0 ? '+' : ''}${midFuture.rsdsDeltaVsHistPct}%`
            : undefined,
        provenance: `${cmip6.modelId} mid-century`,
        tone: (midFuture?.tempDeltaVsHistC ?? 0) >= 2 ? 'warn' : 'neutral',
      },
      {
        label: 'Multi-Site Comparison',
        value: `${siteComparison?.length ?? 0} sites`,
        unit: 'Botswana energy/mine hubs',
        provenance: 'ERA5 + GLO-90 + CMIP6',
      },
    ];
    dataQualityIndicators = [
      {
        label: 'ERA5-Land Surface Solar Radiation (ssrd)',
        status: era5.availableVariables.includes('ssrd') ? 'available' : 'unavailable',
        detail: 'Converted from monthly mean J/m²/day to kWh/m²/day.',
      },
      {
        label: '10 m Reanalysis Wind Screening',
        status: 'partial',
        detail:
          'Preliminary 10 m monthly mean only. Bankable hub-height (80–120 m) assessment requires hourly ERA5/tall-mast shear data.',
      },
      {
        label: 'P50 / P90 Bankable Energy Yield',
        status: 'unavailable',
        detail: 'Not modeled here; requires site pyranometer & turbine/inverter engineering curves.',
      },
    ];
  } else {
    scopeNotice =
      'Catchment runoff/drought screening, terrain D8 flow-path delineation, and climate exposure. Does NOT claim validated flood depths or operational hydraulic forecasts.';
    methodologyNote =
      'Combines HydroBASINS L7 topology links & SQLite water-balance risk scores with ERA5-Land rainfall/runoff/soil moisture, Copernicus DEM D8 flow accumulation, and CMIP6 hydro-climate projections.';
    sectorKpis = [
      {
        label: 'Basin Annual Rainfall',
        value: `${era5.summary.annualPrecipMm} mm`,
        unit:
          era5.summary.precipAnomalyPct !== null
            ? `${era5.summary.precipAnomalyPct >= 0 ? '+' : ''}${era5.summary.precipAnomalyPct}% vs base`
            : undefined,
        provenance: 'ERA5-Land 0.1°',
      },
      {
        label: 'Annual Surface/Total Runoff',
        value:
          era5.summary.annualRunoffMm !== null ? `${era5.summary.annualRunoffMm} mm` : 'n/a',
        unit: runoffRatio !== null ? `${runoffRatio}% runoff/rain` : undefined,
        provenance: 'ERA5-Land ro (reanalysis)',
      },
      {
        label: 'D8 Peak Flow Accumulation',
        value: `${terrain.stats.maxFlowAccumCells} cells`,
        unit: `Pour ${terrain.stats.pourPointDirection} · ${terrain.stats.drainageChannelFractionPct}% ch`,
        provenance: 'Copernicus GLO-90 D8',
      },
      {
        label: 'SQLite Drought / Flood Risk',
        value:
          assetScore !== null
            ? `${assetScore.droughtIndex} D / ${assetScore.floodIndex} F`
            : 'n/a',
        unit: assetScore ? `Comp ${assetScore.compositeRisk}/100` : undefined,
        provenance: assetLink?.catchmentId || 'HydroBASINS L7 link',
      },
      {
        label: 'Topsoil Moisture (swvl1)',
        value:
          era5.summary.meanSoilMoistureM3m3 !== null
            ? `${era5.summary.meanSoilMoistureM3m3}`
            : 'n/a',
        unit: 'm³/m³ mean',
        provenance: 'ERA5-Land 0–7 cm',
      },
      {
        label: `CMIP6 Rain Shift (${cmip6.ssp.toUpperCase()})`,
        value:
          midFuture?.precipDeltaVsHistPct !== null
            ? `${midFuture.precipDeltaVsHistPct >= 0 ? '+' : ''}${midFuture.precipDeltaVsHistPct}%`
            : 'n/a',
        unit:
          midFuture?.tempDeltaVsHistC !== null
            ? `T ${midFuture.tempDeltaVsHistC >= 0 ? '+' : ''}${midFuture.tempDeltaVsHistC}°C`
            : undefined,
        provenance: `${cmip6.modelId} mid-century`,
        tone: (midFuture?.precipDeltaVsHistPct ?? 0) < -10 ? 'alert' : 'neutral',
      },
    ];
    dataQualityIndicators = [
      {
        label: 'ERA5-Land Rainfall, Runoff & Soil Moisture',
        status: 'available',
        detail: `Nearest 0.1° cell through ${era5.latestMonth} against ${era5.baselinePeriod}.`,
      },
      {
        label: 'Copernicus DEM D8 Drainage & Relief',
        status: 'available',
        detail: `${terrain.stats.reliefM} m relief over ${terrain.gridSize}×${terrain.gridSize} grid (~90 m).`,
      },
      {
        label: 'Validated Inundation Depth / Gauge Rating Curves',
        status: 'unavailable',
        detail:
          'D8 accumulation & GLO-90 DSM show topographic drainage context only — not calibrated 2D hydrodynamic flood depths.',
      },
    ];
  }

  const tempDeltaForSim = Number(
    Math.max(-2, Math.min(8, midFuture?.tempDeltaVsHistC ?? 2.0)).toFixed(1)
  );
  const rainDeltaPct = midFuture?.precipDeltaVsHistPct ?? 0;
  const isStormStress = params.sector === 'water' || rainDeltaPct > 10;

  return {
    sector: params.sector,
    sectorTitle: SECTOR_TITLES[params.sector],
    targetAsset: {
      assetId: asset.id,
      assetName: asset.name,
      sector: asset.sector,
      lat: asset.lat,
      lon: asset.lon,
      regionalContextNote:
        asset.regionScope === 'sadc'
          ? `Regional SADC asset (${asset.country ?? 'Outside Botswana'}): point-level global reanalysis (0.1°), Copernicus GLO-90 DSM (~90 m), and ${cmip6.modelId} CMIP6 (${cmip6.nativeResolution}) remain available. Botswana-only national grid overlays and ADM0-masked CHIRPS layers do not cover this site.`
          : `Regional environmental context surrounding ${asset.name} (${asset.lat.toFixed(3)}°, ${asset.lon.toFixed(3)}°): ERA5-Land 0.1° (~11 km), Copernicus GLO-90 (~90 m DSM), and ${cmip6.modelId} CMIP6 (${cmip6.nativeResolution}). Not an independent in-situ asset sensor.`,
    },
    scopeNotice,
    methodologyNote,
    era5,
    terrain,
    cmip6,
    ensemble,
    radarDiscovery,
    siteComparison,
    hydroContext,
    sectorKpis,
    dataQualityIndicators,
    recommendedStressPreset: {
      name: `${SECTOR_TITLES[params.sector].split(' ')[0]} ${cmip6.ssp.toUpperCase()} Stress (${asset.id})`,
      rainMmPerDay: isStormStress ? 48 : 0,
      tempDeltaC: tempDeltaForSim,
      durationDays: isStormStress ? 3 : 21,
      horizonDays: isStormStress ? 14 : 28,
    },
    licenceControl: {
      datasetsUsed: [
        'era5-land-monthly-v0',
        'copernicus-dem/GLO-90-v1',
        cmip6.provenance.historicalDataset,
        cmip6.provenance.scenarioDataset,
      ],
      licenseSummary: 'CC-BY-4.0 (ERA5 / CMIP6) + Copernicus DEM Licence (Open with attribution)',
      externalPublicationAllowed: true,
      restrictedItemsExcluded: ['climate-dt-2 (HTTP 403 Upgraded Access)', 'sentinel-1-ard (Italy only — no Botswana coverage)'],
      attributionText:
        'Contains modified Copernicus Climate Change Service, Copernicus DEM (ESA/Airbus), and WCRP CMIP6 data accessed via Destination Earth Earth Data Hub.',
    },
    fetchedAt: new Date().toISOString(),
  };
}
