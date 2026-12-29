# DigiTwin XR — GCDTP (GeoClimate Digital Twin, Botswana / SADC)

Operational climate-resilience digital twin monitoring 10 Botswana / SADC infrastructure and catchment assets with persisted SQLite telemetry, multi-hazard risk scoring, scenario stress testing, live Earth Observation layers, and grounded AI executive briefings.

## Workspace Tabs

1. **Command Centre**: 3D Cesium globe (`WGS84 Ellipsoid — No DEM` or Cesium World Terrain when `VITE_CESIUM_ION_TOKEN` is set) with live risk-colored asset markers, NASA active fire pins, georeferenced GLB/glTF 3D meshes and clickable Gaussian splat billboards, left **3D Models** workspace drawer + Layers drawer + 1:1 synchronized Legend (`Planetary Computer Sentinel-2 L2A`, `Digital Earth Africa WOfS`, `CHC CHIRPS v3 Rainfall`, `DB Weather Stations`, `OpenStreetMap Context`), right Telemetry panel (`14-day observed + 7-day forecast` Recharts hydro-climate chart), and single AI Advisor drawer.
2. **Simulation Lab**: Parameterized stress-testing (`Rainfall mm/day`, `Temp delta °C`, `Duration`, `Horizon`) persisted in SQLite (`POST /api/simulate`), timeline scrubber, ranked asset stress list, and active simulation day overlay on the 3D globe.
3. **Data Integration**: Connector status board with `"Activate all sources"` (`POST /api/connectors/activate`), per-asset 22-day `Observed` vs `Forecast` tabular inspector, editable SQLite asset sensitivity multipliers (`PATCH /api/assets/:id`), portfolio/asset CSV & JSON exports (`/api/export`), server-side CSV / GeoJSON schema validator (`POST /api/datasets/validate`), and **3D Models** workspace (`GET/POST /api/models`, `PATCH/DELETE /api/models/:id`, `GET /api/models/:id/file`).
4. **Platform Audit**: Live diagnostics (`GET /api/audit`) checking SQLite/Postgres persistence, ingest freshness, zero planned sources, `eo_scenes` & `fire_hotspots` feeds, `models_3d` storage writability, unified alert integrity, layer/legend parity, terrain honesty, and upstream Open-Meteo Ensemble probes.

## Architecture & Persistence

- **Backend**: Express + TypeScript (`server.ts`, `/server/*`) with gzip `compression`, `ETag` + `Cache-Control: no-cache` on `/api/overview` and `/api/polygons/*`, Vite middlewares in development, and compiled `dist/` assets in production.
- **Database Adapter (`server/db.ts`)**: Unified async `DbAdapter` supporting both:
  - **SQLite (`node:sqlite`, default)**: Used when `DATABASE_URL` is unset, persisting `assets`, `observations` (incl. `soil_moisture`), `risk_scores`, `alerts`, `alert_logs`, `simulation_runs` (incl. `polygonResults`), `ingest_runs`, `polygon_risk`, and `era5_baseline` in `GCDTP_DB_PATH` (default `./data/gcdtp.db`). Fresh databases self-seed the 10 assets automatically on first start.
  - **PostgreSQL / Cloud SQL (`pg`, optional)**: Automatically selected when `DATABASE_URL` is set, applying transactional DDL migrations and seeding on startup.
- **Auth & RBAC (`server/auth.ts`)**: Reads Cloud Run IAP header `x-goog-authenticated-user-email` (stripping `accounts.google.com:`) with dev fallback `x-dev-user` when `NODE_ENV !== 'production'`. Assigns `'admin'` (`ADMIN_EMAILS`), `'operator'` (`OPERATOR_EMAILS`), or `'viewer'` (default), exposed via `GET /api/me`. `PATCH /api/alerts` and `PATCH /api/assets/:id` require `operator` or `admin` (`403` for `viewer`), and `alert_logs.actor` is always recorded from the verified identity email.
- **Live Ingestion (`/server/ingest.ts`)**: Single-flight multi-location fetcher pulling 14-day history + 8-day forecast from Open-Meteo Forecast (`precipMm`, `tempMaxC`, `tempMinC`, `et0Mm`, `windMaxKmh`, `soil_moisture`) and Open-Meteo GloFAS Flood API (`riverDischargeM3s`), scheduled every 3 hours with exponential failure backoff (`30m → 1h → 2h → 4h → max 6h`). When `INGEST_KEY` is configured, `POST /api/ingest` requires a matching `x-ingest-key` header (`401` otherwise). Failed fetches preserve last verified data + timestamp and never silently fabricate synthetic metrics.

## Risk Engine (`/server/riskEngine.ts`)

Per-asset and per-polygon daily scoring shares a unified formulation:

- **Water Balance & Evaporation Stress**: $ET_{\text{act},t} = ET_{0,t} \cdot \min\left(1, \frac{W_{t-1}}{0.5 \cdot \text{capacity}}\right)$ and $W_t = \text{clamp}(W_{t-1} + P_t - ET_{\text{act},t}, 0, \text{capacity})$.
- **Flood Index (0–100)**: Scaled by asset `floodThresholdMm`, runoff excess, normalized GloFAS river discharge (with an Okavango Delta seasonal flood-pulse guard), and asset `floodSensitivity`.
- **Drought Index (0–100)**: Calibrated blend of 30-day rolling SPI against ERA5 1995–2024 DOY climatology, effective soil moisture (0.55 modeled bucket / 0.45 observed top-7 cm soil moisture), and evaporative demand, weighted by `droughtSensitivity`.
- **Heat Index (0–100)**: Combines ERA5 DOY temperature anomaly (`anomalyC`) and degrees above `heatThresholdC - 7`, weighted by `heatSensitivity`.
- **Composite Risk (0–100) & Thresholds (`RISK_THRESHOLDS`)**: Weighted severity blend (`0.65 * peak + 0.35 * mean`) classified as `low < 30`, `moderate 30–54`, `high 55–74`, `critical >= 75`, automatically opening, updating, or resolving unified alerts in the configured database.

## Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | HTTP port for Express + Vite / static server |
| `GCDTP_DB_PATH` | No | `./data/gcdtp.db` | SQLite database file path when `DATABASE_URL` is unset |
| `DATABASE_URL` | Optional | — | PostgreSQL / Cloud SQL connection string (switches `DbAdapter` to `pg`) |
| `INGEST_KEY` | Optional | — | Shared secret required in `x-ingest-key` header for `POST /api/ingest` |
| `ADMIN_EMAILS` | Optional | — | Comma-separated email allowlist granted `admin` role |
| `OPERATOR_EMAILS` | Optional | — | Comma-separated email allowlist granted `operator` role |
| `GEMINI_API_KEY` | Optional | — | Server-side key for `/api/briefing`; falls back deterministically to DB rules if omitted |
| `GEMINI_MODEL` | No | `gemini-4-hydrogen` | Gemini text model alias |
| `FIRMS_MAP_KEY` | Optional | — | NASA FIRMS VIIRS active fire API key (falls back to public NASA EONET wildfires feed) |
| `GOOGLE_FLOOD_API_KEY` | Optional | — | Optional Google Flood Forecasting API key; displays unavailable notice when unconfigured |
| `VITE_CESIUM_ION_TOKEN` | Optional | — | Optional Cesium Ion token for World Terrain DEM (`WGS84 Ellipsoid` if unset) |

## Local Development & Verification

```bash
# Install dependencies cleanly
npm ci

# Start dev server on http://localhost:3000
npm run dev

# Build production bundle + TypeScript check
npm run build
npm run lint

# Run pure risk-engine & DB unit tests
npm test

# Run live API smoke tests against running server
OPERATOR_EMAILS="operator@digitwin.local" npm run dev &
npm run smoke
```

## Docker, Cloud SQL & Cloud Run Deployment

```bash
# Build production container
docker build -t digitwin-gcdtp .

# Run container with persistent SQLite volume
docker run -p 3000:3000 \
  -v gcdtp_data:/app/data \
  -e GEMINI_API_KEY="your-key" \
  digitwin-gcdtp
```

### SQLite Single-Instance Guardrail vs. Cloud SQL (PostgreSQL)

- **While using SQLite (`DATABASE_URL` unset)**: Cloud Run ephemeral filesystems do not share SQLite locks across replicas. Deploy with `--max-instances=1 --min-instances=1` (and a mounted persistent volume if retaining state across revisions).
- **Cloud SQL (PostgreSQL) Setup**:
  1. Provision a Cloud SQL PostgreSQL instance (e.g. `gcdtp-pg`) and database (`gcdtp`), then attach it to your Cloud Run service with `--add-cloudsql-instances=<PROJECT>:<REGION>:<INSTANCE>`.
  2. Set `DATABASE_URL` (e.g. `postgres://user:password@/gcdtp?host=/cloudsql/<PROJECT>:<REGION>:<INSTANCE>`) via Secret Manager. On startup, `PostgresDbAdapter.init()` creates all required tables and indexes and seeds the 10 assets automatically.
- **Scheduled Ingestion (Cloud Scheduler)**: Configure Cloud Scheduler to send an HTTP `POST` every 3 hours (`0 */3 * * *`) to `https://<your-cloud-run-url>/api/ingest` with header `x-ingest-key: $INGEST_KEY`:

```bash
gcloud scheduler jobs create http gcdtp-ingest-3h \
  --schedule="0 */3 * * *" \
  --uri="https://<your-cloud-run-url>/api/ingest" \
  --http-method=POST \
  --headers="x-ingest-key=$INGEST_KEY"
```

## 3D Model Workspace

- **Supported Formats (max 250 MB)**: `.glb`, `.gltf` (placed directly on the Cesium globe via `Transforms.headingPitchRollToFixedFrame` + scale) and Gaussian splats `.ply`, `.splat`, `.ksplat`, `.spz` (clickable globe billboards opening a lazy-loaded Three.js WebGL splat viewer).
- **Storage & Persistence**: Uploaded binaries are stored locally under `./data/uploads/models/` (ignored in git) with metadata and WGS84 ENU transforms persisted in `models_3d`.
- **Accuracy Guardrail**: Placing a model on a seeded asset centroid automatically sets `accuracyClass = 'approximate'`; `survey-grade` requires explicit surveyed coordinates.

## DestinE Reliability Controls

Every Earth Data Hub call goes through one request manager (`server/destineRequestManager.ts`), which owns concurrency, retries, cancellation and rate limits.

- **Scheduling classes**: bulk extractions (`cmip6-extract`, `cmip6-ensemble`, `sector`) run at *background* priority; status, catalog, climate and grid calls run at *interactive* priority and are dispatched first. A background waiter older than the starvation window (5 s) still takes the next slot, so bulk work cannot be locked out.
- **Queue accounting**: `GET /api/destine/diagnostics` (operator role) reports active and queued counts split by class, per-host queue depth, peak values and cooldowns. Aborted, expired or failed waiters release their slots, so the counters return to zero when work drains.
- **Cancellation**: an HTTP client that disconnects before the response is written aborts its own upstream work; work shared by two callers survives until the last caller leaves. Cancellation applies while queued, in flight and during retry backoff.
- **Rate limits**: HTTP 429 with `Retry-After` is honoured up to `DESTINE_MAX_RETRY_AFTER_MS` (default 10 s). A rate limit also pauses the whole host for that window, so waiting requests back off together instead of each discovering the limit. When the window is too long, the route answers `429` with the upstream `Retry-After` header instead of retrying.
- **Error contract**: DestinE routes answer `429` (upstream rate limit), `503` (queue full or not configured), `504` (timeout or operation deadline) and `499` (client cancelled) with a `code` field.

Rate-limit counters are held in memory per identity and reset when the process restarts; persisting them requires a state table in both the SQLite and PostgreSQL adapters.

## Known Limitations

- **No DEM / Terrain Elevation (unless `VITE_CESIUM_ION_TOKEN` is set)**: Without a Cesium Ion token, the 3D Cesium globe renders on the `WGS84 Ellipsoid (No DEM)`.
- **Approximate Coordinates & Placeholder Sensitivities**: Seeded infrastructure coordinates (`coordApprox = true`) and engineering sensitivity multipliers (`sensitivityIsPlaceholder = true`) are baseline placeholders editable in `Data Integration -> Asset registry` until calibrated against site surveys.
- **On-Demand / Optional Key Connectors**: `Planetary Computer Sentinel-2 L2A`, `Digital Earth Africa WOfS`, and `NASA FIRMS/EONET` activate cleanly on startup and via `POST /api/connectors/activate`; `Google Flood Forecasting` remains disabled unless `GOOGLE_FLOOD_API_KEY` is configured, and NASA FIRMS uses `FIRMS_MAP_KEY` when set or public NASA EONET wildfire events otherwise.

