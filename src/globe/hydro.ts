import type { DbWeatherNodesPayload } from '../components/LayerManagerDrawer';

export function deriveWeatherNodes(
  overview: { observationsByAsset?: Record<string, Array<{
    date: string;
    isForecast: boolean;
    tempMaxC: number | null;
    tempMinC: number | null;
    precipMm: number | null;
    windMaxKmh: number | null;
    source: string;
    fetchedAt: string;
  }>> } | null | undefined,
  todayStr: string
): DbWeatherNodesPayload | null {
  const obsMap = overview?.observationsByAsset;
  if (!obsMap) return null;
  const pick = (assetId: string, label: string) => {
    const rows = obsMap[assetId];
    if (!rows || rows.length === 0) return null;
    const row =
      rows.find((o) => o.date === todayStr) ??
      [...rows].filter((o) => !o.isForecast).sort((a, b) => b.date.localeCompare(a.date))[0] ??
      rows[0];
    if (!row) return null;
    return {
      assetId,
      label,
      date: row.date,
      tempMaxC: row.tempMaxC,
      tempMinC: row.tempMinC,
      precipMm: row.precipMm,
      windMaxKmh: row.windMaxKmh,
      source: row.source,
      fetchedAt: row.fetchedAt,
    };
  };
  const gaborone = pick('URB-003', 'Gaborone');
  const maun = pick('ECO-008', 'Maun / Okavango');
  const kasane = pick('ECO-009', 'Kasane / Chobe');
  if (!gaborone || !maun || !kasane) return null;
  return {
    gaborone,
    maun,
    kasane,
    date: gaborone.date,
    source: gaborone.source,
    fetchedAt: gaborone.fetchedAt,
  };
}
