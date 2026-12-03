import { useState } from 'react';
import { GaboroneNotwaneHydroStatus } from '../types/gcdtp';

export function useGaboroneNotwaneHydro(onActivateView?: () => void) {
  const [showHydroPanel, setShowHydroPanel] = useState(false);
  const [showHistoricalWaterExtent, setShowHistoricalWaterExtent] = useState(true);
  const [showNotwaneRiverAndCatchment, setShowNotwaneRiverAndCatchment] = useState(true);
  const [showWofsObservedWater, setShowWofsObservedWater] = useState(false);
  const [wofsTileWarning, setWofsTileWarning] = useState<string | null>(null);
  const [hydroStatus, setHydroStatus] = useState<GaboroneNotwaneHydroStatus | null>(null);
  const [hydroLoading, setHydroLoading] = useState(false);
  const [hydroError, setHydroError] = useState<string | null>(null);

  const fetchHydroStatus = async () => {
    setHydroLoading(true);
    setHydroError(null);
    setWofsTileWarning(null);
    try {
      const res = await fetch('/api/hydro/gaborone-notwane', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`Hydrology gateway returned HTTP ${res.status}.`);
      }
      const data = (await res.json()) as GaboroneNotwaneHydroStatus;
      setHydroStatus(data);
    } catch (err) {
      setHydroError(
        err instanceof Error ? err.message : 'Unable to fetch Gaborone–Notwane hydrology status.'
      );
    } finally {
      setHydroLoading(false);
    }
  };

  const toggleHydroPanel = () => {
    const next = !showHydroPanel;
    setShowHydroPanel(next);
    if (next) {
      if (!hydroStatus && !hydroLoading) {
        fetchHydroStatus();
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
    showWofsObservedWater,
    setShowWofsObservedWater,
    wofsTileWarning,
    setWofsTileWarning,
    hydroStatus,
    hydroLoading,
    hydroError,
    fetchHydroStatus,
    toggleHydroPanel,
  };
}
