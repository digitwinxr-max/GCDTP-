import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  COLOR_RAMP_LABELS,
  buildRampGradientCss,
  sampleColorRampCss,
  type ColorRampId,
  type ScenarioAssetImpactRow,
  type ScenarioCategoryDefinition,
} from '../data/simulationScenarios';
import type { FireHotspotRecord, TwinAsset } from '../types/gcdtp';

export interface SpatialCellOverlay {
  west: number;
  south: number;
  east: number;
  north: number;
  value: number;
  baselineValue?: number;
}

interface SimulationScenarioMapProps {
  category: ScenarioCategoryDefinition;
  assets: TwinAsset[];
  selectedAssetId: string | null;
  onSelectAsset: (assetId: string) => void;
  impactRows: ScenarioAssetImpactRow[];
  spatialCells?: SpatialCellOverlay[];
  nativeGridBounds?: [number, number, number, number] | null;
  fireHotspots?: FireHotspotRecord[];
  fireBufferKm?: number;
  hillshadeGrid?: number[][] | null;
  flowAccumGrid?: number[][] | null;
  rampId: ColorRampId;
  onChangeRamp: (ramp: ColorRampId) => void;
  compareMode: 'none' | 'before-after' | 'ab';
  beforeAfterSplitPct: number;
  onChangeBeforeAfterSplitPct: (pct: number) => void;
  minVal: number;
  maxVal: number;
  unit: string;
}

const BWA_LON_MIN = 19.6;
const BWA_LON_MAX = 29.6;
const BWA_LAT_MIN = -27.2;
const BWA_LAT_MAX = -17.5;

const BOTSWANA_OUTLINE: Array<[number, number]> = [
  [20.0, -24.8],
  [20.0, -22.0],
  [21.0, -22.0],
  [21.0, -18.3],
  [24.5, -18.0],
  [25.25, -17.8],
  [26.2, -18.6],
  [27.7, -20.5],
  [29.35, -22.2],
  [27.4, -23.7],
  [25.95, -24.75],
  [25.3, -25.6],
  [23.2, -25.9],
  [20.7, -26.85],
  [20.0, -26.0],
  [20.0, -24.8],
];

function lonToX(lon: number, width: number): number {
  return ((lon - BWA_LON_MIN) / (BWA_LON_MAX - BWA_LON_MIN)) * width;
}

function latToY(lat: number, height: number): number {
  return ((BWA_LAT_MAX - lat) / (BWA_LAT_MAX - BWA_LAT_MIN)) * height;
}

export const SimulationScenarioMap: React.FC<SimulationScenarioMapProps> = ({
  category,
  assets,
  selectedAssetId,
  onSelectAsset,
  impactRows,
  spatialCells = [],
  nativeGridBounds = null,
  fireHotspots = [],
  fireBufferKm = 50,
  hillshadeGrid = null,
  flowAccumGrid = null,
  rampId,
  onChangeRamp,
  compareMode,
  beforeAfterSplitPct,
  onChangeBeforeAfterSplitPct,
  minVal,
  maxVal,
  unit,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoveredAssetId, setHoveredAssetId] = useState<string | null>(null);

  const rowMap = useMemo(
    () => new Map(impactRows.map((r) => [r.assetId, r])),
    [impactRows]
  );

  const normalizeValue = (val: number) => {
    const span = maxVal - minVal;
    if (!Number.isFinite(span) || Math.abs(span) < 1e-6) return 0.5;
    return Math.max(0, Math.min(1, (val - minVal) / span));
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = 640;
    const height = 380;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#020916';
    ctx.fillRect(0, 0, width, height);

    // Subtle lat/lon graticule
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    for (let lon = 20; lon <= 29; lon += 2) {
      const x = lonToX(lon, width);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let lat = -26; lat <= -18; lat += 2) {
      const y = latToY(lat, height);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Botswana polygon fill
    ctx.beginPath();
    BOTSWANA_OUTLINE.forEach(([lon, lat], idx) => {
      const x = lonToX(lon, width);
      const y = latToY(lat, height);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const splitX = (beforeAfterSplitPct / 100) * width;

    // Terrain DSM hillshade + D8 channels preview when in terrain mode
    if (category.id === 'terrain' && hillshadeGrid?.length) {
      const rows = hillshadeGrid.length;
      const cols = hillshadeGrid[0]?.length ?? 0;
      const patchSize = 156;
      const px = width / 2 - patchSize / 2;
      const py = height / 2 - patchSize / 2;
      const off = document.createElement('canvas');
      off.width = cols;
      off.height = rows;
      const octx = off.getContext('2d');
      if (octx && cols > 0) {
        const img = octx.createImageData(cols, rows);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const idx = (r * cols + c) * 4;
            const shade = Math.max(0, Math.min(255, Math.round(hillshadeGrid[r]?.[c] ?? 128)));
            const accum = flowAccumGrid?.[r]?.[c] ?? 1;
            if (accum >= 6) {
              img.data[idx] = 34;
              img.data[idx + 1] = 211;
              img.data[idx + 2] = 238;
              img.data[idx + 3] = 235;
            } else {
              img.data[idx] = shade;
              img.data[idx + 1] = Math.round(shade * 0.98);
              img.data[idx + 2] = Math.round(shade * 0.94);
              img.data[idx + 3] = 225;
            }
          }
        }
        octx.putImageData(img, 0, 0);
        ctx.drawImage(off, px, py, patchSize, patchSize);
        ctx.strokeStyle = 'rgba(20, 184, 166, 0.75)';
        ctx.strokeRect(px, py, patchSize, patchSize);
      }
    }

    // Spatial cells (CHIRPS, ERA5, Hydro)
    if (spatialCells.length > 0) {
      for (const cell of spatialCells) {
        const x1 = lonToX(cell.west, width);
        const x2 = lonToX(cell.east, width);
        const y1 = latToY(cell.north, height);
        const y2 = latToY(cell.south, height);
        const cx = (x1 + x2) / 2;
        const val =
          compareMode === 'before-after' && cx < splitX && cell.baselineValue !== undefined
            ? cell.baselineValue
            : cell.value;
        ctx.fillStyle = sampleColorRampCss(rampId, normalizeValue(val));
        ctx.globalAlpha = 0.76;
        ctx.fillRect(x1, y1, Math.max(2, x2 - x1), Math.max(2, y2 - y1));
        ctx.globalAlpha = 1;
      }
    } else if (impactRows.length > 0 && category.id !== 'terrain') {
      // Asset-centric scenario influence field
      for (const asset of assets) {
        const row = rowMap.get(asset.id);
        if (!row) continue;
        const x = lonToX(asset.lon, width);
        const y = latToY(asset.lat, height);
        const useVal =
          compareMode === 'before-after' && x < splitX
            ? row.baselineValue
            : compareMode === 'ab'
            ? (row.scenarioBValue ?? row.baselineValue) - row.scenarioValue
            : row.scenarioValue;
        const col = sampleColorRampCss(rampId, normalizeValue(useVal));
        const rad = 46;
        const grad = ctx.createRadialGradient(x, y, 4, x, y, rad);
        grad.addColorStop(0, col);
        grad.addColorStop(1, 'rgba(2, 9, 22, 0)');
        ctx.globalAlpha = 0.52;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // CMIP6 native cell highlight box
    if (nativeGridBounds) {
      const [w, s, e, n] = nativeGridBounds;
      const x1 = lonToX(w, width);
      const x2 = lonToX(e, width);
      const y1 = latToY(n, height);
      const y2 = latToY(s, height);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    }

    // Wildfire hotspots & dynamic buffer circles
    if (category.id === 'wildfire' && fireHotspots.length > 0) {
      const degPerKm = 1 / 111;
      const bufPx = (fireBufferKm * degPerKm / (BWA_LON_MAX - BWA_LON_MIN)) * width;
      for (const fire of fireHotspots.slice(0, 250)) {
        const fx = lonToX(fire.lon, width);
        const fy = latToY(fire.lat, height);
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.18)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(fx, fy, Math.max(4, bufPx), 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.arc(fx, fy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Before/After split divider line
    if (compareMode === 'before-after') {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [
    category.id,
    assets,
    rowMap,
    impactRows,
    spatialCells,
    nativeGridBounds,
    fireHotspots,
    fireBufferKm,
    hillshadeGrid,
    flowAccumGrid,
    rampId,
    compareMode,
    beforeAfterSplitPct,
    minVal,
    maxVal,
  ]);

  const hoveredAsset = useMemo(
    () => (hoveredAssetId ? assets.find((a) => a.id === hoveredAssetId) ?? null : null),
    [hoveredAssetId, assets]
  );
  const hoveredRow = hoveredAssetId ? rowMap.get(hoveredAssetId) ?? null : null;

  return (
    <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-display font-semibold text-white">
            Interactive 2D Geospatial Scenario Map · {category.shortLabel}
          </h3>
          <p className="text-[11px] text-slate-400">
            Click any asset marker to inspect site telemetry &amp; synchronise the docked 3D globe.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor="sim-ramp-select" className="text-[11px] text-slate-400">
            Ramp
          </label>
          <select
            id="sim-ramp-select"
            value={rampId}
            onChange={(e) => onChangeRamp(e.target.value as ColorRampId)}
            className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-[11px] text-slate-100 cursor-pointer"
          >
            {(Object.keys(COLOR_RAMP_LABELS) as ColorRampId[]).map((id) => (
              <option key={id} value={id}>
                {COLOR_RAMP_LABELS[id]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="relative rounded-lg overflow-hidden border border-slate-800 bg-[#020916]">
        <canvas
          ref={canvasRef}
          className="w-full h-56 sm:h-64 block object-cover"
          aria-label={`2D scenario spatial map for ${category.label}`}
        />

        {/* Interactive SVG overlay for Botswana asset pins */}
        <svg
          viewBox="0 0 640 380"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full"
        >
          {assets.map((asset) => {
            const x = lonToX(asset.lon, 640);
            const y = latToY(asset.lat, 380);
            const row = rowMap.get(asset.id);
            const selected = asset.id === selectedAssetId;
            const critical = row?.status === 'critical';
            const high = row?.status === 'high';
            const fill = selected
              ? '#fbbf24'
              : critical
              ? '#ef4444'
              : high
              ? '#f97316'
              : '#14b8a6';
            return (
              <g
                key={asset.id}
                onMouseEnter={() => setHoveredAssetId(asset.id)}
                onMouseLeave={() => setHoveredAssetId(null)}
                onClick={() => onSelectAsset(asset.id)}
                className="cursor-pointer"
              >
                <circle
                  cx={x}
                  cy={y}
                  r={selected ? 9 : 6.5}
                  fill={fill}
                  stroke="#ffffff"
                  strokeWidth={selected ? 2 : 1.2}
                />
                <text
                  x={x + 9}
                  y={y + 3}
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                  fill={selected ? '#fef08a' : '#e2e8f0'}
                  stroke="#020617"
                  strokeWidth="2.5"
                  paintOrder="stroke"
                >
                  {asset.id}
                </text>
              </g>
            );
          })}
        </svg>

        {compareMode === 'before-after' && (
          <>
            <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-950/85 border border-slate-700 text-[10px] font-mono text-slate-200 pointer-events-none">
              BEFORE (Baseline)
            </div>
            <div className="absolute top-2 right-2 px-2 py-0.5 rounded bg-slate-950/85 border border-amber-500/50 text-[10px] font-mono text-amber-200 pointer-events-none">
              AFTER (Scenario)
            </div>
          </>
        )}

        {hoveredAsset && (
          <div className="absolute bottom-2 left-2 max-w-[260px] rounded-lg bg-slate-950/92 border border-slate-700 px-2.5 py-1.5 text-[11px] pointer-events-none">
            <div className="font-semibold text-white">
              {hoveredAsset.id} · {hoveredAsset.name}
            </div>
            {hoveredRow && (
              <div className="font-mono text-teal-300 tabular-nums mt-0.5">
                Base: {hoveredRow.baselineValue} → Scen: {hoveredRow.scenarioValue} {unit} (
                {hoveredRow.delta >= 0 ? `+${hoveredRow.delta}` : hoveredRow.delta})
              </div>
            )}
          </div>
        )}
      </div>

      {compareMode === 'before-after' && (
        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-slate-400 shrink-0">Swipe split</span>
          <input
            type="range"
            aria-label="Before and after split position"
            min={10}
            max={90}
            value={beforeAfterSplitPct}
            onChange={(e) => onChangeBeforeAfterSplitPct(Number(e.target.value))}
            className="flex-1 accent-amber-400 cursor-pointer"
          />
          <span className="font-mono text-amber-300 tabular-nums w-9 text-right">
            {beforeAfterSplitPct}%
          </span>
        </div>
      )}

      {/* Dynamic Colour Legend */}
      <div className="space-y-1">
        <div
          className="h-2 rounded border border-slate-700"
          style={{ background: buildRampGradientCss(rampId) }}
        />
        <div className="flex items-center justify-between font-mono text-[10px] text-slate-300 tabular-nums">
          <span>
            {minVal.toFixed(1)} {unit}
          </span>
          <span>
            {((minVal + maxVal) / 2).toFixed(1)} {unit}
          </span>
          <span>
            {maxVal.toFixed(1)} {unit}
          </span>
        </div>
      </div>
    </div>
  );
};
