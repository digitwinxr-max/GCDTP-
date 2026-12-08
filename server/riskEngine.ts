import type {
  AssetObservation,
  AssetRiskScore,
  RiskLevel,
  SimulationDayAssetPoint,
  SimulationParams,
  TwinAsset,
} from '../src/types/gcdtp';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function classifyRiskLevel(compositeRisk: number): RiskLevel {
  if (compositeRisk >= 75) return 'critical';
  if (compositeRisk >= 55) return 'high';
  if (compositeRisk >= 30) return 'moderate';
  return 'low';
}

export interface DailyStepInput {
  date: string;
  isForecast: boolean;
  precipMm: number;
  tempMaxC: number;
  et0Mm: number;
  riverDischargeM3s: number | null;
}

export function computeAssetRiskSeries(
  asset: TwinAsset,
  dailyInputs: DailyStepInput[],
  initialWaterStoreMm?: number,
  computedAt: string = new Date().toISOString()
): AssetRiskScore[] {
  const capacity = Math.max(20, asset.soilCapacityMm || 120);
  let waterStore =
    initialWaterStoreMm !== undefined
      ? clamp(initialWaterStoreMm, 0, capacity)
      : capacity * 0.45;

  const sorted = [...dailyInputs].sort((a, b) => a.date.localeCompare(b.date));
  const out: AssetRiskScore[] = [];

  for (const day of sorted) {
    const rain = Math.max(0, day.precipMm ?? 0);
    const et0 = Math.max(0, day.et0Mm ?? 4.2);
    const tempMax = day.tempMaxC ?? 28;

    const rawNextStore = waterStore + rain - et0;
    const runoffExcess = Math.max(0, rawNextStore - capacity);
    waterStore = clamp(rawNextStore, 0, capacity);

    const floodThreshold = Math.max(20, asset.floodThresholdMm || 50);
    const rainComponent = (rain / floodThreshold) * 58;
    const runoffComponent = (runoffExcess / 45) * 32;
    const dischargeComponent =
      day.riverDischargeM3s !== null && day.riverDischargeM3s > 0
        ? Math.min(30, (day.riverDischargeM3s / 150) * 28)
        : 0;

    const floodIndex = clamp(
      Math.round((rainComponent + runoffComponent + dischargeComponent) * asset.floodSensitivity),
      0,
      100
    );

    const storeDeficit = 1 - waterStore / capacity;
    const evapPressure = clamp((et0 - 3) / 6, 0, 1);
    const droughtIndex = clamp(
      Math.round((storeDeficit * 78 + evapPressure * 22) * asset.droughtSensitivity),
      0,
      100
    );

    const heatBaseline = (asset.heatThresholdC || 35) - 8;
    const heatExcess = Math.max(0, tempMax - heatBaseline);
    const heatIndex = clamp(
      Math.round((heatExcess / 14) * 76 * asset.heatSensitivity),
      0,
      100
    );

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
    });
  }

  return out;
}

export function observationsToRiskScores(
  asset: TwinAsset,
  observations: AssetObservation[],
  computedAt: string = new Date().toISOString()
): AssetRiskScore[] {
  const inputs: DailyStepInput[] = observations.map((obs) => ({
    date: obs.date,
    isForecast: obs.isForecast,
    precipMm: obs.precipMm ?? 0,
    tempMaxC: obs.tempMaxC ?? 28,
    et0Mm: obs.et0Mm ?? 4.2,
    riverDischargeM3s: obs.riverDischargeM3s ?? null,
  }));
  return computeAssetRiskSeries(asset, inputs, undefined, computedAt);
}

export function runScenarioSimulation(
  assets: TwinAsset[],
  latestObservations: Record<string, AssetObservation[]>,
  params: SimulationParams
): {
  results: SimulationDayAssetPoint[];
  summary: {
    peakCompositeRisk: number;
    peakAssetId: string;
    peakAssetName: string;
    highRiskAssetCount: number;
  };
} {
  const targetAssets =
    params.scope === 'asset' && params.targetAssetId
      ? assets.filter((a) => a.id === params.targetAssetId)
      : assets;

  const horizonDays = clamp(Math.round(params.horizonDays || 14), 7, 60);
  const durationDays = clamp(Math.round(params.durationDays || 3), 1, horizonDays);
  const rainEvent = clamp(params.rainMmPerDay || 0, 0, 200);
  const tempDelta = clamp(params.tempDeltaC || 0, -5, 12);

  const today = new Date();
  const points: SimulationDayAssetPoint[] = [];

  for (const asset of targetAssets) {
    const obsList = latestObservations[asset.id] || [];
    const recentActuals = obsList.filter((o) => !o.isForecast);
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

    const dailyInputs: DailyStepInput[] = [];
    for (let d = 0; d < horizonDays; d++) {
      const dt = new Date(today.getTime() + d * 86400000);
      const dateStr = dt.toISOString().slice(0, 10);
      const inEvent = d < durationDays;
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
      });
    }

    const scores = computeAssetRiskSeries(asset, dailyInputs, asset.soilCapacityMm * 0.45);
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
    if (pt.compositeRisk >= 55) {
      highRiskAssets.add(pt.assetId);
    }
    if (pt.compositeRisk > peakCompositeRisk) {
      peakCompositeRisk = pt.compositeRisk;
      peakAssetId = pt.assetId;
      peakAssetName = pt.assetName;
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
  };
}

export function getDayOfYear(dateStr: string): number {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 1;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const start = new Date(Date.UTC(parts[0], 0, 0));
  return Math.max(1, Math.min(366, Math.floor((dt.getTime() - start.getTime()) / 86400000)));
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
  baselineByDoy?: Map<
    number,
    {
      tempMaxMeanC: number;
      tempMaxStdC: number;
      precip30dMeanMm: number;
      precip30dStdMm: number;
    }
  >;
  source: string;
  fetchedAt: string;
}

export function computePolygonRiskSeries(
  ctx: PolygonRiskComputeContext,
  days: PolygonDailyStepInput[]
): import('../src/types/gcdtp').PolygonRiskRecord[] {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const capacityMm = 120;
  // Seed initial water store from first day's soil moisture if available (volumetric 0..0.45 m3/m3 -> mm)
  const firstSm = sorted[0]?.soilMoisture;
  let waterStoreMm =
    firstSm !== null && firstSm !== undefined
      ? clamp((firstSm / 0.42) * capacityMm, 12, capacityMm * 0.9)
      : capacityMm * 0.45;

  const precipWindow: number[] = [];
  const results: import('../src/types/gcdtp').PolygonRiskRecord[] = [];

  for (const day of sorted) {
    const rain = Math.max(0, day.precipMm ?? 0);
    const et0 = Math.max(0.5, day.et0Mm ?? 4.5);
    const tmax = day.tempMaxC ?? 29.0;
    const sm = day.soilMoisture;
    const discharge = day.dischargeM3s;

    // 1. Water balance + cross-check with Open-Meteo soil_moisture_0_to_7cm (m³/m³)
    const rawStore = waterStoreMm + rain - et0;
    const runoffExcess = Math.max(0, rawStore - capacityMm);
    waterStoreMm = clamp(rawStore, 0, capacityMm);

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

    // Calibrated drought index (0..100): smooth sigmoid/linear combination of SPI deficit, moisture & ET0
    // Avoids flat-100 saturation across dry Botswana winter/shoulder days
    const spiDeficitScore = clamp((-spi / 2.2) * 48 + 20, 0, 58);
    const moistureDeficitScore = (1 - effectiveMoisture) * 34;
    const evapBonus = clamp((et0 - 4.2) / 5.5, 0, 1) * 12;
    const drought = clamp(Math.round(spiDeficitScore * 0.55 + moistureDeficitScore + evapBonus), 0, 98);

    // 3. Temperature anomaly vs 30-year ERA5 DOY mean
    const baseTmax = base?.tempMaxMeanC ?? 29.2;
    const anomalyC = Number((tmax - baseTmax).toFixed(2));
    // Heat stress reflects both ERA5 positive anomaly and absolute thermal threshold (>33C)
    const anomalyScore = clamp((anomalyC + 1.5) / 8.5, 0, 1) * 58;
    const absHeatScore = clamp((tmax - 28) / 14, 0, 1) * 42;
    const heat = clamp(Math.round(anomalyScore + absHeatScore), 0, 100);

    // 4. Catchment inflow (m3/s) + flash-flood risk (guarding Okavango normal seasonal pulse)
    const areaKm2 = Math.max(50, ctx.subAreaKm2 ?? 600);
    // Rational runoff inflow approximation (mm/d over km² -> m³/s with runoff coeff 0.14..0.38)
    const runoffCoeff = clamp(0.12 + effectiveMoisture * 0.24 + (rain > 25 ? 0.1 : 0), 0.1, 0.45);
    const directInflowM3s = (rain * runoffCoeff * areaKm2 * 1000) / 86400;
    const inflowM3s = Number(
      ((discharge !== null && discharge > 0 ? discharge * 0.7 + directInflowM3s * 0.6 : directInflowM3s)).toFixed(2)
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

