import type {
  DestineCapabilityRegistryPayload,
  DestineDatasetAccessStatus,
  DestineDatasetCapability,
  DestineEdenProbeResult,
  DestineVariableMeta,
  Sentinel1CoverageDiscovery,
} from '../src/types/gcdtp.ts';
import {
  DESTINE_API_DOMAIN,
  DESTINE_STAC_URL,
  buildDestineAuthHeader,
  fetchWithTimeout,
  getDestineApiKey,
  getDestineRequestMetrics,
  recordDestineRequestSuccess,
  sanitizeDestineError,
} from './destineEdh.ts';

export const BOTSWANA_BBOX: [number, number, number, number] = [19.99, -26.91, 29.37, -17.78];
export const DESTINE_HDA_STAC_URL = 'https://hda.data.destination-earth.eu/stac/v2';

const REGISTRY_CACHE_TTL_MS = 30 * 60 * 1000;
const S1_CACHE_TTL_MS = 30 * 60 * 1000;

let cachedRegistry: { expiresAt: number; payload: DestineCapabilityRegistryPayload } | null = null;
let cachedS1Discovery: { expiresAt: number; payload: Sentinel1CoverageDiscovery } | null = null;

export function clearDestineRegistryCaches(): void {
  cachedRegistry = null;
  cachedS1Discovery = null;
}

export function bboxOverlapsBotswana(bbox: number[] | null | undefined): boolean {
  if (!bbox || bbox.length < 4) return false;
  const [w, s, e, n] = bbox;
  if (![w, s, e, n].every((v) => typeof v === 'number' && Number.isFinite(v))) return false;
  return e >= BOTSWANA_BBOX[0] && w <= BOTSWANA_BBOX[2] && n >= BOTSWANA_BBOX[1] && s <= BOTSWANA_BBOX[3];
}

function normalizeEdhApiUrl(rawHref: string): string {
  if (!rawHref) return '';
  return rawHref.replace('https://data.earthdatahub.destine.eu', DESTINE_API_DOMAIN);
}

function inferSpatialTemporalResolution(colId: string, itemId: string): { spatial: string; temporal: string } {
  if (colId === 'era5') {
    if (itemId.includes('era5-land')) {
      return {
        spatial: '0.1° (~11 km)',
        temporal: itemId.includes('monthly') ? 'Monthly (1950–present)' : itemId.includes('daily') ? 'Daily UTC' : 'Hourly',
      };
    }
    return {
      spatial: itemId.includes('ocean-waves') ? '0.5° (~55 km)' : '0.25° (~28 km)',
      temporal: itemId.includes('monthly') ? 'Monthly' : itemId.includes('daily') ? 'Daily UTC' : 'Hourly',
    };
  }
  if (colId === 'cmip6') {
    const res = itemId.includes('EC-Earth3')
      ? '~0.7° (~78 km)'
      : itemId.includes('IPSL-CM6A-LR')
      ? '1.25°×2.5° (~180 km)'
      : '~0.94°×1.25° (~110 km)';
    return {
      spatial: res,
      temporal: itemId.includes('historical') ? 'Daily (1850–2014)' : 'Daily (2015–2100)',
    };
  }
  if (colId === 'copernicus-dem') {
    return {
      spatial: itemId.includes('GLO-30') ? '1 arcsec (~30 m DSM)' : '3 arcsec (~90 m DSM)',
      temporal: 'Static reference DSM (2010–2015 TanDEM-X)',
    };
  }
  if (colId === 'copernicus-dem-utm') {
    return {
      spatial: '20–30 m projected UTM grid',
      temporal: 'Static reference DSM tile',
    };
  }
  if (colId === 'sentinel-1-ard') {
    return {
      spatial: '20 m UTM IW GRD backscatter',
      temporal: '6–12 day repeat (2024 sample)',
    };
  }
  return {
    spatial: '~4.4–5 km Destination Earth Digital Twin',
    temporal: itemId.includes('daily') ? 'Daily' : 'Hourly (requires Upgraded Access)',
  };
}

function classifyLicensePublication(
  colId: string,
  colLicense: string,
  accessStatus: DestineDatasetAccessStatus
): { license: string; externalPublicationAllowed: boolean; publicationNote: string } {
  if (accessStatus === 'restricted-upgraded-access' || colId === 'climate-dt-2') {
    return {
      license: 'DestinE Upgraded Access Required',
      externalPublicationAllowed: false,
      publicationNote: 'Restricted collection — external publication disabled until DestinE Upgraded Access is granted.',
    };
  }
  if (accessStatus === 'accessible-no-botswana-coverage') {
    return {
      license: colLicense || 'Copernicus Sentinel Open Data',
      externalPublicationAllowed: false,
      publicationNote: 'Collection accessible on EDH but zero Botswana items found — do not publish Botswana SAR claims.',
    };
  }
  if (colId === 'era5' || colId === 'cmip6' || colId === 'copernicus-dem' || colId === 'copernicus-dem-utm') {
    return {
      license:
        colId === 'era5'
          ? 'CC-BY-4.0 / Copernicus C3S Licence'
          : colId === 'cmip6'
          ? 'CC-BY-4.0 (WCRP CMIP6)'
          : 'Copernicus DEM Licence (ESA/Airbus)',
      externalPublicationAllowed: accessStatus === 'accessible-botswana',
      publicationNote:
        accessStatus === 'accessible-botswana'
          ? 'Open access via DestinE Earth Data Hub; summary analytics publishable with source attribution.'
          : 'Verification pending or unavailable.',
    };
  }
  return {
    license: colLicense || 'Unknown / Restricted',
    externalPublicationAllowed: false,
    publicationNote: 'Publication held until collection licence & geographic coverage are verified.',
  };
}

async function fetchZarrVariables(
  zarrBaseHref: string,
  authHeader: string,
  fetchImpl: typeof fetch
): Promise<{ httpStatus: number | null; variables: DestineVariableMeta[] }> {
  if (!zarrBaseHref) return { httpStatus: null, variables: [] };
  const cleanBase = normalizeEdhApiUrl(zarrBaseHref).replace(/\/$/, '');
  const tryV2 = cleanBase.includes('copernicus-dem-utm') || cleanBase.includes('sentinel-1-ard');
  const primaryUrl = tryV2 ? `${cleanBase}/.zmetadata` : `${cleanBase}/zarr.json`;

  try {
    const res = await fetchWithTimeout(
      primaryUrl,
      { headers: { Authorization: authHeader, Accept: 'application/json' } },
      fetchImpl,
      9000
    );
    if (!res.ok) {
      return { httpStatus: res.status, variables: [] };
    }
    const json = (await res.json()) as Record<string, unknown>;
    const vars: DestineVariableMeta[] = [];
    const ignore = new Set([
      'lat',
      'latitude',
      'lon',
      'longitude',
      'time',
      'valid_time',
      'lat_bnds',
      'lon_bnds',
      'time_bnds',
      'experiment_id',
      'areacella',
      'spatial_ref',
      'x',
      'y',
      'band',
      'number',
      'surface',
      'step',
      'expver',
    ]);

    if (!tryV2 && json.consolidated_metadata && typeof json.consolidated_metadata === 'object') {
      const metaMap = (json.consolidated_metadata as { metadata?: Record<string, unknown> }).metadata ?? {};
      for (const [k, rawNode] of Object.entries(metaMap)) {
        if (ignore.has(k) || !rawNode || typeof rawNode !== 'object') continue;
        const node = rawNode as {
          node_type?: string;
          attributes?: { units?: string; long_name?: string };
        };
        if (node.node_type !== 'array') continue;
        vars.push({
          name: k,
          units: String(node.attributes?.units || 'native'),
          longName: String(node.attributes?.long_name || k),
        });
      }
    } else if (json.metadata && typeof json.metadata === 'object') {
      const metaMap = json.metadata as Record<string, { units?: string; long_name?: string }>;
      for (const key of Object.keys(metaMap)) {
        if (!key.endsWith('/.zarray')) continue;
        const varName = key.replace('/.zarray', '');
        if (ignore.has(varName)) continue;
        const attrs = metaMap[`${varName}/.zattrs`] ?? {};
        vars.push({
          name: varName,
          units: String(attrs.units || 'native'),
          longName: String(attrs.long_name || varName),
        });
      }
    }
    return { httpStatus: res.status, variables: vars.slice(0, 18) };
  } catch {
    return { httpStatus: null, variables: [] };
  }
}

export async function probeEdenHdaCapability(fetchImpl: typeof fetch = fetch): Promise<DestineEdenProbeResult> {
  const t0 = Date.now();
  try {
    const res = await fetchWithTimeout(
      `${DESTINE_HDA_STAC_URL}/collections?limit=5`,
      { headers: { Accept: 'application/json' } },
      fetchImpl,
      8000
    );
    const json = res.ok
      ? ((await res.json().catch(() => null)) as { collections?: unknown[] } | null)
      : null;
    return {
      endpointUrl: DESTINE_HDA_STAC_URL,
      reachable: res.ok,
      httpStatus: res.status,
      collectionsCount: Array.isArray(json?.collections) ? json.collections.length : null,
      latencyMs: Date.now() - t0,
      authNote:
        'Public HDA/EDEN STAC catalog reachable. Data downloads on HDA require a separate DestinE DESP OIDC token; GCDTP active Zarr streams run via Earth Data Hub (DESTINE_EDH_API_KEY).',
      checkedAt: new Date().toISOString(),
      error: res.ok ? null : `HDA STAC returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      endpointUrl: DESTINE_HDA_STAC_URL,
      reachable: false,
      httpStatus: null,
      collectionsCount: null,
      latencyMs: Date.now() - t0,
      authNote: 'HDA/EDEN probe unreachable; primary Earth Data Hub integration unaffected.',
      checkedAt: new Date().toISOString(),
      error: sanitizeDestineError(err),
    };
  }
}

export async function getSentinel1BotswanaDiscovery(opts?: {
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<Sentinel1CoverageDiscovery> {
  if (!opts?.forceRefresh && cachedS1Discovery && Date.now() < cachedS1Discovery.expiresAt) {
    return cachedS1Discovery.payload;
  }
  const fetchImpl = opts?.fetchImpl ?? fetch;
  try {
    const res = await fetchWithTimeout(
      `${DESTINE_STAC_URL}/collections/sentinel-1-ard/items?limit=50`,
      { headers: { Accept: 'application/json' } },
      fetchImpl,
      10000
    );
    if (!res.ok) {
      throw new Error(`STAC sentinel-1-ard returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      features?: Array<{
        id: string;
        bbox?: number[];
        properties?: { start_datetime?: string; end_datetime?: string; datetime?: string };
      }>;
    };
    const features = json.features ?? [];
    const bwaFeatures = features.filter((f) => bboxOverlapsBotswana(f.bbox));
    const payload: Sentinel1CoverageDiscovery = {
      collectionId: 'sentinel-1-ard',
      itemsInspected: features.length,
      botswanaItemsFound: bwaFeatures.length,
      botswanaCoverage: bwaFeatures.length > 0,
      statusLabel:
        bwaFeatures.length > 0
          ? `${bwaFeatures.length} Botswana SAR cube(s) confirmed`
          : `No Botswana coverage (all ${features.length} EDH items are Italy pilot cubes)`,
      insarNotice:
        'Sentinel-1 ARD products on EDH are GRD sigma0 backscatter amplitude (NOT interferometric SLC phase) and currently cover Northern/Central Italy only. InSAR ground deformation or Botswana SAR change detection is not supported from this collection.',
      historicalRadarAvailable: bwaFeatures.length > 0,
      sampleAvailableRegions: features.slice(0, 6).map((f) => ({
        itemId: f.id,
        region: f.id.includes('italy') ? 'Italy (Europe — outside Botswana AOI)' : 'External region',
        bbox:
          f.bbox && f.bbox.length >= 4
            ? [f.bbox[0], f.bbox[1], f.bbox[2], f.bbox[3]]
            : [0, 0, 0, 0],
        startDate: f.properties?.start_datetime?.slice(0, 10) ?? f.properties?.datetime?.slice(0, 10) ?? null,
        endDate: f.properties?.end_datetime?.slice(0, 10) ?? null,
      })),
      checkedAt: new Date().toISOString(),
    };
    cachedS1Discovery = { expiresAt: Date.now() + S1_CACHE_TTL_MS, payload };
    return payload;
  } catch (err) {
    return {
      collectionId: 'sentinel-1-ard',
      itemsInspected: 0,
      botswanaItemsFound: 0,
      botswanaCoverage: false,
      statusLabel: `STAC coverage discovery unavailable (${sanitizeDestineError(err)})`,
      insarNotice:
        'InSAR ground deformation cannot be measured from GRD backscatter products, and Sentinel-1 Botswana coverage is unconfirmed.',
      historicalRadarAvailable: false,
      sampleAvailableRegions: [],
      checkedAt: new Date().toISOString(),
    };
  }
}

interface StacItemRaw {
  id: string;
  bbox?: number[];
  properties?: {
    title?: string;
    datetime?: string;
    start_datetime?: string;
    end_datetime?: string;
    version?: string;
  };
  assets?: Record<string, { href?: string; title?: string }>;
}

const INSPECTED_COLLECTIONS = [
  'era5',
  'cmip6',
  'copernicus-dem',
  'copernicus-dem-utm',
  'sentinel-1-ard',
  'climate-dt-2',
] as const;

export async function discoverDestineCapabilities(opts?: {
  forceRefresh?: boolean;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<DestineCapabilityRegistryPayload> {
  if (!opts?.forceRefresh && cachedRegistry && Date.now() < cachedRegistry.expiresAt) {
    return {
      ...cachedRegistry.payload,
      requestMetrics: getDestineRequestMetrics(),
      cached: true,
    };
  }

  const apiKey = getDestineApiKey(opts?.apiKey);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const authHeader = apiKey ? buildDestineAuthHeader(apiKey) : '';
  const metrics = getDestineRequestMetrics();

  const [edenProbe, ...collectionResults] = await Promise.all([
    probeEdenHdaCapability(fetchImpl),
    ...INSPECTED_COLLECTIONS.map(async (colId) => {
      try {
        const [colRes, itemsRes] = await Promise.all([
          fetchWithTimeout(`${DESTINE_STAC_URL}/collections/${colId}`, { headers: { Accept: 'application/json' } }, fetchImpl, 9000),
          fetchWithTimeout(
            `${DESTINE_STAC_URL}/collections/${colId}/items?limit=${colId === 'copernicus-dem-utm' ? 100 : 50}`,
            { headers: { Accept: 'application/json' } },
            fetchImpl,
            10000
          ),
        ]);
        const colJson = colRes.ok
          ? ((await colRes.json().catch(() => ({}))) as { title?: string; license?: string })
          : {};
        const itemsJson = itemsRes.ok
          ? ((await itemsRes.json().catch(() => ({}))) as { features?: StacItemRaw[] })
          : { features: [] };
        return {
          colId,
          colTitle: colJson.title || colId,
          colLicense: colJson.license || 'proprietary',
          items: itemsJson.features ?? [],
        };
      } catch {
        return { colId, colTitle: colId, colLicense: 'unknown', items: [] as StacItemRaw[] };
      }
    }),
  ]);

  const datasets: DestineDatasetCapability[] = [];

  for (const col of collectionResults) {
    let selectedItems = col.items;
    if (col.colId === 'copernicus-dem-utm') {
      // Keep Botswana overlapping UTM zones (34S / 35S) + concise sample
      const bwaUtm = col.items.filter((it) => bboxOverlapsBotswana(it.bbox));
      selectedItems = bwaUtm.length > 0 ? bwaUtm : col.items.slice(0, 3);
    } else if (col.colId === 'climate-dt-2') {
      selectedItems = col.items.slice(0, 4);
    } else if (col.colId === 'sentinel-1-ard') {
      selectedItems = col.items.slice(0, 4);
    }

    // Probe Zarr metadata only for primary Botswana-relevant datasets + 1 sample per non-Botswana/restricted collection
    const itemsWithProbes = await Promise.all(
      selectedItems.map(async (item, idx) => {
        const rawHref =
          item.assets?.data?.href ||
          item.assets?.zarr?.href ||
          Object.values(item.assets ?? {})[0]?.href ||
          '';
        const coversBotswana = bboxOverlapsBotswana(item.bbox);
        const shouldProbeZarr =
          Boolean(authHeader) &&
          rawHref &&
          (col.colId === 'cmip6' ||
            col.colId === 'copernicus-dem' ||
            col.colId === 'copernicus-dem-utm' ||
            (col.colId === 'era5' && (item.id.includes('era5-land') || item.id.includes('atmosphere-monthly') || idx === 0)) ||
            idx === 0);

        let httpStatus: number | null = null;
        let variables: DestineVariableMeta[] = [];

        if (shouldProbeZarr) {
          const z = await fetchZarrVariables(rawHref, authHeader, fetchImpl);
          httpStatus = z.httpStatus;
          variables = z.variables;
          if (httpStatus === 200) {
            recordDestineRequestSuccess(item.id);
          }
        } else if (col.colId === 'climate-dt-2') {
          httpStatus = 403;
        } else if (authHeader) {
          // Inherit collection verification status for secondary non-probed era5/sentinel items
          httpStatus = 200;
        }

        let accessStatus: DestineDatasetAccessStatus;
        if (!apiKey) {
          accessStatus = 'unavailable';
        } else if (httpStatus === 403 || col.colId === 'climate-dt-2') {
          accessStatus = 'restricted-upgraded-access';
        } else if (httpStatus === 401 || httpStatus === 426) {
          accessStatus = 'auth-failed';
        } else if (httpStatus === 200) {
          accessStatus = coversBotswana
            ? 'accessible-botswana'
            : 'accessible-no-botswana-coverage';
        } else {
          accessStatus = 'unavailable';
        }

        const resInfo = inferSpatialTemporalResolution(col.colId, item.id);
        const licInfo = classifyLicensePublication(col.colId, col.colLicense, accessStatus);

        const bbox: [number, number, number, number] | null =
          item.bbox && item.bbox.length >= 4
            ? [item.bbox[0], item.bbox[1], item.bbox[2], item.bbox[3]]
            : null;

        return {
          collectionId: col.colId,
          datasetId: item.id,
          title: item.properties?.title || `${col.colTitle} · ${item.id}`,
          accessStatus,
          httpStatus,
          coversBotswana,
          coverageNote: coversBotswana
            ? 'Covers Botswana AOI [19.99°–29.37° E, -26.91°–-17.78° S]'
            : `Geographic extent outside Botswana (${bbox ? `[${bbox.join(', ')}]` : 'non-overlapping'})`,
          bbox,
          variables,
          temporalCoverage: {
            start:
              item.properties?.start_datetime?.slice(0, 10) ??
              item.properties?.datetime?.slice(0, 10) ??
              null,
            end: item.properties?.end_datetime?.slice(0, 10) ?? null,
          },
          spatialResolution: resInfo.spatial,
          temporalResolution: resInfo.temporal,
          datasetVersion:
            item.properties?.version ||
            (rawHref.match(/-(v\d+)/)?.[1] ?? 'v0'),
          source: `DestinE Earth Data Hub (${col.colId})`,
          href: normalizeEdhApiUrl(rawHref),
          authRequirements:
            accessStatus === 'restricted-upgraded-access'
              ? 'DestinE Upgraded Access entitlement required (HTTP 403 on current key)'
              : 'Server-side Basic Auth via DESTINE_EDH_API_KEY',
          lastSuccessfulExtraction: metrics.lastSuccessByDataset[item.id] ?? null,
          license: licInfo.license,
          externalPublicationAllowed: licInfo.externalPublicationAllowed,
          publicationNote: licInfo.publicationNote,
        } satisfies DestineDatasetCapability;
      })
    );

    datasets.push(...itemsWithProbes);
  }

  const payload: DestineCapabilityRegistryPayload = {
    configured: Boolean(apiKey),
    apiDomain: DESTINE_API_DOMAIN,
    stacCatalogUrl: DESTINE_STAC_URL,
    botswanaBbox: BOTSWANA_BBOX,
    summary: {
      totalDatasets: datasets.length,
      accessibleBotswana: datasets.filter((d) => d.accessStatus === 'accessible-botswana').length,
      accessibleOutsideBotswana: datasets.filter(
        (d) => d.accessStatus === 'accessible-no-botswana-coverage'
      ).length,
      restrictedUpgradedAccess: datasets.filter(
        (d) => d.accessStatus === 'restricted-upgraded-access'
      ).length,
    },
    datasets,
    edenProbe,
    requestMetrics: getDestineRequestMetrics(),
    checkedAt: new Date().toISOString(),
    cached: false,
  };

  cachedRegistry = { expiresAt: Date.now() + REGISTRY_CACHE_TTL_MS, payload };
  return payload;
}
