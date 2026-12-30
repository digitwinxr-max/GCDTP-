export type PolygonColorMetric =
  | 'drought'
  | 'flood'
  | 'heat'
  | 'inflow'
  | 'composite'
  | 'precipAnomaly'
  | 'tempC';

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
  { pos: 1.0, rgb: hexToRgb('#fcfdbf') },
];

// Viridis-inspired hydrological flood/inflow ramp
const HYDRO_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#1e293b') },
  { pos: 0.3, rgb: hexToRgb('#1d4ed8') },
  { pos: 0.55, rgb: hexToRgb('#0284c7') },
  { pos: 0.75, rgb: hexToRgb('#22d3ee') },
  { pos: 1.0, rgb: hexToRgb('#f0f9ff') },
];

// Diverging blue -> white -> red ramp for ERA5 temperature anomaly (-6 C to +8 C)
const DIVERGING_HEAT_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#1d4ed8') }, // -6 C cool anomaly
  { pos: 0.25, rgb: hexToRgb('#60a5fa') }, // -2.5 C
  { pos: 0.43, rgb: hexToRgb('#f8fafc') }, // ~0 C normal (white)
  { pos: 0.72, rgb: hexToRgb('#f97316') }, // +4 C
  { pos: 1.0, rgb: hexToRgb('#dc2626') }, // +8 C extreme heatwave
];

// Diverging dry amber -> neutral -> wet teal/blue ramp for climate precipitation anomaly (-60% .. +80%)
const PRECIP_ANOMALY_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#b45309') }, // -60% severe deficit
  { pos: 0.25, rgb: hexToRgb('#f59e0b') }, // -25% dry
  { pos: 0.43, rgb: hexToRgb('#f8fafc') }, // 0% normal
  { pos: 0.72, rgb: hexToRgb('#14b8a6') }, // +40% wet
  { pos: 1.0, rgb: hexToRgb('#0284c7') }, // +80% very wet
];

// Absolute 2m air temperature ramp for ERA5-Land climatology (12 C .. 32 C)
const ABS_TEMP_STOPS = [
  { pos: 0.0, rgb: hexToRgb('#0284c7') }, // 12 C cool
  { pos: 0.35, rgb: hexToRgb('#14b8a6') }, // 19 C mild
  { pos: 0.65, rgb: hexToRgb('#f59e0b') }, // 25 C warm
  { pos: 0.85, rgb: hexToRgb('#ea580c') }, // 29 C hot
  { pos: 1.0, rgb: hexToRgb('#dc2626') }, // 32 C+ extreme
];

export function getPolygonRgbaBytes(
  metric: PolygonColorMetric,
  value: number | null | undefined,
  alpha = 0.65
): [number, number, number, number] {
  const aByte = Math.round(Math.max(0.05, Math.min(1, alpha)) * 255);
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return [71, 85, 105, Math.round(aByte * 0.4)];
  }

  let rgb: Rgb;
  if (metric === 'heat') {
    // Map -6 °C .. +8 °C onto 0 .. 1 so 0 °C lands at ~0.43 (neutral white)
    const t = (value + 6) / 14;
    rgb = interpolateStops(t, DIVERGING_HEAT_STOPS);
  } else if (metric === 'precipAnomaly') {
    // Map -60% .. +80% onto 0 .. 1 so 0% lands at ~0.43
    const t = (value + 60) / 140;
    rgb = interpolateStops(t, PRECIP_ANOMALY_STOPS);
  } else if (metric === 'tempC') {
    const t = (value - 12) / 20;
    rgb = interpolateStops(t, ABS_TEMP_STOPS);
  } else if (metric === 'flood' || metric === 'inflow') {
    const norm = metric === 'inflow' ? Math.min(1, Math.log10(1 + Math.max(0, value)) / 2.6) : value / 100;
    rgb = interpolateStops(norm, HYDRO_STOPS);
  } else {
    rgb = interpolateStops(value / 100, INFERNO_STOPS);
  }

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
      title: 'ERA5 Temp Anomaly',
      units: '°C vs multi-year baseline',
      gradientCss:
        'linear-gradient(90deg, #1d4ed8 0%, #60a5fa 25%, #f8fafc 43%, #f97316 72%, #dc2626 100%)',
      stops: ['-6°C', '-2°C', '0°C', '+4°C', '+8°C'],
      note: '12-month climate departure from ERA5-Land baseline; 3D extrusion highlights positive warming.',
    };
  }
  if (metric === 'precipAnomaly') {
    return {
      title: 'Rainfall Anomaly',
      units: '% vs multi-year baseline',
      gradientCss:
        'linear-gradient(90deg, #b45309 0%, #f59e0b 25%, #f8fafc 43%, #14b8a6 72%, #0284c7 100%)',
      stops: ['-60%', '-25%', '0%', '+40%', '+80%'],
      note: 'ERA5-Land 12-month total rainfall departure from multi-year climatology.',
    };
  }
  if (metric === 'tempC') {
    return {
      title: '2m Mean Air Temperature',
      units: '°C (12-mo mean)',
      gradientCss:
        'linear-gradient(90deg, #0284c7 0%, #14b8a6 35%, #f59e0b 65%, #ea580c 85%, #dc2626 100%)',
      stops: ['12°C', '19°C', '25°C', '29°C', '32°C+'],
      note: 'Annualized 2m air temperature computed from the ERA5-Land monthly grid (era5-land-monthly-v0).',
    };
  }
  if (metric === 'flood') {
    return {
      title: 'Catchment Flash-Flood Risk',
      units: '0–100 index',
      gradientCss:
        'linear-gradient(90deg, #1e293b 0%, #1d4ed8 30%, #0284c7 55%, #22d3ee 75%, #f0f9ff 100%)',
      stops: ['0', '30', '55', '75', '100'],
      note: 'Okavango seasonal flood pulse guarded from false flash-flood alerts.',
    };
  }
  if (metric === 'inflow') {
    return {
      title: 'Catchment Runoff Inflow',
      units: 'm³/s (log-scaled)',
      gradientCss:
        'linear-gradient(90deg, #1e293b 0%, #1d4ed8 30%, #0284c7 55%, #22d3ee 75%, #f0f9ff 100%)',
      stops: ['0', '5', '25', '100', '400+'],
      note: 'HydroBASINS L7 runoff + GloFAS discharge routing.',
    };
  }
  if (metric === 'drought') {
    return {
      title: 'H3 Drought Stress Index',
      units: '0–100 index',
      gradientCss:
        'linear-gradient(90deg, #1b1044 0%, #51127c 30%, #b73779 55%, #fc8961 75%, #fcfdbf 100%)',
      stops: ['0 (Low)', '30', '55', '75', '100 (Crit)'],
      note: 'Calibrated SPI deficit, Open-Meteo soil moisture (0–7 cm), and ET0.',
    };
  }
  return {
    title: 'Composite Climate Risk',
    units: '0–100 index',
    gradientCss:
      'linear-gradient(90deg, #1b1044 0%, #51127c 30%, #b73779 55%, #fc8961 75%, #fcfdbf 100%)',
    stops: ['0', '30', '55', '75', '100'],
    note: 'Weighted composite of flood, drought, and thermal stress.',
  };
}
