import type { TourStep } from '../types/gcdtp';

export const DIGITWIN_LOGO_URL = '/assets/digitwin_xr_logo.png';

export const GUIDED_TOUR_STEPS: TourStep[] = [
  {
    title: 'GCDTP — GeoClimate Digital Twin Platform',
    text: 'Follow the unified 5-stage workflow across Data Integration, Command Centre visualisation, Sector Intelligence analysis, Simulation Lab scenario testing, and Decision Intelligence briefings.',
    targetId: 'gcdtp-top-nav',
    position: 'bottom',
  },
  {
    title: 'Unified Layer Manager & Legend',
    text: 'Open Layers inside Command Centre to toggle ERA5-Land climate grids, Sentinel-2 L2A & NDVI imagery, DE Africa WOfS water extent, CHIRPS v2.0 precipitation, weather nodes, and NASA FIRMS fires.',
    targetId: 'layers-drawer-btn',
    position: 'right',
  },
  {
    title: 'Telemetry & Unified Alerts',
    text: 'Inspect individual assets in Context Telemetry or open the header notification bell to review, focus, acknowledge, or resolve active climate alerts.',
    targetId: 'telemetry-drawer-btn',
    position: 'bottom',
  },
  {
    title: 'Decision Intelligence Advisor',
    text: 'Open Decision Advisor to generate executive briefings grounded strictly on persisted observations, precipitation baselines, and active simulation scenarios.',
    targetId: 'advisor-drawer-btn',
    position: 'right',
  },
];
