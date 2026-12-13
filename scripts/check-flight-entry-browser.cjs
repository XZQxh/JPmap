const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

process.env.JPMAP_PORT = '18770';
process.env.JPMAP_HOST = '127.0.0.1';
const server = require('../server.js');
const officialUrl = 'https://www.vjw.digital.go.jp/';
const inboundDate = '2027-02-13';

(async () => {
  let browser;
  try {
    if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    for (const mobile of [false, true]) {
      const mode = mobile ? 'mobile' : 'desktop';
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
        isMobile: mobile,
        hasTouch: mobile
      });
      await context.addInitScript(date => {
        if (location.hostname !== '127.0.0.1') return;
        localStorage.setItem('jpmap-prototype-v1', JSON.stringify({ places: [], flights: [
          { id: 'ho1337' }, { id: 'mm309' }, { id: 'ho1380' },
          { id: 'same-zone', date, code: 'KE703', from: 'ICN', to: 'NRT', fromName: '首尔仁川', toName: '东京成田',
            fromTime: '10:00', toTime: '12:30', fromTerminal: 'T2', toTerminal: 'T1', fromUtcOffset: '+09:00', toUtcOffset: '+09:00', duration: '2h 30m' },
          { id: 'missing-code', date, code: 'KE705', from: '', to: 'NRT', fromName: '首尔仁川', toName: '东京成田',
            fromTime: '12:00', toTime: '14:30', fromTerminal: 'T2', toTerminal: 'T1', fromUtcOffset: '+09:00', toUtcOffset: '+09:00', duration: '2h 30m' }
        ] }));
      }, inboundDate);
      // Verify the browser's actual navigation without loading the third-party sign-in screen.
      await context.route(officialUrl, route => route.fulfill({ contentType: 'text/plain', body: 'Visit Japan Web' }));
      const page = await context.newPage();
      const appErrors = [];
      page.on('pageerror', error => appErrors.push(error.message));
      page.on('console', message => {
        if (message.type() === 'error' && message.location().url.startsWith('http://127.0.0.1:18770')) appErrors.push(message.text());
      });
      await page.goto('http://127.0.0.1:18770/', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-day="2027-02-12"]').click();
      if (mobile) await page.locator('#mobileSheetBtn').click();
      const entry = page.getByRole('link', { name: '日本入境申报 · Visit Japan Web' });
      await entry.waitFor({ state: 'visible' });
      assert.equal(await entry.evaluate(link => link.previousElementSibling.dataset.flight), 'ho1337');
      await page.screenshot({ path: path.join(__dirname, '..', 'previews', `flight-entry-${mode}.png`) });

      const [tab] = await Promise.all([context.waitForEvent('page'), entry.click()]);
      await tab.waitForURL(officialUrl);
      assert.equal(await page.locator('#flightDialog').evaluate(dialog => dialog.open), false);
      await tab.close();

      await page.locator(`[data-day="${inboundDate}"]`).click();
      assert.equal(await entry.count(), 1);
      assert.equal(await entry.evaluate(link => link.previousElementSibling.dataset.flight), 'same-zone');
      for (const date of ['2027-02-17', '2027-02-22']) {
        await page.locator(`[data-day="${date}"]`).click();
        assert.equal(await entry.count(), 0);
      }
      assert.deepEqual(appErrors, []);
      await context.close();
      console.log(`${mode}: inbound placement, new tab, same-zone arrival, missing code, domestic and outbound passed`);
    }
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
