const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const coreUrl = pathToFileURL(path.join(__dirname, '../supabase/functions/jpmap-mcp/mcp-core.mjs')).href;
const { validate } = require('../cloud-sync.js');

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
