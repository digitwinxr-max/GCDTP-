export type PolygonColorMetric =
  | 'drought'
  | 'flood'
  | 'heat'
  | 'inflow'
  | 'composite'
  | 'precipAnomaly'
  | 'tempC';

export const DEFAULT_CLIMATE_OVERLAY_OPACITY = 0.35;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

function interpolateStops(t: number, stops: Array<{ pos: number; rgb: Rgb }>): Rgb {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (clamped >= a.pos && clamped <= b.pos) {
      const localT = (clamped - a.pos) / Math.max(1e-6, b.pos - a.pos);
      return {
        r: Math.round(a.rgb.r + (b.rgb.r - a.rgb.r) * localT),
        g: Math.round(a.rgb.g + (b.rgb.g - a.rgb.g) * localT),
        b: Math.round(a.rgb.b + (b.rgb.b - a.rgb.b) * localT),
      };
    }
  }
  return stops[stops.length - 1].rgb;
}

// Inferno-like calibrated hazard ramp (0..100, aligned around 30 / 55 / 75 thresholds)
const INFERNO_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#1b1044') },
  { pos: 0.3, rgb: hexToRgb('#51127c') },
  { pos: 0.55, rgb: hexToRgb('#b73779') },
  { pos: 0.75, rgb: hexToRgb('#fc8961') },
  { pos: 1.0, rgb: hexToRgb('#fde68a') },
];

// Viridis-inspired hydrological flood/inflow ramp
const HYDRO_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#0c4a6e') },
  { pos: 0.3, rgb: hexToRgb('#1d4ed8') },
  { pos: 0.55, rgb: hexToRgb('#0284c7') },
  { pos: 0.75, rgb: hexToRgb('#22d3ee') },
  { pos: 1.0, rgb: hexToRgb('#bae6fd') },
];

// Diverging blue -> transparent-neutral -> amber/red ramp for temperature anomaly (-4 C to +4 C).
// Calibrated so moderate departures (-1..+1 C) show crisp cool/warm tints instead of washing out
// satellite imagery in pale opaque white-grey.
const DIVERGING_HEAT_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#1d4ed8') }, // -4 C or cooler
  { pos: 0.25, rgb: hexToRgb('#38bdf8') }, // -2 C
  { pos: 0.45, rgb: hexToRgb('#7dd3fc') }, // -0.4 C cool tint
  { pos: 0.5, rgb: hexToRgb('#67e8f9') }, // 0 C neutral (alpha strongly attenuated)
  { pos: 0.55, rgb: hexToRgb('#fdba74') }, // +0.4 C warm tint
  { pos: 0.75, rgb: hexToRgb('#f97316') }, // +2 C
  { pos: 1.0, rgb: hexToRgb('#dc2626') }, // +4 C or warmer
];

// Diverging dry amber -> transparent-neutral -> wet teal/blue ramp for rainfall anomaly (-60% .. +80%)
const PRECIP_ANOMALY_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#b45309') }, // -60% severe deficit
  { pos: 0.25, rgb: hexToRgb('#f59e0b') }, // -25% dry
  { pos: 0.43, rgb: hexToRgb('#38bdf8') }, // 0% normal (alpha strongly attenuated)
  { pos: 0.72, rgb: hexToRgb('#14b8a6') }, // +40% wet
  { pos: 1.0, rgb: hexToRgb('#0284c7') }, // +80% very wet
];

// Absolute 2m air temperature ramp for reanalysis climatology (12 C .. 32 C)
const ABS_TEMP_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#0284c7') }, // 12 C cool
  { pos: 0.35, rgb: hexToRgb('#14b8a6') }, // 19 C mild
  { pos: 0.65, rgb: hexToRgb('#f59e0b') }, // 25 C warm
  { pos: 0.85, rgb: hexToRgb('#ea580c') }, // 29 C hot
  { pos: 1.0, rgb: hexToRgb('#dc2626') }, // 32 C+ extreme
];

/**
 * Converts a metric value to [R, G, B, A] bytes for globe overlays.
 * Missing, null, undefined, or non-finite values are always fully transparent ([0, 0, 0, 0]).
 */
export function getPolygonRgbaBytes(
  metric: PolygonColorMetric,
  value: number | null | undefined,
  alpha = DEFAULT_CLIMATE_OVERLAY_OPACITY
): [number, number, number, number] {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return [0, 0, 0, 0];
  }
  const safeAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : DEFAULT_CLIMATE_OVERLAY_OPACITY));
  if (safeAlpha <= 0) {
    return [0, 0, 0, 0];
  }

  let rgb: Rgb;
  let effectiveAlpha = safeAlpha;

  if (metric === 'heat') {
    // Map -4 °C .. +4 °C onto 0 .. 1 so 0 °C sits at 0.5
    const t = (value + 4) / 8;
    rgb = interpolateStops(t, DIVERGING_HEAT_STOPS);
    // Attenuate alpha gently right around 0 °C so neutral cells reveal the satellite basemap
    // without forming an opaque grey blanket.
    const intensity = Math.min(1, Math.abs(value) / 1.5);
    effectiveAlpha = safeAlpha * (0.28 + 0.72 * intensity);
  } else if (metric === 'precipAnomaly') {
    // Map -60% .. +80% onto 0 .. 1 so 0% sits at ~0.43
    const t = (value + 60) / 140;
    rgb = interpolateStops(t, PRECIP_ANOMALY_STOPS);
    const intensity = Math.min(1, Math.abs(value) / 25);
    effectiveAlpha = safeAlpha * (0.22 + 0.78 * intensity);
  } else if (metric === 'tempC') {
    const t = (value - 12) / 20;
    rgb = interpolateStops(t, ABS_TEMP_STOPS);
  } else if (metric === 'flood' || metric === 'inflow') {
    const norm =
      metric === 'inflow'
        ? Math.min(1, Math.log10(1 + Math.max(0, value)) / 2.6)
        : Math.max(0, Math.min(1, value / 100));
    rgb = interpolateStops(norm, HYDRO_STOPS);
  } else {
    rgb = interpolateStops(Math.max(0, Math.min(1, value / 100)), INFERNO_STOPS);
  }

  const aByte = Math.round(Math.max(0, Math.min(1, effectiveAlpha)) * 255);
  return [rgb.r, rgb.g, rgb.b, aByte];
}

export interface RampLegendMeta {
  title: string;
  units: string;
  gradientCss: string;
  stops: string[];
  note: string;
}

export function getPolygonRampMeta(metric: PolygonColorMetric): RampLegendMeta {
  if (metric === 'heat') {
    return {
      title: 'Temperature Anomaly',
      units: '°C vs multi-year baseline',
      gradientCss:
        'linear-gradient(90deg, #1d4ed8 0%, #38bdf8 25%, rgba(103,232,249,0.22) 50%, #f97316 75%, #dc2626 100%)',
      stops: ['-4°C', '-2°C', '0°C', '+2°C', '+4°C+'],
      note: '12-month climate departure from multi-year baseline; near-normal values fade transparently to preserve imagery.',
    };
  }
  if (metric === 'precipAnomaly') {
    return {
      title: 'Rainfall Anomaly',
      units: '% vs multi-year baseline',
      gradientCss:
        'linear-gradient(90deg, #b45309 0%, #f59e0b 25%, rgba(56,189,248,0.2) 43%, #14b8a6 72%, #0284c7 100%)',
      stops: ['-60%', '-25%', '0%', '+40%', '+80%'],
      note: '12-month total rainfall departure from multi-year climatology; near-normal values fade transparently.',
    };
  }
  if (metric === 'tempC') {
    return {
      title: '2m Mean Air Temperature',
      units: '°C (12-mo mean)',
      gradientCss:
        'linear-gradient(90deg, #0284c7 0%, #14b8a6 35%, #f59e0b 65%, #ea580c 85%, #dc2626 100%)',
      stops: ['12°C', '19°C', '25°C', '29°C', '32°C+'],
      note: 'Annualized 2m air temperature computed from the 0.5° climate reanalysis grid.',
    };
  }
  if (metric === 'flood') {
    return {
      title: 'Catchment Flash-Flood Risk',
      units: '0–100 index',
      gradientCss:
        'linear-gradient(90deg, #0c4a6e 0%, #1d4ed8 30%, #0284c7 55%, #22d3ee 75%, #bae6fd 100%)',
      stops: ['0', '30', '55', '75', '100'],
      note: 'Okavango seasonal flood pulse guarded from false flash-flood alerts.',
    };
  }
  if (metric === 'inflow') {
    return {
      title: 'Catchment Runoff Inflow',
      units: 'm³/s (log-scaled)',
      gradientCss:
        'linear-gradient(90deg, #0c4a6e 0%, #1d4ed8 30%, #0284c7 55%, #22d3ee 75%, #bae6fd 100%)',
      stops: ['0', '5', '25', '100', '400+'],
      note: 'HydroBASINS L7 runoff + river discharge routing.',
    };
  }
  if (metric === 'drought') {
    return {
      title: 'H3 Drought Stress Index',
      units: '0–100 index',
      gradientCss:
        'linear-gradient(90deg, #1b1044 0%, #51127c 30%, #b73779 55%, #fc8961 75%, #fde68a 100%)',
      stops: ['0 (Low)', '30', '55', '75', '100 (Crit)'],
      note: 'Calibrated SPI deficit, soil moisture (0–7 cm), and ET0.',
    };
  }
  return {
    title: 'Composite Climate Risk',
    units: '0–100 index',
    gradientCss:
      'linear-gradient(90deg, #1b1044 0%, #51127c 30%, #b73779 55%, #fc8961 75%, #fde68a 100%)',
    stops: ['0', '30', '55', '75', '100'],
    note: 'Weighted composite of flood, drought, and thermal stress.',
  };
}
