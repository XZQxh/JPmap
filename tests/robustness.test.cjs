const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('./source.cjs');
const { createController, validate } = require('../cloud-sync.js');

const empty = () => ({ places: [], flights: [], works: [] });
function device() {
  const cache = new Map();
  let data = empty();
  const storage = {
    get length() { return cache.size; },
    key: i => [...cache.keys()][i],
    getItem: key => cache.get(key) ?? null,
    removeItem: key => cache.delete(key),
    setItem(key, value) {
      if (this.full || this.failOnce) {
        this.failOnce = false;
        throw new DOMException('full', 'QuotaExceededError');
      }
      cache.set(key, value);
    }
  };
  const controller = createController({ storage, getSnapshot: () => data, applySnapshot: next => { data = next; },
    transport: { load: async () => null, save: async () => ({ version: 1 }) } });
  return { controller, cache, storage, read: () => data };
}

test('backup retention is chronological, scoped to one account and leaves legacy keys alone', async () => {
  const { controller, cache } = device();
  const guest = controller.backup();
  await controller.connect('alice');
  const [prefix] = controller.backupPrefixes();
  cache.set('jpmap-backup-123', 'old');
  for (const stamp of [10, 11, 1, 4, 5, 6, 7, 8, 9, 2, 3]) cache.set(prefix + stamp + '-x', '{}');
  const newest = controller.backup();
  assert.equal([...cache.keys()].filter(key => key.startsWith(prefix)).length, 10);
  assert.ok(cache.has(newest) && cache.has(guest) && cache.has('jpmap-backup-123'));
  assert.ok(cache.has(prefix + '3-x') && !cache.has(prefix + '2-x') && !cache.has(prefix + '1-x'));
});

test('quota errors retry after eviction and persistent failures leave the current trip intact', async () => {
  const { controller, cache, storage, read } = device();
  const first = controller.backup();
  storage.failOnce = true;
  assert.ok(controller.backup());
  assert.ok(!cache.has(first));
  storage.failOnce = true;
  controller.changed();
  assert.ok(cache.has('jpmap-cloud-state-v1:test:workspace:guest'));
  const before = read();
  storage.full = true;
  assert.equal(controller.backup(), null);
  controller.changed();
  await controller.connect('bob');
  await controller.sync();
  assert.equal(read(), before);
  assert.match(controller.state().text, /存储空间/);
  assert.equal(controller.state().busy, false);
  assert.equal(controller.state().signedIn, false);
  controller.disconnect();
});

test('UTF-8 limit includes jsonb spacing, Chinese text and punctuation inside strings', () => {
  const data = { ...empty(), note: '":,旅行' };
  const remaining = 2000000 - Buffer.byteLength(JSON.stringify(data)) - 7;
  data.note += '旅'.repeat(Math.floor(remaining / 3)) + 'a'.repeat(remaining % 3);
  assert.equal(validate(data), data);
  data.note += 'a';
  assert.throws(() => validate(data), /行程过大/);
  assert.doesNotThrow(() => validate({ ...empty(), note: 'a'.repeat(1100000) }));
});

test('airport markers escape terminal markup and use the correct Japanese airports', () => {
  const popups = [], bounds = [];
  const c = vm.createContext({ URL, markers: [], map: {}, pinIcon() {}, maplibregl: {
    Popup: class { setHTML(html) { popups.push(html); return this; } },
    Marker: class { setLngLat() { return this; } setPopup() { return this; } addTo() { return this; } }
  } });
  const state = source('app-state.js'), map = source('map-core.js');
  vm.runInContext(source('airports.js', 'navigation.js') + state.slice(state.indexOf('function escapeHtml(')) +
    map.slice(map.indexOf('function addAirport('), map.indexOf('function renderMap(')), c);
  for (const code of ['HND', 'CTS', 'FUK', 'NGO', 'OKA', 'constructor']) c.addAirport(code, `T1<img src="x">&'`, bounds);
  assert.equal(bounds.length, 5);
  assert.match(popups[0], /东京羽田 HND T1&lt;img src=&quot;x&quot;&gt;&amp;&#39;/);
  assert.doesNotMatch(popups.join(''), /<img src="x"/);
  assert.ok(bounds.every(([lat, lng]) => lat > 25 && lat < 44 && lng > 125 && lng < 145));
});

test('both flight inputs preserve manual offsets until a known airport is entered', () => {
  const elements = {}, handlers = {};
  for (const side of ['from', 'to']) {
    elements[side] = { addEventListener(event, fn) { handlers[side] = fn; } };
    elements[side + 'Name'] = { value: '' };
    elements[side + 'UtcOffset'] = { value: '-05:00' };
  }
  const document = { getElementById: () => ({ elements, addEventListener() {} }) };
  vm.runInNewContext(source('airports.js', 'flight-ui.js'), { document });
  for (const side of ['from', 'to']) {
    for (const value of ['Z', 'ZZZ', '']) {
      handlers[side]({ target: { value } });
      assert.equal(elements[side + 'UtcOffset'].value, '-05:00');
    }
    handlers[side]({ target: { value: 'hnd' } });
    assert.equal(elements[side + 'UtcOffset'].value, '+09:00');
    assert.equal(elements[side + 'Name'].value, '东京羽田');
  }
});

test('failed logout hides private data and backups until storage recovers', async () => {
  const { controller, storage, read } = device();
  await controller.connect('alice');
  read().flights.push({ id: 'alice-private' });
  storage.full = true;
  controller.disconnect();
  assert.equal(controller.state().locked, true);
  assert.deepEqual(controller.backupPrefixes(), []);
  storage.full = false;
  controller.disconnect();
  assert.equal(controller.state().locked, false);
  assert.deepEqual(read().flights, []);
  await controller.connect('alice');
  assert.equal(read().flights[0].id, 'alice-private');
});

test('edited legacy routes no longer use the original airport transfer or hotel', () => {
  const c = vm.createContext({ URL, places: [{ id: 'stay-osaka', name: 'old hotel' }], escapeHtml: String });
  vm.runInContext(source('legacy-flights.js', 'airports.js', 'navigation.js'), c);
  const flight = { id: 'ho1337', to: 'HND', from: 'PVG', fromName: '上海', toName: '羽田' };
  assert.doesNotMatch(c.flightConnections(flight), /KIX|old hotel/);
  assert.match(c.flightConnections(flight), /查看到达机场/);
});

test('all local scripts and styles are served and packaged, with no private project files', () => {
  const files = require('../scripts/public-files.cjs');
  const imports = source('index.html').matchAll(/<(?:script|link) [^>]*(?:src|href)="([^"?]+)(?:\?[^"]*)?"/g);
  for (const [, file] of imports) {
    if (!file.startsWith('https://')) assert.ok(files.includes(file), file);
  }
  for (const file of ['server.js', 'supabase/setup.sql', 'cloudbase/setup.sql', 'cloudbase-config.js']) {
    assert.ok(!files.includes(file));
  }
});

test('chooseLocal preserves remote backup and aborts upload when quota cannot keep both backups', async () => {
  const cache = new Map();
  let data = empty();
  const localPayload = { ...empty(), places: [{ id: 'l1', name: 'local', category: 'sight', lat: 35, lng: 139 }] };
  const remotePayload = { ...empty(), places: [{ id: 'r1', name: 'remote', category: 'sight', lat: 34.7, lng: 135.5 }] };
  let cloud = { version: 2, payload: remotePayload };
  let backupLimit = Infinity;
  const storage = {
    get length() { return cache.size; },
    key: i => [...cache.keys()][i],
    getItem: key => cache.get(key) ?? null,
    removeItem: key => cache.delete(key),
    setItem(key, value) {
      if (key.includes(':backup:') && !cache.has(key)) {
        const backups = [...cache.keys()].filter(item => item.includes(':backup:'));
        if (backups.length >= backupLimit) throw new DOMException('full', 'QuotaExceededError');
      }
      cache.set(key, value);
    }
  };
  const controller = createController({
    storage, getSnapshot: () => data, applySnapshot: next => { data = next; },
    transport: {
      load: async () => cloud,
      save: async (payload, version) => { cloud = { version: version + 1, payload }; return cloud; }
    }
  });
  await controller.connect('alice');
  // Clear prior switch/connect backups, create dirty local edits, then cap quota to exactly 1 alice backup.
  for (const key of [...cache.keys()]) if (key.includes(':backup:')) cache.delete(key);
  data = localPayload;
  controller.changed();
  backupLimit = 1;
  await controller.chooseLocal();
  assert.equal(cloud.payload.places[0].name, 'remote');
  assert.match(controller.state().text, /备份失败/);
  const remaining = [...cache.keys()].filter(key => key.includes(':backup:alice:')).map(key => cache.get(key));
  assert.equal(remaining.length, 1);
  assert.match(remaining[0], /remote/);
});

test('backup import accepts valid pretty-printed exports slightly above 2MB and enforces payload limit', () => {
  const data = { ...empty(), note: 'a'.repeat(1999900) };
  assert.equal(validate(data), data);
  const exported = JSON.stringify({ format: 'jpmap-backup-v1', exportedAt: '2026-12-30T00:00:00.000Z', payload: data }, null, 2);
  assert.ok(Buffer.byteLength(exported) > 2000000);
  assert.ok(Buffer.byteLength(exported) <= 4000000);
  assert.match(source('cloud-sync.js'), /file\.size > 4000000/);
});

test('connect backup failure reports paused sync instead of hanging on loading status and recovers after retry', async () => {
  const cache = new Map();
  let data = empty();
  let blockBackups = true;
  const remotePayload = { ...empty(), places: [{ id: 'r1', name: 'remote', category: 'sight', lat: 35, lng: 139 }] };
  const storage = {
    get length() { return cache.size; },
    key: i => [...cache.keys()][i],
    getItem: key => cache.get(key) ?? null,
    removeItem: key => cache.delete(key),
    setItem(key, value) {
      if (blockBackups && key.includes(':backup:')) throw new DOMException('full', 'QuotaExceededError');
      cache.set(key, value);
    }
  };
  const controller = createController({
    storage, getSnapshot: () => data, applySnapshot: next => { data = next; },
    transport: { load: async () => ({ version: 1, payload: remotePayload }), save: async () => ({ version: 2 }) }
  });
  await controller.connect('alice');
  assert.doesNotMatch(controller.state().text, /正在读取云端行程/);
  assert.match(controller.state().text, /备份失败/);
  assert.equal(controller.state().busy, false);
  blockBackups = false;
  await controller.connect('alice');
  assert.equal(data.places[0].name, 'remote');
  assert.equal(controller.state().text, '已同步');
});

test('weather panel tolerates non-array getDays callback result', () => {
  const W = require('../weather.js');
  const host = { innerHTML: '', addEventListener() {}, querySelectorAll: () => [] };
  const c = vm.createContext({ JP_WEATHER: W });
  vm.runInContext(source('weather-ui.js'), c);
  assert.doesNotThrow(() => c.JP_WEATHER_UI.createPanel({ host, getDay: () => '2027-02-12', getPlaces: () => [], getDays: () => null }));
});
