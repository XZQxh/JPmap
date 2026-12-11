const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const helpers = script.slice(script.indexOf('    function googleDirections('), script.indexOf('    function saveState('));
const context = vm.createContext({ URL, places: [], escapeHtml: text => String(text) });
vm.runInContext(helpers, context);
vm.runInContext(script.slice(script.indexOf('    const CATS ='), script.indexOf('    const FLIGHTS =')), context);
vm.runInContext(script.slice(script.indexOf('    function dateLabel('), script.indexOf('    function dayNumber(')), context);
vm.runInContext(script.slice(script.indexOf('    function placeRow('), script.indexOf('    function renderContent(')), context);

test('transit link uses latitude,longitude and omits a fixed origin for current-location navigation', () => {
  const url = new URL(context.googleDirections({ lat: 35.7364, lng: 139.746 }));
  assert.equal(url.origin, 'https://www.google.com');
  assert.equal(url.searchParams.get('api'), '1');
  assert.equal(url.searchParams.get('destination'), '35.7364,139.746');
  assert.equal(url.searchParams.get('travelmode'), 'transit');
  assert.equal(url.searchParams.has('origin'), false);
  assert.equal(url.searchParams.has('key'), false);
});
test('airport terminal queries survive URL encoding', () => {
  const query = context.airportQuery('KIX', 'T2');
  const url = new URL(context.googleDirections(query, { lat: 35.0107, lng: 135.759 }));
  assert.equal(url.searchParams.get('destination'), '関西国際空港 第2ターミナル');
  assert.equal(url.searchParams.get('origin'), '35.0107,135.759');
  assert.equal(context.airportQuery('NRT', 'T1'), '成田国際空港 第1ターミナル');
  assert.equal(context.airportQuery('NRT', 'T2'), '成田国際空港 第2ターミナル');
});
const stays = [
  { id: 'stay-osaka', name: '自选住宿一', category: 'stay', lat: 34.66, lng: 135.5, address: '大阪市 示例地址一', bookingProvider: 'Airbnb', bookingUrl: 'https://www.airbnb.com/rooms/123', locationAccuracy: 'area' },
  { id: 'stay-kyoto', name: '自选住宿二', category: 'stay', lat: 35.01, lng: 135.76, address: '京都市 示例地址二', bookingProvider: '携程', bookingUrl: 'https://www.ctrip.com/', locationAccuracy: 'area' },
  { id: 'stay-tokyo', name: '自选住宿三', category: 'stay', lat: 35.7, lng: 139.7, address: '东京都 示例地址三', bookingProvider: 'Airbnb', bookingUrl: 'https://www.airbnb.com/rooms/456', locationAccuracy: 'area' }
];
context.places = stays;
test('saved accommodation addresses take precedence over approximate map coordinates', () => {
  for (const stay of stays) {
    assert.equal(new URL(context.googleDirections(stay)).searchParams.get('destination'), stay.address);
    assert.equal(new URL(context.googlePlaceUrl(stay)).searchParams.get('query'), stay.address);
  }
});
test('saved booking links retain the selected platform and reject unsafe URLs', () => {
  assert.match(context.stayDetails(stays[0]), /查看 Airbnb 行程/);
  assert.match(context.stayDetails(stays[1]), /打开携程/);
  assert.equal(context.safeBookingUrl('javascript:alert(1)'), '');
});

test('each place card has exactly one Google place-details link and no direct navigation link', () => {
  const sampleSight = { id: 'sight', name: '巡礼点', category: 'anime', lat: 35.66, lng: 139.67, date: null };
  for (const place of [...stays, sampleSight]) {
    const card = context.placeRow(place, 0, 1);
    assert.equal((card.match(/https:\/\/www\.google\.com\/maps\/search\//g) || []).length, 1);
    assert.equal(card.includes('/maps/dir/'), false);
    assert.match(card, /在 Google 地图查看/);
    assert.match(card, /assets\/google-maps\.png/);
  }
  assert.match(context.placeRow(stays[0], 0, 1), /assets\/airbnb\.ico/);
  assert.match(context.placeRow(stays[1], 0, 1), /assets\/ctrip\.ico/);
});
test('application icons are bundled image files', () => {
  const assets = path.join(__dirname, '..', 'assets');
  assert.equal(fs.readFileSync(path.join(assets, 'google-maps.png')).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  for (const icon of ['airbnb.ico', 'ctrip.ico']) {
    assert.equal(fs.readFileSync(path.join(assets, icon)).subarray(0, 4).toString('hex'), '00000100');
  }
});
test('airport connections use exact saved addresses in both directions', () => {
  context.places = stays;
  const arrival = context.flightConnections({ id: 'ho1337' });
  const href = arrival.match(/href="([^"]+)"/)[1];
  assert.equal(new URL(href).searchParams.get('destination'), stays[0].address);
  const returning = context.flightConnections({ id: 'ho1380' });
  assert.match(new URL(returning.match(/href="([^"]+)"/)[1]).searchParams.get('origin'), /示例地址三/);
});
test('flight connection links follow edited accommodation coordinates', () => {
  context.places = [{ ...stays[0], address: '', lat: 34.669, lng: 135.502 }, stays[1], stays[2]];
  const card = context.flightConnections({ id: 'ho1337' });
  assert.match(card, /destination=34\.669%2C135\.502/);
  assert.match(card, /target="_blank" rel="noopener noreferrer"/);
  const transfer = context.flightConnections({ id: 'mm309' });
  assert.equal((transfer.match(/<a /g) || []).length, 2);
  assert.match(transfer, /KIX T2/);
  assert.match(transfer, /NRT T1/);
  assert.match(context.flightConnections({ id: 'ho1380' }), /NRT T2/);
});
test('map style removes buildings, includes underground transit and supplies station layers', () => {
  const styleContext = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'map-style.js'), 'utf8'), styleContext);
  const style = styleContext.window.JP_MAP_STYLE;
  assert.equal(style.version, 8);
  assert.equal(style.layers.some(layer => layer.id === 'building'), false);
  const subway = style.layers.find(layer => layer.id === 'railway_transit');
  assert.equal(JSON.stringify(subway.filter).includes('tunnel'), false);
  assert.ok(style.layers.find(layer => layer.id === 'travel-station-labels'));
  assert.ok(style.layers.find(layer => layer.id === 'travel-station-dots'));
  assert.equal(style.sources.openmaptiles.url, 'https://tiles.openfreemap.org/planet');
});
