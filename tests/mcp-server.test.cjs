const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const coreUrl = pathToFileURL(path.join(__dirname, '../supabase/functions/jpmap-mcp/mcp-core.mjs')).href;
const { validate, detectMcpProvider, formatMcpLabel } = require('../cloud-sync.js');

function createMemoryStore(initial = null) {
  const rows = new Map();
  if (initial) {
    rows.set(initial.ownerId, {
      owner_id: initial.ownerId,
      payload: JSON.parse(JSON.stringify(initial.payload)),
      version: initial.version ?? 1,
      updated_at: '2026-12-31T00:00:00.000Z'
    });
  }
  return {
    rows,
    async load(ownerId) {
      const row = rows.get(ownerId);
      return row ? JSON.parse(JSON.stringify(row)) : null;
    },
    async save(ownerId, payload, expectedVersion) {
      const current = rows.get(ownerId);
      if (expectedVersion === 0) {
        if (current) return null;
        const created = { owner_id: ownerId, payload: JSON.parse(JSON.stringify(payload)), version: 1, updated_at: new Date().toISOString() };
        rows.set(ownerId, created);
        return JSON.parse(JSON.stringify(created));
      }
      if (!current || Number(current.version) !== Number(expectedVersion)) return null;
      const updated = {
        owner_id: ownerId,
        payload: JSON.parse(JSON.stringify(payload)),
        version: current.version + 1,
        updated_at: new Date().toISOString()
      };
      rows.set(ownerId, updated);
      return JSON.parse(JSON.stringify(updated));
    }
  };
}

test('MCP initialize, notifications, and tools/list follow Streamable HTTP JSON-RPC 2.0', async () => {
  const { handleJsonRpc, extractToken, sha256Hex } = await import(coreUrl);
  const store = createMemoryStore();
  const ctx = { store, ownerId: 'user-1' };

  const init = await handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, ctx);
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'jpmap-mcp');
  assert.ok(init.result.capabilities.tools);

  const notif = await handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx);
  assert.equal(notif, null);

  const list = await handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx);
  const names = list.result.tools.map(t => t.name);
  for (const expected of ['get_itinerary', 'search_place', 'add_places', 'update_place', 'delete_place', 'set_trip_dates', 'add_flight', 'update_flight', 'delete_flight']) {
    assert.ok(names.includes(expected), `Expected tool ${expected}`);
  }

  assert.equal(extractToken('https://example.supabase.co/functions/v1/jpmap-mcp/jpm_0123456789abcdef0123456789abcdef', null), 'jpm_0123456789abcdef0123456789abcdef');
  assert.equal(extractToken('https://example.supabase.co/functions/v1/jpmap-mcp', 'Bearer jpm_0123456789abcdef0123456789abcdef'), 'jpm_0123456789abcdef0123456789abcdef');
  assert.equal(extractToken('https://example.supabase.co/functions/v1/jpmap-mcp/short', null), null);
  assert.equal((await sha256Hex('jpm_test')).length, 64);
});

test('AI can add places with auto-geocoding, update/delete its own places, and is blocked from modifying manual places', async () => {
  const { handleJsonRpc } = await import(coreUrl);
  const ownerId = 'user-protect';
  const store = createMemoryStore({
    ownerId,
    version: 3,
    payload: {
      places: [{ id: 'manual-1', name: '浅草寺', category: 'sight', date: '2027-02-20', lat: 35.7148, lng: 139.7967, address: '台东区浅草' }],
      flights: [{ id: 'manual-f1', code: 'HO1337', date: '2027-02-20', endDate: '2027-02-20', fromName: '上海浦东', toName: '东京成田', fromTime: '09:00', toTime: '13:00', fromUtcOffset: '+08:00', toUtcOffset: '+09:00', confirmed: true }],
      works: [],
      trip: { startDate: '2027-02-20', endDate: '2027-02-25' },
      accommodationRevision: 3
    }
  });

  const mockFetch = async url => {
    if (String(url).includes('photon.komoot.io')) {
      return {
        ok: true,
        async json() {
          return {
            features: [{
              geometry: { type: 'Point', coordinates: [139.7198, 35.7290] },
              properties: { countrycode: 'JP', name: 'サンシャイン水族館', state: '東京都', city: '豊島区', street: '東池袋' }
            }]
          };
        }
      };
    }
    return { ok: false, async json() { return null; } };
  };

  let seq = 0;
  const ctx = { store, ownerId, fetchImpl: mockFetch, randomUUID: () => `uuid-${++seq}` };

  // 1. Add AI place without lat/lng -> auto-geocoded and defaults to unscheduled
  const addRes = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'add_places',
      arguments: {
        places: [{
          name: '池袋阳光水族馆 × MyGO 联动',
          category: 'anime',
          searchQuery: 'サンシャイン水族館',
          note: '2027年1月22日至2月23日，特设会场免费入场'
        }]
      }
    }
  }, ctx);
  assert.equal(addRes.result.isError, false);
  const added = JSON.parse(addRes.result.content[0].text);
  assert.equal(added.addedCount, 1);
  assert.equal(added.added[0].date, 'unscheduled');
  assert.equal(added.added[0].lat, 35.7290);
  const aiPlaceId = added.added[0].id;

  // Validate stored payload against JPmap's official cloud-sync validator
  const savedRow = await store.load(ownerId);
  assert.equal(savedRow.version, 4);
  assert.doesNotThrow(() => validate(savedRow.payload));

  // 2. AI can update its own place
  const updAi = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'update_place', arguments: { id: aiPlaceId, date: '2027-02-23' } }
  }, ctx);
  assert.equal(updAi.result.isError, false);
  assert.equal(JSON.parse(updAi.result.content[0].text).updated.date, '2027-02-23');

  // 3. AI is blocked from modifying or deleting manual places
  const updManual = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'update_place', arguments: { id: 'manual-1', name: '被篡改' } }
  }, ctx);
  assert.equal(updManual.result.isError, true);
  assert.match(updManual.result.content[0].text, /不能修改非 AI 添加的地点/);

  const delManual = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 13,
    method: 'tools/call',
    params: { name: 'delete_place', arguments: { id: 'manual-1' } }
  }, ctx);
  assert.equal(delManual.result.isError, true);
  assert.match(delManual.result.content[0].text, /不能删除非 AI 添加的地点/);

  // 4. AI can delete its own place
  const delAi = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 14,
    method: 'tools/call',
    params: { name: 'delete_place', arguments: { id: aiPlaceId } }
  }, ctx);
  assert.equal(delAi.result.isError, false);
  const afterDel = await store.load(ownerId);
  assert.equal(afterDel.payload.places.length, 1);
  assert.equal(afterDel.payload.places[0].id, 'manual-1');
});

test('AI can set trip dates and add/update/delete AI flights while protecting manual flights', async () => {
  const { handleJsonRpc } = await import(coreUrl);
  const ownerId = 'user-flights';
  const store = createMemoryStore({
    ownerId,
    version: 1,
    payload: {
      places: [],
      flights: [{ id: 'manual-flight', code: 'MU523', date: '2027-02-20', endDate: '2027-02-20', fromName: '上海浦东', toName: '东京成田', fromTime: '09:00', toTime: '13:00', fromUtcOffset: '+08:00', toUtcOffset: '+09:00', confirmed: true }],
      works: [],
      trip: { startDate: '2027-02-20', endDate: '2027-02-24' },
      accommodationRevision: 3
    }
  });
  const ctx = { store, ownerId, randomUUID: () => 'flt-1' };

  const setTrip = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 20,
    method: 'tools/call',
    params: { name: 'set_trip_dates', arguments: { startDate: '2027-02-19', endDate: '2027-02-26' } }
  }, ctx);
  assert.equal(setTrip.result.isError, false);
  assert.equal(JSON.parse(setTrip.result.content[0].text).totalDays, 8);

  const addFlight = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 21,
    method: 'tools/call',
    params: {
      name: 'add_flight',
      arguments: {
        code: 'NH920',
        airline: '全日空',
        from: 'PVG',
        fromName: '上海浦东',
        to: 'NRT',
        toName: '东京成田',
        date: '2027-02-19',
        fromTime: '13:15',
        toTime: '17:10'
      }
    }
  }, ctx);
  assert.equal(addFlight.result.isError, false);
  const flight = JSON.parse(addFlight.result.content[0].text).added;
  assert.equal(flight.source, 'ai');
  assert.equal(flight.confirmed, false);
  assert.equal(flight.duration, '2h 55m');

  const delManualFlight = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 22,
    method: 'tools/call',
    params: { name: 'delete_flight', arguments: { id: 'manual-flight' } }
  }, ctx);
  assert.equal(delManualFlight.result.isError, true);
  assert.match(delManualFlight.result.content[0].text, /不能删除非 AI 添加的航班/);

  const delAiFlight = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 23,
    method: 'tools/call',
    params: { name: 'delete_flight', arguments: { id: flight.id } }
  }, ctx);
  assert.equal(delAiFlight.result.isError, false);

  const finalRow = await store.load(ownerId);
  assert.doesNotThrow(() => validate(finalRow.payload));
  assert.equal(finalRow.payload.flights.length, 1);
  assert.equal(finalRow.payload.flights[0].id, 'manual-flight');
});

test('SQL migration and frontend hooks are present and consistent', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase/mcp-setup.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.jpmap_mcp_tokens/);
  assert.match(sql, /jpmap_create_mcp_token/);
  assert.match(sql, /jpmap_list_mcp_tokens/);
  assert.match(sql, /jpmap_revoke_mcp_token/);
  assert.match(sql, /jpmap_mcp_resolve_token/);
  assert.match(sql, /jpmap_mcp_save_for_owner/);

  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.match(html, /id="cloudMcpGroup"/);
  assert.match(html, /id="cloudMcpCreateBtn"/);
});

test('MCP provider detection recognizes historical labels and aliases', () => {
  for (const [label, expected] of [
    ['ChatGPT / vector', 'ChatGPT'], ['Gemini / agent', 'Gemini'],
    ['Claude / 工作号', 'Claude'], ['DeepSeek', 'DeepSeek'], ['Cursor / 自用', 'other'],
    ['OpenAI', 'ChatGPT'], ['gPt', 'ChatGPT'], ['Anthropic', 'Claude'],
    ['GOOGLE', 'Gemini'], ['dsh / work', 'DeepSeek'], ['mygpt', 'other'], ['dsh2', 'other']
  ]) assert.equal(detectMcpProvider(label), expected, label);
});

test('MCP labels trim optional notes, fall back safely and fit 60 characters', () => {
  assert.equal(formatMcpLabel('Claude', ' 工作号 '), 'Claude / 工作号');
  assert.equal(formatMcpLabel('ChatGPT', '  '), 'ChatGPT');
  assert.equal(formatMcpLabel('other', ' Cursor / 自用 '), 'Cursor / 自用');
  assert.equal(formatMcpLabel('other', ''), '其他 AI 助理');
  assert.equal(formatMcpLabel('constructor', '自用'), '自用');
  assert.equal(formatMcpLabel('Gemini', 'x'.repeat(80)), 'Gemini / ' + 'x'.repeat(51));
  assert.equal(formatMcpLabel('other', 'x'.repeat(80)), 'x'.repeat(60));
});

test('MCP setup offers five platforms and cloud status uses semantic icons without dots', () => {
  const source = require('./source.cjs');
  const html = source('index.html');
  const select = html.match(/<select id="cloudMcpProvider"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...select.matchAll(/<option value="([^"]+)">/g)].map(m => m[1]),
    ['ChatGPT', 'Claude', 'Gemini', 'DeepSeek', 'other']);
  const hint = html.match(/<p class="cloud-mcp-hint">([\s\S]*?)<\/p>/)[1];
  assert.doesNotMatch(hint, /vector/i);
  const button = html.match(/<button[^>]*id="cloudBtn"[^>]*>[\s\S]*?<\/button>/)[0];
  assert.doesNotMatch(button, /<i\b/);
  assert.match(button, /href="#icon-cloud"/);
  for (const name of ['cloud-check', 'cloud-upload', 'cloud-alert']) {
    assert.ok(html.includes('<symbol id="icon-' + name + '"'));
  }
  assert.doesNotMatch(source('cloud-sync.css'), /\.cloud-button(?:\[data-status=[^\]]+\])?\s+i\b/);
  assert.doesNotMatch(source('styles.css'), /\.date-chip(?:\.active)?\.flight-day::after/);

  const publicFiles = require('../scripts/public-files.cjs');
  const cloudJs = source('cloud-sync.js');
  for (const asset of ['assets/ai-chatgpt.svg', 'assets/ai-claude.svg', 'assets/ai-gemini.svg', 'assets/ai-deepseek.svg']) {
    assert.ok(publicFiles.includes(asset), `${asset} must be in scripts/public-files.cjs`);
    assert.ok(cloudJs.includes(`'${asset}'`), `${asset} must be referenced in cloud-sync.js`);
    const svg = fs.readFileSync(path.join(__dirname, '..', asset), 'utf8');
    assert.match(svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.doesNotMatch(svg, /<script\b/i);
  }
});

test('renderDates marks only flight days with an inline plane and accessible label', () => {
  const vm = require('node:vm');
  const src = require('./source.cjs')('itinerary-ui.js');
  const bar = { querySelector: () => null, querySelectorAll: () => [] };
  const days = ['2027-02-19', '2027-02-20'];
  const ctx = vm.createContext({
    DAYS: days, selectedDay: days[0],
    getFlight: day => day === days[0] ? {} : null,
    dateLabel: day => '2/' + day.slice(-2),
    itineraryDate: day => day === days[0] ? '2月19日 周五' : '2月20日 周六',
    placesForDay: () => [], openTripSettings() {},
    document: { getElementById: id => id === 'datebar' ? bar : { addEventListener() {} } }
  });
  vm.runInContext(src.slice(src.indexOf('function renderDates('), src.indexOf('function renderFilters(')), ctx);
  ctx.renderDates();
  const [flight, ordinary] = bar.innerHTML.split('</button>');
  assert.match(flight, /aria-label="2月19日 周五，含航班"/);
  assert.match(flight, /<span>五<svg class="date-flight-icon"[^>]*><use href="#icon-plane"><\/use><\/svg><\/span>/);
  assert.match(ordinary, /aria-label="2月20日 周六"/);
  assert.doesNotMatch(ordinary, /date-flight-icon|，含航班/);
});

test('AI recommended cards use fixed top-right badge and CSS follows DESIGN.md typography rules', () => {
  const vm = require('node:vm');
  const source = require('./source.cjs');
  const ctx = vm.createContext({
    URL,
    CATS: { sight: { label: '景点', soft: '#eef', color: '#336', icon: '<svg></svg>' } },
    mealLabel: () => '',
    dateLabel: d => d,
    bookingLink: () => '',
    placePilgrimThumb: () => '',
    placeDetailsLink: () => '',
    pilgrimage: undefined
  });
  const itinerary = source('app-state.js', 'itinerary-ui.js');
  vm.runInContext(itinerary.slice(itinerary.indexOf('    function escapeHtml('), itinerary.indexOf('    function dayNumber(')), ctx);
  vm.runInContext(itinerary.slice(itinerary.indexOf('    function placeRow('), itinerary.indexOf('    function placePilgrimThumb(')), ctx);

  const manualPlace = ctx.placeRow({ id: 'p1', name: '浅草寺', category: 'sight' }, 0, 2);
  assert.doesNotMatch(manualPlace, /ai-recommended|ai-badge/);

  const aiPlace = ctx.placeRow({ id: 'p2', name: '池袋阳光水族馆', category: 'sight', source: 'ai' }, 1, 2);
  assert.match(aiPlace, /class="place-row ai-recommended"/);
  assert.match(aiPlace, /<strong>池袋阳光水族馆<\/strong>/);
  assert.match(aiPlace, /<div class="place-actions">[\s\S]*?<\/div><em class="ai-badge" aria-label="AI 推荐">AI<\/em>\s*<\/div>$/);

  const flightCtx = vm.createContext({ URL, places: [] });
  vm.runInContext(source('legacy-flights.js', 'airports.js', 'navigation.js'), flightCtx);
  const flightSrc = source('app-state.js', 'flight-ui.js');
  vm.runInContext(flightSrc.slice(flightSrc.indexOf('    function escapeHtml('), flightSrc.indexOf('    function dayNumber(')), flightCtx);
  vm.runInContext(flightSrc.slice(flightSrc.indexOf('    function flightCard('), flightSrc.indexOf("    document.getElementById('closeFlightBtn')")), flightCtx);

  const baseFlight = { id: 'f1', code: 'NH920', airline: '全日空', date: '2027-02-19', from: 'PVG', fromName: '上海浦东', fromTime: '13:15', fromTerminal: 'T2', to: 'NRT', toName: '东京成田', toTime: '17:10', toTerminal: 'T1', confirmed: false };
  const manualFlight = flightCtx.flightCard(baseFlight);
  assert.doesNotMatch(manualFlight, /ai-recommended|ai-badge/);

  const aiFlight = flightCtx.flightCard({ ...baseFlight, source: 'ai' });
  assert.match(aiFlight, /class="flight-card ai-recommended"/);
  assert.match(aiFlight, /aria-label="AI 推荐，/);
  assert.doesNotMatch(aiFlight, /class="flight-label">[\s\S]*?ai-badge[\s\S]*?<span class="flight-status/);
  assert.match(aiFlight, /<em class="ai-badge" aria-hidden="true">AI<\/em>\s*<\/button>$/);
  assert.equal(aiFlight.match(/<button\b/g)?.length, 1);

  const styles = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert.doesNotMatch(styles, /\.place-row\.ai-recommended(?=\s*[,{])[^{}]*\{[^}]*\bpadding(?:-(?:top|bottom))?\s*:/);
  assert.doesNotMatch(styles, /\.flight-card\.ai-recommended(?=\s*[,{])[^{}]*\{[^}]*\bpadding(?:-(?:top|bottom))?\s*:/);
  assert.match(styles, /\.flight-card\.ai-recommended\s+\.flight-top\s*\{[^}]*padding-right:\s*32px;/);
  assert.match(styles, /\.ai-badge\s*\{[^}]*position:\s*absolute;[^}]*top:\s*-1px;[^}]*right:\s*-1px;[^}]*font-size:\s*12px;/);
  assert.ok(styles.includes('linear-gradient(95deg, #ef6c57, #f59e0b 25%, #10b981 50%, #3b82f6 75%, #c048c8)'));

  for (const cssFile of ['cloud-sync.css', 'styles.css']) {
    const css = fs.readFileSync(path.join(__dirname, '..', cssFile), 'utf8');
    assert.doesNotMatch(css, /font-size:\s*(11|13)px\b/, `${cssFile} must not use 11px or 13px font sizes`);
  }
  const cloudCss = fs.readFileSync(path.join(__dirname, '../cloud-sync.css'), 'utf8');
  assert.doesNotMatch(cloudCss, /\.cloud-mcp-create\s+input\s*\{[^}]*font-size:\s*1[0-5]px/);
});
