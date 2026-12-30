const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../place-search.js');
const feature = (properties = {}, coords = [135.7844, 34.9943]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: coords },
  properties: { name: '清水寺', countrycode: 'JP', osm_type: 'W', osm_id: 1, state: '京都府', city: '京都市', district: '東山区', locality: '清水一丁目', street: '音羽道', postcode: '605-0922', ...properties } });
const response = features => ({ ok: true, json: async () => ({ features }) });
test('Japanese candidates keep source addresses, longitude order, distinct namesakes and missing house numbers', () => {
  const rows = S.normalize({ features: [feature(), feature(), feature({ osm_id: 2 }, [135.51, 34.65]), feature({ osm_id: 3, housenumber: '1' }),
    feature({ countrycode: 'US' }), feature({}, [null, 35]), feature({}, [140, 100])] });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].lng, 135.7844); assert.equal(rows[0].lat, 34.9943);
  assert.equal(rows[0].address, '〒605-0922 京都府 京都市 東山区 清水一丁目 音羽道');
  assert.equal(rows[0].incomplete, true); assert.equal(rows[2].incomplete, false);
  assert.throws(() => S.normalize({ error: 'bad' }), /格式异常/);
});
test('client restricts Japan, uses supported local language, caches requests and expires them', async () => {
  let time = 10000, urls = [];
  const client = S.createClient({ minIntervalMs: 0, now: () => time, fetchImpl: async url => { urls.push(new URL(url)); return response([feature()]); } });
  assert.equal((await client.search(' 清水寺 ', { bias: { lat: 35.011, lng: 135.761 } })).length, 1);
  await client.search('清水寺', { bias: { lat: 35.011, lng: 135.761 } });
  assert.equal(urls.length, 1); assert.equal(urls[0].searchParams.get('countrycode'), 'JP');
  assert.equal(urls[0].searchParams.get('lang'), 'default'); assert.equal(urls[0].searchParams.get('lon'), '135.76');
  time += 31 * 60 * 1000;
  await client.search('清水寺', { bias: { lat: 35.011, lng: 135.761 } }); assert.equal(urls.length, 2);
  await client.search('清'); assert.equal(urls.length, 2);
});
test('errors are actionable, failed requests are not cached', async () => {
  let calls = 0;
  const client = S.createClient({ minIntervalMs: 0, fetchImpl: async () => { calls++; return { ok: false, status: 429 }; } });
  await assert.rejects(client.search('清水寺'), /频繁/); await assert.rejects(client.search('清水寺'), /频繁/); assert.equal(calls, 2);
});
test('request cancellation and timeout abort the actual fetch', async () => {
  const fetchImpl = (_, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
  const client = S.createClient({ fetchImpl, timeoutMs: 15, minIntervalMs: 0 });
  const controller = new AbortController(), pending = client.search('清水寺', { signal: controller.signal });
  controller.abort(); await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(client.search('清水寺'), /超时/);
});

test('parseDirectLocation parses coordinates, swapped JP pairs, Google Maps URLs and rejects unsafe inputs', () => {
  assert.equal(S.parseDirectLocation('35.65858, 139.74543').lat, 35.65858);
  assert.equal(S.parseDirectLocation('35.65858，139.74543').lng, 139.74543);
  assert.equal(S.parseDirectLocation('35.65858 139.74543').source, 'direct');
  assert.equal(S.parseDirectLocation('35.65858 139.74543').locationAccuracy, 'user-provided');
  assert.equal(S.parseDirectLocation('95, 139.7'), null);
  assert.equal(S.parseDirectLocation('35.6, 200'), null);
  assert.equal(S.parseDirectLocation('清水寺'), null);

  const swapped = S.parseDirectLocation('139.74543, 35.65858');
  assert.equal(swapped.lat, 35.65858);
  assert.equal(swapped.lng, 139.74543);
  assert.equal(swapped.swapped, true);

  const placeUrl = 'https://www.google.com/maps/place/%E6%B5%85%E8%8D%89%E5%AF%BA+Kaminarimon/@35.7000,139.7000,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d35.7147651!4d139.7966553';
  const parsedPlace = S.parseDirectLocation(placeUrl);
  assert.equal(parsedPlace.name, '浅草寺 Kaminarimon');
  assert.equal(parsedPlace.lat, 35.7147651);
  assert.equal(parsedPlace.lng, 139.7966553);

  const badEncoding = S.parseDirectLocation('https://www.google.co.jp/maps/place/%E0%A4%A/@35.68,139.76,15z');
  assert.equal(badEncoding.lat, 35.68);
  assert.equal(badEncoding.name, '35.68, 139.76');

  for (const param of ['q', 'query', 'll', 'center', 'destination']) {
    const u = `https://maps.google.com/?${param}=34.9943,135.7844`;
    assert.equal(S.parseDirectLocation(u).lat, 34.9943);
  }
  const longName = encodeURIComponent('あ'.repeat(120));
  assert.equal(S.parseDirectLocation(`https://www.google.com/maps/place/${longName}/@35.68,139.76,15z`).name.length, 80);

  assert.deepEqual(S.parseDirectLocation('https://maps.app.goo.gl/abc123'), { unsupportedShortUrl: true });
  assert.deepEqual(S.parseDirectLocation('https://goo.gl/maps/xyz789'), { unsupportedShortUrl: true });

  for (const unsafe of [
    'javascript:alert(1)//35.68,139.76',
    'file:///maps/place/foo/@35.68,139.76',
    'https://user:pass@www.google.com/maps/@35.68,139.76,15z',
    'https://www.google.com:8443/maps/@35.68,139.76,15z',
    'https://evil-google.com/maps/@35.68,139.76,15z',
    'https://www.google.com/search?q=35.68,139.76'
  ]) {
    assert.equal(S.parseDirectLocation(unsafe), null, unsafe);
  }
});

test('direct locations and short URLs bypass network requests', async () => {
  let calls = 0;
  const client = S.createClient({ minIntervalMs: 0, fetchImpl: async () => { calls++; return response([]); } });
  const rows = await client.search('35.65858, 139.74543');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'direct');
  await assert.rejects(client.search('https://maps.app.goo.gl/abc123'), /短链接/);
  assert.equal(calls, 0);
});

test('normalizeGsi and normalizeNominatim validate, filter Japan, deduplicate and cap results', () => {
  assert.throws(() => S.normalizeGsi({}), /格式异常/);
  const gsiRows = S.normalizeGsi([
    { geometry: { type: 'Point', coordinates: [139.7454, 35.6585] }, properties: { title: '東京都港区芝公園四丁目2-8' } },
    { geometry: { type: 'Point', coordinates: [139.7454, 35.6585] }, properties: { title: '東京都港区芝公園四丁目2-8' } },
    { geometry: { type: 'Point', coordinates: [-122.4, 37.7] }, properties: { title: 'San Francisco' } },
    { geometry: { type: 'LineString', coordinates: [[139.7, 35.6]] }, properties: { title: 'bad geom' } },
    { geometry: { type: 'Point', coordinates: [139.7, 35.6] }, properties: { title: '  ' } },
    ...Array.from({ length: 8 }, (_, i) => ({ geometry: { type: 'Point', coordinates: [139.7 + i * 0.01, 35.6] }, properties: { title: `地点${i}` } }))
  ]);
  assert.equal(gsiRows.length, 6);
  assert.equal(gsiRows[0].source, 'gsi');
  assert.equal(gsiRows[0].incomplete, false);

  assert.throws(() => S.normalizeNominatim({}), /格式异常/);
  const nomRows = S.normalizeNominatim([
    { osm_type: 'way', osm_id: 10, lat: '35.6585', lon: '139.7454', name: '東京タワー', address: { country_code: 'jp', postcode: '105-0011', state: '東京都', city: '港区', road: '芝公園', house_number: '4-2-8' } },
    { osm_type: 'way', osm_id: 10, lat: '35.6585', lon: '139.7454', name: '東京タワー', address: { country_code: 'jp' } },
    { osm_type: 'node', osm_id: 11, lat: '35.6', lon: '139.7', name: '新宿', address: { country_code: 'jp', state: '東京都', city: '新宿区' } },
    { osm_type: 'node', osm_id: 12, lat: '40.7', lon: '-74.0', name: 'NYC', address: { country_code: 'us' } }
  ]);
  assert.equal(nomRows.length, 2);
  assert.equal(nomRows[0].source, 'nominatim');
  assert.equal(nomRows[0].incomplete, false);
  assert.equal(nomRows[0].address, '〒105-0011 東京都 港区 芝公園 4-2-8');
  assert.equal(nomRows[1].incomplete, true);
});

test('fallback chain normalizes full-width addresses, skips Nominatim during autocomplete, and preserves Photon errors', async () => {
  const seen = [];
  const client = S.createClient({ minIntervalMs: 0, fetchImpl: async url => {
    const parsed = new URL(url);
    seen.push(parsed);
    if (parsed.origin === 'https://photon.komoot.io') return response([]);
    if (parsed.origin === 'https://msearch.gsi.go.jp') return { ok: true, json: async () => [] };
    return { ok: true, json: async () => [{ osm_type: 'node', osm_id: 99, lat: '35.6585', lon: '139.7454', name: '東京タワー', address: { country_code: 'jp', state: '東京都', road: '芝公園', house_number: '4-2-8' } }] };
  } });
  const autoRows = await client.search('〒１０５−００１１　港区芝公園４−２−８', { autocomplete: true });
  assert.equal(autoRows.length, 0);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].searchParams.get('q'), '105-0011 港区芝公園4-2-8');

  // Empty autocomplete must not poison cache; explicit search calls Nominatim.
  const fullRows = await client.search('〒１０５−００１１　港区芝公園４−２−８');
  assert.equal(fullRows.length, 1);
  assert.equal(fullRows[0].source, 'nominatim');
  assert.equal(seen.some(u => u.origin === 'https://nominatim.openstreetmap.org'), true);

  // Photon 429 must fail directly without falling back.
  let calls429 = 0;
  const c429 = S.createClient({ minIntervalMs: 0, fetchImpl: async () => { calls429++; return { ok: false, status: 429 }; } });
  await assert.rejects(c429.search('清水寺'), /频繁/);
  assert.equal(calls429, 1);

  // Photon 500 falls back to GSI and succeeds if GSI returns data.
  const c500 = S.createClient({ minIntervalMs: 0, fetchImpl: async url => {
    if (url.startsWith(S.ENDPOINT)) return { ok: false, status: 503 };
    return { ok: true, json: async () => [{ geometry: { type: 'Point', coordinates: [135.7844, 34.9943] }, properties: { title: '京都府京都市東山区清水' } }] };
  } });
  const fallbackRows = await c500.search('清水');
  assert.equal(fallbackRows[0].source, 'gsi');

  // Photon 500 rethrows original error if GSI and Nominatim return empty.
  const cAllEmpty = S.createClient({ minIntervalMs: 0, fetchImpl: async url => {
    if (url.startsWith(S.ENDPOINT)) return { ok: false, status: 500 };
    if (url.startsWith(S.GSI_ENDPOINT)) return { ok: true, json: async () => [] };
    return { ok: true, json: async () => [] };
  } });
  await assert.rejects(cAllEmpty.search('清水'), /500/);

  // Abort stops fallback chain immediately.
  const controller = new AbortController();
  const cAbort = S.createClient({ minIntervalMs: 0, fetchImpl: async url => {
    if (url.startsWith(S.ENDPOINT)) { controller.abort(); return response([]); }
    throw new Error('should not fallback after abort');
  } });
  await assert.rejects(cAbort.search('清水', { signal: controller.signal }), { name: 'AbortError' });
});
