import { useRef, useState } from 'react';
import {
  GaboroneNotwaneHydroStatus,
  OsmContextResponse,
  OsmContextStatus,
  WofsAoiId,
} from '../types/gcdtp';

export function useGaboroneNotwaneHydro(onActivateView?: () => void) {
  const [showHydroPanel, setShowHydroPanel] = useState(false);
  const [showHistoricalWaterExtent, setShowHistoricalWaterExtent] = useState(false);
  const [showNotwaneRiverAndCatchment, setShowNotwaneRiverAndCatchment] = useState(false);
  const [wofsAoiId, setWofsAoiId] = useState<WofsAoiId>('dea-wb-ked7m5wwuf');
  const [showWofsObservedWater, setShowWofsObservedWater] = useState(false);
  const [showChirpsRainfall, setShowChirpsRainfall] = useState(false);
  const [wofsTileWarning, setWofsTileWarning] = useState<string | null>(null);
  const [hydroStatus, setHydroStatus] = useState<GaboroneNotwaneHydroStatus | null>(null);
  const [hydroLoading, setHydroLoading] = useState(false);
  const [hydroError, setHydroError] = useState<string | null>(null);

  const [showOsmContext, setShowOsmContext] = useState(false);
  const [osmStatus, setOsmStatus] = useState<OsmContextStatus>('idle');
  const [osmData, setOsmData] = useState<OsmContextResponse | null>(null);
  const [osmMessage, setOsmMessage] = useState<string | null>(null);

  const hydroAbortRef = useRef<AbortController | null>(null);
  const osmAbortRef = useRef<AbortController | null>(null);
  const lastOsmTriggerRef = useRef<number>(0);

  const fetchHydroStatus = async (targetWofsAoiId: WofsAoiId = wofsAoiId) => {
    hydroAbortRef.current?.abort();
    const controller = new AbortController();
    hydroAbortRef.current = controller;

    setHydroLoading(true);
    setHydroError(null);
    setWofsTileWarning(null);
    try {
      const res = await fetch('/api/hydro/gaborone-notwane', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ wofsAoiId: targetWofsAoiId }),
      });
      if (!res.ok) {
        throw new Error(`Hydrology gateway returned HTTP ${res.status}.`);
      }
      const data = (await res.json()) as GaboroneNotwaneHydroStatus;
      setHydroStatus(data);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setHydroError(
        err instanceof Error ? err.message : 'Unable to fetch Gaborone–Notwane hydrology status.'
      );
    } finally {
      if (hydroAbortRef.current === controller) {
        setHydroLoading(false);
      }
    }
  };

  const selectWofsAoi = (nextAoiId: WofsAoiId) => {
    setWofsAoiId(nextAoiId);
    fetchHydroStatus(nextAoiId);
  };

  const fetchOsmContext = async (bbox: [number, number, number, number]) => {
    const now = Date.now();
    if (now - lastOsmTriggerRef.current < 500 && osmStatus === 'loading') {
      return;
    }
    lastOsmTriggerRef.current = now;

    osmAbortRef.current?.abort();
    const controller = new AbortController();
    osmAbortRef.current = controller;

    setShowOsmContext(true);
    setOsmStatus('loading');
    setOsmMessage('Querying bounded local OpenStreetMap context...');

    try {
      const res = await fetch('/api/osm/context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ bbox }),
      });
      const data = (await res.json().catch(() => null)) as OsmContextResponse | null;

      if (!data) {
        throw new Error(`OSM context endpoint returned HTTP ${res.status}.`);
      }

      if (res.status === 429 || data.status === 'throttled') {
        setOsmStatus('throttled');
        setOsmData(data);
        setOsmMessage(data.message);
        return;
      }
      if (res.status === 504 || res.status === 502 || data.status === 'timeout') {
        setOsmStatus('timeout');
        setOsmData(data);
        setOsmMessage(data.message);
        return;
      }
      if (!res.ok || data.status === 'error') {
        setOsmStatus('error');
        setOsmData(data);
        setOsmMessage(data.message || `OSM query failed (HTTP ${res.status}).`);
        return;
      }

      setOsmData(data);
      setOsmStatus(data.status === 'empty' ? 'empty' : 'ok');
      setOsmMessage(data.message);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setOsmStatus('error');
      setOsmData(null);
      setOsmMessage(
        err instanceof Error ? err.message : 'Network error querying OpenStreetMap context.'
      );
    }
  };

  const clearOsmContext = () => {
    osmAbortRef.current?.abort();
    setShowOsmContext(false);
    setOsmStatus('idle');
    setOsmData(null);
    setOsmMessage(null);
  };

  const toggleHydroPanel = () => {
    const next = !showHydroPanel;
    setShowHydroPanel(next);
    if (next) {
      if (!hydroStatus && !hydroLoading) {
        fetchHydroStatus(wofsAoiId);
      }
      onActivateView?.();
    }
  };

  return {
    showHydroPanel,
    setShowHydroPanel,
    showHistoricalWaterExtent,
    setShowHistoricalWaterExtent,
    showNotwaneRiverAndCatchment,
    setShowNotwaneRiverAndCatchment,
    wofsAoiId,
    selectWofsAoi,
    showWofsObservedWater,
    setShowWofsObservedWater,
    showChirpsRainfall,
    setShowChirpsRainfall,
    wofsTileWarning,
    setWofsTileWarning,
    hydroStatus,
    hydroLoading,
    hydroError,
    fetchHydroStatus,
    toggleHydroPanel,
    showOsmContext,
    osmStatus,
    osmData,
    osmMessage,
    fetchOsmContext,
    clearOsmContext,
  };
}
