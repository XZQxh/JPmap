const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.JPMAP_PORT = '18768';
process.env.JPMAP_HOST = '127.0.0.1';
const server = require('../server.js');
const output = path.join(__dirname, '../previews');
let checks = 0;
function check(value, message) { assert.ok(value, message); checks++; }
async function screenshot(page, name) {
  await page.waitForFunction(() => map?.loaded() && map.areTilesLoaded());
  await page.screenshot({ path: path.join(output, `fullscreen-${name}.png`) });
}
async function camera(page) {
  return page.evaluate(() => ({ center: map.getCenter().toArray(), zoom: map.getZoom() }));
}
async function assertFullMap(page) {
  await page.waitForFunction(() => {
    const box = document.getElementById('map').getBoundingClientRect();
    return box.x === 0 && box.y === 0 && box.width === innerWidth && box.height === innerHeight;
  });
  await page.waitForFunction(() => map.getCanvas().clientWidth === innerWidth && map.getCanvas().clientHeight === innerHeight);
  check(await page.locator('#mapFullscreenBtn').getAttribute('aria-pressed') === 'true', 'Fullscreen button reports active state');
  for (const selector of ['.topbar', '.datebar', '.side-card']) {
    check(!await page.locator(selector).isVisible(), `${selector} gives its space to the map`);
  }
  check(await page.getByRole('button', { name: '退出全屏地图', exact: true }).isVisible(), 'Exit remains available');
  check(await page.locator('.map-date-chevron').isVisible(), 'Date chevron appears when fullscreen date switching is available');
}
async function assertRestored(page, before, state) {
  await page.waitForFunction(() => !document.body.classList.contains('map-fullscreen') && !document.fullscreenElement);
  await page.waitForFunction(() => map.getCanvas().clientWidth === document.getElementById('map').clientWidth);
  assert.deepEqual(await camera(page), before); checks++;
  check(await page.locator('.side-card').isVisible(), 'Itinerary returns');
  check(!await page.locator('.map-date-chevron').isVisible(), 'Date chevron disappears after leaving fullscreen');
  assert.equal(await page.locator('.side-card').getAttribute('data-sheet-state'), state); checks++;
  check(await page.locator('#mapFullscreenBtn').evaluate(node => node === document.activeElement), 'Focus returns to the toggle');
}
(async () => {
  let browser;
  try {
    fs.mkdirSync(output, { recursive: true });
    if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    for (const mode of ['desktop', 'mobile', 'denied']) {
      const mobile = mode === 'mobile';
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile });
      await context.route('**/favicon.ico', route => route.fulfill({ status: 204, body: '' }));
      await context.addInitScript(() => localStorage.setItem('jpmap-prototype-v1', JSON.stringify({ places: [{ id: 'osaka', name: '大阪', category: 'sight', date: '2027-02-13', lat: 34.68, lng: 135.52 }, { id: 'tokyo', name: '东京', category: 'sight', date: '2027-02-18', lat: 35.68, lng: 139.76 }], flights: [], trip: { startDate: '2027-02-12', endDate: '2027-02-22' }, accommodationRevision: 3 })));
      // Exercise date selection from the search UI without sending coordinates or queries to nearby services.
      // These fixtures cover UI transitions only; they do not validate the external search services.
      await context.route('https://nearca.de/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"shops":[]}' }));
      await context.route('https://api.anitabi.cn/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"points":[]}' }));
      if (mobile) await context.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { get: () => false }));
      if (mode === 'denied') await context.addInitScript(() => {
        Element.prototype.requestFullscreen = () => Promise.reject(new DOMException('Denied by policy', 'NotAllowedError'));
      });
      const page = await context.newPage(), errors = [], externalErrors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => {
        if (message.type() !== 'error') return;
        const url = message.location().url;
        if (url && !url.startsWith('http://127.0.0.1:18768/')) externalErrors.push(message.text());
        else errors.push(message.text());
      });
      await page.goto('http://127.0.0.1:18768/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => map?.loaded());
      check(!await page.locator('.map-label').isVisible(), 'Date button is hidden in the normal layout');
      check(!await page.locator('.map-date-chevron').isVisible(), 'Date chevron is hidden in the normal layout');
      await page.locator('[data-day="2027-02-13"]').click();
      if (mobile) await page.locator('#mobileSheetBtn').click();
      await page.evaluate(() => map.jumpTo({ center: [135.501, 34.668], zoom: 13.5 }));
      const before = await camera(page), state = await page.locator('.side-card').getAttribute('data-sheet-state');
      await screenshot(page, `${mode}-before`);
      await page.getByRole('button', { name: '全屏地图', exact: true }).click();
      await assertFullMap(page);
      check(await page.evaluate(() => Boolean(document.fullscreenElement)) === (mode === 'desktop'), 'Native fullscreen or fallback matches browser capability');
      assert.deepEqual(await camera(page), before); checks++;
      await screenshot(page, `${mode}-active`);
      if (mobile) {
        await page.getByRole('button', { name: '地图设置', exact: true }).click();
        check(await page.getByLabel('底图样式').isVisible(), 'Map settings work in mobile fullscreen');
        await page.getByRole('button', { name: '地图设置', exact: true }).click();
      }
      await page.getByRole('button', { name: '在地图上添加地点', exact: true }).click();
      check(await page.locator('#placeDialog').isVisible(), 'Place editor works over fullscreen map');
      await screenshot(page, `${mode}-editor`);
      await page.keyboard.press('Escape');
      check(await page.getByRole('button', { name: '退出全屏地图', exact: true }).isVisible(), 'Closing editor keeps fullscreen');
      await page.getByRole('button', { name: '退出全屏地图', exact: true }).click();
      await assertRestored(page, before, state);
      await screenshot(page, `${mode}-restored`);
      await page.getByRole('button', { name: '全屏地图', exact: true }).click();
      await assertFullMap(page);
      if (mode === 'desktop') {
        // Browser-owned exit (the same fullscreenchange path as native Esc).
        await page.evaluate(() => document.exitFullscreen());
      } else await page.keyboard.press('Escape');
      await assertRestored(page, before, state);
      // Switch trip dates through the map label without leaving fullscreen.
      await page.getByRole('button', { name: '全屏地图', exact: true }).click();
      await page.locator('#mapDateBtn').click();
      check(await page.locator('#mapDateOptions').isVisible(), 'Map label opens the date picker');
      check(await page.locator('#mapDateOptions [aria-current="date"]').getAttribute('data-map-day') === '2027-02-13', 'Picker highlights the current day');
      check(await page.locator('#mapDateOptions button').count() === 12, 'All trip dates and unscheduled collection are available');
      check(await page.locator('#mapDateOptions button').first().evaluate(node => {
        const box = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }), 'Date options appear above the basemap toolbar');
      await screenshot(page, `${mode}-date-picker`);
      await page.locator('[data-map-day="2027-02-18"]').click();
      await assertFullMap(page);
      check(!await page.locator('#mapDateOptions').isVisible(), 'Choosing a date closes the picker');
      check(await page.locator('#map-kicker').innerText() === '2/18 周四', 'Map label shows the selected day');
      check(await page.locator('#map-heading').count() === 0, 'Map label omits location/address subtitle');
      check(await page.evaluate(() => map.getCenter().lng > 139), 'Map moves to the selected Tokyo itinerary');
      check(await page.locator('#datebar .active').getAttribute('data-day') === '2027-02-18', 'Main date bar stays in sync');
      await screenshot(page, `${mode}-date-switched`);
      await page.locator('#mapDateBtn').click();
      await page.locator('[data-map-day="unscheduled"]').click();
      await assertFullMap(page);
      check(await page.locator('#map-kicker').innerText() === '未排期', 'Unscheduled collection works in fullscreen');
      await page.locator('#mapDateBtn').click();
      await page.mouse.click(mobile ? 280 : 800, mobile ? 430 : 500);
      check(!await page.locator('#mapDateOptions').isVisible(), 'Clicking the map dismisses the picker');
      check(!await page.locator('#placeDialog').isVisible(), 'Dismissal does not also open the editor');
      await page.locator('#mapDateBtn').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      check(await page.locator('#map-kicker').innerText() === '2/13 周六', 'Date switching works with keyboard');
      if (mode !== 'desktop') {
        await page.locator('#mapDateBtn').click();
        await page.keyboard.press('Escape');
        check(!await page.locator('#mapDateOptions').isVisible(), 'Escape dismisses the picker');
        await assertFullMap(page);
      }
      await page.locator('#mapDateBtn').click();
      await page.getByRole('button', { name: '退出全屏地图', exact: true }).click();
      check(!await page.locator('#mapDateOptions').isVisible(), 'Exiting fullscreen closes the picker');
      check(!await page.locator('.map-label').isVisible(), 'Date picker is hidden outside fullscreen');
      check(await page.locator('#datebar .active').getAttribute('data-day') === '2027-02-13', 'Selected day remains after exiting fullscreen');
      for (const source of ['mai', 'pilgrim']) {
        await page.locator(`#${source}Menu > summary`).click();
        await page.locator(`#${source}MapBtn`).click();
        await page.getByRole('button', { name: '全屏地图', exact: true }).click();
        await page.locator('#mapDateBtn').click();
        await page.locator('[data-map-day="2027-02-18"]').click();
        await assertFullMap(page);
        check(await page.locator('#map-kicker').innerText() === '2/18 周四', 'Choosing a trip date returns from nearby search to the trip map');
        check(!await page.locator(source === 'mai' ? '#maiPanel' : '#pilgrimPanel').isVisible(), 'Nearby search is closed after choosing a trip date');
        await page.getByRole('button', { name: '退出全屏地图', exact: true }).click();
      }
      if (mobile) {
        await page.setViewportSize({ width: 320, height: 700 });
        await page.getByRole('button', { name: '全屏地图', exact: true }).click();
        await assertFullMap(page);
        await screenshot(page, 'mobile-narrow');
        await page.setViewportSize({ width: 844, height: 390 });
        await assertFullMap(page);
        await screenshot(page, 'mobile-landscape');
      }
      assert.deepEqual(errors, [], `${mode}: no application console errors`); checks++;
      console.log(`${mode}: passed; external resource errors: ${externalErrors.length}`);
      await context.close();
    }
    console.log(`Fullscreen browser checks passed: ${checks}`);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
