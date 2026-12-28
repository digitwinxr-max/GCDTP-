import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  buildDestineAuthHeader,
  checkDestineStatus,
  classifyDestineHttpStatus,
  clearDestineCaches,
  decodeBloscZstdBlock,
  extractDestineEra5Grid,
  sanitizeDestineError,
} from '../server/destineEdh.ts';

function encodeBloscZstdFloatChunk(floats: Float32Array): Buffer {
  const rawBytes = Buffer.from(floats.buffer, floats.byteOffset, floats.byteLength);
  const typesize = 4;
  const nelem = floats.length;
  const compressedStreams: Buffer[] = [];
  for (let b = 0; b < typesize; b++) {
    const stream = Buffer.allocUnsafe(nelem);
    for (let i = 0; i < nelem; i++) {
      stream[i] = rawBytes[i * typesize + b];
    }
    compressedStreams.push(zlib.zstdCompressSync(stream));
  }
  const headerSize = 16;
  const blockDataOffset = headerSize + 4;
  const parts: Buffer[] = [];
  for (const cs of compressedStreams) {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeInt32LE(cs.length, 0);
    parts.push(lenBuf, cs);
  }
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(blockDataOffset);
  header[0] = 2;
  header[1] = 1;
  header[2] = 0x01 | 0x10;
  header[3] = typesize;
  header.writeUInt32LE(rawBytes.length, 4);
  header.writeUInt32LE(rawBytes.length, 8);
  header.writeUInt32LE(blockDataOffset + body.length, 12);
  header.writeInt32LE(blockDataOffset, 16);
  return Buffer.concat([header, body]);
}

test('sanitizeDestineError: redacts raw edh_key_, Base64 Basic header, and URL-encoded tokens', () => {
  const sampleKey = 'edh_key_SampleTestToken1234567890abcdef';
  const auth = buildDestineAuthHeader(sampleKey);
  const raw = `Request failed for ${sampleKey} with ${auth} (${encodeURIComponent(sampleKey)})`;
  const clean = sanitizeDestineError(new Error(raw), sampleKey);
  assert.ok(!clean.includes(sampleKey));
  assert.ok(!clean.includes('SampleTestToken'));
  assert.ok(!clean.includes(Buffer.from(`edh:${sampleKey}`).toString('base64')));
  assert.ok(clean.includes('[REDACTED]'));
});

test('classifyDestineHttpStatus: distinguishes unlocked (200), upgraded access (403), and auth failure (401/426)', () => {
  assert.equal(classifyDestineHttpStatus(200), 'unlocked');
  assert.equal(classifyDestineHttpStatus(403), 'locked-upgraded-access');
  assert.equal(classifyDestineHttpStatus(401), 'auth-failed');
  assert.equal(classifyDestineHttpStatus(426), 'auth-failed');
  assert.equal(classifyDestineHttpStatus(null), 'unavailable');
});

test('decodeBloscZstdBlock: decodes split byte-shuffled zstd Blosc1 float32 block', () => {
  const floats = new Float32Array([295.5, 300.25, 289.125, 298.75]);
  const chunk = encodeBloscZstdFloatChunk(floats);
  const decoded = decodeBloscZstdBlock(chunk, 0);
  assert.equal(decoded.length, floats.length * 4);
  for (let i = 0; i < floats.length; i++) {
    assert.equal(decoded.readFloatLE(i * 4), floats[i]);
  }
});

test('checkDestineStatus: parses unconfigured and mixed 200/403 entitlements cleanly', async () => {
  clearDestineCaches();
  const unconf = await checkDestineStatus({ forceRefresh: true, apiKey: '' });
  assert.equal(unconf.configured, false);
  assert.equal(unconf.status, 'unconfigured');
  assert.equal(unconf.unlockedCollections, 0);

  clearDestineCaches();
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/api/stac/v1/collections')) {
      return new Response(
        JSON.stringify({
          collections: [
            { id: 'era5', title: 'ERA5 Zarr mirror' },
            { id: 'climate-dt-2', title: 'Climate DT generation 2 Zarr mirror' },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes('climate-dt-2')) {
      return new Response('Forbidden', { status: 403, statusText: 'Forbidden' });
    }
    return new Response(JSON.stringify({ zarr_format: 3 }), { status: 200 });
  };

  const mockRes = await checkDestineStatus({
    forceRefresh: true,
    apiKey: 'edh_key_mock_test_123456',
    fetchImpl: fakeFetch,
  });
  assert.equal(mockRes.configured, true);
  assert.equal(mockRes.status, 'connected');
  assert.equal(mockRes.valid, true);
  assert.equal(mockRes.climateDtUpgradeRequired, true);
  assert.equal(mockRes.unlockedCollections, 5);
  const dtCol = mockRes.collections.find((c) => c.collectionId === 'climate-dt-2');
  assert.equal(dtCol?.entitlement, 'locked-upgraded-access');
  clearDestineCaches();
});

test('extractDestineEra5Grid: extracts Botswana spatial cells, anomalies, and caches results', async () => {
  clearDestineCaches();
  const tLen = 12;
  const yLen = 6;
  const xLen = 6;
  const lats = new Float64Array([-24.5, -24.4, -24.3, -24.2, -24.1, -22.5]);
  const lons = new Float64Array([24.5, 24.6, 24.7, 24.8, 24.9, 25.5]);

  // 24 monthly steps starting Jan 2023 (days since 1950-01-01)
  const days = new BigInt64Array(24);
  for (let m = 0; m < 24; m++) {
    const dt = Date.UTC(2023 + Math.floor(m / 12), m % 12, 1);
    days[m] = BigInt(Math.round((dt - Date.UTC(1950, 0, 1)) / 86400000));
  }

  function makeChunk(baseVal: number, latestVal: number, isLatest: boolean): Buffer {
    const arr = new Float32Array(tLen * yLen * xLen);
    arr.fill(isLatest ? latestVal : baseVal);
    return encodeBloscZstdFloatChunk(arr);
  }

  let chunkFetches = 0;
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/zarr.json')) {
      return new Response(
        JSON.stringify({
          consolidated_metadata: {
            metadata: {
              t2m: { chunk_grid: { configuration: { chunk_shape: [tLen, yLen, xLen] } } },
            },
          },
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/latitude/c/0')) {
      return new Response(new Uint8Array(zlib.zstdCompressSync(Buffer.from(lats.buffer))), { status: 200 });
    }
    if (url.endsWith('/longitude/c/0')) {
      return new Response(new Uint8Array(zlib.zstdCompressSync(Buffer.from(lons.buffer))), { status: 200 });
    }
    if (url.endsWith('/valid_time/c/0')) {
      return new Response(new Uint8Array(zlib.zstdCompressSync(Buffer.from(days.buffer))), { status: 200 });
    }
    if (url.includes('/t2m/c/')) {
      chunkFetches += 1;
      const isLatest = url.includes('/t2m/c/1/');
      return new Response(new Uint8Array(makeChunk(295.15, 297.15, isLatest)), { status: 200 }); // +2.0 C
    }
    if (url.includes('/tp/c/')) {
      chunkFetches += 1;
      const isLatest = url.includes('/tp/c/1/');
      return new Response(new Uint8Array(makeChunk(0.002, 0.001, isLatest)), { status: 200 }); // ~-49.9 % (leap year 366/365)
    }
    return new Response('Not found', { status: 404 });
  };

  const grid = await extractDestineEra5Grid({
    forceRefresh: true,
    apiKey: 'edh_key_mock_grid_test_999',
    fetchImpl: fakeFetch,
  });

  assert.equal(grid.cached, false);
  assert.equal(grid.cellCount, 4); // (0,0), (0,5), (5,0), (5,5)
  assert.equal(grid.latestMonth, '2024-12');
  assert.equal(grid.summary.meanTempAnomalyC, 2);
  assert.ok(Math.abs((grid.summary.meanPrecipAnomalyPct ?? 0) - -50) <= 0.2);
  assert.equal(grid.cells[0].tempC, 24);
  assert.equal(grid.cells[0].tempAnomalyC, 2);
  assert.ok(Math.abs((grid.cells[0].precipAnomalyPct ?? 0) - -50) <= 0.2);
  assert.equal(chunkFetches, 4);

  const cachedGrid = await extractDestineEra5Grid({
    apiKey: 'edh_key_mock_grid_test_999',
    fetchImpl: fakeFetch,
  });
  assert.equal(cachedGrid.cached, true);
  assert.equal(chunkFetches, 4);
  clearDestineCaches();
});
