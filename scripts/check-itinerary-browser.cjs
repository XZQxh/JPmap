// Real pointer and touch regression checks, using an isolated browser profile and local data.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.JPMAP_PORT = '18766';
process.env.JPMAP_HOST = '127.0.0.1';
const server = require('../server.js');
const output = path.join(__dirname, '../previews');
const key = 'jpmap-prototype-v1';
const date = '2027-02-13';
const places = [
  { id: 'a', name: '大阪城公园', category: 'sight', address: '大阪府大阪市中央区大阪城1', lat: 34.6873, lng: 135.5262, date },
  { id: 'other-day', name: '其他日期保留地点', category: 'shop', lat: 35, lng: 139, date: '2027-02-18', note: '原有备注' },
  { id: 'b', name: '午餐安排', category: 'food', meal: 'lunch', address: '大阪府大阪市中央区難波1', lat: 34.6687, lng: 135.5013, date },
  { id: 'c', name: '道顿堀', category: 'sight', lat: 34.6687, lng: 135.5013, date },
  { id: 'd', name: '难波八阪神社', category: 'anime', lat: 34.6615, lng: 135.4967, date, note: '个人备注' },
  { id: 'e', name: '心斋桥', category: 'shop', lat: 34.6745, lng: 135.5004, date },
  { id: 'f', name: '通天阁', category: 'sight', lat: 34.6525, lng: 135.5063, date },
  { id: 'g', name: '天王寺公园', category: 'sight', lat: 34.6497, lng: 135.511, date },
  { id: 'h', name: '大阪住宿', category: 'stay', address: '大阪府大阪市浪速区大国3丁目4-16', lat: 34.6562, lng: 135.4936, date, endDate: '2027-02-14', note: '保留住宿日期和地址' },
  { id: 'u1', name: '收藏一', category: 'sight', lat: 35, lng: 139, date: null },
  { id: 'u2', name: '收藏二', category: 'food', lat: 35.1, lng: 139.1, date: null }
];
const initial = places.filter(p => p.date === date).map(p => p.id);
const query = p => p.address || `${p.lat},${p.lng}`;
let checks = 0;
function check(value, message) { assert.ok(value, message); checks++; }
async function order(page) { return page.locator('.itinerary-stop').evaluateAll(nodes => nodes.map(node => node.dataset.placeId)); }
async function saved(page) { return page.evaluate(key => JSON.parse(localStorage.getItem(key)).places, key); }
async function screenshot(page, name) { await page.screenshot({ path: path.join(output, `itinerary-${name}.png`) }); }
async function center(locator) { const box = await locator.boundingBox(); assert.ok(box); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; }
async function startDrag(page, id, touch, cdp) {
  const handle = page.locator(`[data-sort-handle="${id}"]`);
  await handle.scrollIntoViewIfNeeded();
  const point = await center(handle);
  if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
  else { await page.mouse.move(point.x, point.y); await page.mouse.down(); }
  await page.locator('.sort-preview').waitFor({ state: 'visible' });
  return point;
}
async function move(page, point, touch, cdp) {
  if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, id: 1 }] });
  else await page.mouse.move(point.x, point.y, { steps: 8 });
}
async function release(page, touch, cdp, cancel = false) {
  if (touch) await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
  else await page.mouse.up();
  await page.locator('.sort-preview').waitFor({ state: 'detached' });
}
async function checkRoutes(page) {
  const ids = await order(page);
  const links = await page.locator('.route-between a').evaluateAll(nodes => nodes.map(node => ({ href: node.href, label: node.getAttribute('aria-label'), app: node.dataset.appLink })));
  assert.equal(links.length, Math.max(0, ids.length - 1)); checks++;
  links.forEach((link, i) => {
    const url = new URL(link.href), origin = places.find(p => p.id === ids[i]), destination = places.find(p => p.id === ids[i + 1]);
    assert.equal(url.searchParams.get('origin'), query(origin));
    assert.equal(url.searchParams.get('destination'), query(destination));
    assert.equal(url.searchParams.get('api'), '1');
    assert.equal(url.searchParams.get('travelmode'), 'transit');
    assert.equal(link.app, 'google');
    check(link.label.includes(origin.name) && link.label.includes(destination.name), 'Route names follow neighboring cards');
  });
}

(async () => {
  let browser;
  try {
    fs.mkdirSync(output, { recursive: true });
    if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    for (const touch of [false, true]) {
      const name = touch ? 'mobile' : 'desktop';
      const context = await browser.newContext({ viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: touch, hasTouch: touch });
      // The app has no favicon; exclude that unrelated browser request from console QA.
      await context.route('**/favicon.ico', route => route.fulfill({ status: 204, body: '' }));
      await context.addInitScript(({ key, places }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ places, flights: [], accommodationRevision: 3 }));
      }, { key, places });
      const page = await context.newPage(), errors = [], resourceErrors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', msg => { if (msg.type() === 'error') resourceErrors.push({ text: msg.text(), url: msg.location().url }); });
      const cdp = touch ? await context.newCDPSession(page) : null;
      await page.goto('http://127.0.0.1:18766/', { waitUntil: 'domcontentloaded' });
      await page.locator(`[data-day="${date}"]`).click();
      if (touch) { await page.locator('#mobileSheetBtn').click(); await page.locator('#mobileSheetBtn').click(); }
      assert.deepEqual(await order(page), initial); checks++;
      await checkRoutes(page);
      await screenshot(page, `${name}-initial`);

      // Short taps and normal list scrolling must not reorder or resize the sheet.
      await page.locator('[data-sort-handle="a"]').click();
      assert.deepEqual(await order(page), initial); checks++;
      const sheetState = await page.locator('.side-card').getAttribute('data-sheet-state');
      if (touch) {
        const point = await center(page.locator('[data-open="a"]'));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
        for (let step = 1; step <= 8; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x, y: point.y - step * 15, id: 1 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(200);
        check(await page.locator('.content-scroll').evaluate(el => el.scrollTop) > 0, 'Ordinary touch swipe scrolls the list');
        check(await page.locator('.sort-preview').count() === 0, 'Ordinary swipe never starts sorting');
        assert.deepEqual(await order(page), initial); checks++;
      }

      // Drag the first card beyond the next two cards; this must insert, never swap endpoints.
      const point = await startDrag(page, 'a', touch, cdp);
      await screenshot(page, `${name}-dragging`);
      const destination = await center(page.locator('[data-place-id="c"] .place-row'));
      await move(page, { x: point.x, y: destination.y + 30 }, touch, cdp);
      await release(page, touch, cdp);
      const moved = await order(page);
      assert.deepEqual(moved.slice(0, 3), ['b', 'c', 'a']); checks++;
      await checkRoutes(page);
      const persisted = await saved(page);
      assert.deepEqual(persisted.filter(p => p.date === date).map(p => p.id), moved); checks++;
      assert.deepEqual(persisted.find(p => p.id === 'other-day'), places.find(p => p.id === 'other-day')); checks++;
      check(persisted[1].id === 'other-day', 'Hidden date keeps its original slot');
      assert.equal(await page.locator('.side-card').getAttribute('data-sheet-state'), sheetState); checks++;
      await screenshot(page, `${name}-reordered`);

      // Moving upward also inserts at the destination and retains the intervening order.
      const upPoint = await startDrag(page, 'a', touch, cdp);
      const first = await center(page.locator('[data-place-id="b"] .place-row'));
      await move(page, { x: upPoint.x, y: first.y - 12 }, touch, cdp);
      await release(page, touch, cdp);
      assert.deepEqual(await order(page), initial); checks++;
      await checkRoutes(page);

      // Escape and touch cancellation restore the original ordering, including persistence.
      const beforeCancel = await order(page), persistedBeforeCancel = await saved(page);
      const cancelPoint = await startDrag(page, beforeCancel[0], touch, cdp);
      await move(page, { x: cancelPoint.x, y: cancelPoint.y + 150 }, touch, cdp);
      if (touch) await release(page, true, cdp, true);
      else { await page.keyboard.press('Escape'); await page.mouse.up(); }
      assert.deepEqual(await order(page), beforeCancel); checks++;
      assert.deepEqual(await saved(page), persistedBeforeCancel); checks++;
      assert.equal(await page.locator('.side-card').getAttribute('data-sheet-state'), sheetState); checks++;

      // Holding at the lower edge scrolls far enough to place the first card at the end.
      const edgePoint = await startDrag(page, beforeCancel[0], touch, cdp);
      const scrollBox = await page.locator('.content-scroll').boundingBox();
      await move(page, { x: edgePoint.x, y: scrollBox.y + scrollBox.height - 8 }, touch, cdp);
      await page.waitForFunction(() => {
        const el = document.querySelector('.content-scroll');
        return el.scrollTop > el.scrollHeight - el.clientHeight - 12;
      });
      await page.waitForTimeout(100);
      await screenshot(page, `${name}-autoscroll`);
      await release(page, touch, cdp);
      check((await order(page)).at(-1) === beforeCancel[0], 'Auto-scroll allows moving to the last slot');
      await checkRoutes(page);
      const beforeReload = await order(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator(`[data-day="${date}"]`).click();
      if (touch) { await page.locator('#mobileSheetBtn').click(); await page.locator('#mobileSheetBtn').click(); }
      assert.deepEqual(await order(page), beforeReload); checks++;

      // Filtering only reorders visible slots and retains every field on the other cards.
      await page.locator('[data-filter="sight"]').click();
      const prior = await saved(page), visible = await order(page);
      await page.locator(`[data-sort-handle="${visible[0]}"]`).focus();
      await page.keyboard.press('End');
      assert.deepEqual(await order(page), [...visible.slice(1), visible[0]]); checks++;
      const after = await saved(page);
      prior.forEach((place, i) => {
        if (!visible.includes(place.id)) assert.deepEqual(after[i], place);
      }); checks++;
      await checkRoutes(page);
      check(await page.locator('[data-sort-handle]:focus').getAttribute('data-sort-handle') === visible[0], 'Keyboard reordering retains focus');
      await page.locator('[data-filter="all"]').click();

      // Storage failures roll back both the visible list and in-memory order.
      const beforeFailure = await order(page), dataBeforeFailure = await saved(page);
      await page.evaluate(key => {
        const original = Storage.prototype.setItem;
        window.restoreTestStorage = () => { Storage.prototype.setItem = original; };
        Storage.prototype.setItem = function (name, value) {
          if (name === key) throw new DOMException('Test quota failure', 'QuotaExceededError');
          return original.call(this, name, value);
        };
      }, key);
      await page.locator(`[data-sort-handle="${beforeFailure[0]}"]`).focus();
      await page.keyboard.press('ArrowDown');
      await page.evaluate(() => { window.restoreTestStorage(); delete window.restoreTestStorage; });
      assert.deepEqual(await order(page), beforeFailure); checks++;
      assert.deepEqual(await saved(page), dataBeforeFailure); checks++;
      check((await page.locator('#toast').textContent()).includes('顺序未能保存'), 'Storage failures are explained to the user');
      await page.locator('#toast.show').waitFor({ state: 'hidden' });

      await page.locator('[data-filter="food"]').click();
      check(await page.locator('.sort-handle').isDisabled(), 'One-card list cannot start dragging');
      check(await page.locator('.route-between').count() === 0, 'One-card list has no route to itself');
      await page.locator('[data-filter="all"]').click();

      // A real desktop route click opens a new page with the exact checked endpoints.
      if (!touch) {
        await context.route('https://www.google.com/maps/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Navigation URL verification</title>' }));
        const expectedUrl = await page.locator('.route-between a').first().getAttribute('href');
        const popupPromise = page.waitForEvent('popup');
        await page.locator('.route-between a').first().click();
        const popup = await popupPromise;
        await popup.waitForLoadState('domcontentloaded');
        assert.equal(popup.url(), expectedUrl); checks++;
        await popup.close();
      }

      // Unscheduled items use the same persistence and navigation behavior.
      if (touch) { await page.locator('#sheetDateBtn').click(); await page.locator('[data-map-day="unscheduled"]').click(); }
      else await page.locator('[data-day="unscheduled"]').click();
      assert.deepEqual(await order(page), ['u1', 'u2']); checks++;
      await page.locator('[data-sort-handle="u1"]').focus();
      await page.keyboard.press('ArrowDown');
      assert.deepEqual(await order(page), ['u2', 'u1']); checks++;
      await checkRoutes(page);
      await screenshot(page, `${name}-unscheduled`);

      // Restore representative itinerary for the final screenshot.
      if (touch) { await page.locator('#sheetDateBtn').click(); await page.locator(`[data-map-day="${date}"]`).click(); }
      else await page.locator(`[data-day="${date}"]`).click();
      await page.locator('.content-scroll').evaluate(el => { el.scrollTop = 0; });
      await screenshot(page, `${name}-final`);
      assert.deepEqual(errors, [], `${name}: JavaScript errors`); checks++;
      assert.deepEqual(resourceErrors, [], `${name}: console errors`); checks++;
      console.log(`${name}: drag insertion, cancellation, scroll, persistence, filtered/unscheduled reorder, navigation and screenshots passed`);
      await context.close();
    }
    console.log(`Itinerary browser checks: ${checks} passed, 0 failed. Screenshots: previews/itinerary-*.png`);
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
