import zlib from 'node:zlib';

export const API_KEY = 'fixture-key-for-cmip6-tests';
export const LATS = [-24.65, -24.0, -23.5];
export const LONS = [25.9, 26.6, 27.3];
const HIST_YEARS = [1995, 1996, 1997, 1998, 1999, 2000, 2001, 2002, 2003, 2004];
const SCEN_YEARS = [2030, 2050, 2060, 2090];

export interface VarConfig {
  units?: string;
  value?: number;
  status?: number;
}

export interface StoreConfig {
  vars: Record<string, VarConfig>;
  metaStatus?: number;
  years: number[];
  ssps: string[];
}

export interface FakeStore {
  fetchImpl: typeof fetch;
  calls: string[];
}

function bloscFloat32Chunk(values: number[]): Buffer {
  const nbytes = values.length * 4;
  const header = Buffer.alloc(16);
  header[2] = 0x02; // memcpyed block
  header[3] = 4; // typesize
  header.writeUInt32LE(nbytes, 4);
  header.writeUInt32LE(nbytes, 8);
  header.writeUInt32LE(nbytes, 12);
  const payload = Buffer.alloc(nbytes);
  values.forEach((value, index) => payload.writeFloatLE(value, index * 4));
  return Buffer.concat([header, payload]);
}

function zstdFloat64(values: number[]): Response {
  const buf = zlib.zstdCompressSync(Buffer.from(new Float64Array(values).buffer));
  return new Response(new Uint8Array(buf), { status: 200 });
}

function zstdInt64(values: number[]): Response {
  const buf = zlib.zstdCompressSync(Buffer.from(new BigInt64Array(values.map((v) => BigInt(v))).buffer));
  return new Response(new Uint8Array(buf), { status: 200 });
}

function zstdText(text: string): Response {
  return new Response(new Uint8Array(zlib.zstdCompressSync(Buffer.from(text))), { status: 200 });
}

const ORIGIN_MS = Date.UTC(1850, 0, 1);

function dayOffsetForYear(year: number): number {
  return Math.round((Date.UTC(year, 0, 1) - ORIGIN_MS) / 86400000);
}

export function createFakeStore(configs: { historical: StoreConfig; scenario: StoreConfig }): FakeStore {
  const calls: string[] = [];

  const storeFor = (itemId: string): StoreConfig | null => {
    if (itemId.includes('historical')) return configs.historical;
    if (itemId.includes('ScenarioMIP')) return configs.scenario;
    return null;
  };

  const zarrJsonFor = (config: StoreConfig, isScenario: boolean): Response => {
    const metadata: Record<string, unknown> = {
      lat: { node_type: 'array', shape: [LATS.length], data_type: 'float64' },
      lon: { node_type: 'array', shape: [LONS.length], data_type: 'float64' },
      time: {
        node_type: 'array',
        shape: [config.years.length],
        data_type: 'int64',
        attributes: { units: 'days since 1850-01-01', calendar: 'gregorian' },
      },
    };
    for (const [name, varConfig] of Object.entries(config.vars)) {
      const shape = isScenario
        ? [config.ssps.length, config.years.length, LATS.length, LONS.length]
        : [config.years.length, LATS.length, LONS.length];
      const chunkShape = isScenario
        ? [1, config.years.length, LATS.length, LONS.length]
        : [config.years.length, LATS.length, LONS.length];
      metadata[name] = {
        node_type: 'array',
        shape,
        data_type: 'float32',
        chunk_grid: { configuration: { chunk_shape: chunkShape } },
        attributes: { units: varConfig.units },
      };
    }
    if (isScenario) {
      metadata.experiment_id = { node_type: 'array', shape: [1], data_type: 'string' };
    }
    return new Response(JSON.stringify({ consolidated_metadata: { metadata } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    const match = /\/cmip6\/([^/]+)-v0\.zarr\/(.*)$/.exec(url);
    if (!match) return new Response('not found', { status: 404 });
    const itemId = match[1];
    const rest = match[2];
    const config = storeFor(itemId);
    if (!config) return new Response('not found', { status: 404 });
    if (config.metaStatus) return new Response('denied', { status: config.metaStatus });

    const isScenario = itemId.includes('ScenarioMIP');

    if (rest === 'zarr.json') return zarrJsonFor(config, isScenario);
    if (rest === 'lat/c/0') return zstdFloat64(LATS);
    if (rest === 'lon/c/0') return zstdFloat64(LONS);
    if (rest === 'time/c/0') return zstdInt64(config.years.map(dayOffsetForYear));
    if (rest === 'experiment_id/c/0') return zstdText(config.ssps.join('\n'));

    const segments = rest.split('/');
    const varName = segments[0];
    const varConfig = config.vars[varName];
    if (!varConfig) return new Response('missing variable', { status: 404 });
    if (varConfig.status) return new Response('upstream failure', { status: varConfig.status });

    const value = varConfig.value ?? 0;
    const cells = LATS.length * LONS.length;
    const values = new Array<number>(config.years.length * cells).fill(value);
    return new Response(new Uint8Array(bloscFloat32Chunk(values)), { status: 200 });
  };

  return { fetchImpl, calls };
}

export function defaultConfigs(overrides: {
  historical?: Partial<Record<string, VarConfig>>;
  scenario?: Partial<Record<string, VarConfig>>;
  historicalMetaStatus?: number;
  scenarioMetaStatus?: number;
} = {}) {
  const vars = (extra: Partial<Record<string, VarConfig>>): Record<string, VarConfig> => {
    const base: Record<string, VarConfig> = {
      tas: { units: 'K', value: 292 },
      pr: { units: 'kg m-2 s-1', value: 1.2e-5 },
      rsds: { units: 'W m-2', value: 220 },
      hurs: { units: '%', value: 54 },
    };
    // Per-variable overrides merge onto the defaults so units are preserved unless the
    // test deliberately changes them.
    for (const [name, override] of Object.entries(extra)) {
      base[name] = { ...(base[name] ?? {}), ...override };
    }
    return base;
  };
  return {
    historical: {
      vars: vars(overrides.historical ?? {}),
      years: HIST_YEARS,
      ssps: [],
      metaStatus: overrides.historicalMetaStatus,
    },
    scenario: {
      vars: vars(overrides.scenario ?? {}),
      years: SCEN_YEARS,
      ssps: ['ssp126', 'ssp245', 'ssp370', 'ssp585'],
      metaStatus: overrides.scenarioMetaStatus,
    },
  };
}
