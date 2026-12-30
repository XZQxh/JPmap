const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { createController } = require('../cloud-sync.js');
const flightData = require('../flight-data.js');
let pg;
before(async () => {
  pg = new PGlite();
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (current_setting('request.jwt.claims', true)::jsonb->>'sub')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claims', true)::jsonb->>'role' $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated;`);
  await pg.exec(fs.readFileSync(path.join(__dirname, '../supabase/setup.sql'), 'utf8'));
});
after(async () => { await pg?.close(); });
function asUser(id, sql, params = [], role = 'authenticated') {
  return pg.transaction(async tx => {
    const hex = crypto.createHash('sha256').update(id).digest('hex').slice(0, 32);
    const uid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role })]);
    await tx.exec(`SET LOCAL ROLE ${role}`);
    return (await tx.query(sql, params)).rows;
  });
}
const payload = name => ({ places: [{ id: 'p1', name, category: 'sight', lat: 35, lng: 139 }], flights: [], works: [], accommodationRevision: 3 });
function transport(id) {
  return {
    load: async () => (await asUser(id, 'SELECT * FROM public.jpmap_load()'))[0] || null,
    save: async (data, version) => (await asUser(id, 'SELECT * FROM public.jpmap_save($1::jsonb, $2::bigint)', [JSON.stringify(data), version]))[0] || null
  };
}
function device(id, initial, t) {
  let data = initial;
  const cache = new Map();
  const storage = { getItem: key => cache.get(key) || null, setItem: (key, value) => cache.set(key, value) };
  const controller = createController({ transport: transport(id), storage, getSnapshot: () => data, applySnapshot: next => { data = next; } });
  t.after(() => controller.disconnect());
  return { controller, read: () => data, edit: name => { data = payload(name); controller.changed(); }, cache };
}
test('database permits only owner reads and version-checked writes, rejecting anonymous and direct client writes', async () => {
  const alice = transport('policy-alice'), bob = transport('policy-bob');
  assert.equal((await alice.save(payload('private'), 0)).version, 1);
  assert.equal(await bob.load(), null);
  assert.equal((await asUser('policy-bob', 'SELECT * FROM public.jpmap_trips')).length, 0);
  await assert.rejects(asUser('policy-alice', "UPDATE public.jpmap_trips SET payload = '{}'::jsonb"), /permission denied/);
  await assert.rejects(asUser('anon', 'SELECT * FROM public.jpmap_load()', [], 'anon'), /permission denied/);
  await assert.rejects(asUser('anon', 'SELECT * FROM public.jpmap_save($1::jsonb, 0)', [JSON.stringify(payload('bad'))], 'anon'), /permission denied/);
  await assert.rejects(alice.save({ places: [] }, 1), /Invalid itinerary/);
  assert.equal((await alice.load()).payload.places[0].name, 'private');
});
test('concurrent versions cannot overwrite a newer itinerary, including duplicate initial uploads', async () => {
  const cloud = transport('cas');
  const first = await cloud.save(payload('first'), 0);
  assert.equal(await cloud.save(payload('duplicate'), 0), null);
  assert.equal((await cloud.save(payload('second'), first.version)).version, 2);
  assert.equal(await cloud.save(payload('stale'), first.version), null);
  assert.equal((await cloud.load()).payload.places[0].name, 'second');
});
test('four users store independent itineraries and custom date ranges in the same database', async () => {
  for (const name of ['one', 'two', 'three', 'four']) {
    const trip = { startDate: '2028-12-30', endDate: '2029-01-02' };
    await transport(`small-group-${name}`).save({ ...payload(name), trip }, 0);
  }
  for (const name of ['one', 'two', 'three', 'four']) {
    const rows = await asUser(`small-group-${name}`, 'SELECT * FROM public.jpmap_trips');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].payload.places[0].name, name);
    assert.deepEqual(rows[0].payload.trip, { startDate: '2028-12-30', endDate: '2029-01-02' });
  }
});
test('new accounts start empty, guest edits stay local, and another device downloads the saved account itinerary', async t => {
  const pc = device('cross-device', payload('guest plan'), t), phone = device('cross-device', payload('another guest'), t);
  await pc.controller.connect('cross-device');
  assert.equal(pc.read().places.length, 0);
  assert.equal((await transport('cross-device').load()).payload.places.length, 0);
  pc.edit('computer'); await pc.controller.sync();
  await phone.controller.connect('cross-device');
  assert.equal(phone.read().places[0].name, 'computer');
  pc.edit('computer changed'); await pc.controller.sync(); await phone.controller.sync();
  assert.equal(phone.read().places[0].name, 'computer changed');
  assert.ok([...phone.cache.keys()].some(key => key.includes(':backup:')));
  pc.controller.disconnect();
  assert.equal(pc.read().places[0].name, 'guest plan');
});
test('two edited devices report conflict and retain the losing device changes', async t => {
  const pc = device('conflict', payload('initial'), t), phone = device('conflict', payload('default'), t);
  await pc.controller.connect('conflict'); await pc.controller.chooseLocal();
  await phone.controller.connect('conflict'); await phone.controller.chooseCloud();
  pc.edit('new PC'); phone.edit('new phone');
  await pc.controller.sync(); await phone.controller.sync();
  assert.equal(phone.controller.state().choose, true);
  assert.equal(phone.read().places[0].name, 'new phone');
  assert.equal((await transport('conflict').load()).payload.places[0].name, 'new PC');
  await phone.controller.chooseLocal();
  assert.equal((await transport('conflict').load()).payload.places[0].name, 'new phone');
});
test('one browser switches accounts without copying itineraries, and restores the correct cached account', async t => {
  let id = 'account-a', data = payload('guest');
  const cache = new Map(), storage = { getItem: key => cache.get(key) || null, setItem: (key, value) => cache.set(key, value) };
  const c = createController({ storage, getSnapshot: () => data, applySnapshot: value => { data = value; },
    transport: { load: () => transport(id).load(), save: (p, v) => transport(id).save(p, v) } });
  t.after(() => c.disconnect());
  await c.connect(id); data = payload('A private'); c.changed(); await c.sync();
  id = 'account-b'; await c.connect(id);
  assert.equal(data.places.length, 0);
  assert.equal((await transport(id).load()).payload.places.length, 0);
  assert.equal((await transport('account-a').load()).payload.places[0].name, 'A private');
  assert.ok(c.backupPrefixes().every(prefix => !prefix.includes('account-a')));
  data = payload('B private'); c.changed(); await c.sync();
  id = 'account-a'; await c.connect(id);
  assert.equal(data.places[0].name, 'A private');
  assert.equal((await transport('account-b').load()).payload.places[0].name, 'B private');
});
test('existing owner cache and cloud data survive the workspace migration', async t => {
  const id = 'existing-owner', dataCloud = payload('cloud plan');
  const row = await transport(id).save(dataCloud, 0);
  const cache = new Map([['jpmap-cloud-state-v1:test', JSON.stringify({ owner: id, version: Number(row.version), dirty: false })]]);
  let data = payload('cloud plan');
  const c = createController({ storage: { getItem: key => cache.get(key) || null, setItem: (key, value) => cache.set(key, value) },
    transport: transport(id), getSnapshot: () => data, applySnapshot: value => { data = value; } });
  t.after(() => c.disconnect());
  assert.equal(data.places.length, 0);
  await c.connect(id);
  assert.equal(data.places[0].name, 'cloud plan');
  assert.equal((await transport(id).load()).version, row.version);
});

test('custom flights sync only to their owner, and adding in another account leaves legacy flights and all old fields unchanged', async t => {
  const legacy = { ...payload('existing places'), flights: [{ id: 'ho1337', confirmed: false, personalNote: '老用户的备注', customField: { keep: true } }],
    trip: { startDate: '2028-12-30', endDate: '2029-01-03' }, works: [{ id: 1, name: '保留的关注', enabled: true }] };
  const before = await transport('flight-owner-old').save(legacy, 0);
  let id = 'flight-owner-old', data = payload('guest'), cache = new Map();
  const storage = { getItem: key => cache.get(key) || null, setItem: (key, value) => cache.set(key, value) };
  const controller = createController({ storage, getSnapshot: () => data, applySnapshot: value => { data = value; },
    transport: { load: () => transport(id).load(), save: (p, version) => transport(id).save(p, version) } });
  t.after(() => controller.disconnect());
  await controller.connect(id);
  assert.deepEqual(data, legacy);
  id = 'flight-owner-new'; await controller.connect(id);
  assert.deepEqual(data.flights, []);
  data.trip = legacy.trip;
  data.flights.push(flightData.create({ code: 'AB123', date: '2029-01-01', endDate: '2029-01-01', fromName: '出发机场', toName: '到达机场', fromTime: '10:00', toTime: '12:00', fromUtcOffset: '+08:00', toUtcOffset: '+08:00', confirmed: true }, data.trip, 'flight-user-new'));
  controller.changed(); await controller.sync();
  const saved = await transport(id).load();
  assert.equal(saved.payload.flights[0].id, 'flight-user-new');
  const old = await transport('flight-owner-old').load();
  assert.deepEqual(old.payload, legacy); assert.equal(old.version, before.version);
  id = 'flight-owner-old'; await controller.connect(id);
  assert.deepEqual(data, legacy);
  assert.equal((await transport('flight-owner-new').load()).payload.flights.length, 1);
  data.flights.push({ ...saved.payload.flights[0], id: 'flight-owner-old-new' });
  controller.changed(); await controller.sync();
  const extended = (await transport(id).load()).payload;
  assert.deepEqual(extended.flights[0], legacy.flights[0]);
  assert.deepEqual(extended.places, legacy.places); assert.deepEqual(extended.works, legacy.works);
  assert.deepEqual(extended.trip, legacy.trip);
  assert.equal((await transport('flight-owner-new').load()).payload.flights.length, 1);
});

test('summarizePayload is pure and conflictSummary exposes local vs remote comparisons and clears on resolve', async () => {
  const { summarizePayload } = require('../cloud-sync.js');
  const sample = Object.freeze({
    places: Object.freeze([{ id: 'p1', name: '清水寺', category: 'sight', lat: 34.99, lng: 135.78 }]),
    flights: Object.freeze([{ id: 'f1' }, { id: 'f2' }]),
    works: Object.freeze([{ id: 1, name: '轻音' }]),
    trip: Object.freeze({ startDate: '2027-02-12', endDate: '2027-02-22' })
  });
  assert.deepEqual(summarizePayload(sample, { version: 3, updatedAt: '2026-12-30T10:00:00Z' }), {
    dateRange: '2027-02-12 — 2027-02-22', places: 1, flights: 2, works: 1, version: 3, updatedAt: '2026-12-30T10:00:00Z'
  });
  assert.deepEqual(summarizePayload({ trip: { startDate: 'bad', endDate: 'bad' } }, {}), {
    dateRange: '', places: 0, flights: 0, works: 0, version: 0, updatedAt: ''
  });

  const cache = new Map();
  let data = { places: [{ id: 'l1', name: '<img src=x>', category: 'sight', lat: 35, lng: 139 }], flights: [], works: [], trip: { startDate: '2027-03-01', endDate: '2027-03-05' } };
  let remote = { version: 2, updated_at: '2026-12-30T09:00:00Z', payload: { places: [], flights: [{ id: 'rf' }], works: [], trip: { startDate: '2027-02-12', endDate: '2027-02-20' } } };
  const storage = { get length() { return cache.size; }, key: i => [...cache.keys()][i], getItem: k => cache.get(k) ?? null, removeItem: k => cache.delete(k), setItem: (k, v) => cache.set(k, v) };
  const ctrl = createController({
    storage, getSnapshot: () => data, applySnapshot: next => { data = next; },
    transport: { load: async () => remote, save: async () => null }
  });
  await ctrl.connect('alice');
  // Create a competing dirty edit while server rejects save (returns null) -> controller reloads remote for diff.
  data = { ...data, places: [{ id: 'l1', name: 'local-1', category: 'sight', lat: 35, lng: 139 }, { id: 'l2', name: 'local-2', category: 'sight', lat: 35.1, lng: 139.1 }] };
  ctrl.changed();
  await ctrl.sync();
  assert.equal(ctrl.state().choose, true);
  assert.equal(ctrl.state().conflictSummary.local.places, 2);
  assert.equal(ctrl.state().conflictSummary.remote.flights, 1);
  assert.equal(ctrl.state().conflictSummary.remote.dateRange, '2027-02-12 — 2027-02-20');

  await ctrl.chooseCloud();
  assert.equal(ctrl.state().choose, false);
  assert.equal(ctrl.state().conflictSummary, null);

  // Remote empty conflict on sync.
  remote = null;
  await ctrl.sync();
  assert.equal(ctrl.state().choose, true);
  assert.equal(ctrl.state().conflictSummary.remote, null);
  ctrl.disconnect();
  assert.equal(ctrl.state().conflictSummary, null);
});
