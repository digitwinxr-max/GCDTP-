#!/usr/bin/env node
/**
 * End-to-end API smoke test for DigiTwin XR — GCDTP.
 * Usage: node scripts/smoke-test.mjs
 * Optional: SMOKE_BASE_URL=http://127.0.0.1:3000
 */

const BASE = (process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
// Live upstream conditions that are outside this application's control (quota, outage).
// They are reported loudly at the end and never counted as passes or as regressions.
const externalUnavailable = [];
const OPERATOR_EMAIL = process.env.SMOKE_USER_EMAIL || 'operator@digitwin.local';
const INGEST_KEY = process.env.INGEST_KEY || '';

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function reqJson(path, init) {
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json response
  }
  return { status: res.status, ok: res.ok, text, json };
}

async function main() {
  console.log(`Running GCDTP API smoke tests against ${BASE}...`);

  // 1. Health
  const health = await reqJson('/api/health');
  assert(health.status === 200 && health.json?.ok === true, '/api/health must return 200 ok=true');
  assert(health.json.assetCount === 10, `expected 10 assets, got ${health.json.assetCount}`);
  console.log('PASS /api/health');

  // 1b. Identity & RBAC check
  const meViewer = await reqJson('/api/me');
  assert(meViewer.status === 200 && meViewer.json?.role === 'viewer', '/api/me default must be viewer');
  const forbiddenPatch = await reqJson('/api/assets/URB-003', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ floodSensitivity: 1.42 }),
  });
  assert(forbiddenPatch.status === 403, `viewer PATCH /api/assets/:id must return 403, got ${forbiddenPatch.status}`);
  console.log('PASS /api/me + viewer 403');

  // 2. Deterministic idempotent ingest (2 runs, synthetic — no live upstream dependency).
  // Live Open-Meteo availability is checked separately in step 12 so an upstream quota
  // failure can never be mistaken for an ingest regression.
  const ingestHeaders = { 'Content-Type': 'application/json' };
  if (INGEST_KEY) ingestHeaders['x-ingest-key'] = INGEST_KEY;
  const ingestInit = {
    method: 'POST',
    headers: ingestHeaders,
    body: JSON.stringify({ forceSynthetic: true }),
  };
  // A startup/scheduled ingest may already be in flight; the route then returns that
  // shared run with skipped=true. Wait for our own run so the assertions observe the
  // synthetic path instead of a concurrent live run.
  const postSyntheticIngest = async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const res = await reqJson('/api/ingest', ingestInit);
      if (res.status !== 200 || res.json?.skipped !== true) return res;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error('ASSERTION FAILED: /api/ingest kept returning another in-flight run');
  };

  const ingest1 = await postSyntheticIngest();
  assert(ingest1.status === 200, `/api/ingest #1 failed (${ingest1.status}): ${ingest1.text.slice(0, 200)}`);
  assert(ingest1.json?.status === 'ok', `ingest #1 status must be ok, got ${ingest1.json?.status}`);
  assert(
    ingest1.json?.sources?.['open-meteo-forecast'] === 'synthetic',
    `ingest #1 must use the synthetic forecast path, got ${ingest1.json?.sources?.['open-meteo-forecast']}`
  );
  assert(
    Number.isFinite(ingest1.json?.rowsUpserted) && ingest1.json.rowsUpserted > 0,
    `ingest #1 must upsert rows, got ${ingest1.json?.rowsUpserted}`
  );
  assert(ingest1.json?.overview?.assets?.length === 10, 'ingest #1 must return the 10-asset overview');

  const ingest2 = await postSyntheticIngest();
  assert(ingest2.status === 200, `/api/ingest #2 failed (${ingest2.status}): ${ingest2.text.slice(0, 200)}`);
  assert(ingest2.json?.status === 'ok', `ingest #2 status must be ok, got ${ingest2.json?.status}`);
  assert(
    ingest1.json.rowsUpserted === ingest2.json.rowsUpserted,
    `ingest row count should match on repeat (${ingest1.json.rowsUpserted} vs ${ingest2.json.rowsUpserted})`
  );
  const ingestedObs = ingest2.json?.overview?.observationsByAsset?.['URB-003'] || [];
  assert(
    ingestedObs.length >= 20,
    `expected >=20 stored observations for URB-003 after ingest, got ${ingestedObs.length}`
  );
  console.log(
    `PASS /api/ingest idempotency (synthetic, ${ingest2.json.rowsUpserted} rows, ${ingestedObs.length} stored for URB-003)`
  );

  // 3. Overview
  const overview = await reqJson('/api/overview');
  assert(overview.status === 200 && overview.json?.assets?.length === 10, '/api/overview 10 assets');
  const firstObs = overview.json.observationsByAsset?.['URB-003'] || [];
  assert(firstObs.length >= 20, `expected >=20 observations for URB-003, got ${firstObs.length}`);
  console.log(`PASS /api/overview (syncMode=${overview.json.syncMode})`);

  // 4. Asset sensitivity patch & restore (requires operator+)
  const urbBefore = overview.json.assets.find((a) => a.id === 'URB-003');
  const origFlood = urbBefore.floodSensitivity;
  const patchUp = await reqJson('/api/assets/URB-003', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-dev-user': OPERATOR_EMAIL },
    body: JSON.stringify({ floodSensitivity: 1.42 }),
  });
  assert(
    patchUp.status === 200 && patchUp.json?.asset?.floodSensitivity === 1.42,
    `PATCH asset failed (${patchUp.status}; ensure OPERATOR_EMAILS includes ${OPERATOR_EMAIL})`
  );
  const patchBack = await reqJson('/api/assets/URB-003', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-dev-user': OPERATOR_EMAIL },
    body: JSON.stringify({ floodSensitivity: origFlood }),
  });
  assert(patchBack.status === 200, 'restore URB-003 sensitivity failed');
  console.log('PASS PATCH /api/assets/:id');

  // 5. Simulation Lab POST + GET
  const simPost = await reqJson('/api/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Smoke Test Storm',
      scope: 'portfolio',
      rainMmPerDay: 55,
      tempDeltaC: 0,
      durationDays: 3,
      horizonDays: 7,
    }),
  });
  assert(simPost.status === 200 && simPost.json?.run?.id, 'POST /api/simulate failed');
  const simGet = await reqJson('/api/simulate');
  assert(
    simGet.status === 200 && simGet.json?.runs?.some((r) => r.id === simPost.json.run.id),
    'GET /api/simulate missing newly persisted run'
  );
  console.log(`PASS POST+GET /api/simulate (peak=${simPost.json.run.summary.peakAssetId})`);

  // 6. Grounded Briefing (Asset + H3 Polygon)
  const brief = await reqJson('/api/briefing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      selectedAssetId: 'WAT-002',
      activeLayers: ['h3-drought'],
    }),
  });
  assert(brief.status === 200, `POST /api/briefing failed (${brief.status})`);
  assert(
    brief.json?.report?.includes('SITUATION') &&
      brief.json?.report?.includes('DECISION') &&
      brief.json?.report?.includes('ACTIONS'),
    'Briefing missing SITUATION/DECISION/ACTIONS'
  );
  assert(Array.isArray(brief.json?.facts) && brief.json.facts.length > 0, 'Briefing missing grounded facts');
  const firstHex = await reqJson('/api/polygons/risk?layer=h3-res4');
  const sampleHexId = firstHex.json?.rows?.[0]?.polygonId;
  if (sampleHexId) {
    const polyBrief = await reqJson('/api/briefing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        polygon: { layer: 'h3-res4', polygonId: sampleHexId, title: `H3 ${sampleHexId}` },
        activeLayers: ['h3-drought'],
      }),
    });
    assert(polyBrief.status === 200 && polyBrief.json?.facts?.some((f) => f.includes(sampleHexId)), 'Polygon briefing failed to ground H3 cell');
  }
  console.log(`PASS POST /api/briefing (source=${brief.json.source}, model=${brief.json.model})`);

  // 7. Audit + Broken Probe FAIL
  const auditOk = await reqJson('/api/audit?renderedLayerCount=1&legendCount=1');
  assert(auditOk.status === 200 && Array.isArray(auditOk.json?.checks), 'GET /api/audit failed');
  const auditFail = await reqJson(
    '/api/audit?renderedLayerCount=1&legendCount=1&probeUrl=http://127.0.0.1:59999/broken'
  );
  const probeCheck = auditFail.json?.checks?.find((c) => c.id === 'upstream-probe');
  assert(probeCheck?.status === 'fail', 'Broken probeUrl must return fail status');
  console.log('PASS GET /api/audit (healthy + broken probe FAIL)');

  // 8. Export CSV & JSON
  const exportCsv = await reqJson('/api/export?format=csv&assetId=URB-003');
  assert(exportCsv.status === 200 && exportCsv.text.startsWith('assetId,date,isForecast'), 'CSV export failed');
  const exportJson = await reqJson('/api/export?format=json&assetId=URB-003');
  assert(exportJson.status === 200 && Array.isArray(exportJson.json?.observations), 'JSON export failed');
  console.log('PASS GET /api/export (CSV + JSON)');

  // 9. Dataset Validation
  const validCsv = await reqJson('/api/datasets/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: 'ok.csv',
      format: 'csv',
      content: 'assetId,date,rain_mm\nURB-003,2026-12-08,12.5\n',
    }),
  });
  assert(validCsv.status === 200 && validCsv.json?.valid === true, 'Valid CSV check failed');

  const badCsv = await reqJson('/api/datasets/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: 'bad.csv',
      format: 'csv',
      content: 'assetId,date,rain_mm\nURB-003,2026-12-08\n',
    }),
  });
  assert(badCsv.status === 400 && badCsv.json?.valid === false, 'Malformed CSV should return 400');

  const badGeo = await reqJson('/api/datasets/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: 'bad.geojson',
      format: 'geojson',
      content: '{"type":"FeatureCollection","features":[{"type":"Feature","geometry":null}]}',
    }),
  });
  assert(badGeo.status === 400 && badGeo.json?.valid === false, 'Invalid GeoJSON should return 400');
  console.log('PASS POST /api/datasets/validate');

  // 10. Alert status patch & restore (if alerts exist)
  if (overview.json.alerts?.length > 0) {
    const firstAlert = overview.json.alerts[0];
    const origStatus = firstAlert.status;
    const ack = await reqJson('/api/alerts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-dev-user': OPERATOR_EMAIL },
      body: JSON.stringify({ id: firstAlert.id, status: 'acknowledged' }),
    });
    assert(ack.status === 200 && ack.json?.alert?.status === 'acknowledged', 'Alert ack failed');
    await reqJson('/api/alerts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-dev-user': OPERATOR_EMAIL },
      body: JSON.stringify({ id: firstAlert.id, status: origStatus }),
    });
    console.log('PASS PATCH /api/alerts');
  }

  // 11. Polygon risk & risk-series
  const polyRisk = await reqJson('/api/polygons/risk?layer=h3-res4');
  assert(
    polyRisk.status === 200 && Array.isArray(polyRisk.json?.rows) && polyRisk.json.rows.length >= 300,
    `expected >=300 h3-res4 rows, got ${polyRisk.json?.rows?.length}`
  );
  const polySeries = await reqJson('/api/polygons/risk-series?layer=h3-res4');
  assert(
    polySeries.status === 200 && Array.isArray(polySeries.json?.dates) && polySeries.json.dates.length >= 15,
    `expected >=15 dates in h3-res4 risk-series, got ${polySeries.json?.dates?.length}`
  );
  console.log(`PASS /api/polygons/risk + risk-series (${polyRisk.json.rows.length} hexes, ${polySeries.json.dates.length} dates)`);

  // 12. Open-Meteo 40-member ensemble spread — LIVE upstream dependency.
  // A quota/outage response from the upstream is reported as an external condition;
  // any other failure is an application regression and fails the suite.
  const ens = await reqJson('/api/ensemble?assetId=WAT-002');
  if (ens.status === 200) {
    assert(
      Array.isArray(ens.json?.days) && ens.json.days.length >= 5,
      `GET /api/ensemble returned a malformed payload (${ens.status}): ${ens.text.slice(0, 200)}`
    );
    console.log(`PASS /api/ensemble (live upstream ${ens.json.source}, ${ens.json.days.length}d)`);
  } else if (ens.status === 502 && ens.json?.unavailable === true) {
    externalUnavailable.push(`/api/ensemble: ${ens.json?.error ?? 'upstream unavailable'}`);
    console.log(`EXTERNAL /api/ensemble unavailable — ${ens.json?.error ?? 'upstream unavailable'}`);
  } else {
    assert(false, `GET /api/ensemble failed (${ens.status}): ${ens.text.slice(0, 200)}`);
  }

  // 13. Persisted alert audit logs
  const logsRes = await reqJson('/api/alerts/logs');
  assert(logsRes.status === 200 && Array.isArray(logsRes.json?.logs), 'GET /api/alerts/logs failed');
  console.log(`PASS /api/alerts/logs (${logsRes.json.logs.length} log entries)`);

  if (externalUnavailable.length > 0) {
    console.log('');
    console.log('EXTERNAL UPSTREAM CONDITIONS (live checks not executed — not application failures):');
    for (const line of externalUnavailable) console.log(`  - ${line}`);
    console.log('ALL DETERMINISTIC SMOKE TESTS PASSED (see external conditions above).');
    return;
  }

  console.log('ALL SMOKE TESTS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
