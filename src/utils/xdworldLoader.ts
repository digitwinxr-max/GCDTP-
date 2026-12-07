export const XDWORLD_VERSION = '2.33.0';
export const XDWORLD_CDN_BASE = `https://cdn.xdworld.kr/${XDWORLD_VERSION}`;
export const XDWORLD_ENGINE_SCRIPT_URL = `${XDWORLD_CDN_BASE}/XDWorldEM.js`;
export const XDWORLD_ENGINE_WASM_URL = `${XDWORLD_CDN_BASE}/XDWorldEM.wasm`;
export const XDWORLD_WORKER_SCRIPT_URL = `${XDWORLD_CDN_BASE}/XDWorldWorker.js`;
export const XDWORLD_WORKER_WASM_URL = `${XDWORLD_CDN_BASE}/XDWorldWorker.wasm`;

export interface XdWorldVector3D {
  x?: number;
  y?: number;
  z?: number;
  Longitude?: number;
  Latitude?: number;
  Altitude?: number;
}

export interface XdWorldCamera {
  setLocation: (pos: XdWorldVector3D) => void;
  moveLonLatAlt?: (lon: number, lat: number, alt: number, smooth?: boolean) => void;
  setTilt: (tiltDeg: number) => void;
  getTilt?: () => number;
  setDirect?: (directDeg: number) => void;
  setFov?: (fovDeg: number) => void;
  getLocation?: () => XdWorldVector3D;
  getAltitude?: () => number;
}

export interface XdWorldBaseMap {
  layername: string;
  quality?: string;
  zerolevelOffset?: number;
  refresh?: () => void;
  clear?: () => void;
  setblank?: () => void;
}

export interface XdWorldWmsOptions {
  url: string;
  layer: string;
  minimumlevel?: number;
  maximumlevel?: number;
  tilesize?: number;
  crs?: string;
  parameters?: Record<string, string | number | boolean>;
}

export interface XdWorldWmsLayer {
  setWMSProvider: (options: XdWorldWmsOptions) => void;
  setBBoxOrder?: (xyOrder: boolean) => void;
  clearWMSCache?: () => void;
  setAlpha?: (alphaByte: number) => void;
  setVisible?: (visible: boolean) => void;
}

export interface XdWorldObjectLayer {
  getName?: () => string;
  addObject: (obj: unknown, level?: number) => void;
  setVisible?: (visible: boolean) => void;
  setMinDistance?: (distanceMeters: number) => void;
  setMaxDistance?: (distanceMeters: number) => void;
  getMinDistance?: () => number;
  getMaxDistance?: () => number;
}

export interface XdWorldWmtsProviderConfig {
  url: string;
  vworldTileSet: boolean;
  tileExtent: {
    min: unknown;
    max: unknown;
  };
  projection: string;
  tileSize: number;
  resolutions: number[];
  matrixIds: number[];
  indexOrder: boolean;
  iscrack: boolean;
  crackvalue: number;
  serviceLevel: {
    min: number;
    max: number;
  };
}

export interface XdWorldWmtsController {
  provider: XdWorldWmtsProviderConfig;
  getProviderInfo?: () => XdWorldWmtsProviderConfig;
  refresh?: () => void;
  clear?: () => void;
  setblank?: () => void;
  setBlank?: () => void;
  minLevel?: number;
  maxLevel?: number;
  quality?: string;
}

export interface XdWorldLayerList {
  nameAtLayer: (name: string) => (XdWorldWmsLayer & XdWorldObjectLayer) | null;
  delLayerAtName: (name: string) => void;
  createLayer: (name: string, type: unknown) => XdWorldObjectLayer | null;
  createWMSLayer: (name: string) => XdWorldWmsLayer | null;
  delete?: () => void;
}

export interface XdWorldPolygonStyle {
  setFill: (enabled: boolean) => void;
  setFillColor: (color: unknown) => void;
  setOutLine: (enabled: boolean) => void;
  setOutLineWidth: (width: number) => void;
  setOutLineColor: (color: unknown) => void;
}

export interface XdWorldPolygon {
  setStyle: (style: XdWorldPolygonStyle) => void;
  setPartCoordinates: (vertexArray: unknown, partCollection: unknown) => void;
  createbyJson?: (params: unknown) => { result: number; return?: string };
}

export interface XdWorldModule {
  canvas?: HTMLCanvasElement;
  calledRun?: boolean;
  locateFile?: (path: string, prefix?: string) => string;
  postRun?: (() => void) | Array<() => void>;
  onAbort?: (what: unknown) => void;
  initialize: (options: {
    container: HTMLElement;
    terrain?: {
      dem: { url: string; name: string; servername: string; encoding?: boolean };
      image: { url: string; name: string; servername: string };
    };
    worker?: {
      use: boolean;
      path: string;
      count: number | 'auto';
    };
    defaultKey?: string;
  }) => void;
  destroy?: () => void;
  Resize?: (width: number, height: number) => void;
  XDRenderData?: () => void;
  getViewCamera?: () => XdWorldCamera;
  getMap?: () => { updateRTT?: () => void };
  OpenStreetMap?: () => XdWorldBaseMap;
  WMTS?: () => XdWorldWmtsController;
  JSLayerList: new (isObjectList: boolean) => XdWorldLayerList;
  JSVector2D: new (x: number, y: number) => unknown;
  JSVector3D: new (lon: number, lat: number, alt: number) => XdWorldVector3D;
  JSVec3Array: new () => { push: (v: XdWorldVector3D) => void; delete?: () => void };
  Collection: new () => { add: (n: number) => void; delete?: () => void };
  JSColor: new (a: number, r: number, g: number, b: number) => unknown;
  JSPolygonStyle: new () => XdWorldPolygonStyle;
  createPolygon: (id: string) => XdWorldPolygon;
  ELT_PLANE?: unknown;
  ELT_POLYHEDRON?: unknown;
}

declare global {
  interface Window {
    Module?: Partial<XdWorldModule>;
  }
}

export interface XdWorldInitResult {
  module: XdWorldModule;
  keyConfigured: boolean;
  basemapMode: 'openstreetmap' | 'vworld-terrain' | 'ellipsoid-only';
  warnings: string[];
}

let inFlightLoad: Promise<XdWorldInitResult> | null = null;
let initializedModule: XdWorldModule | null = null;

export function getConfiguredXdWorldKey(): string {
  const raw = (import.meta.env.VITE_XDWORLD_KEY as string | undefined) ?? '';
  return raw.trim();
}

export function loadAndInitializeXdWorld(
  container: HTMLDivElement,
  signal?: AbortSignal
): Promise<XdWorldInitResult> {
  if (initializedModule && initializedModule.getViewCamera) {
    // Check whether the canvas is still valid or needs a fresh reload
    if (container.querySelector('canvas')) {
      return Promise.resolve({
        module: initializedModule,
        keyConfigured: Boolean(getConfiguredXdWorldKey()),
        basemapMode: getConfiguredXdWorldKey() ? 'vworld-terrain' : 'ellipsoid-only',
        warnings: [],
      });
    }
    return Promise.reject(
      new Error(
        'XDWorld WASM runtime was already initialized on a previous mount. Reload /xdworld-poc to re-create its WebGL container cleanly.'
      )
    );
  }

  if (inFlightLoad) {
    return inFlightLoad;
  }

  const engineKey = getConfiguredXdWorldKey();
  const keyConfigured = engineKey.length > 0;

  inFlightLoad = new Promise<XdWorldInitResult>((resolve, reject) => {
    if (signal?.aborted) {
      inFlightLoad = null;
      reject(new Error('XDWorld initialization aborted before script load.'));
      return;
    }

    const warnings: string[] = [];
    const capturedConsoleErrors: string[] = [];
    const originalConsoleError = console.error;
    let settled = false;

    const cleanupHooks = () => {
      console.error = originalConsoleError;
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      clearTimeout(timeoutId);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupHooks();
      inFlightLoad = null;
      reject(err);
    };

    const onWindowError = (event: ErrorEvent) => {
      if (event.message) {
        capturedConsoleErrors.push(event.message);
      }
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const msg =
        event.reason instanceof Error ? event.reason.message : String(event.reason ?? '');
      if (msg) {
        capturedConsoleErrors.push(msg);
      }
    };

    const onAbort = () => {
      fail(new Error('XDWorld initialization cancelled due to component unmount.'));
    };

    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    console.error = (...args: unknown[]) => {
      const joined = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
      capturedConsoleErrors.push(joined);
      originalConsoleError.apply(console, args);
    };

    const timeoutId = window.setTimeout(() => {
      fail(
        new Error(
          `Timed out waiting for XDWorld v${XDWORLD_VERSION} WASM runtime initialization (45s).`
        )
      );
    }, 45000);

    const runEngineInit = () => {
      if (settled) return;
      if (signal?.aborted) {
        fail(new Error('XDWorld initialization cancelled due to unmount.'));
        return;
      }

      const mod = window.Module as XdWorldModule | undefined;
      if (!mod || typeof mod.initialize !== 'function') {
        fail(
          new Error(
            `XDWorld v${XDWORLD_VERSION} runtime finished loading, but Module.initialize is unavailable.`
          )
        );
        return;
      }

      try {
        if (keyConfigured) {
          mod.initialize({
            container,
            terrain: {
              dem: {
                url: 'https://xdworld.vworld.kr',
                name: 'dem',
                servername: 'XDServer3d',
                encoding: true,
              },
              image: {
                url: 'https://xdworld.vworld.kr',
                name: 'tile',
                servername: 'XDServer3d',
              },
            },
            worker: {
              use: true,
              path: XDWORLD_WORKER_SCRIPT_URL,
              count: 4,
            },
            defaultKey: engineKey,
          });
        } else {
          // Initialize without VWorld terrain or hardcoded defaultKey;
          // use XDWorld's OpenStreetMap basemap when supported.
          warnings.push(
            'Engine key not configured (VITE_XDWORLD_KEY is unset); initializing without VWorld DEM/terrain key.'
          );
          mod.initialize({
            container,
            worker: {
              use: true,
              path: XDWORLD_WORKER_SCRIPT_URL,
              count: 4,
            },
          });
        }

        const keyError = capturedConsoleErrors.find((msg) =>
          /api key|defaultkey|vworld|license|prohibited|did not initialize/i.test(msg)
        );
        const camera = typeof mod.getViewCamera === 'function' ? mod.getViewCamera() : null;
        const canvas = container.querySelector('canvas');

        if (!camera || !canvas) {
          const detail = keyError || capturedConsoleErrors.join(' | ');
          fail(
            new Error(
              detail
                ? `Engine key not configured or viewport failed to initialize: ${detail}`
                : 'XDWorld Module.initialize completed without attaching a WebGL canvas or view camera.'
            )
          );
          return;
        }

        if (keyError) {
          warnings.push(`Engine reported missing/unconfigured key: ${keyError}`);
        }

        const basemapMode: XdWorldInitResult['basemapMode'] = keyConfigured
          ? 'vworld-terrain'
          : 'ellipsoid-only';
        if (!keyConfigured) {
          warnings.push(
            'Running on WGS84 ellipsoid without VWorld DEM/imagery (XDWorld OpenStreetMap() helper uses plain http:// tile URLs that fail browser CORS/mixed-content policies).'
          );
        }

        const rect = container.getBoundingClientRect();
        if (typeof mod.Resize === 'function' && rect.width > 0 && rect.height > 0) {
          mod.Resize(Math.floor(rect.width), Math.floor(rect.height));
          mod.XDRenderData?.();
        }

        settled = true;
        cleanupHooks();
        initializedModule = mod;
        inFlightLoad = null;
        resolve({
          module: mod,
          keyConfigured,
          basemapMode,
          warnings,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/key|license/i.test(msg)) {
          fail(new Error(`Engine key not configured: ${msg}`));
        } else {
          fail(new Error(`XDWorld Module.initialize failed: ${msg}`));
        }
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[data-xdworld-version="${XDWORLD_VERSION}"]`
    );

    if (window.Module?.calledRun && typeof window.Module?.initialize === 'function') {
      runEngineInit();
      return;
    }

    window.Module = {
      locateFile: (file: string) => `${XDWORLD_CDN_BASE}/${file}`,
      postRun: () => {
        runEngineInit();
      },
      onAbort: (what: unknown) => {
        fail(
          new Error(
            `XDWorld WASM runtime aborted: ${
              typeof what === 'string' ? what : JSON.stringify(what)
            }`
          )
        );
      },
    };

    if (!existingScript) {
      const script = document.createElement('script');
      script.src = XDWORLD_ENGINE_SCRIPT_URL;
      script.async = true;
      script.dataset.xdworldVersion = XDWORLD_VERSION;
      script.onerror = () => {
        fail(
          new Error(
            `Failed to load pinned XDWorld v${XDWORLD_VERSION} script from ${XDWORLD_ENGINE_SCRIPT_URL}.`
          )
        );
      };
      document.body.appendChild(script);
    }
  });

  return inFlightLoad;
}

export function disposeXdWorldLayers(
  mod: XdWorldModule | null,
  container: HTMLDivElement | null,
  options: { objectLayerNames?: string[]; wmsLayerNames?: string[] }
): void {
  if (mod) {
    try {
      const tileList = new mod.JSLayerList(false);
      for (const name of options.wmsLayerNames ?? []) {
        const layer = tileList.nameAtLayer(name);
        if (layer) {
          layer.clearWMSCache?.();
          tileList.delLayerAtName(name);
        }
      }
      tileList.delete?.();
    } catch {
      // Ignore teardown errors if WASM runtime was already aborted
    }

    try {
      const objList = new mod.JSLayerList(true);
      for (const name of options.objectLayerNames ?? []) {
        if (objList.nameAtLayer(name)) {
          objList.delLayerAtName(name);
        }
      }
      objList.delete?.();
    } catch {
      // Ignore teardown errors if WASM runtime was already aborted
    }

    try {
      mod.WMTS?.()?.setblank?.();
    } catch {
      // Ignore WMTS teardown errors
    }

    try {
      mod.destroy?.();
    } catch {
      // Ignore if destroy is unsupported
    }
  }

  if (container) {
    container.innerHTML = '';
  }
}
