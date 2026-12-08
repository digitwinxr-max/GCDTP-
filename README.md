# DigiTwin XR — GCDTP (GeoClimate Digital Twin, Botswana / SADC)

Operational climate-resilience digital twin monitoring 10 Botswana / SADC infrastructure and catchment assets with persisted SQLite telemetry, multi-hazard risk scoring, scenario stress testing, live Earth Observation layers, and grounded AI executive briefings.

## Workspace Tabs

1. **Command Centre**: 3D Cesium globe (`WGS84 Ellipsoid — No DEM`) with live risk-colored asset markers, unified Layers drawer + 1:1 synchronized Legend (`Planetary Computer Sentinel-2 L2A`, `Digital Earth Africa WOfS`, `CHC CHIRPS v3 Rainfall`, `Open-Meteo Weather Nodes`, `OpenStreetMap Context`), right Telemetry panel (`14-day observed + 7-day forecast` Recharts hydro-climate chart), and single AI Advisor drawer across stages `01 Situation` – `07 Monitor`.
2. **Simulation Lab**: Parameterized stress-testing (`Rainfall mm/day`, `Temp delta °C`, `Duration`, `Horizon`) persisted in SQLite (`POST /api/simulate`), timeline scrubber, ranked asset stress list, and active simulation day overlay on the 3D globe.
3. **Data Integration**: Connector status board, per-asset 22-day `Observed` vs `Forecast` tabular inspector, editable SQLite asset sensitivity multipliers (`PATCH /api/assets/:id`), portfolio/asset CSV & JSON exports (`/api/export`), and server-side CSV / GeoJSON schema validator (`POST /api/datasets/validate`).
4. **Platform Audit**: Live diagnostics (`GET /api/audit`) checking SQLite persistence, ingest freshness, unified alert integrity, layer/legend parity, terrain model honesty, and on-demand upstream endpoint probes.

## Architecture & Persistence

- **Backend**: Express + TypeScript (`server.ts`, `/server/*`) mounted with Vite middlewares in development and serving compiled `dist/` assets in production.
- **Database**: Node 22 built-in `node:sqlite` (`DatabaseSync`) storing `assets`, `observations`, `risk_scores`, `alerts`, `simulation_runs`, and `ingest_runs` in `GCDTP_DB_PATH` (default `./data/gcdtp.db`).
- **Live Ingestion (`/server/ingest.ts`)**: Single-flight multi-location fetcher pulling 14-day history + 8-day forecast from Open-Meteo Forecast (`precipMm`, `tempMaxC`, `tempMinC`, `et0Mm`, `windMaxKmh`) and Open-Meteo GloFAS Flood API (`riverDischargeM3s`), scheduled every 3 hours (30-minute retry backoff on failure). Failed fetches preserve last verified data + timestamp and never silently fabricate synthetic metrics.

## Risk Engine (`/server/riskEngine.ts`)

Per-asset daily scoring computes:

- **Water Balance**: $W_t = \text{clamp}(W_{t-1} + P_t - ET_{0,t}, 0, \text{soilCapacityMm})$
- **Flood Index (0–100)**: Scaled by asset `floodThresholdMm`, antecedent soil saturation ($W_t / \text{soilCapacityMm}$), normalized GloFAS river discharge, and asset `floodSensitivity`.
- **Drought Index (0–100)**: Derived from soil moisture depletion ($1 - W_t / \text{soilCapacityMm}$) weighted by `droughtSensitivity`.
- **Heat Index (0–100)**: Derived from degrees above `heatThresholdC` weighted by `heatSensitivity`.
- **Composite Risk (0–100)**: Weighted severity blend (`low < 35`, `moderate 35–59`, `high 60–79`, `critical >= 80`), automatically opening, updating, or resolving unified alerts in SQLite.

## Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | HTTP port for Express + Vite / static server |
| `GCDTP_DB_PATH` | No | `./data/gcdtp.db` | SQLite database file path (mount persistent volume in production) |
| `GEMINI_API_KEY` | Optional | — | Server-side key for `/api/briefing` and `/api/recommendations`; falls back deterministically to DB rules if omitted |
| `GEMINI_MODEL` | No | `gemini-4-hydrogen` | Gemini text model alias |
| `GOOGLE_FLOOD_API_KEY` | Optional | — | Optional Google Flood Forecasting API key; displays unavailable notice when unconfigured |
| `VITE_XDWORLD_KEY` | Optional | — | Optional key strictly for the isolated `/xdworld-poc` prototype route |

## Local Development & Verification

```bash
# Install dependencies (use --legacy-peer-deps if resolving Vite/esbuild peer warnings under npm)
npm install --legacy-peer-deps

# Start dev server on http://localhost:3000
npm run dev

# Build production bundle + TypeScript check
npm run build
npm run lint

# Run pure risk-engine & SQLite unit tests
npm test

# Run live API smoke tests against running server
npm run smoke
```

## Docker & Cloud Run Deployment

```bash
# Build production container
docker build -t digitwin-gcdtp .

# Run container with persistent SQLite volume
docker run -p 3000:3000 \
  -v gcdtp_data:/app/data \
  -e GEMINI_API_KEY="your-key" \
  digitwin-gcdtp
```

For scheduled ingestion on Cloud Run, configure **Cloud Scheduler** to send an HTTP `POST` request every 3 hours (`0 */3 * * *`) to `https://<your-cloud-run-url>/api/ingest`. Note that Cloud Run container filesystems are ephemeral unless backed by a persistent volume mount or an external database.

## Known Limitations

- **No DEM / Terrain Elevation**: The 3D Cesium globe renders on the `WGS84 Ellipsoid (No DEM)`; flood depth modeling and terrain slope routing require integrating Copernicus or SRTM DEM tiles.
- **Approximate Coordinates & Placeholder Sensitivities**: Seeded infrastructure coordinates (`coordApprox = true`) and engineering sensitivity multipliers (`sensitivityIsPlaceholder = true`) are baseline placeholders editable in `Data Integration -> Asset registry` until calibrated against site surveys.
- **Planned / On-Demand Connectors**: `NASA FIRMS` and `DEM` connectors remain planned; `Planetary Computer Sentinel-2 L2A`, `Digital Earth Africa WOfS`, and `CHIRPS v3` fetch on-demand when activated in the Command Centre `Layers` drawer rather than running in the 3-hour SQLite telemetry cron.
- **Google Flood Forecasting**: Disabled unless an approved server-side `GOOGLE_FLOOD_API_KEY` is provided.
