import type {
  AssetObservation,
  AssetRiskScore,
  Era5BaselinePoint,
  PolygonRiskRecord,
  RiskLevel,
  SimulationDayAssetPoint,
  SimulationParams,
  TwinAsset,
} from '../src/types/gcdtp.ts';
import {
  cacheScenarioPolygonResults,
  listEra5Baselines,
  listLatestNonForecastWaterStores,
  listPolygonRiskDates,
  listPolygonRisks,
  type AssetObservationWithSoil,
  type SimulationPolygonPoint,
} from './db.ts';
import { getGeoCatalog } from './geoCatalog.ts';

export const RISK_THRESHOLDS = { moderate: 30, high: 55, critical: 75 } as const;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function classifyRiskLevel(compositeRisk: number): RiskLevel {
  if (compositeRisk >= RISK_THRESHOLDS.critical) return 'critical';
  if (compositeRisk >= RISK_THRESHOLDS.high) return 'high';
  if (compositeRisk >= RISK_THRESHOLDS.moderate) return 'moderate';
  return 'low';
}

export interface BaselineDoyStats {
  tempMaxMeanC: number;
  tempMaxStdC: number;
  precip30dMeanMm: number;
  precip30dStdMm: number;
}

export function buildBaselineLookupByRegion(
  baselines: Era5BaselinePoint[]
): Map<string, Map<number, BaselineDoyStats>> {
  const map = new Map<string, Map<number, BaselineDoyStats>>();
  for (const b of baselines) {
    let inner = map.get(b.regionKey);
    if (!inner) {
      inner = new Map();
      map.set(b.regionKey, inner);
    }
    inner.set(b.doy, {
      tempMaxMeanC: b.tempMaxMeanC,
      tempMaxStdC: b.tempMaxStdC,
      precip30dMeanMm: b.precip30dMeanMm,
      precip30dStdMm: b.precip30dStdMm,
    });
  }
  return map;
}

export function findNearestAdm1Name(lat: number, lon: number): string {
  const adm1 = getGeoCatalog().adm1;
  if (adm1.length === 0) return 'Botswana';
  let best = adm1[0].name;
  let bestDist = Infinity;
  for (const d of adm1) {
    const dist = (d.lat - lat) ** 2 + (d.lon - lon) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = d.name;
    }
  }
  return best;
}

export function getDayOfYear(dateStr: string): number {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 1;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const start = new Date(Date.UTC(parts[0], 0, 0));
  return Math.max(1, Math.min(366, Math.floor((dt.getTime() - start.getTime()) / 86400000)));
}

export interface DailyStepInput {
  date: string;
  isForecast: boolean;
  precipMm: number;
  tempMaxC: number;
  et0Mm: number;
  riverDischargeM3s: number | null;
  soilMoisture?: number | null;
}

export type AssetRiskScoreDetailed = AssetRiskScore & {
  anomalyC?: number;
  spi?: number;
  soilMoisture?: number | null;
};

export function computeAssetRiskSeries(
  asset: TwinAsset,
  dailyInputs: DailyStepInput[],
  initialWaterStoreMm?: number,
  computedAt: string = new Date().toISOString(),
  baselineByDoy?: Map<number, BaselineDoyStats>,
  options?: { skipFirstStepWaterBalance?: boolean }
): AssetRiskScoreDetailed[] {
  const capacity = Math.max(20, asset.soilCapacityMm || 120);
  const sorted = [...dailyInputs].sort((a, b) => a.date.localeCompare(b.date));
  let waterStore =
    initialWaterStoreMm !== undefined
      ? clamp(initialWaterStoreMm, 0, capacity)
      : capacity * 0.45;

  const isOkavango =
    (asset.lat > -20.5 && asset.lon < 24.5) ||
    asset.sector.toLowerCase().includes('okavango');

  const precipWindow: number[] = [];
  const out: AssetRiskScoreDetailed[] = [];

  for (let idx = 0; idx < sorted.length; idx++) {
    const day = sorted[idx];
    const rain = Math.max(0, day.precipMm ?? 0);
    const et0 = Math.max(0.5, day.et0Mm ?? 4.5);
    const tmax = day.tempMaxC ?? 29.0;
    const sm = day.soilMoisture ?? null;
    const discharge = day.riverDischargeM3s;

    let runoffExcess = 0;
    if (!(idx === 0 && options?.skipFirstStepWaterBalance)) {
      // 1. Water balance with evaporation stress: actualEt = et0 * min(1, store / (0.5 * capacity))
      const actualEt = et0 * Math.min(1, waterStore / (0.5 * capacity));
      const rawNextStore = waterStore + rain - actualEt;
      runoffExcess = Math.max(0, rawNextStore - capacity);
      waterStore = clamp(rawNextStore, 0, capacity);
    }

    // Soil moisture blend (bucket 0.55 / observed 0.45)
    const smNormalized = sm !== null && sm !== undefined ? clamp(sm / 0.36, 0, 1) : null;
    const bucketFraction = waterStore / capacity;
    const effectiveMoisture =
      smNormalized !== null ? bucketFraction * 0.55 + smNormalized * 0.45 : bucketFraction;

    // 2. ERA5 DOY baseline lookup + 30-day rolling SPI
    const doy = getDayOfYear(day.date);
    const base = baselineByDoy?.get(doy);

    precipWindow.push(rain);
    if (precipWindow.length > 30) precipWindow.shift();
    const sumWindow = precipWindow.reduce((acc, v) => acc + v, 0);
    const scaled30dPrecip = (sumWindow / precipWindow.length) * 30;

    const pMean = base?.precip30dMeanMm ?? 32;
    const pStd = Math.max(12, base?.precip30dStdMm ?? 26);
    const spi = Number(clamp((scaled30dPrecip - pMean) / pStd, -2.8, 2.8).toFixed(2));

    const spiDeficitScore = clamp((-spi / 2.2) * 48 + 20, 0, 58);
    const moistureDeficitScore = (1 - effectiveMoisture) * 34;
    const evapBonus = clamp((et0 - 4.2) / 5.5, 0, 1) * 12;
    const baseDrought = clamp(
      Math.round(spiDeficitScore * 0.55 + moistureDeficitScore + evapBonus),
      0,
      98
    );
    const droughtIndex = clamp(Math.round(baseDrought * asset.droughtSensitivity), 0, 100);

    // 3. Anomaly-based heat (anomalyScore + absHeatScore using asset.heatThresholdC)
    const baseTmax = base?.tempMaxMeanC ?? 29.2;
    const anomalyC = Number((tmax - baseTmax).toFixed(2));
    const anomalyScore = clamp((anomalyC + 1.5) / 8.5, 0, 1) * 58;
    const heatBaseC = (asset.heatThresholdC || 35) - 7;
    const absHeatScore = clamp((tmax - heatBaseC) / 14, 0, 1) * 42;
    const baseHeat = clamp(Math.round(anomalyScore + absHeatScore), 0, 100);
    const heatIndex = clamp(Math.round(baseHeat * asset.heatSensitivity), 0, 100);

    // 4. Flood from rain + runoff + discharge with Okavango guard
    const floodThreshold = Math.max(20, asset.floodThresholdMm || 55);
    const rainFlood = clamp((rain / floodThreshold) * 56, 0, 68);
    const runoffFlood = clamp((runoffExcess / 40) * 30, 0, 32);
    const dischargeFlood = isOkavango
      ? discharge !== null && discharge > 450
        ? Math.min(25, ((discharge - 450) / 300) * 25)
        : 0
      : discharge !== null && discharge > 5
      ? Math.min(28, (discharge / 140) * 28)
      : 0;
    const baseFlood = clamp(Math.round(rainFlood + runoffFlood + dischargeFlood), 0, 100);
    const floodIndex = clamp(Math.round(baseFlood * asset.floodSensitivity), 0, 100);

    const peakIndex = Math.max(floodIndex, droughtIndex, heatIndex);
    const meanIndex = (floodIndex + droughtIndex + heatIndex) / 3;
    const compositeRisk = clamp(Math.round(peakIndex * 0.65 + meanIndex * 0.35), 0, 100);

    out.push({
      assetId: asset.id,
      date: day.date,
      isForecast: day.isForecast,
      waterStoreMm: Number(waterStore.toFixed(1)),
      floodIndex,
      droughtIndex,
      heatIndex,
      compositeRisk,
      riskLevel: classifyRiskLevel(compositeRisk),
      computedAt,
      anomalyC,
      spi,
      soilMoisture: sm !== null && sm !== undefined ? Number(sm.toFixed(3)) : null,
    });
  }

  return out;
}

export function observationsToRiskScores(
  asset: TwinAsset,
  observations: AssetObservationWithSoil[],
  computedAt: string = new Date().toISOString(),
  baselineByDoy?: Map<number, BaselineDoyStats>
): AssetRiskScoreDetailed[] {
  const inputs: DailyStepInput[] = observations.map((obs) => ({
    date: obs.date,
    isForecast: obs.isForecast,
    precipMm: obs.precipMm ?? 0,
    tempMaxC: obs.tempMaxC ?? 29,
    et0Mm: obs.et0Mm ?? 4.5,
    riverDischargeM3s: obs.riverDischargeM3s ?? null,
    soilMoisture: obs.soilMoisture ?? null,
  }));
  return computeAssetRiskSeries(asset, inputs, undefined, computedAt, baselineByDoy);
}

export interface PolygonDailyStepInput {
  date: string;
  precipMm: number | null;
  tempMaxC: number | null;
  et0Mm: number | null;
  soilMoisture: number | null;
  dischargeM3s: number | null;
}

export interface PolygonRiskComputeContext {
  polygonId: string;
  layer: 'h3-res4' | 'h3-res5' | 'catchments' | 'adm1';
  regionKey: string;
  subAreaKm2?: number;
  isOkavango?: boolean;
  baselineByDoy?: Map<number, BaselineDoyStats>;
  initialWaterStoreMm?: number;
  skipFirstStepWaterBalance?: boolean;
  source: string;
  fetchedAt: string;
}

export function computePolygonRiskSeries(
  ctx: PolygonRiskComputeContext,
  days: PolygonDailyStepInput[]
): PolygonRiskRecord[] {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const capacityMm = 120;
  // Seed initial water store from explicit initial store or first day's soil moisture (volumetric 0..0.45 m3/m3 -> mm)
  const firstSm = sorted[0]?.soilMoisture;
  let waterStoreMm =
    ctx.initialWaterStoreMm !== undefined
      ? clamp(ctx.initialWaterStoreMm, 0, capacityMm)
      : firstSm !== null && firstSm !== undefined
      ? clamp((firstSm / 0.42) * capacityMm, 12, capacityMm * 0.9)
      : capacityMm * 0.45;

  const precipWindow: number[] = [];
  const results: PolygonRiskRecord[] = [];

  for (let idx = 0; idx < sorted.length; idx++) {
    const day = sorted[idx];
    const rain = Math.max(0, day.precipMm ?? 0);
    const et0 = Math.max(0.5, day.et0Mm ?? 4.5);
    const tmax = day.tempMaxC ?? 29.0;
    const sm = day.soilMoisture;
    const discharge = day.dischargeM3s;

    let runoffExcess = 0;
    if (!(idx === 0 && ctx.skipFirstStepWaterBalance)) {
      // 1. Water balance with evaporation stress: actualEt = et0 * min(1, store / (0.5 * capacity))
      const actualEt = et0 * Math.min(1, waterStoreMm / (0.5 * capacityMm));
      const rawStore = waterStoreMm + rain - actualEt;
      runoffExcess = Math.max(0, rawStore - capacityMm);
      waterStoreMm = clamp(rawStore, 0, capacityMm);
    }

    // Blend modeled bucket with observed top-7cm soil moisture when available (prevents flat 100 saturation)
    const smNormalized = sm !== null && sm !== undefined ? clamp(sm / 0.36, 0, 1) : null;
    const bucketFraction = waterStoreMm / capacityMm;
    const effectiveMoisture =
      smNormalized !== null ? bucketFraction * 0.55 + smNormalized * 0.45 : bucketFraction;

    // 2. ERA5 DOY baseline lookup
    const doy = getDayOfYear(day.date);
    const base = ctx.baselineByDoy?.get(doy);

    // Rolling precipitation sum scaled to 30-day equivalent for SPI
    precipWindow.push(rain);
    if (precipWindow.length > 30) precipWindow.shift();
    const sumWindow = precipWindow.reduce((acc, v) => acc + v, 0);
    const scaled30dPrecip = (sumWindow / precipWindow.length) * 30;

    const pMean = base?.precip30dMeanMm ?? 32;
    const pStd = Math.max(12, base?.precip30dStdMm ?? 26);
    const spi = Number(clamp((scaled30dPrecip - pMean) / pStd, -2.8, 2.8).toFixed(2));

    // Calibrated drought index (0..100): smooth combination of SPI deficit, moisture & ET0
    const spiDeficitScore = clamp((-spi / 2.2) * 48 + 20, 0, 58);
    const moistureDeficitScore = (1 - effectiveMoisture) * 34;
    const evapBonus = clamp((et0 - 4.2) / 5.5, 0, 1) * 12;
    const drought = clamp(Math.round(spiDeficitScore * 0.55 + moistureDeficitScore + evapBonus), 0, 98);

    // 3. Temperature anomaly vs 30-year ERA5 DOY mean
    const baseTmax = base?.tempMaxMeanC ?? 29.2;
    const anomalyC = Number((tmax - baseTmax).toFixed(2));
    // Heat stress reflects both ERA5 positive anomaly and absolute thermal threshold
    const anomalyScore = clamp((anomalyC + 1.5) / 8.5, 0, 1) * 58;
    const absHeatScore = clamp((tmax - 28) / 14, 0, 1) * 42;
    const heat = clamp(Math.round(anomalyScore + absHeatScore), 0, 100);

    // 4. Catchment inflow (m3/s) + flash-flood risk (guarding Okavango normal seasonal pulse)
    const areaKm2 = Math.max(50, ctx.subAreaKm2 ?? 600);
    const runoffCoeff = clamp(0.12 + effectiveMoisture * 0.24 + (rain > 25 ? 0.1 : 0), 0.1, 0.45);
    const directInflowM3s = (rain * runoffCoeff * areaKm2 * 1000) / 86400;
    const inflowM3s = Number(
      (discharge !== null && discharge > 0 ? discharge * 0.7 + directInflowM3s * 0.6 : directInflowM3s).toFixed(2)
    );

    const rainFlood = clamp((rain / 55) * 56, 0, 68);
    const runoffFlood = clamp((runoffExcess / 40) * 30, 0, 32);
    // Guard: Okavango Delta seasonal flood-pulse normal discharge is NOT a flash-flood alert
    const dischargeFlood = ctx.isOkavango
      ? discharge !== null && discharge > 450
        ? Math.min(25, ((discharge - 450) / 300) * 25)
        : 0
      : discharge !== null && discharge > 5
      ? Math.min(28, (discharge / 140) * 28)
      : 0;
    const flood = clamp(Math.round(rainFlood + runoffFlood + dischargeFlood), 0, 100);

    const peak = Math.max(flood, drought, heat);
    const mean = (flood + drought + heat) / 3;
    const composite = clamp(Math.round(peak * 0.65 + mean * 0.35), 0, 100);

    results.push({
      polygonId: ctx.polygonId,
      layer: ctx.layer,
      date: day.date,
      flood,
      drought,
      heat,
      composite,
      precipMm: day.precipMm !== null ? Number(day.precipMm.toFixed(2)) : null,
      tempMaxC: day.tempMaxC !== null ? Number(day.tempMaxC.toFixed(1)) : null,
      et0Mm: day.et0Mm !== null ? Number(day.et0Mm.toFixed(2)) : null,
      soilMoisture: day.soilMoisture !== null ? Number(day.soilMoisture.toFixed(3)) : null,
      dischargeM3s: day.dischargeM3s !== null ? Number(day.dischargeM3s.toFixed(2)) : null,
      anomalyC,
      spi,
      inflowM3s,
      waterStoreMm: Number(waterStoreMm.toFixed(1)),
      source: ctx.source,
      fetchedAt: ctx.fetchedAt,
    });
  }

  return results;
}

export interface ScenarioSimulationOptions {
  initialStoresByAsset?: Record<string, number>;
  baselineMap?: Map<string, Map<number, BaselineDoyStats>>;
  skipDbLookup?: boolean;
}

export function runScenarioSimulation(
  assets: TwinAsset[],
  latestObservations: Record<string, AssetObservation[]>,
  params: SimulationParams,
  options?: ScenarioSimulationOptions
): {
  results: SimulationDayAssetPoint[];
  summary: {
    peakCompositeRisk: number;
    peakAssetId: string;
    peakAssetName: string;
    highRiskAssetCount: number;
  };
  polygonResults: SimulationPolygonPoint[];
} {
  const targetAssets =
    params.scope === 'asset' && params.targetAssetId
      ? assets.filter((a) => a.id === params.targetAssetId)
      : assets;

  const horizonDays = clamp(Math.round(params.horizonDays || 14), 7, 60);
  const durationDays = clamp(Math.round(params.durationDays || 3), 1, horizonDays);
  const rainEvent = clamp(params.rainMmPerDay || 0, 0, 200);
  const tempDelta = clamp(params.tempDeltaC || 0, -5, 12);

  let storedAssetStores: Record<string, number> = options?.initialStoresByAsset ?? {};
  let baselineMap = options?.baselineMap;

  if (!options?.skipDbLookup) {
    try {
      if (!options?.initialStoresByAsset) {
        storedAssetStores = listLatestNonForecastWaterStores();
      }
      if (!baselineMap) {
        baselineMap = buildBaselineLookupByRegion(listEra5Baselines());
      }
    } catch {
      // Fall back to defaults when DB is uninitialized in pure unit tests
    }
  }
  const fallbackBaseline = baselineMap?.values().next().value;

  const today = new Date();
  const points: SimulationDayAssetPoint[] = [];

  for (const asset of targetAssets) {
    const obsList = (latestObservations[asset.id] || []) as AssetObservationWithSoil[];
    const recentActuals = obsList
      .filter((o) => !o.isForecast)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14);

    const baselineTemp =
      recentActuals.length > 0
        ? recentActuals.reduce((sum, o) => sum + (o.tempMaxC ?? 29), 0) / recentActuals.length
        : 29.5;
    const baselineEt0 =
      recentActuals.length > 0
        ? recentActuals.reduce((sum, o) => sum + (o.et0Mm ?? 4.4), 0) / recentActuals.length
        : 4.4;
    const baselineDischarge =
      recentActuals.length > 0
        ? recentActuals.reduce((sum, o) => sum + (o.riverDischargeM3s ?? 0), 0) / recentActuals.length
        : 0;
    const smSamples = recentActuals
      .map((o) => o.soilMoisture)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const baselineSoilMoisture =
      smSamples.length > 0
        ? smSamples.reduce((sum, v) => sum + v, 0) / smSamples.length
        : null;

    const regionKey = findNearestAdm1Name(asset.lat, asset.lon);
    const assetBaseline = baselineMap?.get(regionKey) ?? fallbackBaseline;
    const seedStore =
      storedAssetStores[asset.id] !== undefined
        ? storedAssetStores[asset.id]
        : asset.soilCapacityMm * 0.45;

    const dailyInputs: DailyStepInput[] = [];
    for (let d = 0; d < horizonDays; d++) {
      const dt = new Date(today.getTime() + d * 86400000);
      const dateStr = dt.toISOString().slice(0, 10);
      if (d === 0) {
        dailyInputs.push({
          date: dateStr,
          isForecast: false,
          precipMm: 0,
          tempMaxC: baselineTemp,
          et0Mm: baselineEt0,
          riverDischargeM3s: baselineDischarge > 0 ? baselineDischarge : null,
          soilMoisture: baselineSoilMoisture,
        });
      } else {
        const inEvent = d <= durationDays;
        const dayTemp = baselineTemp + (inEvent ? tempDelta : tempDelta * 0.2);
        const dayEt0 = Math.max(1.2, baselineEt0 + (inEvent ? Math.max(0, tempDelta * 0.35) : 0));
        const dayRain = inEvent ? rainEvent : 0;
        const dayDischarge =
          inEvent && rainEvent > 20
            ? baselineDischarge + rainEvent * 1.4
            : baselineDischarge;

        dailyInputs.push({
          date: dateStr,
          isForecast: true,
          precipMm: dayRain,
          tempMaxC: dayTemp,
          et0Mm: dayEt0,
          riverDischargeM3s: dayDischarge > 0 ? dayDischarge : null,
          soilMoisture: baselineSoilMoisture,
        });
      }
    }

    const scores = computeAssetRiskSeries(
      asset,
      dailyInputs,
      seedStore,
      today.toISOString(),
      assetBaseline,
      { skipFirstStepWaterBalance: true }
    );
    scores.forEach((s, idx) => {
      points.push({
        assetId: asset.id,
        assetName: asset.name,
        sector: asset.sector,
        day: idx,
        date: s.date,
        waterStoreMm: s.waterStoreMm,
        floodIndex: s.floodIndex,
        droughtIndex: s.droughtIndex,
        heatIndex: s.heatIndex,
        compositeRisk: s.compositeRisk,
        riskLevel: s.riskLevel,
      });
    });
  }

  let peakCompositeRisk = 0;
  let peakAssetId = targetAssets[0]?.id ?? '';
  let peakAssetName = targetAssets[0]?.name ?? '';
  const highRiskAssets = new Set<string>();

  for (const pt of points) {
    if (pt.compositeRisk >= RISK_THRESHOLDS.high) {
      highRiskAssets.add(pt.assetId);
    }
    if (pt.compositeRisk > peakCompositeRisk) {
      peakCompositeRisk = pt.compositeRisk;
      peakAssetId = pt.assetId;
      peakAssetName = pt.assetName;
    }
  }

  // Run scenario over polygon layers h3-res4 and catchments using computePolygonRiskSeries
  const polygonResults: SimulationPolygonPoint[] = [];
  const catalog = getGeoCatalog();
  const todayStr = today.toISOString().slice(0, 10);
  const simFetchedAt = today.toISOString();

  // Compute portfolio-wide 14-day fallback averages from available asset observations
  const allRecentObs = Object.values(latestObservations)
    .flat()
    .filter((o) => !o.isForecast);
  const fallbackTemp =
    allRecentObs.length > 0
      ? allRecentObs.reduce((s, o) => s + (o.tempMaxC ?? 29.5), 0) / allRecentObs.length
      : 29.5;
  const fallbackEt0 =
    allRecentObs.length > 0
      ? allRecentObs.reduce((s, o) => s + (o.et0Mm ?? 4.5), 0) / allRecentObs.length
      : 4.5;

  const polygonLayers: Array<{
    layer: 'h3-res4' | 'catchments';
    items: typeof catalog.h3Res4;
  }> = [
    { layer: 'h3-res4', items: catalog.h3Res4 },
    { layer: 'catchments', items: catalog.catchments },
  ];

  for (const { layer, items } of polygonLayers) {
    if (items.length === 0) continue;
    const latestPolyById = new Map<string, PolygonRiskRecord>();
    if (!options?.skipDbLookup) {
      try {
        const dates = listPolygonRiskDates(layer);
        const targetDate = dates.includes(todayStr)
          ? todayStr
          : dates.filter((d) => d <= todayStr).pop() ?? dates[0];
        if (targetDate) {
          for (const rec of listPolygonRisks(layer, targetDate)) {
            latestPolyById.set(rec.polygonId, rec);
          }
        }
      } catch {
        // ignore if polygon_risk table is empty
      }
    }

    for (const poly of items) {
      const stored = latestPolyById.get(poly.polygonId);
      const baseTemp = stored?.tempMaxC ?? fallbackTemp;
      const baseEt0 = stored?.et0Mm ?? fallbackEt0;
      const baseDischarge = stored?.dischargeM3s ?? 0;
      const baseSm = stored?.soilMoisture ?? null;
      const seedPolyStore = stored?.waterStoreMm ?? undefined;

      const polyDays: PolygonDailyStepInput[] = [];
      for (let d = 0; d < horizonDays; d++) {
        const dt = new Date(today.getTime() + d * 86400000);
        const dateStr = dt.toISOString().slice(0, 10);
        if (d === 0) {
          polyDays.push({
            date: dateStr,
            precipMm: 0,
            tempMaxC: baseTemp,
            et0Mm: baseEt0,
            soilMoisture: baseSm,
            dischargeM3s: baseDischarge > 0 ? baseDischarge : null,
          });
        } else {
          const inEvent = d <= durationDays;
          const dayTemp = baseTemp + (inEvent ? tempDelta : tempDelta * 0.2);
          const dayEt0 = Math.max(1.2, baseEt0 + (inEvent ? Math.max(0, tempDelta * 0.35) : 0));
          const dayRain = inEvent ? rainEvent : 0;
          const dayDischarge =
            inEvent && rainEvent > 20 ? baseDischarge + rainEvent * 1.4 : baseDischarge;
          polyDays.push({
            date: dateStr,
            precipMm: dayRain,
            tempMaxC: dayTemp,
            et0Mm: dayEt0,
            soilMoisture: baseSm,
            dischargeM3s: dayDischarge > 0 ? dayDischarge : null,
          });
        }
      }

      const isOkavango =
        poly.adm1Name.toLowerCase().includes('north-west') ||
        poly.adm1Name.toLowerCase().includes('ngamiland') ||
        (poly.lat > -20.5 && poly.lon < 24.5);

      const series = computePolygonRiskSeries(
        {
          polygonId: poly.polygonId,
          layer,
          regionKey: poly.adm1Name,
          subAreaKm2: poly.subAreaKm2,
          isOkavango,
          baselineByDoy: baselineMap?.get(poly.adm1Name) ?? fallbackBaseline,
          initialWaterStoreMm: seedPolyStore ?? undefined,
          skipFirstStepWaterBalance: true,
          source: 'scenario-simulation',
          fetchedAt: simFetchedAt,
        },
        polyDays
      );

      series.forEach((rec, dayIdx) => {
        polygonResults.push({
          layer,
          polygonId: poly.polygonId,
          day: dayIdx,
          composite: rec.composite,
          drought: rec.drought,
          flood: rec.flood,
          heat: rec.heat,
        });
      });
    }
  }

  if (!options?.skipDbLookup) {
    try {
      cacheScenarioPolygonResults(params, polygonResults);
    } catch {
      // ignore if DB cache helper unavailable
    }
  }

  return {
    results: points,
    summary: {
      peakCompositeRisk,
      peakAssetId,
      peakAssetName,
      highRiskAssetCount: highRiskAssets.size,
    },
    polygonResults,
  };
}
