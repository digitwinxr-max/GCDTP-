import { useCallback, useEffect, useState } from 'react';
import type {
  AlertStatus,
  OverviewPayload,
  TwinAsset,
  UnifiedAlert,
} from '../types/gcdtp';

export interface UseTwinOverviewResult {
  overview: OverviewPayload | null;
  loading: boolean;
  syncing: boolean;
  error: string | null;
  refreshOverview: () => Promise<void>;
  triggerSyncNow: () => Promise<void>;
  updateAlertStatus: (id: string, status: AlertStatus) => Promise<void>;
  updateAssetSensitivity: (
    assetId: string,
    patch: Partial<TwinAsset>
  ) => Promise<TwinAsset | null>;
}

export function useTwinOverview(): UseTwinOverviewResult {
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/overview');
      if (!res.ok) {
        throw new Error(`Overview HTTP ${res.status}`);
      }
      const data = (await res.json()) as OverviewPayload;
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load twin overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshOverview();
    const timer = window.setInterval(() => {
      void refreshOverview();
    }, 60 * 1000);
    return () => window.clearInterval(timer);
  }, [refreshOverview]);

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
    async (id: string, status: AlertStatus) => {
      try {
        const res = await fetch('/api/alerts', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, status }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { alert?: UnifiedAlert };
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
    loading,
    syncing,
    error,
    refreshOverview,
    triggerSyncNow,
    updateAlertStatus,
    updateAssetSensitivity,
  };
}
