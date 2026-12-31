// Pure ESM MCP Streamable HTTP core for JPmap.
// Runs in both Supabase Edge Functions (Deno) and Node.js 22 unit tests with zero external dependencies.

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const PLACE_CATEGORIES = ['stay', 'food', 'sight', 'anime', 'shop', 'maimai'];
const ALL_VALID_CATEGORIES = [...PLACE_CATEGORIES, 'flight'];
const PHOTON_ENDPOINT = 'https://photon.komoot.io/api/';
const GSI_ENDPOINT = 'https://msearch.gsi.go.jp/address-search/AddressSearch';
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const COORD_PAIR = /^([+-]?\d+(?:\.\d+)?)(?:\s*[,，]\s*|\s+)([+-]?\d+(?:\.\d+)?)$/;

function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}

function tripDays(trip) {
  if (!trip) return [];
  if (!isDate(trip.startDate) || !isDate(trip.endDate) || trip.endDate < trip.startDate) {
    throw new Error('请选择有效的出发和结束日期（YYYY-MM-DD，且结束日期不早于出发日期）');
  }
  const count = Math.round((Date.parse(trip.endDate) - Date.parse(trip.startDate)) / 86400000) + 1;
  if (count > 366) throw new Error('一次行程最多设置 366 天');
  return Array.from({ length: count }, (_, i) => new Date(Date.parse(trip.startDate) + i * 86400000).toISOString().slice(0, 10));
}

function emptyPayload() {
  return { places: [], flights: [], works: [], trip: null, accommodationRevision: 3 };
}

function safeHttpUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.length > 2048) throw new Error('链接过长（最多 2048 字符）');
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error('预订或活动链接必须是合法的 http:// 或 https:// 网址'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('预订或活动链接必须以 https:// 或 http:// 开头');
  }
  return parsed.href;
}

function validatePayload(payload) {
  if (!payload || !Array.isArray(payload.places) || !Array.isArray(payload.flights) || !Array.isArray(payload.works)) {
    throw new Error('行程数据不完整');
  }
  for (const p of payload.places) {
    if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' ||
        !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) {
      throw new Error('行程包含无效地点');
    }
    if (!ALL_VALID_CATEGORIES.includes(p.category)) throw new Error('行程包含不支持的地点类别');
  }
  if (payload.flights.some(f => !f || typeof f.id !== 'string')) throw new Error('航班数据不完整');
  if (payload.works.length > 20) throw new Error('关注作品数量超出上限');
  if (Object.hasOwn(payload, 'trip')) tripDays(payload.trip);
  const json = JSON.stringify(payload);
  let spaces = 0, quoted = false;
  for (let i = 0; i < json.length; i++) {
    if (quoted && json[i] === '\\') i++;
    else if (json[i] === '"') quoted = !quoted;
    else if (!quoted && (json[i] === ',' || json[i] === ':')) spaces++;
  }
  if (new TextEncoder().encode(json).byteLength + spaces > 2000000) {
    throw new Error('行程数据超出 2MB 上限');
  }
  return payload;
}

function offsetMinutes(value) {
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(value || '');
  if (!match || Number(match[3]) > 59) throw new Error('时区请填写为 +08:00、+09:00 或 -05:00');
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  if (minutes > (match[1] === '-' ? 720 : 840)) throw new Error('时区须在 UTC-12:00 至 UTC+14:00 之间');
  return (match[1] === '-' ? -1 : 1) * minutes;
}

function buildFlight(values, trip, id, existing = null) {
  tripDays(trip);
  if (!trip) throw new Error('请先调用 set_trip_dates 设置行程日期，再添加航班');
  const text = (key, max, required = false, fallback = '') => {
    const raw = values[key] !== undefined ? values[key] : (existing ? existing[key] : fallback);
    const value = String(raw || '').trim();
    if (required && !value) throw new Error('请填写航班号、出发机场和到达机场');
    if (value.length > max) throw new Error(`航班字段 ${key} 过长`);
    return value;
  };
  const code = text('code', 12, true).toUpperCase().replace(/\s/g, '');
  if (!/^[A-Z0-9]{2,12}$/.test(code)) throw new Error('航班号请使用英文字母和数字，例如 HO1337');
  const date = text('date', 10, true);
  const endDate = text('endDate', 10, false, date) || date;
  if (!isDate(date) || !isDate(endDate)) throw new Error('请填写有效的出发与到达日期（YYYY-MM-DD）');
  if (date < trip.startDate || date > trip.endDate) {
    throw new Error(`出发日期 ${date} 不在当前行程范围（${trip.startDate} 至 ${trip.endDate}）内，请先调整行程日期`);
  }
  const fromTime = text('fromTime', 5, true);
  const toTime = text('toTime', 5, true);
  if (![fromTime, toTime].every(v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v))) {
    throw new Error('请填写有效的起飞与到达时间（HH:MM，24 小时制）');
  }
  const fromUtcOffset = text('fromUtcOffset', 6, false, '+08:00') || '+08:00';
  const toUtcOffset = text('toUtcOffset', 6, false, '+09:00') || '+09:00';
  const elapsed = (Date.parse(`${endDate}T${toTime}:00Z`) - offsetMinutes(toUtcOffset) * 60000 -
    (Date.parse(`${date}T${fromTime}:00Z`) - offsetMinutes(fromUtcOffset) * 60000)) / 60000;
  if (elapsed <= 0 || elapsed > 48 * 60) {
    throw new Error('请检查当地日期、时间和时区，飞行时长须大于 0 且不超过 48 小时');
  }
  const airportCode = key => {
    const value = text(key, 3).toUpperCase();
    if (value && !/^[A-Z]{3}$/.test(value)) throw new Error('机场代码请填写三位英文字母（如 PVG、NRT）或留空');
    return value;
  };
  const confirmed = values.confirmed !== undefined ? values.confirmed === true : (existing ? existing.confirmed === true : false);
  return {
    id,
    date,
    endDate,
    code,
    airline: text('airline', 80),
    from: airportCode('from'),
    fromName: text('fromName', 100, true),
    fromTerminal: text('fromTerminal', 30),
    fromTime,
    fromUtcOffset,
    to: airportCode('to'),
    toName: text('toName', 100, true),
    toTerminal: text('toTerminal', 30),
    toTime,
    toUtcOffset,
    duration: `${Math.floor(elapsed / 60)}h ${String(elapsed % 60).padStart(2, '0')}m`,
    checkInCounter: text('checkInCounter', 30),
    gate: text('gate', 20),
    baggage: text('baggage', 30),
    aircraft: text('aircraft', 80),
    meal: text('meal', 80),
    confirmed,
    personalNote: text('personalNote', 500),
    source: 'ai',
    addedAt: existing?.addedAt || new Date().toISOString()
  };
}

// --- Japan geocoding (mirrors place-search.js) ---
function validCoord(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

function inJapan(lat, lng) {
  return lat >= 20 && lat <= 46 && lng >= 122 && lng <= 154;
}

function parseDirectCoord(match, name) {
  if (!match) return null;
  let lat = Number(match[1]), lng = Number(match[2]);
  if (inJapan(lng, lat)) [lat, lng] = [lng, lat];
  if (!validCoord(lat, lng)) return null;
  return { name: name || `${lat}, ${lng}`, address: '', lat, lng, source: 'direct' };
}

export function parseDirectLocation(input) {
  const text = String(input ?? '').trim();
  if (!/^https?:\/\//i.test(text)) return parseDirectCoord(text.match(COORD_PAIR));
  let url;
  try { url = new URL(text); } catch { return null; }
  const { hostname, pathname, searchParams } = url;
  if (hostname === 'maps.app.goo.gl' || (hostname === 'goo.gl' && /^\/maps(?:\/|$)/.test(pathname))) {
    return { unsupportedShortUrl: true };
  }
  if (!/^(?:(?:www|maps)\.)?google\.(?:com|co\.jp|co\.uk|com\.tw|com\.hk|com\.sg|com\.au|ca|de|fr|it|es)$/.test(hostname)) {
    return null;
  }
  if (!hostname.startsWith('maps.') && !/^\/maps(?:\/|$)/.test(pathname)) return null;
  let name = pathname.match(/\/maps\/place\/([^/]+)/)?.[1] || '';
  try { name = decodeURIComponent(name.replace(/\+/g, ' ')).trim().slice(0, 80); } catch { name = ''; }
  const point = parseDirectCoord(url.href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?![\d.])/), name);
  if (point) return point;
  for (const key of ['q', 'query', 'll', 'center', 'destination']) {
    const row = parseDirectCoord(searchParams.get(key)?.trim().match(COORD_PAIR), name);
    if (row) return row;
  }
  return parseDirectCoord(pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?![\d.])/), name);
}

export async function searchJapanPlace(query, { fetchImpl = fetch, biasLat, biasLng, timeoutMs = 8000 } = {}) {
  const direct = parseDirectLocation(query);
  if (direct?.unsupportedShortUrl) {
    throw new Error('Google Maps 短链接无法直接解析，请提供完整链接、日文/英文地点名或经纬度');
  }
  if (direct) return [direct];

  const q = String(query || '').trim().slice(0, 80);
  if (q.length < 2) return [];

  const fetchJson = async (url, headers = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        headers: { 'Accept': 'application/json', 'User-Agent': 'JPmap-MCP/1.0 (+https://xzqxh.github.io/JPmap/)', ...headers },
        signal: controller.signal
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. Photon
  const photonUrl = new URL(PHOTON_ENDPOINT);
  photonUrl.search = new URLSearchParams({ q, limit: '10', lang: 'default', countrycode: 'JP' });
  if (validCoord(biasLat, biasLng)) {
    photonUrl.searchParams.set('lat', String(biasLat));
    photonUrl.searchParams.set('lon', String(biasLng));
  }
  const photonData = await fetchJson(photonUrl.href);
  const rows = [];
  const seen = new Set();
  if (Array.isArray(photonData?.features)) {
    for (const f of photonData.features) {
      const p = f?.properties, coords = f?.geometry?.coordinates;
      if (!p || f.geometry?.type !== 'Point' || !Array.isArray(coords)) continue;
      const [lng, lat] = coords;
      if (!validCoord(lat, lng) || String(p.countrycode || '').toUpperCase() !== 'JP') continue;
      const name = String(p.name || p.street || '').trim();
      if (!name) continue;
      const key = `${name}/${lat.toFixed(4)}/${lng.toFixed(4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const parts = [...new Set([p.state, p.county, p.city, p.district, p.locality, p.street, p.housenumber].filter(Boolean).map(String))];
      const address = [p.postcode ? `〒${p.postcode}` : '', ...parts].filter(Boolean).join(' ');
      rows.push({ name, address, lat, lng, source: 'photon' });
      if (rows.length >= 6) return rows;
    }
  }

  // 2. Japan GSI (great for Japanese addresses/landmarks)
  if (rows.length < 3) {
    const gsiUrl = `${GSI_ENDPOINT}?q=${encodeURIComponent(q)}`;
    const gsiData = await fetchJson(gsiUrl);
    if (Array.isArray(gsiData)) {
      for (const f of gsiData) {
        const coords = f?.geometry?.coordinates;
        if (f?.geometry?.type !== 'Point' || !Array.isArray(coords)) continue;
        const [lng, lat] = coords;
        const name = String(f.properties?.title || '').trim();
        if (!validCoord(lat, lng) || !inJapan(lat, lng) || !name) continue;
        const key = `${name}/${lat.toFixed(4)}/${lng.toFixed(4)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({ name, address: name, lat, lng, source: 'gsi' });
        if (rows.length >= 6) return rows;
      }
    }
  }

  // 3. Nominatim fallback
  if (rows.length === 0) {
    const nomUrl = new URL(NOMINATIM_ENDPOINT);
    nomUrl.search = new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', countrycodes: 'jp', limit: '6' });
    const nomData = await fetchJson(nomUrl.href);
    if (Array.isArray(nomData)) {
      for (const item of nomData) {
        if (item?.address?.country_code !== 'jp') continue;
        const lat = Number(item.lat), lng = Number(item.lon);
        if (!validCoord(lat, lng)) continue;
        const a = item.address;
        const parts = [a.state || a.province, a.county, a.city, a.town, a.village, a.city_district, a.suburb, a.quarter, a.road, a.house_number];
        const address = [a.postcode && `〒${a.postcode}`, ...new Set(parts)].filter(Boolean).join(' ') || item.display_name || '';
        const name = String(item.name || item.display_name?.split(',')[0] || address).trim();
        if (!name) continue;
        rows.push({ name, address, lat, lng, source: 'nominatim' });
        if (rows.length >= 6) break;
      }
    }
  }

  return rows;
}

// --- Tool definitions ---
export const TOOLS = [
  {
    name: 'get_itinerary',
    description: '读取用户当前的日本旅行地图行程（包括行程日期范围、已排期与未排期的地点、航班和关注作品数量）。建议在推荐或修改地点前先调用此工具，避免重复推荐。返回的 editableByAi 字段表示该项是否由 AI 添加（AI 只能修改/删除 editableByAi 为 true 的项）。',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        day: {
          type: 'string',
          description: '可选。筛选某一天（YYYY-MM-DD）或 "unscheduled"（未排期）。留空则返回全部行程。'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'search_place',
    description: '搜索日本地点并获取精确经纬度和地址（支持日文/英文/中文地名、日本地址、经纬度或 Google Maps 完整链接）。在不确定地点准确坐标时使用。',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '地点名称、日文地址、经纬度或 Google Maps 完整链接' },
        biasLat: { type: 'number', description: '可选，参考中心纬度（用于优先附近结果）' },
        biasLng: { type: 'number', description: '可选，参考中心经度' }
      },
      required: ['query'],
      additionalProperties: false
    }
  },
  {
    name: 'add_places',
    description: '向用户的日本旅行地图添加一个或多个 AI 推荐地点（单次最多 10 个）。默认写入「未排期」并打上「AI 推荐」标签，不打乱用户已有日程；若用户明确指定了日期也可传入 date。若未传 lat/lng，服务端会自动根据 searchQuery/address/name 搜索日本坐标。',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        places: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          description: '要添加的地点列表',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '地点名称（最多 80 字，例如「池袋阳光水族馆」「河口湖大池公园」）' },
              category: {
                type: 'string',
                enum: PLACE_CATEGORIES,
                description: '地点类别：sight(景点)、food(餐饮)、stay(住宿)、anime(圣地巡礼/二次元活动)、shop(购物)、maimai(机厅)。默认 sight。'
              },
              date: { type: ['string', 'null'], description: '安排日期（YYYY-MM-DD），留空或 null 则放入「未排期」备选清单' },
              endDate: { type: ['string', 'null'], description: '仅 category=stay 时有效，住宿结束日期（YYYY-MM-DD）' },
              meal: { type: 'string', enum: ['', 'lunch', 'dinner'], description: '仅 category=food 时有效，lunch(午餐) 或 dinner(晚餐)' },
              address: { type: 'string', description: '地点地址（可选，最多 240 字）' },
              note: { type: 'string', description: '推荐理由、活动展期、营业时间、门票或交通提示（可选，最多 500 字）' },
              bookingUrl: { type: 'string', description: '可选，活动官网或预订页面链接（https://...）' },
              lat: { type: 'number', description: '可选，纬度。若不传则服务端自动地理编码' },
              lng: { type: 'number', description: '可选，经度。若不传则服务端自动地理编码' },
              searchQuery: { type: 'string', description: '可选，用于服务端自动查找坐标的精确日文/英文检索词（当 name 含活动标题时强烈建议提供纯地名）' }
            },
            required: ['name'],
            additionalProperties: false
          }
        }
      },
      required: ['places'],
      additionalProperties: false
    }
  },
  {
    name: 'update_place',
    description: '修改地图上已有的地点。为保护用户手动规划的行程，只能修改由 AI 添加的地点（editableByAi: true）。',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '地点 ID（从 get_itinerary 或 add_places 获取）' },
        name: { type: 'string' },
        category: { type: 'string', enum: PLACE_CATEGORIES },
        date: { type: ['string', 'null'], description: 'YYYY-MM-DD 或 null（移回未排期）' },
        endDate: { type: ['string', 'null'] },
        meal: { type: 'string', enum: ['', 'lunch', 'dinner'] },
        address: { type: 'string' },
        note: { type: 'string' },
        bookingUrl: { type: 'string' },
        lat: { type: 'number' },
        lng: { type: 'number' }
      },
      required: ['id'],
      additionalProperties: false
    }
  },
  {
    name: 'delete_place',
    description: '删除地图上的地点。为保护用户手动规划的行程，只能删除由 AI 添加的地点（editableByAi: true）。',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '要删除的地点 ID' }
      },
      required: ['id'],
      additionalProperties: false
    }
  },
  {
    name: 'set_trip_dates',
    description: '设置或更新行程的出发与结束日期（YYYY-MM-DD，最多 366 天）。修改日期范围不会删除任何已有地点或航班，范围外的项目会自动归入「未排期」。',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        startDate: { type: 'string', description: '出发日期 YYYY-MM-DD' },
        endDate: { type: 'string', description: '结束日期 YYYY-MM-DD' }
      },
      required: ['startDate', 'endDate'],
      additionalProperties: false
    }
  },
  {
    name: 'add_flight',
    description: '向行程添加一班航班（打上 AI 推荐标记，默认 confirmed=false 待订）。需先设置行程日期，且出发日期 date 须在行程日期范围内。日期时间均按机场当地填写。',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: '航班号，如 HO1337、NH920' },
        airline: { type: 'string', description: '航司名称（可选），如 吉祥航空' },
        fromName: { type: 'string', description: '出发机场名，如 上海浦东' },
        from: { type: 'string', description: '出发机场三字码（可选），如 PVG' },
        fromTerminal: { type: 'string', description: '出发航站楼（可选），如 T2' },
        date: { type: 'string', description: '出发当地日期 YYYY-MM-DD' },
        fromTime: { type: 'string', description: '起飞当地时间 HH:MM（24小时制）' },
        fromUtcOffset: { type: 'string', description: '出发地时区，默认 +08:00' },
        toName: { type: 'string', description: '到达机场名，如 东京成田' },
        to: { type: 'string', description: '到达机场三字码（可选），如 NRT' },
        toTerminal: { type: 'string', description: '到达航站楼（可选），如 T1' },
        endDate: { type: 'string', description: '到达当地日期 YYYY-MM-DD（默认同 date）' },
        toTime: { type: 'string', description: '到达当地时间 HH:MM（24小时制）' },
        toUtcOffset: { type: 'string', description: '到达地时区，默认 +09:00' },
        confirmed: { type: 'boolean', description: '是否已订，默认 false（待订）' },
        aircraft: { type: 'string' },
        meal: { type: 'string' },
        personalNote: { type: 'string', description: '备注（最多 500 字）' }
      },
      required: ['code', 'fromName', 'toName', 'date', 'fromTime', 'toTime'],
      additionalProperties: false
    }
  },
  {
    name: 'update_flight',
    description: '修改由 AI 添加的航班（editableByAi: true）。不能修改用户手动录入的航班。',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '航班 ID' },
        code: { type: 'string' },
        airline: { type: 'string' },
        fromName: { type: 'string' },
        from: { type: 'string' },
        fromTerminal: { type: 'string' },
        date: { type: 'string' },
        fromTime: { type: 'string' },
        fromUtcOffset: { type: 'string' },
        toName: { type: 'string' },
        to: { type: 'string' },
        toTerminal: { type: 'string' },
        endDate: { type: 'string' },
        toTime: { type: 'string' },
        toUtcOffset: { type: 'string' },
        confirmed: { type: 'boolean' },
        aircraft: { type: 'string' },
        meal: { type: 'string' },
        personalNote: { type: 'string' }
      },
      required: ['id'],
      additionalProperties: false
    }
  },
  {
    name: 'delete_flight',
    description: '删除由 AI 添加的航班（editableByAi: true）。不能删除用户手动录入的航班。',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '要删除的航班 ID' }
      },
      required: ['id'],
      additionalProperties: false
    }
  }
];

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function isPlaceOnDay(place, day) {
  if (!place.date) return false;
  return place.endDate ? place.date <= day && day <= place.endDate : place.date === day;
}

async function mutateWithRetry(store, ownerId, mutator) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await store.load(ownerId);
    const expectedVersion = row ? Number(row.version) : 0;
    const payload = row?.payload ? clone(row.payload) : emptyPayload();
    if (!Array.isArray(payload.places)) payload.places = [];
    if (!Array.isArray(payload.flights)) payload.flights = [];
    if (!Array.isArray(payload.works)) payload.works = [];
    if (!Object.hasOwn(payload, 'accommodationRevision')) payload.accommodationRevision = 3;

    const outcome = await mutator(payload);
    validatePayload(payload);
    const saved = await store.save(ownerId, payload, expectedVersion);
    if (saved) {
      return { outcome, version: Number(saved.version), updatedAt: saved.updated_at };
    }
  }
  throw new Error('行程正在被另一台设备同时保存，请稍后重试');
}

async function executeTool(name, args, { store, ownerId, fetchImpl = fetch, randomUUID = () => crypto.randomUUID() }) {
  const input = args && typeof args === 'object' ? args : {};

  if (name === 'get_itinerary') {
    const row = await store.load(ownerId);
    const payload = row?.payload || emptyPayload();
    const days = payload.trip ? tripDays(payload.trip) : [];
    let places = Array.isArray(payload.places) ? payload.places : [];
    let flights = Array.isArray(payload.flights) ? payload.flights : [];
    if (input.day) {
      if (input.day === 'unscheduled') {
        places = places.filter(p => !p.date || !days.some(d => isPlaceOnDay(p, d)));
        flights = flights.filter(f => !days.includes(f.date));
      } else {
        if (!isDate(input.day)) throw new Error('day 参数请填写 YYYY-MM-DD 或 "unscheduled"');
        places = places.filter(p => isPlaceOnDay(p, input.day));
        flights = flights.filter(f => f.date === input.day);
      }
    }
    return {
      trip: payload.trip || null,
      days,
      version: row ? Number(row.version) : 0,
      updatedAt: row?.updated_at || null,
      placesCount: places.length,
      places: places.map(p => ({
        id: p.id,
        name: p.name,
        category: p.category,
        date: p.date || null,
        endDate: p.endDate || null,
        meal: p.meal || '',
        address: p.address || '',
        lat: p.lat,
        lng: p.lng,
        note: p.note || '',
        bookingUrl: p.bookingUrl || '',
        source: p.source || 'user',
        editableByAi: p.source === 'ai'
      })),
      flights: flights.map(f => ({
        id: f.id,
        code: f.code,
        airline: f.airline || '',
        date: f.date,
        endDate: f.endDate || f.date,
        from: f.from || '',
        fromName: f.fromName || '',
        fromTime: f.fromTime || '',
        to: f.to || '',
        toName: f.toName || '',
        toTime: f.toTime || '',
        confirmed: f.confirmed !== false,
        personalNote: f.personalNote || '',
        source: f.source || 'user',
        editableByAi: f.source === 'ai'
      })),
      worksCount: Array.isArray(payload.works) ? payload.works.length : 0
    };
  }

  if (name === 'search_place') {
    const query = String(input.query || '').trim();
    if (!query) throw new Error('请提供 query 搜索词');
    const results = await searchJapanPlace(query, { fetchImpl, biasLat: input.biasLat, biasLng: input.biasLng });
    return { query, count: results.length, results };
  }

  if (name === 'add_places') {
    const items = Array.isArray(input.places) ? input.places : [];
    if (!items.length || items.length > 10) throw new Error('places 必须包含 1 到 10 个地点');

    // Resolve coordinates before acquiring write version so network I/O stays outside retry loop.
    const prepared = [];
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') throw new Error('地点格式无效');
      const placeName = String(raw.name || '').trim().slice(0, 80);
      if (!placeName) throw new Error('每个地点必须提供 name');
      const category = raw.category ? String(raw.category) : 'sight';
      if (!PLACE_CATEGORIES.includes(category)) {
        throw new Error(`不支持的地点类别 "${category}"，可选值：${PLACE_CATEGORIES.join(', ')}`);
      }
      const date = raw.date ? String(raw.date).trim() : null;
      if (date && !isDate(date)) throw new Error(`无效的日期 "${date}"，请使用 YYYY-MM-DD`);
      const endDate = category === 'stay' ? (raw.endDate ? String(raw.endDate).trim() : date) : null;
      if (endDate && !isDate(endDate)) throw new Error(`无效的住宿结束日期 "${endDate}"`);
      if (endDate && date && endDate < date) throw new Error('住宿结束日期不能早于开始日期');
      const meal = category === 'food' && ['lunch', 'dinner'].includes(raw.meal) ? raw.meal : '';
      const bookingUrl = safeHttpUrl(raw.bookingUrl);
      let address = String(raw.address || '').trim().slice(0, 240);
      const note = String(raw.note || '').trim().slice(0, 500);

      let lat = raw.lat !== undefined && raw.lat !== null ? Number(raw.lat) : NaN;
      let lng = raw.lng !== undefined && raw.lng !== null ? Number(raw.lng) : NaN;
      let locationAccuracy;

      if (!validCoord(lat, lng)) {
        const lookupQuery = String(raw.searchQuery || raw.address || placeName).trim();
        const candidates = await searchJapanPlace(lookupQuery, { fetchImpl });
        if (!candidates.length) {
          throw new Error(`未能自动查到「${placeName}」的日本坐标。请先调用 search_place 使用更精确的日文/英文地名，或直接提供 lat/lng`);
        }
        lat = candidates[0].lat;
        lng = candidates[0].lng;
        if (!address && candidates[0].address) address = candidates[0].address.slice(0, 240);
        locationAccuracy = candidates[0].source === 'direct' ? 'user-provided' : `geocoded:${candidates[0].source}`;
      } else {
        locationAccuracy = 'ai-provided';
      }

      prepared.push({
        id: 'ai-' + randomUUID(),
        name: placeName,
        category,
        address,
        bookingProvider: '',
        bookingUrl,
        meal,
        date,
        endDate,
        note,
        lat,
        lng,
        locationAccuracy,
        source: 'ai',
        addedAt: new Date().toISOString()
      });
    }

    const { version } = await mutateWithRetry(store, ownerId, payload => {
      payload.places.push(...prepared);
    });

    return {
      addedCount: prepared.length,
      version,
      added: prepared.map(p => ({
        id: p.id,
        name: p.name,
        category: p.category,
        date: p.date || 'unscheduled',
        address: p.address,
        lat: p.lat,
        lng: p.lng
      }))
    };
  }

  if (name === 'update_place') {
    const id = String(input.id || '').trim();
    if (!id) throw new Error('请提供要修改的地点 id');

    const { outcome, version } = await mutateWithRetry(store, ownerId, payload => {
      const idx = payload.places.findIndex(p => p.id === id);
      if (idx < 0) throw new Error(`未找到 ID 为 "${id}" 的地点`);
      const prev = payload.places[idx];
      if (prev.source !== 'ai') {
        throw new Error(`为保护用户手动规划的行程，AI 不能修改非 AI 添加的地点「${prev.name}」`);
      }
      const nextCategory = input.category !== undefined ? String(input.category) : prev.category;
      if (!PLACE_CATEGORIES.includes(nextCategory)) {
        throw new Error(`不支持的地点类别 "${nextCategory}"`);
      }
      const nextName = input.name !== undefined ? String(input.name).trim().slice(0, 80) : prev.name;
      if (!nextName) throw new Error('地点名称不能为空');
      const nextDate = input.date !== undefined ? (input.date ? String(input.date).trim() : null) : (prev.date || null);
      if (nextDate && !isDate(nextDate)) throw new Error(`无效的日期 "${nextDate}"`);
      const nextEndDate = nextCategory === 'stay'
        ? (input.endDate !== undefined ? (input.endDate ? String(input.endDate).trim() : nextDate) : (prev.endDate || nextDate))
        : null;
      if (nextEndDate && !isDate(nextEndDate)) throw new Error(`无效的住宿结束日期 "${nextEndDate}"`);
      if (nextEndDate && nextDate && nextEndDate < nextDate) throw new Error('住宿结束日期不能早于开始日期');
      const nextLat = input.lat !== undefined ? Number(input.lat) : prev.lat;
      const nextLng = input.lng !== undefined ? Number(input.lng) : prev.lng;
      if (!validCoord(nextLat, nextLng)) throw new Error('经纬度超出有效范围');

      const updated = {
        ...prev,
        name: nextName,
        category: nextCategory,
        date: nextDate,
        endDate: nextEndDate,
        meal: nextCategory === 'food'
          ? (input.meal !== undefined ? (['lunch', 'dinner'].includes(input.meal) ? input.meal : '') : (prev.meal || ''))
          : '',
        address: input.address !== undefined ? String(input.address).trim().slice(0, 240) : (prev.address || ''),
        note: input.note !== undefined ? String(input.note).trim().slice(0, 500) : (prev.note || ''),
        bookingUrl: input.bookingUrl !== undefined ? safeHttpUrl(input.bookingUrl) : (prev.bookingUrl || ''),
        lat: nextLat,
        lng: nextLng,
        source: 'ai'
      };
      payload.places[idx] = updated;
      return updated;
    });

    return { updated: outcome, version };
  }

  if (name === 'delete_place') {
    const id = String(input.id || '').trim();
    if (!id) throw new Error('请提供要删除的地点 id');

    const { outcome, version } = await mutateWithRetry(store, ownerId, payload => {
      const target = payload.places.find(p => p.id === id);
      if (!target) throw new Error(`未找到 ID 为 "${id}" 的地点`);
      if (target.source !== 'ai') {
        throw new Error(`为保护用户手动规划的行程，AI 不能删除非 AI 添加的地点「${target.name}」`);
      }
      payload.places = payload.places.filter(p => p.id !== id);
      return { id: target.id, name: target.name };
    });

    return { deleted: outcome, version };
  }

  if (name === 'set_trip_dates') {
    const nextTrip = { startDate: String(input.startDate || '').trim(), endDate: String(input.endDate || '').trim() };
    const days = tripDays(nextTrip);
    const { version } = await mutateWithRetry(store, ownerId, payload => {
      payload.trip = nextTrip;
    });
    return { trip: nextTrip, totalDays: days.length, version };
  }

  if (name === 'add_flight') {
    const { outcome, version } = await mutateWithRetry(store, ownerId, payload => {
      const flight = buildFlight(input, payload.trip, 'ai-flight-' + randomUUID());
      payload.flights.push(flight);
      return flight;
    });
    return { added: outcome, version };
  }

  if (name === 'update_flight') {
    const id = String(input.id || '').trim();
    if (!id) throw new Error('请提供要修改的航班 id');

    const { outcome, version } = await mutateWithRetry(store, ownerId, payload => {
      const idx = payload.flights.findIndex(f => f.id === id);
      if (idx < 0) throw new Error(`未找到 ID 为 "${id}" 的航班`);
      const prev = payload.flights[idx];
      if (prev.source !== 'ai') {
        throw new Error(`为保护用户手动录入的航班，AI 不能修改非 AI 添加的航班「${prev.code || prev.id}」`);
      }
      const updated = buildFlight(input, payload.trip, prev.id, prev);
      payload.flights[idx] = updated;
      return updated;
    });
    return { updated: outcome, version };
  }

  if (name === 'delete_flight') {
    const id = String(input.id || '').trim();
    if (!id) throw new Error('请提供要删除的航班 id');

    const { outcome, version } = await mutateWithRetry(store, ownerId, payload => {
      const target = payload.flights.find(f => f.id === id);
      if (!target) throw new Error(`未找到 ID 为 "${id}" 的航班`);
      if (target.source !== 'ai') {
        throw new Error(`为保护用户手动录入的航班，AI 不能删除非 AI 添加的航班「${target.code || target.id}」`);
      }
      payload.flights = payload.flights.filter(f => f.id !== id);
      return { id: target.id, code: target.code };
    });
    return { deleted: outcome, version };
  }

  throw new Error(`未知工具：${name}`);
}

export async function handleJsonRpc(message, ctx) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC request' } };
  }
  const { id, method, params } = message;

  // Notifications have no id and expect no JSON-RPC response body (HTTP 202).
  if (id === undefined || method.startsWith('notifications/')) {
    return null;
  }

  if (method === 'initialize') {
    const requested = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0];
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'jpmap-mcp', version: '1.0.0' }
      }
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    if (typeof toolName !== 'string' || !TOOLS.some(t => t.name === toolName)) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${toolName}` } };
    }
    try {
      const data = await executeTool(toolName, params?.arguments, ctx);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          isError: false
        }
      };
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: error?.message || '工具执行失败' }],
          isError: true
        }
      };
    }
  }

  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

export function extractToken(urlString, authHeader) {
  const bearer = String(authHeader || '').match(/^Bearer\s+([A-Za-z0-9_-]{24,128})$/i);
  if (bearer) return bearer[1];
  try {
    const url = new URL(urlString);
    const segments = url.pathname.split('/').filter(Boolean);
    const idx = segments.lastIndexOf('jpmap-mcp');
    if (idx >= 0 && segments[idx + 1] && /^[A-Za-z0-9_-]{24,128}$/.test(segments[idx + 1])) {
      return segments[idx + 1];
    }
    const queryToken = url.searchParams.get('token');
    if (queryToken && /^[A-Za-z0-9_-]{24,128}$/.test(queryToken)) return queryToken;
  } catch { /* ignore invalid URL */ }
  return null;
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
