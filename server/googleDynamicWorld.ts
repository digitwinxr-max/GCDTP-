import express from 'express';
import { AOI_REGISTRY } from '../src/data/aoiRegistry.ts';
import type {
  AoiBoundaryRecord,
  DynamicWorldAnalysisRequest,
  DynamicWorldAnalysisResult,
  DynamicWorldClassCode,
  DynamicWorldClassName,
  DynamicWorldClassStat,
} from '../src/types/gcdtp.ts';
import { requireOperator } from './auth.ts';
import { getDbAdapter } from './db.ts';
import {
  EarthEngineAuthError,
  EarthEngineConfigError,
  EarthEngineTimeoutError,
  type EarthEngineDeps,
  type EeApi,
  evaluateEeObject,
  runEarthEngineTask,
  sanitizeEarthEngineError,
} from './googleEarthEngine.ts';

export const DYNAMIC_WORLD_DATASET_ID = 'GOOGLE/DYNAMICWORLD/V1' as const;
const DYNAMIC_WORLD_MIN_DATE = '2015-06-27';
const MAX_DATE_SPAN_DAYS = 366;
const DEFAULT_CONFIDENCE_THRESHOLD = 0.5;
const MIN_CONFIDENCE_THRESHOLD = 0.05;
const MAX_CONFIDENCE_THRESHOLD = 0.99;

export const DYNAMIC_WORLD_CLASSES: ReadonlyArray<{
  code: DynamicWorldClassCode;
  name: DynamicWorldClassName;
  label: string;
  color: string;
}> = [
  { code: 0, name: 'water', label: 'Water', color: '#419BDF' },
  { code: 1, name: 'trees', label: 'Trees', color: '#397D49' },
  { code: 2, name: 'grass', label: 'Grass', color: '#88B053' },
  { code: 3, name: 'flooded_vegetation', label: 'Flooded Vegetation', color: '#7A87C6' },
  { code: 4, name: 'crops', label: 'Crops', color: '#E49635' },
  { code: 5, name: 'shrub_and_scrub', label: 'Shrub and Scrub', color: '#DFC35A' },
  { code: 6, name: 'built', label: 'Built', color: '#C4281B' },
  { code: 7, name: 'bare', label: 'Bare', color: '#A59B8F' },
  { code: 8, name: 'snow_and_ice', label: 'Snow and Ice', color: '#B39FE1' },
];

const DYNAMIC_WORLD_PROB_BANDS = DYNAMIC_WORLD_CLASSES.map((c) => c.name);

export class DynamicWorldValidationError extends Error {
  readonly statusCode = 400;
}

export interface ValidatedDynamicWorldInput {
  aoi: AoiBoundaryRecord;
  startDate: string;
  endDate: string;
  exclusiveEndDate: string;
  days: number;
  confidenceThreshold: number;
}

function parseStrictIsoDate(raw: unknown, fieldName: string): { iso: string; utcMs: number } {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    throw new DynamicWorldValidationError(`${fieldName} must be formatted as YYYY-MM-DD.`);
  }
  const iso = raw.trim();
  const ms = Date.parse(`${iso}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) {
    throw new DynamicWorldValidationError(`${fieldName} is not a valid calendar date.`);
  }
  const normalized = new Date(ms).toISOString().slice(0, 10);
  if (normalized !== iso) {
    throw new DynamicWorldValidationError(`${fieldName} ("${iso}") is not a valid calendar date.`);
  }
  return { iso, utcMs: ms };
}

export function validateDynamicWorldInput(
  raw: Partial<DynamicWorldAnalysisRequest>
): ValidatedDynamicWorldInput {
  const aoiId = typeof raw.aoiId === 'string' ? raw.aoiId.trim() : '';
  if (!aoiId) {
    throw new DynamicWorldValidationError('aoiId is required.');
  }

  const aoi = AOI_REGISTRY.find((entry) => entry.id === aoiId);
  if (!aoi) {
    throw new DynamicWorldValidationError(`AOI "${aoiId}" was not found in the verified registry.`);
  }
  if (aoi.verificationStatus !== 'verified' || !aoi.geometry) {
    throw new DynamicWorldValidationError(
      aoi.neededBoundarySource
        ? `AOI "${aoi.name}" is unconfigured. Needed verified boundary: ${aoi.neededBoundarySource}`
        : `AOI "${aoi.name}" is not verified for polygon analysis.`
    );
  }

  const start = parseStrictIsoDate(raw.startDate, 'startDate');
  const end = parseStrictIsoDate(raw.endDate, 'endDate');

  if (start.iso < DYNAMIC_WORLD_MIN_DATE) {
    throw new DynamicWorldValidationError(
      `startDate cannot precede Sentinel-2 / Dynamic World archive start (${DYNAMIC_WORLD_MIN_DATE}).`
    );
  }
  if (end.utcMs < start.utcMs) {
    throw new DynamicWorldValidationError('endDate must be on or after startDate.');
  }

  const days = Math.round((end.utcMs - start.utcMs) / 86400000) + 1;
  if (days > MAX_DATE_SPAN_DAYS) {
    throw new DynamicWorldValidationError(
      `Date range (${days} days) exceeds the ${MAX_DATE_SPAN_DAYS}-day maximum per on-demand request.`
    );
  }

  const exclusiveEndDate = new Date(end.utcMs + 86400000).toISOString().slice(0, 10);

  let confidenceThreshold = DEFAULT_CONFIDENCE_THRESHOLD;
  if (raw.confidenceThreshold !== undefined) {
    const num = Number(raw.confidenceThreshold);
    if (
      !Number.isFinite(num) ||
      num < MIN_CONFIDENCE_THRESHOLD ||
      num > MAX_CONFIDENCE_THRESHOLD
    ) {
      throw new DynamicWorldValidationError(
        `confidenceThreshold must be a number between ${MIN_CONFIDENCE_THRESHOLD} and ${MAX_CONFIDENCE_THRESHOLD}.`
      );
    }
    confidenceThreshold = Number(num.toFixed(2));
  }

  return {
    aoi,
    startDate: start.iso,
    endDate: end.iso,
    exclusiveEndDate,
    days,
    confidenceThreshold,
  };
}

function buildEeGeometry(ee: EeApi, aoi: AoiBoundaryRecord): EeApi {
  const geom = aoi.geometry!;
  if (geom.type === 'Polygon') {
    return ee.Geometry.Polygon(geom.coordinates);
  }
  return ee.Geometry.MultiPolygon(geom.coordinates);
}

function buildZeroClasses(): DynamicWorldClassStat[] {
  return DYNAMIC_WORLD_CLASSES.map((cls) => ({
    code: cls.code,
    name: cls.name,
    label: cls.label,
    color: cls.color,
    areaKm2: 0,
    areaHa: 0,
    percentageOfConfident: 0,
    percentageOfTotalAoi: 0,
  }));
}

function buildProvenance(aoi: AoiBoundaryRecord, queriedAt: string) {
  return {
    provider: 'Google Earth Engine' as const,
    datasetId: DYNAMIC_WORLD_DATASET_ID,
    datasetName: 'Dynamic World V1 Near-Real-Time Global 10 m Land Use / Land Cover',
    spatialResolutionM: 10,
    licence: 'CC BY 4.0',
    attribution: 'Google & World Resources Institute (Dynamic World V1 via Google Earth Engine)',
    aoiId: aoi.id,
    aoiName: aoi.name,
    aoiSource: aoi.source,
    queriedAt,
    caveats: [
      'Satellite probability classification at 10 m resolution only — not a substitute for field boundary surveys or engineering site measurements.',
      'Crops class indicates spectral land-cover similarity only and does NOT measure crop yield, planted tonnage, or agricultural production.',
      'Built and land-cover boundaries do NOT imply cadastral land ownership, zoning, or legal tenure.',
      'Cloud cover, terrain shadow, and low-confidence pixels are explicitly excluded from confident class areas and reported separately.',
    ],
  };
}

interface RawCollectionMeta {
  imageCount?: number;
  latestTimeMs?: number | null;
  totalAoiAreaKm2?: number;
}

interface RawDynamicWorldStats {
  totalAoiAreaKm2?: number;
  confidentGroups?: Array<{ classCode?: number; sum?: number }>;
  confidenceSummary?: {
    maxProb_mean?: number | null;
    maxProb_min?: number | null;
    maxProb_max?: number | null;
  };
}

function roundKm2(val: number): number {
  return Number(Math.max(0, val).toFixed(4));
}

function roundPct(part: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Number(Math.min(100, Math.max(0, (part / total) * 100)).toFixed(2));
}

export async function analyzeDynamicWorldForAoi(
  request: DynamicWorldAnalysisRequest,
  options?: {
    deps?: EarthEngineDeps;
    skipDbUpdate?: boolean;
  }
): Promise<DynamicWorldAnalysisResult> {
  const validated = validateDynamicWorldInput(request);
  const { aoi, startDate, endDate, exclusiveEndDate, days, confidenceThreshold } = validated;
  const startedMs = Date.now();
  const queriedAt = new Date().toISOString();

  try {
    const result = await runEarthEngineTask<DynamicWorldAnalysisResult>(
      async (ee) => {
        const eeGeom = buildEeGeometry(ee, aoi);
        const collection = ee
          .ImageCollection(DYNAMIC_WORLD_DATASET_ID)
          .filterBounds(eeGeom)
          .filterDate(startDate, exclusiveEndDate);

        const metaObj = ee.Dictionary({
          imageCount: collection.size(),
          latestTimeMs: ee.Algorithms.If(
            collection.size().gt(0),
            collection.aggregate_max('system:time_start'),
            null
          ),
          totalAoiAreaKm2: eeGeom.area(10).divide(1e6),
        });

        const meta = (await evaluateEeObject<RawCollectionMeta>(metaObj, {
          timeoutMs: 22_000,
        })) ?? {};

        const availableImageCount = Math.max(0, Number(meta.imageCount ?? 0));
        const totalAoiAreaKm2 = roundKm2(Number(meta.totalAoiAreaKm2 ?? 0));
        const latestObservationDate =
          typeof meta.latestTimeMs === 'number' && Number.isFinite(meta.latestTimeMs)
            ? new Date(meta.latestTimeMs).toISOString().slice(0, 10)
            : null;

        if (availableImageCount === 0) {
          return {
            status: 'no-data',
            message: `No Google Dynamic World scenes found for ${aoi.name} between ${startDate} and ${endDate}.`,
            aoiId: aoi.id,
            aoiName: aoi.name,
            observationPeriod: { startDate, endDate, days },
            confidenceThreshold,
            availableImageCount: 0,
            latestObservationDate: null,
            totalAoiAreaKm2,
            confidentClassifiedAreaKm2: 0,
            lowConfidenceOrMaskedAreaKm2: totalAoiAreaKm2,
            lowConfidenceOrMaskedPct: totalAoiAreaKm2 > 0 ? 100 : 0,
            confidenceStats: { mean: null, min: null, max: null },
            classes: buildZeroClasses(),
            provenance: buildProvenance(aoi, queriedAt),
          };
        }

        const probsImage = collection.select(DYNAMIC_WORLD_PROB_BANDS).mean();
        const maxProb = probsImage.reduce(ee.Reducer.max()).rename('maxProb');
        const topClass = probsImage
          .toArray()
          .arrayArgmax()
          .arrayGet([0])
          .toInt()
          .rename('topClass');
        const confidentMask = maxProb.gte(confidenceThreshold);

        const groupedAreaDict = ee.Image.pixelArea()
          .divide(1e6)
          .addBands(topClass)
          .updateMask(confidentMask)
          .reduceRegion({
            reducer: ee.Reducer.sum().group({
              groupField: 1,
              groupName: 'classCode',
            }),
            geometry: eeGeom,
            scale: 10,
            maxPixels: 1e9,
            bestEffort: true,
          });

        const confidenceDict = maxProb.reduceRegion({
          reducer: ee.Reducer.mean().combine({
            reducer2: ee.Reducer.minMax(),
            sharedInputs: true,
          }),
          geometry: eeGeom,
          scale: 10,
          maxPixels: 1e9,
          bestEffort: true,
        });

        const combinedObj = ee.Dictionary({
          totalAoiAreaKm2: eeGeom.area(10).divide(1e6),
          confidentGroups: groupedAreaDict.get('groups'),
          confidenceSummary: confidenceDict,
        });

        const stats = (await evaluateEeObject<RawDynamicWorldStats>(combinedObj, {
          timeoutMs: 32_000,
        })) ?? {};

        const finalTotalKm2 = roundKm2(
          typeof stats.totalAoiAreaKm2 === 'number' && Number.isFinite(stats.totalAoiAreaKm2)
            ? stats.totalAoiAreaKm2
            : totalAoiAreaKm2
        );

        const areaByCode = new Map<number, number>();
        if (Array.isArray(stats.confidentGroups)) {
          for (const g of stats.confidentGroups) {
            const code = Number(g.classCode);
            const sumKm2 = Number(g.sum);
            if (Number.isInteger(code) && code >= 0 && code <= 8 && Number.isFinite(sumKm2)) {
              areaByCode.set(code, (areaByCode.get(code) ?? 0) + Math.max(0, sumKm2));
            }
          }
        }

        const confidentClassifiedAreaKm2 = roundKm2(
          Array.from(areaByCode.values()).reduce((acc, v) => acc + v, 0)
        );
        const lowConfidenceOrMaskedAreaKm2 = roundKm2(
          Math.max(0, finalTotalKm2 - confidentClassifiedAreaKm2)
        );
        const lowConfidenceOrMaskedPct = roundPct(lowConfidenceOrMaskedAreaKm2, finalTotalKm2);

        const confRaw = stats.confidenceSummary ?? {};
        const meanConf =
          typeof confRaw.maxProb_mean === 'number' && Number.isFinite(confRaw.maxProb_mean)
            ? Number(confRaw.maxProb_mean.toFixed(3))
            : null;
        const minConf =
          typeof confRaw.maxProb_min === 'number' && Number.isFinite(confRaw.maxProb_min)
            ? Number(confRaw.maxProb_min.toFixed(3))
            : null;
        const maxConf =
          typeof confRaw.maxProb_max === 'number' && Number.isFinite(confRaw.maxProb_max)
            ? Number(confRaw.maxProb_max.toFixed(3))
            : null;

        if (confidentClassifiedAreaKm2 <= 0) {
          return {
            status: 'insufficient-confidence',
            message: `Found ${availableImageCount} Dynamic World image(s), but 0 km² met the ${confidenceThreshold} confidence threshold (heavy cloud masking or mixed spectral response).`,
            aoiId: aoi.id,
            aoiName: aoi.name,
            observationPeriod: { startDate, endDate, days },
            confidenceThreshold,
            availableImageCount,
            latestObservationDate,
            totalAoiAreaKm2: finalTotalKm2,
            confidentClassifiedAreaKm2: 0,
            lowConfidenceOrMaskedAreaKm2: finalTotalKm2,
            lowConfidenceOrMaskedPct: finalTotalKm2 > 0 ? 100 : 0,
            confidenceStats: { mean: meanConf, min: minConf, max: maxConf },
            classes: buildZeroClasses(),
            provenance: buildProvenance(aoi, queriedAt),
          };
        }

        const classes: DynamicWorldClassStat[] = DYNAMIC_WORLD_CLASSES.map((cls) => {
          const km2 = roundKm2(areaByCode.get(cls.code) ?? 0);
          return {
            code: cls.code,
            name: cls.name,
            label: cls.label,
            color: cls.color,
            areaKm2: km2,
            areaHa: Number((km2 * 100).toFixed(2)),
            percentageOfConfident: roundPct(km2, confidentClassifiedAreaKm2),
            percentageOfTotalAoi: roundPct(km2, finalTotalKm2),
          };
        });

        return {
          status: 'ok',
          message: `Analysed ${availableImageCount} Dynamic World scene(s) over ${aoi.name} at 10 m (${confidentClassifiedAreaKm2.toFixed(2)} km² above ${confidenceThreshold} confidence).`,
          aoiId: aoi.id,
          aoiName: aoi.name,
          observationPeriod: { startDate, endDate, days },
          confidenceThreshold,
          availableImageCount,
          latestObservationDate,
          totalAoiAreaKm2: finalTotalKm2,
          confidentClassifiedAreaKm2,
          lowConfidenceOrMaskedAreaKm2,
          lowConfidenceOrMaskedPct,
          confidenceStats: { mean: meanConf, min: minConf, max: maxConf },
          classes,
          provenance: buildProvenance(aoi, queriedAt),
        };
      },
      { timeoutMs: 40_000, deps: options?.deps }
    );

    if (!options?.skipDbUpdate) {
      const latencyMs = Date.now() - startedMs;
      await getDbAdapter().updateDataSourceState('google-dynamic-world', {
        status: 'live',
        lastSyncAt: queriedAt,
        lastError: null,
        recordCount: result.availableImageCount,
        latencyMs,
      });
    }

    return result;
  } catch (err) {
    if (!options?.skipDbUpdate) {
      const latencyMs = Date.now() - startedMs;
      await getDbAdapter()
        .updateDataSourceState('google-dynamic-world', {
          status: 'error',
          lastError: sanitizeEarthEngineError(err),
          latencyMs,
        })
        .catch(() => {});
    }
    throw err;
  }
}

export function createDynamicWorldRouter(options?: {
  deps?: EarthEngineDeps;
  skipDbUpdate?: boolean;
}) {
  const router = express.Router();

  router.post('/analyse', requireOperator, async (req, res) => {
    const body = (req.body ?? {}) as Partial<DynamicWorldAnalysisRequest>;
    try {
      const result = await analyzeDynamicWorldForAoi(
        {
          aoiId: typeof body.aoiId === 'string' ? body.aoiId : '',
          startDate: typeof body.startDate === 'string' ? body.startDate : '',
          endDate: typeof body.endDate === 'string' ? body.endDate : '',
          confidenceThreshold: body.confidenceThreshold,
        },
        options
      );
      return res.json(result);
    } catch (err) {
      if (err instanceof DynamicWorldValidationError) {
        return res.status(400).json({ error: err.message });
      }
      if (err instanceof EarthEngineConfigError) {
        return res.status(503).json({
          error: sanitizeEarthEngineError(err),
          code: err.code,
        });
      }
      if (err instanceof EarthEngineTimeoutError) {
        return res.status(504).json({
          error: sanitizeEarthEngineError(err),
          code: err.code,
        });
      }
      if (err instanceof EarthEngineAuthError) {
        return res.status(502).json({
          error: sanitizeEarthEngineError(err),
          code: err.code,
        });
      }
      return res.status(502).json({
        error: sanitizeEarthEngineError(err),
      });
    }
  });

  return router;
}

