import { useCallback, useEffect, useState } from 'react';
import type {
  AlertLogRecord,
  AlertStatus,
  OverviewPayload,
  TwinAsset,
  UnifiedAlert,
} from '../types/gcdtp';

export interface UseTwinOverviewResult {
  overview: OverviewPayload | null;
  alertLogs: AlertLogRecord[];
  loading: boolean;
  syncing: boolean;
  error: string | null;
  refreshOverview: () => Promise<void>;
  triggerSyncNow: () => Promise<void>;
  updateAlertStatus: (
    id: string,
    status: AlertStatus,
    actor?: string,
    note?: string
  ) => Promise<void>;
  updateAssetSensitivity: (
    assetId: string,
    patch: Partial<TwinAsset>
  ) => Promise<TwinAsset | null>;
}

export function useTwinOverview(): UseTwinOverviewResult {
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [alertLogs, setAlertLogs] = useState<AlertLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshOverview = useCallback(async () => {
    try {
      const [ovRes, logsRes] = await Promise.all([
        fetch('/api/overview'),
        fetch('/api/alerts/logs').catch(() => null),
      ]);
      if (!ovRes.ok) {
        throw new Error(`Overview HTTP ${ovRes.status}`);
      }
      const data = (await ovRes.json()) as OverviewPayload;
      setOverview(data);
      if (logsRes && logsRes.ok) {
        const logsPayload = (await logsRes.json()) as { logs?: AlertLogRecord[] };
        if (Array.isArray(logsPayload.logs)) {
          setAlertLogs(logsPayload.logs);
        }
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load twin overview');
    } finally {
      setLoading(false);
    }
  }, []);

  const isWarmingUp =
    !overview ||
    overview.syncMode !== 'live' ||
    (overview.connectors ?? []).some(
      (c) =>
        [
          'open-meteo-forecast',
          'open-meteo-flood',
          'open-meteo-era5',
          'open-meteo-ensemble',
          'polygon-risk',
          'pc-sentinel2',
          'dea-wofs',
          'nasa-firms',
        ].includes(c.id) && c.status !== 'live'
    );

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  useEffect(() => {
    const intervalMs = isWarmingUp ? 4000 : 60 * 1000;
    const timer = window.setInterval(() => {
      void refreshOverview();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [refreshOverview, isWarmingUp]);

  const triggerSyncNow = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        overview?: OverviewPayload;
        error?: string | null;
      };
      if (data.overview) {
        setOverview(data.overview);
      } else {
        await refreshOverview();
      }
      if (!res.ok && data.error) {
        setError(data.error);
      } else {
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live ingest sync failed');
    } finally {
      setSyncing(false);
    }
  }, [refreshOverview]);

  const updateAlertStatus = useCallback(
    async (id: string, status: AlertStatus, actor?: string, note?: string) => {
      try {
        const res = await fetch('/api/alerts', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id,
            status,
            actor: actor?.trim() || 'Operator',
            note: note?.trim() || '',
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { alert?: UnifiedAlert; logs?: AlertLogRecord[] };
        if (data.alert) {
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  alerts: prev.alerts.map((a) =>
                    a.id === id ? data.alert! : a
                  ),
                }
              : prev
          );
        }
        if (Array.isArray(data.logs)) {
          setAlertLogs(data.logs);
        }
      } catch {
        // Keep UI consistent on transient failure
      }
    },
    []
  );

  const updateAssetSensitivity = useCallback(
    async (assetId: string, patch: Partial<TwinAsset>): Promise<TwinAsset | null> => {
      try {
        const res = await fetch(`/api/assets/${encodeURIComponent(assetId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { asset?: TwinAsset };
        if (data.asset) {
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  assets: prev.assets.map((a) =>
                    a.id === assetId ? data.asset! : a
                  ),
                }
              : prev
          );
          return data.asset;
        }
        return null;
      } catch {
        return null;
      }
    },
    []
  );

  return {
    overview,
    alertLogs,
    loading,
    syncing,
    error,
    refreshOverview,
    triggerSyncNow,
    updateAlertStatus,
    updateAssetSensitivity,
  };
}
