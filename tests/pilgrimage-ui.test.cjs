const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const pilgrimage = require('../pilgrimage.js');
const html = require('./source.cjs')('itinerary-ui.js');
const nearby = require('./source.cjs')('nearby-ui.js');
const ui = nearby.slice(nearby.indexOf('    function clearPilgrimMarkers()'));
const origin = { lat: 34.89, lng: 135.80 };
const row = { key: '115908:p', id: 'p', ...origin, workId: 115908, workName: '上低音号', workColor: '#02a7bd', name: '桥', distanceKm: .2, sourceUrl: pilgrimage.subjectUrl(115908) };
function harness(search) {
  const elements = new Map(), storage = new Map();
  function element() { return { hidden: false, innerHTML: '', textContent: '', dataset: {}, handlers: {},
    setAttribute() {}, addEventListener(name, action) { this.handlers[name] = action; }, querySelectorAll() { return []; }, before() {}, remove() {} }; }
  const document = { getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); }, createElement: element,
    querySelectorAll() { return []; }, querySelector() { return element(); } };
  const state = { pilgrimage, pilgrimClient: { search, clearCache() {} }, followedWorks: [{ id: 115908, name: '上低音号', enabled: true }], WORKS_KEY: 'works',
    document, localStorage: { setItem: (key, value) => storage.set(key, value) },
    map: null, locationTracker: { locate: async () => origin },
    pilgrimJob: 0, pilgrimController: null, pilgrimMarkers: [], pilgrimOriginMarker: null,
    pilgrimView: { active: false, rows: [], works: [], fromMapCenter: false }, maiJob: 0, maiController: null, maiView: {},
    setMaiBusy() {}, clearArcadeMarkers() {}, renderMap() {}, renderAll() {}, showToast() {},
    places: [], selectedDay: '2027-02-14', saveState() {}, escapeHtml: text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'), navLink: () => '', AbortController };
  const context = vm.createContext(state); vm.runInContext(ui, context);
  return { context, elements, storage, element };
}
test('current-location pilgrimage lookup uses the one-shot tracker and reports total API failure honestly', async () => {
  let received;
  const { context, elements } = harness(async (pos) => { received = pos; return { rows: [], works: [], failures: [{ id: 115908, name: '上低音号', message: 'HTTP 403' }] }; });
  await context.searchPilgrims(false);
  assert.equal(received, origin);
  assert.match(elements.get('pilgrimStatus').textContent, /无法判断/);
  assert.doesNotMatch(elements.get('pilgrimStatus').textContent, /没有范围内/);
  assert.equal(context.pilgrimView.active, true);
  assert.match(elements.get('pilgrimBtnLabel').textContent, /找.*圣地/);
});
test('closing a pending pilgrimage search ignores late results and restores the trip', async () => {
  let resolve, signal, renders = 0;
  let notifyStarted; const started = new Promise(done => { notifyStarted = done; });
  const { context, elements } = harness(async (pos, entries, options) => { signal = options.signal; notifyStarted(); return new Promise(done => { resolve = done; }); });
  context.renderMap = () => { renders++; };
  const pending = context.searchPilgrims();
  await started;
  context.closePilgrims();
  assert.equal(signal.aborted, true);
  resolve({ rows: [row], works: [], failures: [] }); await pending;
  assert.equal(context.pilgrimView.rows.length, 0);
  assert.equal(elements.get('pilgrimPanel').hidden, true);
  assert.equal(renders, 1);
});
test('adding a discovered point preserves color, source and date, saves once, and prevents duplicates', () => {
  const { context, element } = harness(async () => {});
  context.pilgrimView.rows = [row]; let saves = 0; context.saveState = () => { saves++; };
  const button = element(); button.dataset.addPilgrim = row.key;
  context.bindPilgrimActions({ querySelectorAll: () => [button] }); button.handlers.click();
  assert.equal(context.places.length, 1); assert.equal(context.places[0].category, 'anime');
  assert.equal(context.places[0].workColor, '#02a7bd'); assert.equal(context.places[0].workId, 115908);
  assert.equal(context.places[0].sourcePointId, 'p'); assert.equal(context.places[0].date, '2027-02-14');
  assert.match(context.places[0].note, /https:\/\/anitabi.cn\/map/);
  button.handlers.click(); assert.equal(context.places.length, 1); assert.equal(saves, 1);
});
test('changing followed works cancels outstanding requests and stores only work preferences', () => {
  const { context, storage } = harness(async () => {});
  const controller = new AbortController(); context.pilgrimController = controller;
  context.changeWorks(); assert.equal(controller.signal.aborted, true);
  const saved = JSON.parse(storage.get('works'));
  assert.deepEqual(Object.keys(saved[0]).sort(), ['enabled', 'id', 'name']);
});

test('Bangumi keyword search lets the user pick an anime and persist its ID', async () => {
  const { context, elements, element, storage } = harness();
  let request;
  context.pilgrimClient = pilgrimage.createClient({ fetchFn: async (url, opts) => {
    request = { url, method: opts.method, body: JSON.parse(opts.body) };
    return { ok: true, json: async () => ({ data: [{ id: 1424, name_cn: '轻音少女', name: 'けいおん！', date: '2009-04-02' }] }) };
  } });
  const button = element();
  context.document.createElement = () => ({ ...element(), querySelector: () => button });
  let result;
  elements.get('workMatches').appendChild = row => { result = row; };
  elements.get('workInput').value = '轻音';
  await elements.get('workForm').handlers.submit({ preventDefault() {} });
  assert.equal(request.method, 'POST');
  assert.equal(new URL(request.url).origin, 'https://api.bgm.tv');
  assert.equal(request.body.keyword, '轻音');
  assert.deepEqual(request.body.filter.type, [2]);
  assert.match(result.innerHTML, /轻音少女.*けいおん！.*2009/);
  button.handlers.click();
  assert.deepEqual(JSON.parse(storage.get('works'))[1], { id: 1424, name: '轻音少女', enabled: true });
});

test('changing the keyword cancels late search results and restores direct ID entry', async () => {
  const { context, elements } = harness();
  let resolve, signal;
  context.pilgrimClient.searchWorks = (_, s) => { signal = s; return new Promise(done => { resolve = done; }); };
  const input = elements.get('workInput');
  const submit = () => elements.get('workForm').handlers.submit({ preventDefault() {} });
  input.value = '轻音';
  const pending = submit();
  input.value = 'https://bgm.tv/subject/1424';
  input.handlers.input();
  assert.ok(signal.aborted);
  resolve([]);
  await pending;
  assert.equal(elements.get('workMatches').textContent, '');
  await submit();
  assert.equal(context.followedWorks[1].id, 1424);
});

test('blank map clicks skip the editor while MapLibre is dismissing a popup', () => {
  const start = html.indexOf("    map?.on('click', e => {");
  let click, popup = true, edits = 0;
  const map = { on: (_, handler) => { click = handler; }, getContainer: () => ({ querySelector: () => popup }) };
  const document = { getElementById: () => ({ hidden: true }), querySelector: selector =>
    selector === '.map-card' ? { classList: { contains: () => false } } : null };
  vm.runInNewContext(html.slice(start, html.indexOf("    document.getElementById('mapAddBtn')", start)), {
    map, document, openEditor: () => edits++
  });
  const event = { originalEvent: { target: { closest: () => null } }, lngLat: origin };
  click(event);
  assert.equal(edits, 0);
  popup = false;
  click(event);
  assert.equal(edits, 1);
});

test('adding a pilgrimage point stores whitelisted thumbnail and episode, rejecting unsafe image URLs', () => {
  const { context, element } = harness(async () => {});
  const goodRow = { ...row, image: 'https://image.anitabi.cn/points/test.jpg', episode: '12' };
  const badRow = { ...row, key: '115908:bad', id: 'bad', image: 'https://evil.test/x.jpg', episode: '3' };
  context.pilgrimView.rows = [goodRow, badRow];
  const btn1 = element(); btn1.dataset.addPilgrim = goodRow.key;
  const btn2 = element(); btn2.dataset.addPilgrim = badRow.key;
  context.bindPilgrimActions({ querySelectorAll: () => [btn1, btn2] });
  btn1.handlers.click();
  btn2.handlers.click();
  assert.equal(context.places[0].image, 'https://image.anitabi.cn/points/test.jpg?plan=h160');
  assert.equal(context.places[0].episode, '12');
  assert.equal(context.places[1].image, '');
  assert.equal(context.places[1].episode, '3');
});

test('changing pilgrimRadius updates radiusKm and re-searches using existing origin', async () => {
  let receivedRadius;
  const { context, elements } = harness(async (_pos, _entries, options) => {
    receivedRadius = options.radiusKm;
    return { rows: [], works: [], failures: [] };
  });
  context.pilgrimView.active = true;
  context.pilgrimView.origin = origin;
  context.pilgrimView.fromMapCenter = true;
  await elements.get('pilgrimRadius').handlers.change({ target: { value: '15' } });
  assert.equal(context.pilgrimView.radiusKm, 15);
  assert.equal(receivedRadius, 15);
  assert.match(elements.get('pilgrimStatus').textContent, /15 km/);
  // Invalid value is ignored.
  await elements.get('pilgrimRadius').handlers.change({ target: { value: '999' } });
  assert.equal(context.pilgrimView.radiusKm, 15);
});
