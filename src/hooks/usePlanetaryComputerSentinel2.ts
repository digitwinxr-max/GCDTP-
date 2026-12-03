import { useState } from 'react';
import { AOI_REGISTRY, getFirstVerifiedAoi } from '../data/aoiRegistry';
import {
  AoiBoundaryRecord,
  Sentinel2Mode,
  Sentinel2SceneMetadata,
  StacSearchStatus,
} from '../types/gcdtp';

export function usePlanetaryComputerSentinel2(
  onActivateAoi?: (aoi: AoiBoundaryRecord | null) => void
) {
  const [showRealS2, setShowRealS2] = useState(false);
  const [selectedAoiId, setSelectedAoiId] = useState<string>(() => getFirstVerifiedAoi()?.id || '');
  const [s2Mode, setS2Mode] = useState<Sentinel2Mode>('visual');
  const [s2Status, setS2Status] = useState<StacSearchStatus>('idle');
  const [s2StatusMessage, setS2StatusMessage] = useState<string | null>(null);
  const [s2Scene, setS2Scene] = useState<Sentinel2SceneMetadata | null>(null);
  const [s2TileWarning, setS2TileWarning] = useState<string | null>(null);

  const verifiedAois = AOI_REGISTRY.filter(
    (a) => a.verificationStatus === 'verified' && a.geometry !== null
  );
  const selectedAoi =
    verifiedAois.find((a) => a.id === selectedAoiId) ?? getFirstVerifiedAoi() ?? null;
  const unconfiguredAois = AOI_REGISTRY.filter((a) => a.verificationStatus === 'unconfigured');

  const fetchSentinel2Scene = async (aoiIdToQuery = selectedAoi?.id) => {
    if (!aoiIdToQuery) {
      setS2Status('no-scene');
      setS2Scene(null);
      setS2StatusMessage('No verified AOI boundary is configured.');
      return;
    }

    setS2Status('loading');
    setS2StatusMessage(null);
    setS2TileWarning(null);

    try {
      const res = await fetch('/api/pc/sentinel2-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aoiId: aoiIdToQuery,
          maxCloudCover: 25,
          lookbackDays: 60,
        }),
      });

      const data = await res.json().catch(() => null);

      if (res.status === 429 || data?.status === 'throttled') {
        setS2Status('throttled');
        setS2Scene(null);
        setS2StatusMessage(
          data?.message || 'Planetary Computer STAC API rate limited (HTTP 429). Please retry.'
        );
        return;
      }

      if (!res.ok || data?.status === 'network-error') {
        setS2Status('network-error');
        setS2Scene(null);
        setS2StatusMessage(
          data?.message || `Planetary Computer STAC request failed (HTTP ${res.status}).`
        );
        return;
      }

      if (data?.status === 'no-scene' || !data?.scene) {
        setS2Status('no-scene');
        setS2Scene(null);
        setS2StatusMessage(
          data?.message || 'No matching Sentinel-2 L2A scene found within lookback window.'
        );
        return;
      }

      setS2Scene(data.scene);
      setS2Status(data.status === 'stale' ? 'stale' : 'ok');
      setS2StatusMessage(data.message || null);
    } catch (err) {
      setS2Status('network-error');
      setS2Scene(null);
      setS2StatusMessage(
        err instanceof Error
          ? `STAC request error: ${err.message}`
          : 'Network error contacting Planetary Computer STAC gateway.'
      );
    }
  };

  const selectAoi = (aoiId: string) => {
    const nextAoi = verifiedAois.find((a) => a.id === aoiId) ?? null;
    if (!nextAoi) return;
    setSelectedAoiId(nextAoi.id);
    setS2TileWarning(null);
    onActivateAoi?.(nextAoi);
    if (showRealS2) {
      fetchSentinel2Scene(nextAoi.id);
    } else {
      setS2Status('idle');
      setS2Scene(null);
    }
  };

  const toggleRealS2 = () => {
    const next = !showRealS2;
    setShowRealS2(next);
    if (next) {
      if (s2Status === 'idle' || !s2Scene) {
        fetchSentinel2Scene(selectedAoi?.id);
      }
      onActivateAoi?.(selectedAoi);
    }
  };

  return {
    showRealS2,
    setShowRealS2,
    verifiedAois,
    selectedAoi,
    selectAoi,
    unconfiguredAois,
    s2Mode,
    setS2Mode,
    s2Status,
    s2StatusMessage,
    s2Scene,
    s2TileWarning,
    setS2TileWarning,
    fetchSentinel2Scene,
    toggleRealS2,
  };
}
