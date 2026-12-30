import type { TourStep } from '../types/gcdtp';

export const DIGITWIN_LOGO_URL = '/assets/digitwin_xr_logo.png';

export const GUIDED_TOUR_STEPS: TourStep[] = [
  {
    title: 'DigiTwin XR — GCDTP Workspace',
    text: 'Navigate across five primary workspaces: Command Centre for the 3D globe, Sector Intelligence for domain analytics, Simulation Lab for stress testing, Data Integration for platform capabilities, and Platform Audit for verification checks.',
    targetId: 'gcdtp-top-nav',
    position: 'bottom',
  },
  {
    title: 'Unified Layer Manager & Legend',
    text: 'Open Layers inside Command Centre to toggle climate reanalysis heatmaps, optical satellite imagery, observed water extent, rainfall grids, weather nodes, and infrastructure context. The counter and legend always reflect the exact same rendered layers.',
    targetId: 'layers-drawer-btn',
    position: 'right',
  },
  {
    title: 'Telemetry & Unified Alerts',
    text: 'Inspect individual assets in Telemetry or open the header notification bell to review, focus, acknowledge, or resolve active alerts.',
    targetId: 'telemetry-drawer-btn',
    position: 'bottom',
  },
  {
    title: '7-Stage Flow & AI Advisor',
    text: 'Open AI Advisor to step through 01 Situation through 07 Monitor. The advisor automatically inherits your active stage, asset, and layers.',
    targetId: 'advisor-drawer-btn',
    position: 'right',
  },
];
