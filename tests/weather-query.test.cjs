const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const W = require('../weather.js');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const start = html.indexOf('    if (window.JP_WEATHER && window.JP_WEATHER_UI) {');
const end = html.indexOf("    document.getElementById('closeFlightBtn')", start);
const controller = html.slice(start, end);
const panelSource = fs.readFileSync(path.join(__dirname, '../weather-ui.js'), 'utf8');

function query(source = controller) {
  const elements = new Map();
  function element() {
    return { value: '', innerHTML: '', hidden: false, open: false, handlers: {}, children: new Map(), scrollTop: 0,
      setAttribute() {}, focus() {}, showModal() { this.open = true; }, close() { this.open = false; },
      addEventListener(event, handler) { this.handlers[event] = handler; },
      querySelector(selector) { if (!this.children.has(selector)) this.children.set(selector, element()); return this.children.get(selector); },
      querySelectorAll(selector) {
        if (selector !== '[data-fuji-date]') return [];
        return W.FUJI_DAYS.map(date => {
          const node = element(); node.dataset = { fujiDate: date }; this.children.set(date, node); return node;
        });
      }
    };
  }
  const document = { hidden: false, addEventListener() {}, getElementById(id) {
    if (!elements.has(id)) { const node = element(); node.id = id; elements.set(id, node); } return elements.get(id);
  } };
  const window = { JP_WEATHER: W };
  const context = vm.createContext({ window, document, places: Array.from({ length: 11 }, (_, i) => ({ name: '测试行程地点', date: W.addDays('2027-02-12', i), lat: 35, lng: 139 })), selectedDay: '2027-02-15', weatherPanel: null,
    DAYS: Array.from({ length: 11 }, (_, offset) => W.addDays('2027-02-12', offset)),
    Date: { now: () => Date.parse('2026-11-26T12:00:00Z') },
    dateLabel: date => date, closeSearchMenus() {}, setMobileMapOptionsOpen() {}, setInterval() {} });
  vm.runInContext(panelSource, context);
  vm.runInContext(source, context);
  document.getElementById('weatherBtn').handlers.click();
  return { elements, content: elements.get('weatherContent'), date: elements.get('weatherDate') };
}
function roundTrip(f, date) {
  f.date.value = date; f.date.handlers.change();
  assert.match(f.content.innerHTML, new RegExp(`${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} · 当地天气`));
  f.elements.get('fujiWeatherTab').handlers.click();
  assert.match(f.content.innerHTML, /富士見予報/);
  f.content.children.get('2027-02-20').handlers.click();
  assert.match(f.content.innerHTML, /2027-02-05 起可查询/);
  f.elements.get('dailyWeatherTab').handlers.click();
  assert.equal(f.date.value, date, 'Returning from Fuji must retain the daily query date');
  assert.match(f.content.innerHTML, new RegExp(`${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} · 当地天气`));
}
test('switching to Fuji and choosing a Tokyo candidate preserves every original daily query date', () => {
  const f = query();
  for (const date of ['2027-02-12', '2027-02-13', '2027-02-14', '2027-02-15', '2027-02-16', '2027-02-17', '2027-02-21', '2027-02-22']) roundTrip(f, date);
});
test('the regression check detects the original daily-date overwrite', () => {
  const broken = controller.replace("        const fuji = view === 'fuji';", "        const fuji = view === 'fuji';\n        if (fuji && !window.JP_WEATHER.FUJI_DAYS.includes(weatherDate.value)) weatherDate.value = window.JP_WEATHER.FUJI_DAYS[0];");
  assert.notEqual(broken, controller);
  assert.throws(() => roundTrip(query(broken), '2027-02-15'), /Returning from Fuji must retain the daily query date/);
});
