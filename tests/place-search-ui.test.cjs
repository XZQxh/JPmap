const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function node() {
  return { value: '', children: [], handlers: {}, attrs: {}, hidden: true, disabled: false, textContent: '',
    addEventListener(event, fn) { this.handlers[event] = fn; }, setAttribute(key, value) { this.attrs[key] = value; },
    append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; }, classList: { toggle() {} } };
}
const row = { name: '<清水寺>', address: '京都府 京都市 東山区', lat: 34.9943, lng: 135.7844, incomplete: true };
function harness(search) {
  const elements = Object.fromEntries(['input', 'button', 'status', 'list', 'mapHost', 'mapMessage'].map(key => [key, node()]));
  let invalidates = 0, selects = [], scheduled = new Map(), next = 0;
  const context = vm.createContext({ document: { createElement: node }, AbortController,
    setTimeout(fn) { scheduled.set(++next, fn); return next; }, clearTimeout(id) { scheduled.delete(id); } });
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../place-search-ui.js'), 'utf8'), context);
  const ui = context.JP_PLACE_SEARCH_UI.create({ ...elements, getBias: () => null, client: { search },
    onInvalidate() { invalidates++; }, onSelect(value) { selects.push(value); } });
  ui.reset(null);
  return { ui, ...elements, selects, scheduled, invalidates: () => invalidates };
}
test('candidate stays unconfirmed until selected, selection fills name and invalidates on further typing', async () => {
  const f = harness(async () => [row]); f.input.value = '清水寺';
  await f.button.handlers.click(); assert.equal(f.ui.needsSelection(), true); assert.equal(f.selects.length, 0);
  assert.equal(f.list.children[0].children[0].textContent, '1. <清水寺>');
  assert.equal(f.mapMessage.hidden, false); // List works without WebGL/MapLibre.
  f.list.children[0].handlers.click(); assert.equal(f.selects[0], row); assert.equal(f.input.value, row.name);
  assert.equal(f.ui.needsSelection(), false); assert.equal(f.list.children[0].attrs['aria-pressed'], 'true');
  f.input.value = '東京タワー'; f.input.handlers.input(); assert.equal(f.ui.needsSelection(), true); assert.equal(f.list.children.length, 0);
  assert.ok(f.invalidates() >= 2);
});
test('superseded requests cannot replace newer results and closing cancels requests', async () => {
  const jobs = [];
  const f = harness((q, options) => new Promise(resolve => jobs.push({ q, options, resolve })));
  f.input.value = '清水寺'; const first = f.button.handlers.click();
  f.input.value = '東京タワー'; const second = f.button.handlers.click();
  assert.equal(jobs[0].options.signal.aborted, true);
  jobs[1].resolve([{ ...row, name: '東京タワー' }]); await second;
  jobs[0].resolve([row]); await first; assert.equal(f.list.children[0].children[0].textContent, '1. 東京タワー');
  const third = f.button.handlers.click(); f.ui.close(); assert.equal(jobs[2].options.signal.aborted, true);
  jobs[2].resolve([row]); await third; assert.equal(f.list.children.length, 0);
});
test('IME composition delays search; Enter searches without submitting the place form', async () => {
  let calls = 0; const f = harness(async () => { calls++; return []; }); f.input.value = '清水寺';
  f.input.handlers.compositionstart(); f.input.handlers.input(); assert.equal(f.scheduled.size, 0);
  let prevented = false;
  f.input.handlers.keydown({ key: 'Enter', isComposing: true, preventDefault() { prevented = true; } }); assert.equal(prevented, false);
  f.input.handlers.compositionend(); assert.equal(f.scheduled.size, 1);
  f.input.handlers.keydown({ key: 'Enter', preventDefault() { prevented = true; } });
  await new Promise(setImmediate); assert.equal(prevented, true); assert.equal(calls, 1); assert.equal(f.scheduled.size, 0);
  assert.match(f.status.textContent, /没有找到/);
});
test('manual map placement and editing can keep their original coordinates when search fails', async () => {
  const f = harness(async () => { throw new Error('无法连接地址搜索服务'); });
  f.ui.reset({ lat: 35, lng: 139 }); assert.equal(f.ui.needsSelection(), false);
  f.input.value = '清水寺'; await f.button.handlers.click();
  assert.equal(f.ui.needsSelection(), false); assert.equal(f.invalidates(), 0);
  assert.match(f.status.textContent, /无法连接/); assert.equal(f.button.disabled, false);
});
test('replacing an edited place then changing the name cannot silently restore the old coordinates', async () => {
  const f = harness(async () => [row]); f.ui.reset({ lat: 35, lng: 139 });
  f.input.value = '清水寺'; await f.button.handlers.click();
  f.list.children[0].handlers.click(); assert.equal(f.ui.needsSelection(), false);
  f.input.value = '東京タワー'; f.input.handlers.input();
  assert.equal(f.ui.needsSelection(), true); assert.equal(f.invalidates(), 1);
});

test('source hints escape XSS, direct paste bypasses maxlength, and renaming after direct selection keeps coords', async () => {
  const directRow = { name: '浅草寺', address: '', lat: 35.7147651, lng: 139.7966553, incomplete: false, source: 'direct', swapped: true, locationAccuracy: 'user-provided' };
  const gsiRow = { name: '<img src=x>', address: '東京都港区', lat: 35.65, lng: 139.74, incomplete: false, source: 'gsi' };
  const elements = Object.fromEntries(['input', 'button', 'status', 'list', 'mapHost', 'mapMessage'].map(key => [key, node()]));
  elements.input.maxLength = 80;
  let selects = [], invalidates = 0, scheduled = new Map(), next = 0;
  const searchModule = require('../place-search.js');
  const context = vm.createContext({ document: { createElement: node }, AbortController, JP_PLACE_SEARCH: searchModule,
    setTimeout(fn) { scheduled.set(++next, fn); return next; }, clearTimeout(id) { scheduled.delete(id); } });
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../place-search-ui.js'), 'utf8'), context);
  const ui = context.JP_PLACE_SEARCH_UI.create({ ...elements, getBias: () => null,
    client: { search: async () => [directRow, gsiRow] },
    onInvalidate() { invalidates++; }, onSelect(value) { selects.push(value); } });
  ui.reset(null);

  const longUrl = 'https://www.google.com/maps/place/%E6%B5%85%E8%8D%89%E5%AF%BA/@35.70,139.70,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d35.7147651!4d139.7966553';
  assert.ok(longUrl.length > 80);
  let prevented = false;
  elements.input.handlers.paste({ clipboardData: { getData: () => longUrl }, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(elements.input.value, longUrl);

  await elements.button.handlers.click();
  assert.match(elements.list.children[0].children[1].textContent, /自动交换经纬度/);
  assert.equal(elements.list.children[1].children[0].textContent, '2. <img src=x>');
  assert.match(elements.list.children[1].children[2].textContent, /国土地理院/);

  elements.list.children[0].handlers.click();
  assert.equal(selects.at(-1).locationAccuracy, 'user-provided');
  assert.equal(ui.needsSelection(), false);
  const prevInvalidates = invalidates;
  elements.input.value = '浅草寺雷门';
  elements.input.handlers.input();
  assert.equal(ui.needsSelection(), false);
  assert.equal(invalidates, prevInvalidates);
});

test('pinButton opens preview map, supports click/drag fine-tuning without overwriting name, and tolerates missing WebGL', () => {
  const elements = Object.fromEntries(['input', 'button', 'pinButton', 'status', 'list', 'mapHost', 'mapMessage'].map(key => [key, node()]));
  let mapHandlers = {}, markerEvents = {}, removed = false, markerRemoved = false, selects = [];
  class FakeMap {
    constructor(opts) { this.center = opts.center; }
    addControl() {}
    on(event, fn) { mapHandlers[event] = fn; }
    resize() {}
    jumpTo(opts) { this.center = opts.center; }
    easeTo() {}
    fitBounds() {}
    remove() { removed = true; }
  }
  class FakeMarker {
    constructor() { this.el = node(); }
    setLngLat(pt) { this.pt = pt; return this; }
    getLngLat() { return { lng: this.pt[0], lat: this.pt[1] }; }
    addTo() { return this; }
    on(event, fn) { markerEvents[event] = fn; }
    remove() { markerRemoved = true; }
  }
  const context = vm.createContext({ document: { createElement: node }, AbortController,
    maplibregl: { Map: FakeMap, Marker: FakeMarker, AttributionControl: class {}, LngLatBounds: class { extend() {} } },
    setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../place-search-ui.js'), 'utf8'), context);
  const ui = context.JP_PLACE_SEARCH_UI.create({ ...elements, getBias: () => ({ lat: 35.0, lng: 135.7 }),
    getCoords: () => null, client: { search: async () => [] }, onInvalidate() {}, onSelect(v) { selects.push(v); } });
  ui.reset(null);
  elements.input.value = '秘密拉面店';
  elements.pinButton.handlers.click();
  assert.equal(elements.mapHost.hidden, false);
  assert.match(elements.status.textContent, /点击地图或拖动图钉/);

  mapHandlers.click({ lngLat: { lat: 35.01234, lng: 135.75678 } });
  assert.equal(elements.input.value, '秘密拉面店');
  assert.equal(selects.at(-1).manualPin, true);
  assert.equal(selects.at(-1).locationAccuracy, 'user-provided');
  assert.equal(selects.at(-1).address, '');
  assert.equal(ui.needsSelection(), false);
  assert.match(elements.status.textContent, /35\.01234, 135\.75678/);

  markerEvents.dragend();
  assert.equal(selects.length, 2);
  ui.close();
  assert.equal(removed, true);
  assert.equal(markerRemoved, true);

  // Without maplibregl, pinButton hides map and shows fallback text.
  const noGl = Object.fromEntries(['input', 'button', 'pinButton', 'status', 'list', 'mapHost', 'mapMessage'].map(key => [key, node()]));
  const c2 = vm.createContext({ document: { createElement: node }, AbortController, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../place-search-ui.js'), 'utf8'), c2);
  const ui2 = c2.JP_PLACE_SEARCH_UI.create({ ...noGl, getBias: () => null, client: { search: async () => [] }, onInvalidate() {}, onSelect() {} });
  ui2.reset(null);
  noGl.pinButton.handlers.click();
  assert.equal(noGl.mapHost.hidden, true);
  assert.equal(noGl.mapMessage.hidden, false);
  assert.match(noGl.status.textContent, /地图不可用/);
});
