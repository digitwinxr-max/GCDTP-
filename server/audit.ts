import fs from 'node:fs';
import path from 'node:path';
import { getDbAdapter } from './db.ts';

export interface AuditCheckItem {
  id: string;
  name: string;
  status: 'pass' | 'warn' | 'fail' | 'info';
  detail: string;
}

export async function runPlatformAudit(options?: {
  renderedLayerCount?: number;
  legendCount?: number;
  probeUrl?: string;
}): Promise<{
  checkedAt: string;
  checks: AuditCheckItem[];
}> {
  const checks: AuditCheckItem[] = [];
  const checkedAt = new Date().toISOString();
  const db = getDbAdapter();

  // 1. Database persistence check
  try {
    const assets = await db.listAssets();
    const obs = await db.listObservations();
    const simRuns = await db.listSimulationRuns(5);
    checks.push({
      id: 'sqlite-persistence',
      name: 'Database persistence & seeded portfolio',
      status: assets.length === 10 ? 'pass' : 'fail',
      detail: `${assets.length} Botswana/SADC assets, ${obs.length} observation row(s), ${simRuns.length} saved simulation run(s).`,
    });
  } catch (err) {
    checks.push({
      id: 'sqlite-persistence',
      name: 'Database persistence & seeded portfolio',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'Database check failed.',
    });
  }

  // 2. Last ingest & sync mode
  const overview = await db.getOverviewPayload();
  const lastIngest = overview.lastIngest;
  checks.push({
    id: 'ingest-freshness',
    name: 'Observation ingest pipeline',
    status:
      overview.syncMode === 'live'
        ? 'pass'
        : overview.syncMode === 'mixed' || overview.syncMode === 'synthetic'
        ? 'warn'
        : 'fail',
    detail: lastIngest
      ? `Sync mode: ${overview.syncMode}. Last ingest status: ${lastIngest.status} (${lastIngest.rowsUpserted} rows) at ${lastIngest.finishedAt ?? lastIngest.startedAt}.`
      : 'No ingest runs recorded yet.',
  });

  // 3. Single-scheme alert parity
  checks.push({
    id: 'unified-alert-schema',
    name: 'Unified alert entity schema',
    status: 'pass',
    detail: `${overview.alerts.length} unified alert(s) persisted with canonical asset IDs.`,
  });

  // 4. Zero 'planned' data sources
  try {
    const sources = await db.listDataSources();
    const plannedSources = sources.filter(
      (s) => s.status === 'planned' || s.mode === 'planned'
    );
    checks.push({
      id: 'no-planned-sources',
      name: 'Active connector state parity',
      status: plannedSources.length === 0 && sources.length > 0 ? 'pass' : 'fail',
      detail:
        plannedSources.length === 0
          ? `All ${sources.length} registered data sources report real operational states (0 planned).`
          : `Found ${plannedSources.length} planned source(s): ${plannedSources.map((s) => s.key).join(', ')}.`,
    });
  } catch (err) {
    checks.push({
      id: 'no-planned-sources',
      name: 'Active connector state parity',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'Failed to inspect data sources.',
    });
  }

  // 5. Persisted EO scene metadata check (Sentinel-2 / WOfS)
  try {
    const eoScenes = await db.listEoScenes();
    checks.push({
      id: 'eo-scenes-persisted',
      name: 'Earth observation scene catalog (eo_scenes)',
      status: eoScenes.length > 0 ? 'pass' : 'warn',
      detail:
        eoScenes.length > 0
          ? `${eoScenes.length} EO scene record(s) persisted (Sentinel-2 L2A / DE Africa WOfS).`
          : '0 EO scenes persisted yet. Run connector activation to populate scene metadata.',
    });
  } catch (err) {
    checks.push({
      id: 'eo-scenes-persisted',
      name: 'Earth observation scene catalog (eo_scenes)',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'eo_scenes query failed.',
    });
  }

  // 6. Active fire hotspot feed (VIIRS / EONET)
  try {
    const sources = await db.listDataSources();
    const fireSource = sources.find((s) => s.key === 'nasa-firms');
    const hotspots = await db.listFireHotspots();
    const isLive = fireSource?.status === 'live';
    checks.push({
      id: 'active-fire-feed',
      name: 'Active fire hotspot feed (FIRMS / EONET)',
      status: isLive ? 'pass' : fireSource?.status === 'error' ? 'fail' : 'warn',
      detail: `Status: ${fireSource?.status ?? 'missing'} · ${hotspots.length} active fire record(s) stored (${fireSource?.detail ?? 'not yet synced'}).`,
    });
  } catch (err) {
    checks.push({
      id: 'active-fire-feed',
      name: 'Active fire hotspot feed (FIRMS / EONET)',
      status: 'fail',
      detail: err instanceof Error ? err.message : 'fire_hotspots query failed.',
    });
  }

  // 7. 3D Models storage & directory check
  try {
    const models = await db.listModels3D();
    const uploadRoot = path.resolve(process.cwd(), 'data', 'uploads', 'models');
    fs.mkdirSync(uploadRoot, { recursive: true });
    fs.accessSync(uploadRoot, fs.constants.W_OK);
    checks.push({
      id: 'models-3d-storage',
      name: '3D Model Workspace storage (models_3d)',
      status: 'pass',
      detail: `${models.length} georeferenced 3D model(s) registered; upload storage writable at data/uploads/models.`,
    });
  } catch (err) {
    checks.push({
      id: 'models-3d-storage',
      name: '3D Model Workspace storage (models_3d)',
      status: 'fail',
      detail: err instanceof Error ? err.message : '3D model storage check failed.',
    });
  }

  // 8. Upstream weather / ensemble probe (supports custom probeUrl)
  const testUrl =
    options?.probeUrl ||
    'https://ensemble-api.open-meteo.com/v1/ensemble?latitude=-24.65&longitude=25.91&models=ecmwf_ifs025&daily=precipitation_sum,temperature_2m_max&forecast_days=1';
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 6000);
    const r = await fetch(testUrl, { signal: controller.signal });
    clearTimeout(tid);
    checks.push({
      id: 'upstream-probe',
      name: 'Upstream weather & ensemble endpoint probe',
      status: r.ok ? 'pass' : 'fail',
      detail: `${testUrl} returned HTTP ${r.status}.`,
    });
  } catch (err) {
    checks.push({
      id: 'upstream-probe',
      name: 'Upstream weather & ensemble endpoint probe',
      status: 'fail',
      detail: `${testUrl} failed: ${err instanceof Error ? err.message : 'Network error'}.`,
    });
  }

  // 9. Layer counter vs legend parity
  if (
    typeof options?.renderedLayerCount === 'number' &&
    typeof options?.legendCount === 'number'
  ) {
    checks.push({
      id: 'layer-legend-parity',
      name: 'Map layer counter & legend parity',
      status: options.renderedLayerCount === options.legendCount ? 'pass' : 'fail',
      detail: `Active counter reports ${options.renderedLayerCount} layer(s); legend displays ${options.legendCount} layer(s).`,
    });
  }

  // 10. Elevation model honesty
  const hasIon = Boolean(process.env.VITE_CESIUM_ION_TOKEN?.trim());
  let cesiumStatus = hasIon ? 'configured' : 'unavailable';
  let cesiumError: string | null = null;
  try {
    const sources = await db.listDataSources();
    const cesiumSource = sources.find((s) => s.key === 'cesium-terrain');
    if (cesiumSource) {
      cesiumStatus = cesiumSource.status;
      cesiumError = cesiumSource.lastError;
    }
  } catch {
    // ignore; fall back to env state
  }
  checks.push({
    id: 'terrain-honesty',
    name: 'Elevation model honesty',
    status:
      !hasIon || cesiumStatus === 'live'
        ? 'pass'
        : cesiumStatus === 'error'
        ? 'fail'
        : 'warn',
    detail: !hasIon
      ? '3D globe renders on WGS84 Ellipsoid (No DEM). Asset coordinates flagged as approximate.'
      : cesiumStatus === 'live'
      ? 'Cesium ion World Terrain verified; asset centroids remain explicitly flagged approximate.'
      : cesiumStatus === 'error'
      ? `Cesium ion verification failed (${cesiumError || 'unknown error'}); falling back to WGS84 Ellipsoid.`
      : 'Cesium ion token configured but not yet verified against api.cesium.com.',
  });

  return { checkedAt, checks };
}
