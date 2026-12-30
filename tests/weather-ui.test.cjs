const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const W = require('../weather.js');
function setup({ date = '2027-02-18', now = Date.parse('2026-11-22T12:00:00Z'), read = () => ({ status: 'idle' }), active = true, view = 'all', getDays } = {}) {
  let day = date, loads = [], nodes = new Map(), html = '';
  const host = { hidden: false, get innerHTML() { return html; }, set innerHTML(value) { html = value; nodes.clear(); },
    querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, { handlers: {}, addEventListener(event, handler) { this.handlers[event] = handler; } }); return nodes.get(selector); },
    querySelectorAll(selector) { return selector === '[data-fuji-date]' ? W.FUJI_DAYS.map(date => ({ dataset: { fujiDate: date }, addEventListener(event, handler) { nodes.set(date, handler); } })) : []; } };
  const context = vm.createContext({ JP_WEATHER: W });
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../weather-ui.js'), 'utf8'), context);
  const panel = context.JP_WEATHER_UI.createPanel({ host, getDays, getDay: () => day, getPlaces: () => [ { ...W.CITIES.osaka, date: '2027-02-12' }, { ...W.CITIES.kyoto, date: '2027-02-14' }, { ...W.CITIES.kyoto, date: '2027-02-15' }, { ...W.CITIES.kyoto, date: '2027-02-16' }, { ...W.CITIES.kyoto, date: '2027-02-17' }, { ...W.CITIES.osaka, date: '2027-02-17' }, { ...W.CITIES.tokyo, date: '2027-02-17' }, { ...W.CITIES.tokyo, date: '2027-02-18' } ], now: () => now,
    isActive: () => active, getView: () => view,
    client: { read, load(location) { loads.push(location); return new Promise(() => {}); } } });
  return { panel, host, loads, nodes, setDay(value) { day = value; }, setActive(value) { active = value; }, setView(value) { view = value; } };
}
test('future trip shows opening dates and no fabricated weather or network requests', () => {
  const f = setup(); f.panel.render();
  assert.match(f.host.innerHTML, /2027-02-03 起可查询/);
  assert.match(f.host.innerHTML, /富士見予報/); assert.match(f.host.innerHTML, /尚未进入预报范围/);
  assert.doesNotMatch(f.host.innerHTML, /参考分<|较佳候选/);
  assert.equal(f.loads.length, 0);
});
test('Fuji provides the requested website link with its icon and preserves this query in a new tab', () => {
  const f = setup({ view: 'fuji' }); f.panel.render();
  assert.match(f.host.innerHTML, /<a[^>]*href="https:\/\/www\.fuji-san\.info\/ja\/index\.html"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>[\s\S]*?<img[^>]*src="assets\/fuji-san\.ico"[^>]*>[\s\S]*?查看富士見予報网站<\/span><\/a>/);
});
test('Fuji only appears on Tokyo segment, and unscheduled collection hides all weather', () => {
  const f = setup({ date: '2027-02-14' }); f.panel.render();
  assert.doesNotMatch(f.host.innerHTML, /富士見予報/); assert.match(f.host.innerHTML, /京都/);
  f.setDay('unscheduled'); f.panel.render(); assert.equal(f.host.hidden, true);
});
test('Fuji candidate dates stay independent of the daily date and retain the selected viewpoint', () => {
  const f = setup(); f.panel.render(); f.nodes.get('2027-02-20')();
  assert.match(f.host.innerHTML, /2\/18 · 当地天气/);
  assert.match(f.host.innerHTML, /2027-02-05 起可查询/);
  f.nodes.get('[data-fuji-spot]').handlers.change({ target: { value: 'yamanakako' } });
  assert.match(f.host.innerHTML, /value="yamanakako" selected/);
});
test('queries load only the displayed day and viewpoint, without preloading the itinerary', () => {
  const f = setup({ now: Date.parse('2027-02-10T12:00:00+09:00') }); f.panel.render();
  assert.equal(f.loads.length, 2);
  assert.deepEqual(new Set(f.loads.map(item => item.name)), new Set(['东京', '河口湖']));
});
test('closed weather query performs no rendering or fetching, including refresh requests', () => {
  const f = setup({ now: Date.parse('2027-02-10T12:00:00+09:00'), active: false });
  f.panel.render({ refresh: true });
  assert.equal(f.host.innerHTML, ''); assert.equal(f.loads.length, 0);
  f.setActive(true); f.panel.render();
  assert.equal(f.loads.length, 2); const content = f.host.innerHTML;
  f.setActive(false); f.setDay('2027-02-14'); f.panel.render({ refresh: true });
  assert.equal(f.loads.length, 2); assert.equal(f.host.innerHTML, content);
});
test('daily and Fuji tabs render and fetch their own forecasts, with Fuji accessible from Kansai days', () => {
  const now = Date.parse('2027-02-10T12:00:00+09:00');
  const daily = setup({ now, view: 'daily' }); daily.panel.render();
  assert.match(daily.host.innerHTML, /当地天气/); assert.doesNotMatch(daily.host.innerHTML, /富士見予報/);
  assert.deepEqual(daily.loads.map(item => item.name), ['东京']);
  const fuji = setup({ now, view: 'fuji', date: '2027-02-14' }); fuji.panel.render();
  assert.match(fuji.host.innerHTML, /富士見予報/); assert.doesNotMatch(fuji.host.innerHTML, /当地天气/);
  assert.deepEqual(fuji.loads.map(item => item.name), ['河口湖']);
});
test('upstream failures are visible and cannot produce recommendations or probability scores', () => {
  const f = setup({ now: Date.parse('2027-02-10T12:00:00+09:00'), read: () => ({ status: 'error', date: '2027-02-10', error: '天气请求超时，请重试' }) });
  f.panel.render(); assert.match(f.host.innerHTML, /天气请求超时/); assert.match(f.host.innerHTML, /加载失败/);
  assert.doesNotMatch(f.host.innerHTML, /较佳候选/); assert.equal(f.loads.length, 0);
});
test('complete forecasts show the selected viewing window once with scores and conservative metrics', () => {
  const time = W.FUJI_DAYS.flatMap(date => [7, 8, 9].map(hour => `${date}T0${hour}:00`));
  const data = { daily: { time: W.FUJI_DAYS, weather_code: [0, 1, 2, 3], temperature_2m_min: [0, 1, 2, 3], temperature_2m_max: [8, 9, 10, 11] },
    hourly: { time, cloud_cover: time.map(() => 10), cloud_cover_low: time.map(() => 5), visibility: time.map(() => 30000), precipitation_probability: time.map(() => 10), precipitation: time.map(() => 0), is_day: time.map(() => 1) } };
  const state = { status: 'ready', date: '2027-02-10', data, fetchedAt: Date.parse('2027-02-10T12:00:00+09:00'), stale: false };
  const f = setup({ now: state.fetchedAt, read: () => state }); f.panel.render();
  assert.match(f.host.innerHTML, /2\/18 较好时段 07:00–10:00/);
  assert.equal((f.host.innerHTML.match(/07:00–10:00/g) || []).length, 1);
  assert.match(f.host.innerHTML, /已覆盖 4\/4 个候选日/);
  assert.match(f.host.innerHTML, /30 km/);
  assert.equal(f.loads.length, 0);
  f.nodes.get('2027-02-19')();
  assert.match(f.host.innerHTML, /2\/19 较好时段 07:00–10:00/);
  assert.match(f.host.innerHTML, /较佳候选 2\/18 · 07:00–10:00/);
  state.stale = true; f.panel.render();
  assert.doesNotMatch(f.host.innerHTML, /较佳候选/);
  assert.match(f.host.innerHTML, /旧数据/);
});

test('custom calendars overlapping the old Tokyo segment use their own dates', () => {
  const f = setup({ getDays: () => ['2027-02-18', '2027-02-19'] });
  f.panel.render();
  assert.doesNotMatch(f.host.innerHTML, /富士見予報/);
  f.setView('fuji'); f.panel.render();
  assert.match(f.host.innerHTML, /data-fuji-date="2027-02-19"/);
  assert.doesNotMatch(f.host.innerHTML, /data-fuji-date="2027-02-20"/);
});
