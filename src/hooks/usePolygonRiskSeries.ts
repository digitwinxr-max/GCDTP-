import { useCallback, useEffect, useMemo, useState } from 'react';
import { cellToParent } from 'h3-js';
import type {
  PolygonLayerId,
  PolygonRiskRecord,
  SimulationRunRecord,
} from '../types/gcdtp';

interface RiskSeriesApiResponse {
  layer: PolygonLayerId;
  dates: string[];
  totalRows: number;
  era5RegionsCached: number;
  source: string | null;
  fetchedAt: string | null;
  byDate: Record<string, PolygonRiskRecord[]>;
}

export interface PolygonSeriesState {
  h3Res4: RiskSeriesApiResponse | null;
  catchments: RiskSeriesApiResponse | null;
  adm1: RiskSeriesApiResponse | null;
  loading: boolean;
  error: string | null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function projectSimulationOntoRecords(
  baseRecords: PolygonRiskRecord[],
  simRun: SimulationRunRecord,
  dayIndex: number
): PolygonRiskRecord[] {
  const horizon = Math.max(1, simRun.params.horizonDays || 14);
  const clampedDay = clamp(dayIndex, 0, horizon - 1);
  const duration = clamp(simRun.params.durationDays || 3, 1, horizon);
  const rainPerDay = simRun.params.rainMmPerDay ?? 0;
  const tempDelta = simRun.params.tempDeltaC ?? 0;

  const eventDaysElapsed = Math.min(clampedDay + 1, duration);
  const decayDays = Math.max(0, clampedDay + 1 - duration);

  return baseRecords.map((rec) => {
    const startStore = rec.waterStoreMm ?? 42;
    const baseTmax = rec.tempMaxC ?? 30;
    const baseAnomaly = rec.anomalyC ?? 0;
    const baseEt0 = rec.et0Mm ?? 5.0;

    // Daily water-balance trajectory over 0..clampedDay
    let store = startStore;
    let runoff = 0;
    for (let d = 0; d <= clampedDay; d++) {
      const inEvent = d < duration;
      const rain = inEvent ? rainPerDay : 0;
      const dTemp = inEvent ? tempDelta : tempDelta * 0.2;
      const et0 = Math.max(1.2, baseEt0 + Math.max(0, dTemp * 0.35));
      const raw = store + rain - et0;
      runoff = Math.max(0, raw - 120);
      store = clamp(raw, 0, 120);
    }

    const inCurrentEvent = clampedDay < duration;
    const activeTempDelta = inCurrentEvent ? tempDelta : tempDelta * 0.25;
    const nextTmax = Number((baseTmax + activeTempDelta).toFixed(1));
    const nextAnomaly = Number((baseAnomaly + activeTempDelta).toFixed(2));

    // Drought progression (calibrated, reflects dry streak + ET0 without instant flat 100)
    const storeFraction = store / 120;
    const dryBonus = rainPerDay < 1 ? Math.min(22, eventDaysElapsed * 0.85) : -12;
    const nextDrought = clamp(
      Math.round(rec.drought * 0.45 + (1 - storeFraction) * 48 + dryBonus + Math.max(0, activeTempDelta) * 1.4),
      0,
      98
    );

    // Flood & inflow progression
    const activeRain = inCurrentEvent ? rainPerDay : Math.max(0, rainPerDay * Math.exp(-decayDays * 0.45));
    const rainFlood = clamp((activeRain / 55) * 56, 0, 68);
    const runoffFlood = clamp((runoff / 40) * 32, 0, 32);
    const nextFlood = clamp(Math.round(Math.max(rec.flood * 0.35, rainFlood + runoffFlood)), 0, 100);
    const nextInflow = Number(
      Math.max(rec.inflowM3s ?? 0, (activeRain * 0.28 * 450 * 1000) / 86400).toFixed(2)
    );

    // Heat progression
    const anomScore = clamp((nextAnomaly + 1.5) / 8.5, 0, 1) * 58;
    const absHeat = clamp((nextTmax - 28) / 14, 0, 1) * 42;
    const nextHeat = clamp(Math.round(anomScore + absHeat), 0, 100);

    const peak = Math.max(nextFlood, nextDrought, nextHeat);
    const mean = (nextFlood + nextDrought + nextHeat) / 3;
    const nextComposite = clamp(Math.round(peak * 0.65 + mean * 0.35), 0, 100);

    return {
      ...rec,
      flood: nextFlood,
      drought: nextDrought,
      heat: nextHeat,
      composite: nextComposite,
      tempMaxC: nextTmax,
      anomalyC: nextAnomaly,
      inflowM3s: nextInflow,
      waterStoreMm: Number(store.toFixed(1)),
      source: `SCENARIO: ${simRun.name} (Day ${clampedDay + 1})`,
    };
  });
}

export function usePolygonRiskSeries(enabled: boolean) {
  const [state, setState] = useState<PolygonSeriesState>({
    h3Res4: null,
    catchments: null,
    adm1: null,
    loading: false,
    error: null,
  });

  const refresh = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const [rH3, rCat, rAdm1] = await Promise.all([
        fetch('/api/polygons/risk-series?layer=h3-res4').then((r) => r.json() as Promise<RiskSeriesApiResponse>),
        fetch('/api/polygons/risk-series?layer=catchments').then((r) => r.json() as Promise<RiskSeriesApiResponse>),
        fetch('/api/polygons/risk-series?layer=adm1').then((r) => r.json() as Promise<RiskSeriesApiResponse>),
      ]);
      setState({
        h3Res4: rH3,
        catchments: rCat,
        adm1: rAdm1,
        loading: false,
        error: null,
      });
    } catch (err) {
      setState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Failed loading polygon risk series',
      }));
    }
  }, []);

  useEffect(() => {
    if (enabled && !state.h3Res4 && !state.loading) {
      void refresh();
    }
  }, [enabled, state.h3Res4, state.loading, refresh]);

  const availableDates = useMemo(() => {
    return state.h3Res4?.dates ?? state.catchments?.dates ?? state.adm1?.dates ?? [];
  }, [state.h3Res4, state.catchments, state.adm1]);

  const getRecordsForLayerDate = useCallback(
    (
      layer: PolygonLayerId,
      date: string,
      res5PolygonIds?: string[],
      simRun?: SimulationRunRecord | null,
      simDayIndex = 0
    ): Map<string, PolygonRiskRecord> => {
      const map = new Map<string, PolygonRiskRecord>();
      const series =
        layer === 'catchments'
          ? state.catchments
          : layer === 'adm1'
          ? state.adm1
          : state.h3Res4;

      if (!series || series.dates.length === 0) return map;

      const resolvedDate = series.byDate[date]
        ? date
        : series.dates[series.dates.length - 1];
      let records = series.byDate[resolvedDate] || [];

      if (simRun) {
        // Project simulation forward from today's baseline (or selected baseline date)
        const today = new Date().toISOString().slice(0, 10);
        const baselineDate = series.byDate[today]
          ? today
          : series.dates[series.dates.length - 1];
        const baseline = series.byDate[baselineDate] || records;
        records = projectSimulationOntoRecords(baseline, simRun, simDayIndex);
      }

      if (layer !== 'h3-res5') {
        for (const r of records) {
          map.set(r.polygonId, r);
        }
        return map;
      }

      const parentById = new Map(records.map((r) => [r.polygonId, r]));
      if (res5PolygonIds && res5PolygonIds.length > 0) {
        for (const res5Id of res5PolygonIds) {
          try {
            const p4 = cellToParent(res5Id, 4);
            const parentRec = parentById.get(p4);
            if (parentRec) {
              map.set(res5Id, {
                ...parentRec,
                polygonId: res5Id,
                layer: 'h3-res5',
                source: `${parentRec.source} (H3 res-5 view)`,
              });
            }
          } catch {
            // ignore non-H3 id
          }
        }
      }
      return map;
    },
    [state.h3Res4, state.catchments, state.adm1]
  );

  return {
    ...state,
    availableDates,
    refresh,
    getRecordsForLayerDate,
  };
}
