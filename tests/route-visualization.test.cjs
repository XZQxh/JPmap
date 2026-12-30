const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('./source.cjs');

function loadMapCore() {
  const sources = new Map();
  const layers = new Map();
  const elements = new Map();
  function el(id) {
    if (!elements.has(id)) elements.set(id, { id, checked: true, value: 'color', hidden: false, innerHTML: '', textContent: '', handlers: {}, addEventListener(e, fn) { this.handlers[e] = fn; } });
    return elements.get(id);
  }
  const fakeMap = {
    getSource: id => sources.get(id) || null,
    addSource(id, spec) { sources.set(id, { data: spec.data, setData(next) { this.data = next; } }); },
    addLayer(spec) { layers.set(spec.id, spec); },
    getStyle: () => ({ layers: [] }),
    setLayoutProperty() {},
    fitBounds() {},
    jumpTo() {},
    getContainer: () => ({ clientHeight: 600 })
  };
  const ctx = vm.createContext({
    document: {
      getElementById: el,
      createElement: () => ({ className: '', type: '', innerHTML: '', setAttribute() {} }),
      documentElement: {},
      querySelector: () => ({ classList: { contains: () => false } }),
      body: { classList: { contains: () => false } }
    },
    window: { matchMedia: () => ({ matches: false }), innerHeight: 800 },
    getComputedStyle: () => ({ getPropertyValue: () => '#285a86' }),
    CATS: { sight: { label: '景点', icon: '▲', color: '#d17b5e' }, flight: { label: '机场', icon: '✈', color: '#274c6b' } },
    escapeHtml: s => String(s),
    pilgrimage: null,
    stayDetails: () => '',
    mealLabel: () => '',
    placeDetailsLink: () => '',
    airportQuery: c => c,
    dateLabel: d => d,
    dayLocation: () => '京都',
    selectedDay: '2027-02-13',
    activeFilter: 'all',
    maiView: { active: false },
    pilgrimView: { active: false },
    map: fakeMap,
    styleReady: true,
    markers: [],
    flightState: [],
    places: [],
    visiblePlaces: () => [],
    getFlights: () => [],
    openEditor() {},
    maplibregl: { LngLatBounds: class { extend() {} } }
  });
  const mapCode = source('map-core.js');
  vm.runInContext(
    source('airports.js', 'navigation.js') +
    mapCode.slice(mapCode.indexOf('    function drawFlightLine('), mapCode.indexOf('    function loadBasemap(')) +
    mapCode.slice(mapCode.indexOf('    function pinIcon(')),
    ctx
  );
  return { ctx, sources, layers, el };
}

test('drawFlightLine generalizes to all known airport pairs and skips unknown codes', () => {
  const { ctx, sources } = loadMapCore();
  ctx.getFlights = () => [
    { from: 'HND', to: 'CTS' },
    { from: 'FUK', to: 'OKA' },
    { from: 'XXX', to: 'HND' },
    { from: 'constructor', to: 'NRT' }
  ];
  ctx.drawFlightLine();
  const data = sources.get('trip-flight').data;
  assert.equal(data.features.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(data.features[0].geometry.coordinates[0])), [139.786958, 35.549678]);
  assert.deepEqual(JSON.parse(JSON.stringify(data.features[0].geometry.coordinates[1])), [141.690414, 42.774753]);
  ctx.selectedDay = 'unscheduled';
  ctx.drawFlightLine();
  assert.equal(sources.get('trip-flight').data.features.length, 0);
});

test('pinIcon adds numeric order badge only for positive integer non-airport markers', () => {
  const { ctx } = loadMapCore();
  assert.match(ctx.pinIcon('sight', false, 'A', null, 1).innerHTML, /<b class="marker-order">1<\/b>/);
  assert.doesNotMatch(ctx.pinIcon('flight', true, 'HND', null, 1).innerHTML, /marker-order/);
  assert.doesNotMatch(ctx.pinIcon('sight', false, 'A', null, 0).innerHTML, /marker-order/);
  assert.doesNotMatch(ctx.pinIcon('sight', false, 'A', null, null).innerHTML, /marker-order/);
});

test('drawTripRoute connects valid ordered stops on scheduled all-category days and respects routeToggle', () => {
  const { ctx, sources, el } = loadMapCore();
  const stops = [
    { id: '1', lat: 35.0, lng: 135.7 },
    { id: 'bad', lat: NaN, lng: 135.7 },
    { id: '2', lat: 35.01, lng: 135.75 }
  ];
  ctx.visiblePlaces = () => stops;
  ctx.drawTripRoute();
  const features = sources.get('trip-route').data.features;
  assert.equal(features.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(features[0].geometry.coordinates)), [[135.7, 35.0], [135.75, 35.01]]);

  el('routeToggle').checked = false;
  ctx.drawTripRoute();
  assert.equal(sources.get('trip-route').data.features.length, 0);

  el('routeToggle').checked = true;
  ctx.activeFilter = 'food';
  ctx.drawTripRoute();
  assert.equal(sources.get('trip-route').data.features.length, 0);

  ctx.activeFilter = 'all';
  ctx.selectedDay = 'unscheduled';
  ctx.drawTripRoute();
  assert.equal(sources.get('trip-route').data.features.length, 0);
});
