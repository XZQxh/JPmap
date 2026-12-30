(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JP_PLACE_SEARCH = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const ENDPOINT = 'https://photon.komoot.io/api/';
  const GSI_ENDPOINT = 'https://msearch.gsi.go.jp/address-search/AddressSearch';
  const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
  const pair = /^([+-]?\d+(?:\.\d+)?)(?:\s*[,，]\s*|\s+)([+-]?\d+(?:\.\d+)?)$/;
  function valid(lat, lng) {
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  }
  function inJapan(lat, lng) {
    return lat >= 20 && lat <= 46 && lng >= 122 && lng <= 154;
  }
  function direct(match, name) {
    if (!match) return null;
    let lat = Number(match[1]), lng = Number(match[2]);
    const swapped = inJapan(lng, lat);
    if (swapped) [lat, lng] = [lng, lat];
    if (!valid(lat, lng)) return null;
    return { key: `direct/${lat}/${lng}`, name: name || `${lat}, ${lng}`, address: '', lat, lng,
      incomplete: false, source: 'direct', locationAccuracy: 'user-provided', ...(swapped ? { swapped: true } : {}) };
  }
  function parseDirectLocation(input) {
    const text = String(input ?? '').trim();
    if (!/^https?:\/\//i.test(text)) return direct(text.match(pair));
    let url;
    try { url = new URL(text); } catch { return null; }
    const { hostname, pathname, searchParams } = url;
    if (url.username || url.password || url.port) return null;
    if (hostname === 'maps.app.goo.gl' || (hostname === 'goo.gl' && /^\/maps(?:\/|$)/.test(pathname))) {
      return { unsupportedShortUrl: true };
    }
    if (!/^(?:(?:www|maps)\.)?google\.(?:com|co\.jp|co\.uk|com\.tw|com\.hk|com\.sg|com\.au|ca|de|fr|it|es)$/.test(hostname)) return null;
    if (!hostname.startsWith('maps.') && !/^\/maps(?:\/|$)/.test(pathname)) return null;
    let name = pathname.match(/\/maps\/place\/([^/]+)/)?.[1] || '';
    try { name = decodeURIComponent(name.replace(/\+/g, ' ')).trim().slice(0, 80); } catch { name = ''; }
    const point = direct(url.href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?![\d.])/), name);
    if (point) return point;
    for (const key of ['q', 'query', 'll', 'center', 'destination']) {
      const row = direct(searchParams.get(key)?.trim().match(pair), name);
      if (row) return row;
    }
    return direct(pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?![\d.])/), name);
  }

  function normalizeArray(data, convert) {
    if (!Array.isArray(data)) throw new Error('搜索服务返回的数据格式异常，请重试');
    const rows = new Map();
    for (const item of data) {
      const row = convert(item);
      if (row && !rows.has(row.key)) rows.set(row.key, row);
      if (rows.size === 6) break;
    }
    return [...rows.values()];
  }
  function normalizeGsi(data) {
    return normalizeArray(data, feature => {
      const geometry = feature?.geometry;
      if (geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates)) return;
      const [lng, lat] = geometry.coordinates;
      const name = feature.properties?.title;
      if (!valid(lat, lng) || !inJapan(lat, lng) || typeof name !== 'string' || !name.trim()) return;
      return { key: `gsi/${name.trim()}/${lat}/${lng}`, name: name.trim(), address: name.trim(), lat, lng, incomplete: false, source: 'gsi' };
    });
  }
  function normalizeNominatim(data) {
    return normalizeArray(data, item => {
      const a = item?.address;
      if (a?.country_code !== 'jp') return;
      const number = value => typeof value === 'string' && value.trim() ? Number(value) : value;
      const lat = number(item.lat), lng = number(item.lon);
      if (!valid(lat, lng)) return;
      const road = a.road || a.street;
      const parts = [a.state || a.province, a.county, a.city, a.town, a.village, a.city_district,
        a.suburb, a.quarter, a.neighbourhood, road, a.house_number];
      const address = [a.postcode && `〒${a.postcode}`, ...new Set(parts)].filter(Boolean).join(' ') || item.display_name || '';
      const name = String(item.name || item.display_name?.split(',')[0] || address).trim();
      if (!name) return;
      const key = item.osm_type && item.osm_id ? `${item.osm_type}/${item.osm_id}` : item.place_id || `${name}/${lat}/${lng}`;
      return { key: `nominatim/${key}`, name, address, lat, lng, incomplete: !(road && a.house_number), source: 'nominatim' };
    });
  }
  function normalize(data) {
    if (!Array.isArray(data?.features)) throw new Error('搜索服务返回的数据格式异常，请重试');
    const seen = new Set(), rows = [];
    for (const feature of data.features) {
      const p = feature?.properties, coords = feature?.geometry?.coordinates;
      if (!p || feature.geometry?.type !== 'Point' || !Array.isArray(coords)) continue;
      const [lng, lat] = coords;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      if (String(p.countrycode || '').toUpperCase() !== 'JP') continue;
      const name = String(p.name || p.street || '').trim();
      if (!name) continue;
      const key = p.osm_type && p.osm_id ? `${p.osm_type}/${p.osm_id}` : `${name}/${lat}/${lng}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const parts = [...new Set([p.state, p.county, p.city, p.district, p.locality, p.street, p.housenumber].filter(Boolean).map(String))];
      const address = [p.postcode ? `〒${p.postcode}` : '', ...parts].filter(Boolean).join(' ');
      rows.push({ key, name, address, lat, lng, incomplete: !(p.street && p.housenumber) });
      if (rows.length === 6) break;
    }
    return rows;
  }
  function createClient({ fetchImpl = (...args) => fetch(...args), now = Date.now, timeoutMs = 12000, minIntervalMs = 1000 } = {}) {
    const cache = new Map();
    const starts = new Map();
    async function search(query, { signal, bias, autocomplete = false } = {}) {
      const location = parseDirectLocation(query);
      if (location?.unsupportedShortUrl) throw new Error('Google 地图短链接无法在网页直接解析，请在浏览器打开后复制完整网址，或复制经纬度坐标');
      if (location) return [location];
      query = String(query || '').trim().slice(0, 80);
      if (query.length < 2) return [];
      signal?.throwIfAborted();
      const url = new URL(ENDPOINT);
      // The public server supports "default", en/de/fr; ja is rejected.
      url.search = new URLSearchParams({ q: query, limit: '10', lang: 'default', countrycode: 'JP' });
      if (Number.isFinite(bias?.lat) && Number.isFinite(bias?.lng)) {
        url.searchParams.set('lat', bias.lat.toFixed(2));
        url.searchParams.set('lon', bias.lng.toFixed(2));
      }
      const key = url.href, saved = cache.get(key);
      if (saved && now() - saved.time < 30 * 60 * 1000) return saved.rows;
      const normalized = query.normalize('NFKC').replace(/[‐‑‒–—―−]/g, '-').replace(/^〒\s*/, '');
      const sources = [
        [url, normalize],
        [new URL(GSI_ENDPOINT + '?' + new URLSearchParams({ q: normalized })), normalizeGsi]
      ];
      if (!autocomplete) sources.push([new URL(NOMINATIM_ENDPOINT + '?' + new URLSearchParams({
        q: normalized, countrycodes: 'jp', format: 'jsonv2', addressdetails: '1', limit: '6', 'accept-language': 'ja,zh-CN,en'
      })), normalizeNominatim]);
      let firstError;
      for (const [endpoint, convert] of sources) {
        let rows;
        try {
          rows = await request(endpoint, convert, signal);
        } catch (error) {
          if (signal?.aborted || error.name === 'AbortError' || (convert === normalize && !error.retryable)) throw error;
          firstError ??= error;
          continue;
        }
        if (!rows.length) continue;
        remember(key, rows);
        return rows;
      }
      if (firstError) throw firstError;
      if (!autocomplete) remember(key, []);
      return [];
    }
    function remember(key, rows) {
      cache.delete(key);
      if (cache.size >= 50) cache.delete(cache.keys().next().value);
      cache.set(key, { rows, time: now() });
    }
    async function request(url, convert, signal) {
      signal?.throwIfAborted();
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      let timer, timedOut = false;
      try {
        let lastStart;
        do {
          lastStart = starts.get(url.origin) ?? -Infinity;
          const delay = minIntervalMs - (now() - lastStart);
          if (delay > 0) await new Promise((resolve, reject) => {
            const stop = () => { clearTimeout(wait); reject(new DOMException('Aborted', 'AbortError')); };
            const wait = setTimeout(() => { controller.signal.removeEventListener('abort', stop); resolve(); }, delay);
            controller.signal.addEventListener('abort', stop, { once: true });
          });
          controller.signal.throwIfAborted();
          // Another search may have started while this request was waiting.
        } while (starts.get(url.origin) > lastStart);
        starts.set(url.origin, now());
        timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
        const response = await fetchImpl(url.href, { signal: controller.signal, credentials: 'omit', headers: { Accept: 'application/json' } });
        if (!response.ok) {
          const error = new Error(response.status === 429 ? '搜索过于频繁，请稍后重试' : `搜索服务暂不可用（${response.status}），请重试`);
          error.retryable = response.status >= 500 && response.status < 600;
          throw error;
        }
        const rows = convert(await response.json());
        controller.signal.throwIfAborted();
        return rows;
      } catch (error) {
        if (timedOut) throw new Error('地址搜索超时，请重试');
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (error instanceof TypeError) throw Object.assign(new Error('无法连接地址搜索服务，请检查网络后重试'), { retryable: true });
        throw error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      }
    }
    return { search };
  }
  return { ENDPOINT, GSI_ENDPOINT, NOMINATIM_ENDPOINT, parseDirectLocation, normalize, normalizeGsi, normalizeNominatim, createClient };
});
