import { getChirpsColorCss } from '../data/chirpsConfig';
import { ChirpsCatchmentCell, GeoJsonPolygonGeometry } from '../types/gcdtp';

const TILE_SIZE = 256;
const MAX_MERCATOR_LAT = 85.05112878;

function lonToTilePixelX(lon: number, zoom: number, tileX: number): number {
  const n = Math.pow(2, zoom);
  return ((lon + 180) / 360) * n * TILE_SIZE - tileX * TILE_SIZE;
}

function latToTilePixelY(lat: number, zoom: number, tileY: number): number {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  const mercY = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
  const n = Math.pow(2, zoom);
  return mercY * n * TILE_SIZE - tileY * TILE_SIZE;
}

function tileBoundsDegrees(x: number, y: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const latRadNorth = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  const latRadSouth = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n)));
  const north = (latRadNorth * 180) / Math.PI;
  const south = (latRadSouth * 180) / Math.PI;
  return { west, south, east, north };
}

function appendRingToPath(
  ctx: CanvasRenderingContext2D,
  ring: number[][],
  zoom: number,
  tileX: number,
  tileY: number
) {
  if (ring.length < 3) return;
  ring.forEach(([lon, lat], idx) => {
    const px = lonToTilePixelX(lon, zoom, tileX);
    const py = latToTilePixelY(lat, zoom, tileY);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
}

export function createTransparentTileCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = TILE_SIZE;
  canvas.height = TILE_SIZE;
  return canvas;
}

const WEB_MERCATOR_HALF_EXTENT = 20037508.342789244;

function tileBoundsMercator3857(x: number, y: number, zoom: number): string {
  const n = Math.pow(2, zoom);
  const tileSpan = (2 * WEB_MERCATOR_HALF_EXTENT) / n;
  const minX = -WEB_MERCATOR_HALF_EXTENT + x * tileSpan;
  const maxX = minX + tileSpan;
  const maxY = WEB_MERCATOR_HALF_EXTENT - y * tileSpan;
  const minY = maxY - tileSpan;
  return `${minX.toFixed(3)},${minY.toFixed(3)},${maxX.toFixed(3)},${maxY.toFixed(3)}`;
}

export function createPolygonClippedImageryProvider(options: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Cesium: any;
  urlTemplate: string;
  geometry: GeoJsonPolygonGeometry;
  bbox: [number, number, number, number];
  creditText: string;
  maximumLevel?: number;
  onTileStatus?: (status: 'ok' | 'throttled' | 'network-error', detail?: string) => void;
}) {
  const {
    Cesium,
    urlTemplate,
    geometry,
    bbox,
    creditText,
    maximumLevel = 15,
    onTileStatus,
  } = options;
  const [aoiWest, aoiSouth, aoiEast, aoiNorth] = bbox;

  const provider = new Cesium.UrlTemplateImageryProvider({
    url: urlTemplate,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    rectangle: Cesium.Rectangle.fromDegrees(aoiWest, aoiSouth, aoiEast, aoiNorth),
    minimumLevel: 7,
    maximumLevel,
    tileWidth: TILE_SIZE,
    tileHeight: TILE_SIZE,
    hasAlphaChannel: true,
    credit: new Cesium.Credit(creditText),
  });

  provider.requestImage = (
    x: number,
    y: number,
    level: number,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    request?: any
  ): Promise<HTMLCanvasElement> | undefined => {
    const tileBounds = tileBoundsDegrees(x, y, level);
    const intersectsBbox =
      tileBounds.east >= aoiWest &&
      tileBounds.west <= aoiEast &&
      tileBounds.north >= aoiSouth &&
      tileBounds.south <= aoiNorth;

    if (!intersectsBbox) {
      return Promise.resolve(createTransparentTileCanvas());
    }

    const tileUrl = urlTemplate
      .replace('{z}', String(level))
      .replace('{x}', String(x))
      .replace('{y}', String(y))
      .replace('{bbox3857}', tileBoundsMercator3857(x, y, level));

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12000);

    return fetch(tileUrl, { mode: 'cors', signal: controller.signal })
      .then(async (res) => {
        window.clearTimeout(timeoutId);
        if (request && request.state === 3) {
          return createTransparentTileCanvas();
        }
        if (res.status === 404 || res.status === 204) {
          // Tile outside Sentinel-2 granule footprint
          return createTransparentTileCanvas();
        }
        if (res.status === 429) {
          const retryAfter = res.headers.get('retry-after');
          onTileStatus?.(
            'throttled',
            retryAfter
              ? `Planetary Computer tile API throttled (HTTP 429, retry after ${retryAfter}s).`
              : 'Planetary Computer tile API throttled (HTTP 429).'
          );
          return createTransparentTileCanvas();
        }
        if (!res.ok) {
          onTileStatus?.(
            'network-error',
            `Planetary Computer tile request failed (HTTP ${res.status}).`
          );
          return createTransparentTileCanvas();
        }

        const blob = await res.blob();
        const bitmap = await createImageBitmap(blob);

        const canvas = createTransparentTileCanvas();
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          bitmap.close();
          return canvas;
        }

        ctx.save();
        ctx.beginPath();
        if (geometry.type === 'Polygon') {
          geometry.coordinates.forEach((ring) => appendRingToPath(ctx, ring, level, x, y));
        } else {
          geometry.coordinates.forEach((poly) =>
            poly.forEach((ring) => appendRingToPath(ctx, ring, level, x, y))
          );
        }
        ctx.clip('evenodd');
        ctx.drawImage(bitmap, 0, 0, TILE_SIZE, TILE_SIZE);
        ctx.restore();
        bitmap.close();

        onTileStatus?.('ok');
        return canvas;
      })
      .catch((err) => {
        window.clearTimeout(timeoutId);
        if (err instanceof Error && err.name !== 'AbortError') {
          onTileStatus?.('network-error', `Tile fetch failed: ${err.message}`);
        }
        return createTransparentTileCanvas();
      });
  };

  return provider;
}

export function createPolygonClippedRasterGridProvider(options: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Cesium: any;
  cells: ChirpsCatchmentCell[];
  geometry: GeoJsonPolygonGeometry;
  bbox: [number, number, number, number];
  creditText: string;
}) {
  const { Cesium, cells, geometry, bbox, creditText } = options;
  const [aoiWest, aoiSouth, aoiEast, aoiNorth] = bbox;

  const provider = new Cesium.UrlTemplateImageryProvider({
    url: 'about:blank/{z}/{x}/{y}',
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    rectangle: Cesium.Rectangle.fromDegrees(aoiWest, aoiSouth, aoiEast, aoiNorth),
    minimumLevel: 6,
    maximumLevel: 14,
    tileWidth: TILE_SIZE,
    tileHeight: TILE_SIZE,
    hasAlphaChannel: true,
    credit: new Cesium.Credit(creditText),
  });

  provider.requestImage = (x: number, y: number, level: number): Promise<HTMLCanvasElement> => {
    const tileBounds = tileBoundsDegrees(x, y, level);
    const intersectsBbox =
      tileBounds.east >= aoiWest &&
      tileBounds.west <= aoiEast &&
      tileBounds.north >= aoiSouth &&
      tileBounds.south <= aoiNorth;

    if (!intersectsBbox) {
      return Promise.resolve(createTransparentTileCanvas());
    }

    const canvas = createTransparentTileCanvas();
    const ctx = canvas.getContext('2d');
    if (!ctx) return Promise.resolve(canvas);

    ctx.save();
    ctx.beginPath();
    if (geometry.type === 'Polygon') {
      geometry.coordinates.forEach((ring) => appendRingToPath(ctx, ring, level, x, y));
    } else {
      geometry.coordinates.forEach((poly) =>
        poly.forEach((ring) => appendRingToPath(ctx, ring, level, x, y))
      );
    }
    ctx.clip('evenodd');

    for (const cell of cells) {
      if (
        cell.east < tileBounds.west ||
        cell.west > tileBounds.east ||
        cell.north < tileBounds.south ||
        cell.south > tileBounds.north
      ) {
        continue;
      }
      const x1 = lonToTilePixelX(cell.west, level, x);
      const x2 = lonToTilePixelX(cell.east, level, x);
      const y1 = latToTilePixelY(cell.north, level, y);
      const y2 = latToTilePixelY(cell.south, level, y);
      const w = Math.max(1, x2 - x1);
      const h = Math.max(1, y2 - y1);
      ctx.fillStyle = getChirpsColorCss(cell.valueMm);
      ctx.fillRect(x1, y1, w + 0.35, h + 0.35);
    }

    ctx.restore();
    return Promise.resolve(canvas);
  };

  return provider;
}
