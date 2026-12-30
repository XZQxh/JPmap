const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('./source.cjs');
const script = source('app-state.js', 'flight-ui.js');
const c = vm.createContext({ URL, places: [ { id: 'stay-osaka', lat: 34.66, lng: 135.5 }, { id: 'stay-kyoto', lat: 35, lng: 135.7 }, { id: 'stay-tokyo', lat: 35.7, lng: 139.7 } ] });
function section(start, end) { vm.runInContext(script.slice(script.indexOf(start), script.indexOf(end)), c); }
vm.runInContext(source('legacy-flights.js', 'airports.js', 'navigation.js'), c);
section('    function escapeHtml(', '    function dayNumber(');
section('    function flightCard(', "    document.getElementById('closeFlightBtn')");
const flights = vm.runInContext('FLIGHTS', c);
vm.runInContext('let flightState = updateSavedFlights(FLIGHTS);', c);

test('only saved flight records are restored; new users never receive default flights', () => {
  const old = [{ id: 'ho1337', personalNote: '保留的记录' }];
  const migrated = c.updateSavedFlights(old);
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0].personalNote, '保留的记录');
  assert.equal(migrated[0].code, 'HO1337');
  for (const value of [undefined, null, {}, []]) assert.equal(c.updateSavedFlights(value).length, 0);
});

test('compact cards expose one accessible detail button, with all navigation confined to details', () => {
  for (const flight of flights) {
    const compact = c.flightCard(flight);
    assert.equal((compact.match(/<button /g) || []).length, 1);
    assert.match(compact, /aria-haspopup="dialog" aria-controls="flightDialog"/);
    assert.ok(compact.includes(flight.code) && compact.includes(flight.fromTime) && compact.includes(flight.toTime));
    assert.ok(compact.includes(flight.fromTerminal) && compact.includes(flight.toTerminal));
    assert.doesNotMatch(compact, /<a |候选|data-app-link/);
    const details = c.flightDetails(flight);
    assert.doesNotMatch(details, /待公布|待查询|flight-detail-grid/);
    assert.match(details, /maps\/dir\//);
    assert.match(details, /机票已订/);
    assert.ok(details.indexOf('机场接驳导航') < details.indexOf('航班备注'));
    assert.match(details, /<details class="flight-lookup"><summary>备用/);
  }
});

test('official arrival and departure lookups use correct airports and directions', () => {
  const outbound = c.flightLookupLinks(flights[0]);
  assert.match(outbound, /shanghaiairport\.com\/flights\/index\.html/);
  assert.match(outbound, /kansai-airport\.or\.jp/);
  const transfer = c.flightLookupLinks(flights[1]);
  assert.match(transfer, /narita-airport\.jp\/en\/flight\/arr-search\//);
  assert.match(transfer, /flypeach\.com/);
  assert.match(c.flightLookupLinks(flights[2]), /narita-airport\.jp\/en\/flight\/dep-search\//);
});

test('flight notes persist independently, survive migration and are escaped when reopening details', () => {
  let stored;
  c.saveState = () => { stored = vm.runInContext('JSON.stringify(flightState)', c); };
  c.showToast = () => {};
  c.saveFlightNote('ho1337', '  柜台 J，登机口 68 </textarea><img onerror=bad>  ');
  const records = JSON.parse(stored);
  assert.equal(records[0].personalNote, '柜台 J，登机口 68 </textarea><img onerror=bad>');
  assert.ok(records.every(flight => flight.confirmed));
  assert.equal(records[1].personalNote, undefined);
  assert.equal(c.updateSavedFlights(records)[0].personalNote, records[0].personalNote);
  const details = c.flightDetails(flights[0]);
  assert.match(details, /&lt;\/textarea&gt;&lt;img onerror=bad&gt;/);
  assert.doesNotMatch(details, /<img onerror=bad>/);
  const legacyDetails = c.flightDetails({ ...flights[0], note: '旧模板：抵达后前往大国町 Airbnb' });
  assert.doesNotMatch(legacyDetails, /旧模板：抵达后前往大国町 Airbnb/);
  assert.match(legacyDetails, /柜台 J，登机口 68/);
  c.saveFlightNote('ho1337', '');
  assert.equal(JSON.parse(stored)[0].personalNote, '');
  c.saveFlightNote('mm309', 'x'.repeat(600));
  assert.equal(JSON.parse(stored)[1].personalNote.length, 500);
  c.saveFlightNote('missing', 'no');
  assert.equal(JSON.parse(stored).length, 3);
});

test('opening details selects the requested flight and resets detail scroll without changing the itinerary', () => {
  const nodes = { flightDialogTitle: {}, flightDetailContent: { scrollTop: 200 }, flightDialog: { open: false, showModal() { this.open = true; } } };
  c.document = { getElementById: id => nodes[id] };
  c.openFlightDetails('mm309');
  assert.equal(nodes.flightDialog.open, true);
  assert.match(nodes.flightDialogTitle.textContent, /MM309/);
  assert.match(nodes.flightDetailContent.innerHTML, /2027-02-17/);
  assert.equal(nodes.flightDetailContent.scrollTop, 0);
  c.openFlightDetails('missing');
  assert.match(nodes.flightDialogTitle.textContent, /MM309/);
});

test('adding a flight preserves the exact legacy records and a failed save restores the previous list', () => {
  const F = require('../flight-data.js');
  c.window = { JP_FLIGHT_DATA: F }; c.crypto = require('node:crypto');
  vm.runInContext('flightState = [{ id: "ho1337", confirmed: false, personalNote: "原备注", extra: { keep: true } }]; let trip = { startDate: "2028-12-30", endDate: "2029-01-03" };', c);
  const original = JSON.parse(vm.runInContext('JSON.stringify(flightState)', c));
  c.saveState = () => {};
  const values = { code: 'AB123', date: '2029-01-01', endDate: '2029-01-01', fromName: '机场甲', toName: '机场乙', fromTime: '10:00', toTime: '12:00', fromUtcOffset: '+08:00', toUtcOffset: '+08:00', confirmed: true };
  const added = c.storeFlight(values);
  let list = JSON.parse(vm.runInContext('JSON.stringify(flightState)', c));
  assert.deepEqual(list[0], original[0]); assert.equal(list.length, 2);
  assert.notEqual(added.id, 'ho1337');
  const beforeFailure = list;
  c.saveState = () => { throw new Error('storage unavailable'); };
  assert.throws(() => c.storeFlight(values), /storage unavailable/);
  list = JSON.parse(vm.runInContext('JSON.stringify(flightState)', c));
  assert.deepEqual(list, beforeFailure);
});

test('flightCard displays escaped boarding hints only when filled and keeps single-button constraint', () => {
  const emptyCard = c.flightCard({ ...flights[0], checkInCounter: '', gate: '', baggage: '' });
  assert.doesNotMatch(emptyCard, /flight-boarding-hints/);
  const filled = c.flightCard({
    ...flights[0],
    checkInCounter: 'H 岛',
    gate: '"><img src=x onerror=alert(1)>',
    baggage: '3 号'
  });
  assert.equal((filled.match(/<button /g) || []).length, 1);
  assert.match(filled, /flight-boarding-hints/);
  assert.match(filled, /柜台 H 岛/);
  assert.match(filled, /转盘 3 号/);
  assert.match(filled, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(filled, /<img src=x/);
  assert.doesNotMatch(filled, /<a |data-app-link/);
});

test('saveFlightNote third parameter updates boarding hints and refreshes itinerary view', () => {
  let savedJson, refreshed = 0;
  c.saveState = () => { savedJson = vm.runInContext('JSON.stringify(flightState)', c); };
  c.renderContent = () => { refreshed++; };
  c.saveFlightNote('ho1337', '提前两小时到', { checkInCounter: '  J 岛 ', gate: ' D18 ', baggage: ' 7 号 ' });
  const updated = JSON.parse(savedJson).find(f => f.id === 'ho1337');
  assert.equal(updated.checkInCounter, 'J 岛');
  assert.equal(updated.gate, 'D18');
  assert.equal(updated.baggage, '7 号');
  assert.equal(refreshed, 1);
  // Partial third arg leaves unspecified boarding fields intact.
  c.saveFlightNote('ho1337', '更新备注', { gate: 'E02' });
  const updated2 = JSON.parse(savedJson).find(f => f.id === 'ho1337');
  assert.equal(updated2.gate, 'E02');
  assert.equal(updated2.checkInCounter, 'J 岛');
});

test('flightLookupLinks covers HND/CTS/FUK/NGO/OKA and safe FlightAware live link', () => {
  const cases = [
    ['HND', 'CTS', /tokyo-haneda\.com\/flight\/flightInfo_dep/, /hokkaido-airports\.com/],
    ['FUK', 'NGO', /fukuoka-airport\.jp/, /centrair\.jp/],
    ['OKA', 'HND', /naha-airport\.co\.jp/, /tokyo-haneda\.com\/flight\/flightInfo_arr/]
  ];
  for (const [from, to, reFrom, reTo] of cases) {
    const html = c.flightLookupLinks({ code: 'NH123', from, to, fromName: from, toName: to });
    assert.match(html, reFrom);
    assert.match(html, reTo);
    assert.match(html, /https:\/\/www\.flightaware\.com\/live\/flight\/NH123/);
  }
  const bad = c.flightLookupLinks({ code: '<img onerror=1>', from: 'XXX', to: 'YYY', fromName: 'X', toName: 'Y' });
  assert.doesNotMatch(bad, /flightaware|onerror=/);
});
