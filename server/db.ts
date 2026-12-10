import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AlertLogRecord,
  AlertSeverity,
  AlertStatus,
  AssetObservation,
  AssetRiskScore,
  ConnectorStatusItem,
  Era5BaselinePoint,
  IngestRunRecord,
  OverviewPayload,
  PolygonLayerId,
  PolygonRiskRecord,
  RiskLevel,
  SimulationDayAssetPoint,
  SimulationParams,
  SimulationRunRecord,
  TwinAsset,
  UnifiedAlert,
} from '../src/types/gcdtp.ts';

export const SEEDED_ASSETS: Omit<TwinAsset, 'updatedAt'>[] = [
  {
    id: 'ENG-001',
    name: 'Morupule B Power Station',
    sector: 'Energy / Thermal',
    type: 'Thermal Power Complex',
    location: 'Palapye, Central District',
    lat: -22.5167,
    lon: 27.1167,
    coordApprox: true,
    floodSensitivity: 0.75,
    droughtSensitivity: 1.05,
    heatSensitivity: 1.25,
    soilCapacityMm: 110,
    floodThresholdMm: 60,
    heatThresholdC: 35,
    sensitivityIsPlaceholder: true,
    notes: 'Air-cooled coal generation complex sensitive to ambient temperature spikes.',
  },
  {
    id: 'WAT-002',
    name: 'Gaborone Dam',
    sector: 'Water / Reservoir',
    type: 'Bulk Storage Reservoir',
    location: 'Gaborone, South-East District',
    lat: -24.7167,
    lon: 25.9167,
    coordApprox: true,
    floodSensitivity: 1.15,
    droughtSensitivity: 1.25,
    heatSensitivity: 0.95,
    soilCapacityMm: 130,
    floodThresholdMm: 48,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'Primary municipal reservoir fed by Notwane catchment inflows.',
  },
  {
    id: 'URB-003',
    name: 'Gaborone CBD',
    sector: 'Urban / District',
    type: 'Metropolitan Core',
    location: 'Gaborone, South-East District',
    lat: -24.6541,
    lon: 25.9089,
    coordApprox: true,
    floodSensitivity: 1.3,
    droughtSensitivity: 0.85,
    heatSensitivity: 1.15,
    soilCapacityMm: 90,
    floodThresholdMm: 42,
    heatThresholdC: 35,
    sensitivityIsPlaceholder: true,
    notes: 'High impervious surface fraction amplifying flash-runoff and urban heat.',
  },
  {
    id: 'WAT-004',
    name: 'Notwane Catchment',
    sector: 'Water / Basin',
    type: 'HydroBASINS Upstream Sub-basin',
    location: 'South-East District, Botswana',
    lat: -24.85,
    lon: 25.78,
    coordApprox: true,
    floodSensitivity: 1.2,
    droughtSensitivity: 1.15,
    heatSensitivity: 0.9,
    soilCapacityMm: 140,
    floodThresholdMm: 46,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'Upstream drainage contributing area to Gaborone Dam.',
  },
  {
    id: 'URB-005',
    name: 'Francistown Hub',
    sector: 'Urban / Logistics',
    type: 'Northern Urban Corridor',
    location: 'Francistown, North-East District',
    lat: -21.17,
    lon: 27.51,
    coordApprox: true,
    floodSensitivity: 1.1,
    droughtSensitivity: 0.95,
    heatSensitivity: 1.1,
    soilCapacityMm: 100,
    floodThresholdMm: 50,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'Northern rail and road interchange near Tati river confluence.',
  },
  {
    id: 'MIN-006',
    name: 'Orapa Diamond Mine',
    sector: 'Mining',
    type: 'Open-Pit Mining Complex',
    location: 'Boteti District, Botswana',
    lat: -21.3,
    lon: 25.37,
    coordApprox: true,
    floodSensitivity: 0.7,
    droughtSensitivity: 1.1,
    heatSensitivity: 1.15,
    soilCapacityMm: 115,
    floodThresholdMm: 65,
    heatThresholdC: 37,
    sensitivityIsPlaceholder: true,
    notes: 'Semi-arid extraction complex reliant on groundwater and dewatering control.',
  },
  {
    id: 'MIN-007',
    name: 'Jwaneng Diamond Mine',
    sector: 'Mining',
    type: 'Open-Pit Mining Complex',
    location: 'Southern District, Botswana',
    lat: -24.6,
    lon: 24.7,
    coordApprox: true,
    floodSensitivity: 0.6,
    droughtSensitivity: 1.15,
    heatSensitivity: 1.1,
    soilCapacityMm: 115,
    floodThresholdMm: 65,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'High-value industrial mine in arid Kalahari fringe basin.',
  },
  {
    id: 'ECO-008',
    name: 'Maun / Okavango Delta',
    sector: 'Ecology / Tourism',
    type: 'Alluvial Wetland Basin',
    location: 'Ngamiland, Botswana',
    lat: -19.98,
    lon: 23.42,
    coordApprox: true,
    floodSensitivity: 1.05,
    droughtSensitivity: 1.2,
    heatSensitivity: 1.0,
    soilCapacityMm: 150,
    floodThresholdMm: 52,
    heatThresholdC: 37,
    sensitivityIsPlaceholder: true,
    notes: 'Seasonal flood-pulse wetland ecosystem and regional tourism gateway.',
  },
  {
    id: 'ECO-009',
    name: 'Chobe / Kasane Basin',
    sector: 'Ecology / River',
    type: 'Riparian Floodplain',
    location: 'Chobe District, Botswana',
    lat: -17.8,
    lon: 25.15,
    coordApprox: true,
    floodSensitivity: 1.2,
    droughtSensitivity: 1.0,
    heatSensitivity: 0.95,
    soilCapacityMm: 145,
    floodThresholdMm: 50,
    heatThresholdC: 37,
    sensitivityIsPlaceholder: true,
    notes: 'Riparian treatment and wetland corridor on the Chobe-Zambezi confluence.',
  },
  {
    id: 'TRN-010',
    name: 'Kazungula Bridge Corridor',
    sector: 'Transport / Border',
    type: 'SADC Transboundary Crossing',
    location: 'Chobe, Botswana / Zambia',
    lat: -17.7886,
    lon: 25.2586,
    coordApprox: true,
    floodSensitivity: 1.1,
    droughtSensitivity: 0.75,
    heatSensitivity: 1.05,
    soilCapacityMm: 105,
    floodThresholdMm: 52,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'Strategic north-south SADC road-rail river crossing over the Zambezi.',
  },
];

let dbInstance: DatabaseSync | null = null;

export function getDbPath(): string {
  return process.env.GCDTP_DB_PATH || path.resolve(process.cwd(), 'data', 'gcdtp.db');
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sector TEXT NOT NULL,
      type TEXT NOT NULL,
      location TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      coordApprox INTEGER NOT NULL DEFAULT 1,
      floodSensitivity REAL NOT NULL,
      droughtSensitivity REAL NOT NULL,
      heatSensitivity REAL NOT NULL,
      soilCapacityMm REAL NOT NULL,
      floodThresholdMm REAL NOT NULL,
      heatThresholdC REAL NOT NULL,
      sensitivityIsPlaceholder INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assetId TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      isForecast INTEGER NOT NULL DEFAULT 0,
      precipMm REAL,
      tempMaxC REAL,
      tempMinC REAL,
      et0Mm REAL,
      windMaxKmh REAL,
      riverDischargeM3s REAL,
      source TEXT NOT NULL,
      fetchedAt TEXT NOT NULL,
      UNIQUE(assetId, date)
    );

    CREATE TABLE IF NOT EXISTS risk_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assetId TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      isForecast INTEGER NOT NULL DEFAULT 0,
      waterStoreMm REAL NOT NULL,
      floodIndex INTEGER NOT NULL,
      droughtIndex INTEGER NOT NULL,
      heatIndex INTEGER NOT NULL,
      compositeRisk INTEGER NOT NULL,
      riskLevel TEXT NOT NULL,
      computedAt TEXT NOT NULL,
      UNIQUE(assetId, date)
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      assetId TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      assetName TEXT NOT NULL,
      hazard TEXT NOT NULL,
      severity TEXT NOT NULL,
      riskIndex INTEGER NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      source TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS simulation_runs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      scope TEXT NOT NULL,
      targetAssetId TEXT,
      paramsJson TEXT NOT NULL,
      summaryJson TEXT NOT NULL,
      resultsJson TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ingest_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL,
      sourcesJson TEXT NOT NULL,
      rowsUpserted INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      startedAt TEXT NOT NULL,
      finishedAt TEXT
    );

    CREATE TABLE IF NOT EXISTS polygon_risk (
      polygonId TEXT NOT NULL,
      layer TEXT NOT NULL,
      date TEXT NOT NULL,
      flood INTEGER NOT NULL,
      drought INTEGER NOT NULL,
      heat INTEGER NOT NULL,
      composite INTEGER NOT NULL DEFAULT 0,
      precipMm REAL,
      tempMaxC REAL,
      et0Mm REAL,
      soilMoisture REAL,
      dischargeM3s REAL,
      anomalyC REAL,
      spi REAL,
      inflowM3s REAL,
      waterStoreMm REAL,
      source TEXT NOT NULL,
      fetchedAt TEXT NOT NULL,
      PRIMARY KEY (polygonId, layer, date)
    );

    CREATE INDEX IF NOT EXISTS idx_polygon_risk_layer_date ON polygon_risk(layer, date);

    CREATE TABLE IF NOT EXISTS era5_baseline (
      regionKey TEXT NOT NULL,
      doy INTEGER NOT NULL,
      tempMaxMeanC REAL NOT NULL,
      tempMaxStdC REAL NOT NULL,
      precip30dMeanMm REAL NOT NULL,
      precip30dStdMm REAL NOT NULL,
      source TEXT NOT NULL,
      fetchedAt TEXT NOT NULL,
      PRIMARY KEY (regionKey, doy)
    );

    CREATE TABLE IF NOT EXISTS alert_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alertId TEXT NOT NULL,
      assetId TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL
    );
  `);

  seedInitialAssets(db);
  dbInstance = db;
  return db;
}

function seedInitialAssets(db: DatabaseSync): void {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM assets').get() as { cnt: number };
  if (existing && existing.cnt >= SEEDED_ASSETS.length) return;
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO assets (
      id, name, sector, type, location, lat, lon, coordApprox,
      floodSensitivity, droughtSensitivity, heatSensitivity,
      soilCapacityMm, floodThresholdMm, heatThresholdC,
      sensitivityIsPlaceholder, notes, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `);

  for (const a of SEEDED_ASSETS) {
    stmt.run(
      a.id,
      a.name,
      a.sector,
      a.type,
      a.location,
      a.lat,
      a.lon,
      a.coordApprox ? 1 : 0,
      a.floodSensitivity,
      a.droughtSensitivity,
      a.heatSensitivity,
      a.soilCapacityMm,
      a.floodThresholdMm,
      a.heatThresholdC,
      a.sensitivityIsPlaceholder ? 1 : 0,
      a.notes,
      now
    );
  }
}

export function listAssets(): TwinAsset[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM assets ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    sector: String(r.sector),
    type: String(r.type),
    location: String(r.location),
    lat: Number(r.lat),
    lon: Number(r.lon),
    coordApprox: Boolean(r.coordApprox),
    floodSensitivity: Number(r.floodSensitivity),
    droughtSensitivity: Number(r.droughtSensitivity),
    heatSensitivity: Number(r.heatSensitivity),
    soilCapacityMm: Number(r.soilCapacityMm),
    floodThresholdMm: Number(r.floodThresholdMm),
    heatThresholdC: Number(r.heatThresholdC),
    sensitivityIsPlaceholder: Boolean(r.sensitivityIsPlaceholder),
    notes: String(r.notes || ''),
    updatedAt: String(r.updatedAt),
  }));
}

export function updateAssetSensitivity(
  assetId: string,
  patch: Partial<{
    floodSensitivity: number;
    droughtSensitivity: number;
    heatSensitivity: number;
    soilCapacityMm: number;
    floodThresholdMm: number;
    heatThresholdC: number;
    notes: string;
  }>
): TwinAsset | null {
  const db = getDb();
  const current = listAssets().find((a) => a.id === assetId);
  if (!current) return null;

  const clampSens = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0.2, Math.min(2.5, v)) : fallback;

  const updated = {
    floodSensitivity: clampSens(patch.floodSensitivity, current.floodSensitivity),
    droughtSensitivity: clampSens(patch.droughtSensitivity, current.droughtSensitivity),
    heatSensitivity: clampSens(patch.heatSensitivity, current.heatSensitivity),
    soilCapacityMm:
      typeof patch.soilCapacityMm === 'number' && Number.isFinite(patch.soilCapacityMm)
        ? Math.max(30, Math.min(400, patch.soilCapacityMm))
        : current.soilCapacityMm,
    floodThresholdMm:
      typeof patch.floodThresholdMm === 'number' && Number.isFinite(patch.floodThresholdMm)
        ? Math.max(15, Math.min(150, patch.floodThresholdMm))
        : current.floodThresholdMm,
    heatThresholdC:
      typeof patch.heatThresholdC === 'number' && Number.isFinite(patch.heatThresholdC)
        ? Math.max(25, Math.min(48, patch.heatThresholdC))
        : current.heatThresholdC,
    notes: typeof patch.notes === 'string' ? patch.notes.slice(0, 400) : current.notes,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(`
    UPDATE assets SET
      floodSensitivity = ?,
      droughtSensitivity = ?,
      heatSensitivity = ?,
      soilCapacityMm = ?,
      floodThresholdMm = ?,
      heatThresholdC = ?,
      sensitivityIsPlaceholder = 0,
      notes = ?,
      updatedAt = ?
    WHERE id = ?
  `).run(
    updated.floodSensitivity,
    updated.droughtSensitivity,
    updated.heatSensitivity,
    updated.soilCapacityMm,
    updated.floodThresholdMm,
    updated.heatThresholdC,
    updated.notes,
    updated.updatedAt,
    assetId
  );

  return listAssets().find((a) => a.id === assetId) ?? null;
}

export function upsertObservationsAndScores(
  observations: AssetObservation[],
  scores: AssetRiskScore[]
): number {
  const db = getDb();
  const obsStmt = db.prepare(`
    INSERT INTO observations (
      assetId, date, isForecast, precipMm, tempMaxC, tempMinC,
      et0Mm, windMaxKmh, riverDischargeM3s, source, fetchedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(assetId, date) DO UPDATE SET
      isForecast = excluded.isForecast,
      precipMm = excluded.precipMm,
      tempMaxC = excluded.tempMaxC,
      tempMinC = excluded.tempMinC,
      et0Mm = excluded.et0Mm,
      windMaxKmh = excluded.windMaxKmh,
      riverDischargeM3s = excluded.riverDischargeM3s,
      source = excluded.source,
      fetchedAt = excluded.fetchedAt
  `);

  const scoreStmt = db.prepare(`
    INSERT INTO risk_scores (
      assetId, date, isForecast, waterStoreMm, floodIndex,
      droughtIndex, heatIndex, compositeRisk, riskLevel, computedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(assetId, date) DO UPDATE SET
      isForecast = excluded.isForecast,
      waterStoreMm = excluded.waterStoreMm,
      floodIndex = excluded.floodIndex,
      droughtIndex = excluded.droughtIndex,
      heatIndex = excluded.heatIndex,
      compositeRisk = excluded.compositeRisk,
      riskLevel = excluded.riskLevel,
      computedAt = excluded.computedAt
  `);

  db.exec('BEGIN;');
  try {
    for (const obs of observations) {
      obsStmt.run(
        obs.assetId,
        obs.date,
        obs.isForecast ? 1 : 0,
        obs.precipMm,
        obs.tempMaxC,
        obs.tempMinC,
        obs.et0Mm,
        obs.windMaxKmh,
        obs.riverDischargeM3s,
        obs.source,
        obs.fetchedAt
      );
    }
    for (const sc of scores) {
      scoreStmt.run(
        sc.assetId,
        sc.date,
        sc.isForecast ? 1 : 0,
        sc.waterStoreMm,
        sc.floodIndex,
        sc.droughtIndex,
        sc.heatIndex,
        sc.compositeRisk,
        sc.riskLevel,
        sc.computedAt
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return observations.length;
}

export function syncAlertsFromRiskScores(
  assets: TwinAsset[],
  scores: AssetRiskScore[]
): UnifiedAlert[] {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  const existingRows = db.prepare('SELECT * FROM alerts').all() as Array<Record<string, unknown>>;
  const existingById = new Map<string, UnifiedAlert>();
  for (const r of existingRows) {
    existingById.set(String(r.id), {
      id: String(r.id),
      assetId: String(r.assetId),
      assetName: String(r.assetName),
      hazard: String(r.hazard),
      severity: String(r.severity) as AlertSeverity,
      riskIndex: Number(r.riskIndex),
      message: String(r.message),
      status: String(r.status) as AlertStatus,
      createdAt: String(r.createdAt),
      updatedAt: String(r.updatedAt),
    });
  }

  const upsertStmt = db.prepare(`
    INSERT INTO alerts (
      id, assetId, assetName, hazard, severity, riskIndex,
      message, status, source, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      hazard = excluded.hazard,
      severity = excluded.severity,
      riskIndex = excluded.riskIndex,
      message = excluded.message,
      status = excluded.status,
      updatedAt = excluded.updatedAt
  `);

  for (const asset of assets) {
    const windowScores = scores.filter(
      (s) => s.assetId === asset.id && s.date >= today
    );
    if (windowScores.length === 0) continue;

    let peak = windowScores[0];
    for (const s of windowScores) {
      if (s.compositeRisk > peak.compositeRisk) peak = s;
    }

    const alertId = `auto-${asset.id}`;
    const existing = existingById.get(alertId);

    const dominantHazard =
      peak.floodIndex >= peak.droughtIndex && peak.floodIndex >= peak.heatIndex
        ? 'Flood & Runoff'
        : peak.droughtIndex >= peak.heatIndex
        ? 'Drought & Moisture Deficit'
        : 'Thermal Heat Stress';

    if (peak.compositeRisk >= 55) {
      const severity: AlertSeverity = peak.compositeRisk >= 75 ? 'critical' : 'high';
      const nextStatus: AlertStatus =
        existing && existing.status === 'acknowledged' ? 'acknowledged' : 'open';
      const msg = `${dominantHazard} outlook reached ${peak.compositeRisk}/100 on ${peak.date} (Water store ${peak.waterStoreMm} mm).`;

      upsertStmt.run(
        alertId,
        asset.id,
        asset.name,
        dominantHazard,
        severity,
        peak.compositeRisk,
        msg,
        nextStatus,
        'risk-engine',
        existing?.createdAt ?? nowIso,
        nowIso
      );
    } else if (existing && existing.status !== 'resolved') {
      upsertStmt.run(
        alertId,
        asset.id,
        asset.name,
        dominantHazard,
        peak.riskLevel as AlertSeverity,
        peak.compositeRisk,
        `Risk outlook subsided to ${peak.compositeRisk}/100 (${peak.riskLevel}); auto-resolved.`,
        'resolved',
        'risk-engine',
        existing.createdAt,
        nowIso
      );
      insertAlertLog(
        alertId,
        asset.id,
        'auto-resolved',
        'risk-engine',
        `Risk dropped below 55/100 threshold (peak ${peak.compositeRisk}/100).`
      );
    }
  }

  return listAlerts();
}

export function listAlerts(): UnifiedAlert[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM alerts ORDER BY
       CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
       riskIndex DESC, updatedAt DESC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    assetId: String(r.assetId),
    assetName: String(r.assetName),
    hazard: String(r.hazard),
    severity: String(r.severity) as AlertSeverity,
    riskIndex: Number(r.riskIndex),
    message: String(r.message),
    status: String(r.status) as AlertStatus,
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  }));
}

export function insertAlertLog(
  alertId: string,
  assetId: string,
  action: AlertLogRecord['action'],
  actor: string,
  note: string
): AlertLogRecord {
  const db = getDb();
  const createdAt = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO alert_logs (alertId, assetId, action, actor, note, createdAt)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(alertId, assetId, action, actor.slice(0, 80), note.slice(0, 300), createdAt);
  return {
    id: Number(info.lastInsertRowid),
    alertId,
    assetId,
    action,
    actor,
    note,
    createdAt,
  };
}

export function listAlertLogs(limit = 50): AlertLogRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM alert_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    alertId: String(r.alertId),
    assetId: String(r.assetId),
    action: String(r.action) as AlertLogRecord['action'],
    actor: String(r.actor),
    note: String(r.note || ''),
    createdAt: String(r.createdAt),
  }));
}

export function updateAlertStatusInDb(
  id: string,
  status: AlertStatus,
  actor = 'Operator',
  note = ''
): UnifiedAlert | null {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const existing = listAlerts().find((a) => a.id === id);
  if (!existing) return null;
  const info = db
    .prepare('UPDATE alerts SET status = ?, updatedAt = ? WHERE id = ?')
    .run(status, nowIso, id);
  if (!info.changes) return null;
  insertAlertLog(id, existing.assetId, status, actor || 'Operator', note || `Marked ${status}`);
  return listAlerts().find((a) => a.id === id) ?? null;
}

export function upsertPolygonRisks(rows: PolygonRiskRecord[]): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO polygon_risk (
      polygonId, layer, date, flood, drought, heat, composite,
      precipMm, tempMaxC, et0Mm, soilMoisture, dischargeM3s,
      anomalyC, spi, inflowM3s, waterStoreMm, source, fetchedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(polygonId, layer, date) DO UPDATE SET
      flood = excluded.flood,
      drought = excluded.drought,
      heat = excluded.heat,
      composite = excluded.composite,
      precipMm = excluded.precipMm,
      tempMaxC = excluded.tempMaxC,
      et0Mm = excluded.et0Mm,
      soilMoisture = excluded.soilMoisture,
      dischargeM3s = excluded.dischargeM3s,
      anomalyC = excluded.anomalyC,
      spi = excluded.spi,
      inflowM3s = excluded.inflowM3s,
      waterStoreMm = excluded.waterStoreMm,
      source = excluded.source,
      fetchedAt = excluded.fetchedAt
  `);

  db.exec('BEGIN;');
  try {
    for (const r of rows) {
      stmt.run(
        r.polygonId,
        r.layer,
        r.date,
        r.flood,
        r.drought,
        r.heat,
        r.composite,
        r.precipMm,
        r.tempMaxC,
        r.et0Mm,
        r.soilMoisture,
        r.dischargeM3s,
        r.anomalyC,
        r.spi,
        r.inflowM3s,
        r.waterStoreMm,
        r.source,
        r.fetchedAt
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return rows.length;
}

export function listPolygonRiskDates(layer: PolygonLayerId): string[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT DISTINCT date FROM polygon_risk WHERE layer = ? ORDER BY date ASC')
    .all(layer) as Array<{ date: string }>;
  return rows.map((r) => String(r.date));
}

export function getPolygonRiskStats(): { count: number; latestFetchedAt: string | null } {
  const db = getDb();
  const row = db
    .prepare('SELECT COUNT(*) as cnt, MAX(fetchedAt) as latestFetchedAt FROM polygon_risk')
    .get() as { cnt: number; latestFetchedAt: string | null };
  return {
    count: Number(row?.cnt ?? 0),
    latestFetchedAt: row?.latestFetchedAt ? String(row.latestFetchedAt) : null,
  };
}

export function listPolygonRisks(layer: PolygonLayerId, date?: string): PolygonRiskRecord[] {
  const db = getDb();
  const rows = (
    date
      ? db
          .prepare('SELECT * FROM polygon_risk WHERE layer = ? AND date = ? ORDER BY polygonId ASC')
          .all(layer, date)
      : db
          .prepare('SELECT * FROM polygon_risk WHERE layer = ? ORDER BY date ASC, polygonId ASC')
          .all(layer)
  ) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    polygonId: String(r.polygonId),
    layer: String(r.layer) as PolygonLayerId,
    date: String(r.date),
    flood: Number(r.flood),
    drought: Number(r.drought),
    heat: Number(r.heat),
    composite: Number(r.composite),
    precipMm: r.precipMm === null ? null : Number(r.precipMm),
    tempMaxC: r.tempMaxC === null ? null : Number(r.tempMaxC),
    et0Mm: r.et0Mm === null ? null : Number(r.et0Mm),
    soilMoisture: r.soilMoisture === null ? null : Number(r.soilMoisture),
    dischargeM3s: r.dischargeM3s === null ? null : Number(r.dischargeM3s),
    anomalyC: r.anomalyC === null ? null : Number(r.anomalyC),
    spi: r.spi === null ? null : Number(r.spi),
    inflowM3s: r.inflowM3s === null ? null : Number(r.inflowM3s),
    waterStoreMm: r.waterStoreMm === null ? null : Number(r.waterStoreMm),
    source: String(r.source),
    fetchedAt: String(r.fetchedAt),
  }));
}

export function upsertEra5Baselines(rows: Era5BaselinePoint[]): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO era5_baseline (
      regionKey, doy, tempMaxMeanC, tempMaxStdC, precip30dMeanMm, precip30dStdMm, source, fetchedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(regionKey, doy) DO UPDATE SET
      tempMaxMeanC = excluded.tempMaxMeanC,
      tempMaxStdC = excluded.tempMaxStdC,
      precip30dMeanMm = excluded.precip30dMeanMm,
      precip30dStdMm = excluded.precip30dStdMm,
      source = excluded.source,
      fetchedAt = excluded.fetchedAt
  `);
  db.exec('BEGIN;');
  try {
    for (const r of rows) {
      stmt.run(
        r.regionKey,
        r.doy,
        r.tempMaxMeanC,
        r.tempMaxStdC,
        r.precip30dMeanMm,
        r.precip30dStdMm,
        r.source,
        r.fetchedAt
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return rows.length;
}

export function listEra5Baselines(): Era5BaselinePoint[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM era5_baseline').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    regionKey: String(r.regionKey),
    doy: Number(r.doy),
    tempMaxMeanC: Number(r.tempMaxMeanC),
    tempMaxStdC: Number(r.tempMaxStdC),
    precip30dMeanMm: Number(r.precip30dMeanMm),
    precip30dStdMm: Number(r.precip30dStdMm),
    source: String(r.source),
    fetchedAt: String(r.fetchedAt),
  }));
}

export function countEra5Baselines(): number {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) as cnt FROM era5_baseline').get() as { cnt: number };
  return Number(row?.cnt ?? 0);
}

export function insertIngestRun(
  status: IngestRunRecord['status'],
  sources: Record<string, string>,
  rowsUpserted: number,
  error: string | null,
  startedAt: string,
  finishedAt: string | null
): IngestRunRecord {
  const db = getDb();
  const res = db
    .prepare(
      `INSERT INTO ingest_runs (status, sourcesJson, rowsUpserted, error, startedAt, finishedAt)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(status, JSON.stringify(sources), rowsUpserted, error, startedAt, finishedAt);
  return {
    id: Number(res.lastInsertRowid),
    status,
    sources,
    rowsUpserted,
    error,
    startedAt,
    finishedAt,
  };
}

export function getLastIngestRun(): IngestRunRecord | null {
  const db = getDb();
  const r = db
    .prepare('SELECT * FROM ingest_runs ORDER BY id DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined;
  if (!r) return null;
  let sources: Record<string, string> = {};
  try {
    sources = JSON.parse(String(r.sourcesJson || '{}'));
  } catch {
    sources = {};
  }
  return {
    id: Number(r.id),
    status: String(r.status) as IngestRunRecord['status'],
    sources,
    rowsUpserted: Number(r.rowsUpserted),
    error: r.error ? String(r.error) : null,
    startedAt: String(r.startedAt),
    finishedAt: r.finishedAt ? String(r.finishedAt) : null,
  };
}

export function saveSimulationRun(record: {
  id: string;
  name: string;
  scope: 'portfolio' | 'asset';
  targetAssetId: string | null;
  params: SimulationParams;
  summary: SimulationRunRecord['summary'];
  results: SimulationDayAssetPoint[];
}): SimulationRunRecord {
  const db = getDb();
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO simulation_runs (id, name, scope, targetAssetId, paramsJson, summaryJson, resultsJson, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.id,
    record.name,
    record.scope,
    record.targetAssetId,
    JSON.stringify(record.params),
    JSON.stringify(record.summary),
    JSON.stringify(record.results),
    createdAt
  );
  return { ...record, createdAt };
}

export function listSimulationRuns(limit = 20): SimulationRunRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM simulation_runs ORDER BY createdAt DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    scope: String(r.scope) as 'portfolio' | 'asset',
    targetAssetId: r.targetAssetId ? String(r.targetAssetId) : null,
    params: JSON.parse(String(r.paramsJson)),
    summary: JSON.parse(String(r.summaryJson)),
    results: JSON.parse(String(r.resultsJson)),
    createdAt: String(r.createdAt),
  }));
}

export function listObservations(assetId?: string): AssetObservation[] {
  const db = getDb();
  const rows = (
    assetId
      ? db.prepare('SELECT * FROM observations WHERE assetId = ? ORDER BY date ASC').all(assetId)
      : db.prepare('SELECT * FROM observations ORDER BY assetId ASC, date ASC').all()
  ) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    assetId: String(r.assetId),
    date: String(r.date),
    isForecast: Boolean(r.isForecast),
    precipMm: r.precipMm === null ? null : Number(r.precipMm),
    tempMaxC: r.tempMaxC === null ? null : Number(r.tempMaxC),
    tempMinC: r.tempMinC === null ? null : Number(r.tempMinC),
    et0Mm: r.et0Mm === null ? null : Number(r.et0Mm),
    windMaxKmh: r.windMaxKmh === null ? null : Number(r.windMaxKmh),
    riverDischargeM3s: r.riverDischargeM3s === null ? null : Number(r.riverDischargeM3s),
    source: String(r.source),
    fetchedAt: String(r.fetchedAt),
  }));
}

export function listRiskScores(assetId?: string): AssetRiskScore[] {
  const db = getDb();
  const rows = (
    assetId
      ? db.prepare('SELECT * FROM risk_scores WHERE assetId = ? ORDER BY date ASC').all(assetId)
      : db.prepare('SELECT * FROM risk_scores ORDER BY assetId ASC, date ASC').all()
  ) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    assetId: String(r.assetId),
    date: String(r.date),
    isForecast: Boolean(r.isForecast),
    waterStoreMm: Number(r.waterStoreMm),
    floodIndex: Number(r.floodIndex),
    droughtIndex: Number(r.droughtIndex),
    heatIndex: Number(r.heatIndex),
    compositeRisk: Number(r.compositeRisk),
    riskLevel: String(r.riskLevel) as RiskLevel,
    computedAt: String(r.computedAt),
  }));
}

export function getOverviewPayload(): OverviewPayload {
  const assets = listAssets();
  const allObs = listObservations();
  const allScores = listRiskScores();
  const alerts = listAlerts();
  const lastIngest = getLastIngestRun();

  const observationsByAsset: Record<string, AssetObservation[]> = {};
  const scoresByAsset: Record<string, AssetRiskScore[]> = {};
  const latestScores: Record<string, AssetRiskScore> = {};

  for (const a of assets) {
    observationsByAsset[a.id] = [];
    scoresByAsset[a.id] = [];
  }

  for (const obs of allObs) {
    if (!observationsByAsset[obs.assetId]) observationsByAsset[obs.assetId] = [];
    observationsByAsset[obs.assetId].push(obs);
  }

  const today = new Date().toISOString().slice(0, 10);
  for (const sc of allScores) {
    if (!scoresByAsset[sc.assetId]) scoresByAsset[sc.assetId] = [];
    scoresByAsset[sc.assetId].push(sc);
  }

  for (const a of assets) {
    const list = scoresByAsset[a.id] || [];
    if (list.length > 0) {
      const todayOrPrior = list.filter((s) => s.date <= today);
      latestScores[a.id] = todayOrPrior.length > 0 ? todayOrPrior[todayOrPrior.length - 1] : list[0];
    }
  }

  const sourcesList = Array.from(new Set(allObs.map((o) => o.source)));
  let syncMode: OverviewPayload['syncMode'] = 'no-data';
  if (allObs.length > 0) {
    const hasOpenMeteo = sourcesList.some((s) => s.includes('open-meteo'));
    const hasSynthetic = sourcesList.some((s) => s.includes('synthetic'));
    const hasFlood = lastIngest?.sources?.['open-meteo-flood'] === 'live';
    if (hasSynthetic && !hasOpenMeteo) syncMode = 'synthetic';
    else if (hasOpenMeteo && (hasFlood || !hasSynthetic)) syncMode = 'live';
    else syncMode = 'mixed';
  }

  const connectors: ConnectorStatusItem[] = [
    {
      id: 'open-meteo-forecast',
      name: 'Open-Meteo Weather Forecast',
      category: 'Weather & ET₀',
      status:
        lastIngest?.sources?.['open-meteo-forecast'] === 'live'
          ? 'live'
          : lastIngest?.sources?.['open-meteo-forecast'] === 'unavailable'
          ? 'unavailable'
          : allObs.length > 0
          ? 'mixed'
          : 'unavailable',
      lastSync: lastIngest?.finishedAt ?? null,
      url: 'https://api.open-meteo.com/v1/forecast',
      detail: '14-day observed history + 8-day forecast (precip, tmax, tmin, ET₀, wind) across all 10 assets.',
    },
    {
      id: 'open-meteo-flood',
      name: 'Open-Meteo GloFAS Flood API',
      category: 'River Discharge',
      status:
        lastIngest?.sources?.['open-meteo-flood'] === 'live'
          ? 'live'
          : lastIngest?.sources?.['open-meteo-flood'] === 'unavailable'
          ? 'unavailable'
          : 'unavailable',
      lastSync: lastIngest?.finishedAt ?? null,
      url: 'https://flood-api.open-meteo.com/v1/flood',
      detail: 'Daily modelled river discharge (m³/s) for river and basin assets.',
    },
    {
      id: 'pc-sentinel2',
      name: 'Planetary Computer Sentinel-2 L2A',
      category: 'Earth Observation',
      status: 'planned',
      lastSync: null,
      url: 'https://planetarycomputer.microsoft.com/api/stac/v1/search',
      detail: 'On-demand AOI optical & NDVI map layer; planned for automated time-series ingestion.',
    },
    {
      id: 'dea-wofs',
      name: 'Digital Earth Africa WOfS',
      category: 'Surface Water',
      status: 'planned',
      lastSync: null,
      url: 'https://explorer.digitalearth.africa/stac/search',
      detail: 'On-demand Gaborone Dam & Notwane observed water tiles; planned for automated timeseries.',
    },
    {
      id: 'nasa-firms',
      name: 'NASA FIRMS Active Fire',
      category: 'Thermal / Wildfire',
      status: 'planned',
      lastSync: null,
      url: 'https://firms.modaps.eosdis.nasa.gov/api/',
      detail: 'Planned thermal anomaly hotspot connector (requires FIRMS_MAP_KEY).',
    },
    {
      id: 'dem-elevation',
      name: 'Copernicus / SRTM DEM',
      category: 'Terrain / Elevation',
      status: 'planned',
      lastSync: null,
      url: 'https://portal.opentopography.org/',
      detail: 'Not connected; 3D viewer honestly operates on WGS84 Ellipsoid (No DEM).',
    },
  ];

  return {
    syncMode,
    lastSyncAt: lastIngest?.finishedAt ?? null,
    assets,
    latestScores,
    observationsByAsset,
    scoresByAsset,
    alerts,
    lastIngest,
    connectors,
  };
}
