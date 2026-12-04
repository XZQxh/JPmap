const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.JPMAP_PORT = '18768';
process.env.JPMAP_HOST = '127.0.0.1';
const server = require('../server.js');
const before = process.argv.includes('--before');

(async () => {
  let browser;
  try {
    if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    fs.mkdirSync(path.join(__dirname, '../previews'), { recursive: true });
    for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }], ['mobile-small', { width: 320, height: 740 }]]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      await page.goto('http://127.0.0.1:18768/', { waitUntil: 'networkidle' });
      if (!before) {
        const brand = page.locator('.brand-icon');
        await assert.doesNotReject(() => brand.waitFor({ state: 'visible' }));
        assert.ok(await brand.evaluate(img => img.complete && img.naturalWidth > 0), 'Brand image must load');
        const [icon, title, dates] = await Promise.all([brand.boundingBox(), page.locator('.brand h1').boundingBox(), page.locator('.trip-meta').boundingBox()]);
        assert.ok(icon.x + icon.width <= title.x, 'Icon must not overlap the title');
        assert.ok(title.x + title.width <= dates.x, 'Title must not overlap trip dates');
        assert.ok(dates.x + dates.width <= viewport.width, 'Trip dates must fit the screen');
        for (const selector of ['link[rel="icon"][type="image/svg+xml"]', 'link[rel="icon"][type="image/x-icon"]', 'link[rel="apple-touch-icon"]']) {
          const url = await page.locator(selector).getAttribute('href');
          const response = await context.request.get(new URL(url, page.url()).href);
          assert.equal(response.status(), 200, `${url} must be served`);
        }
        await page.reload({ waitUntil: 'networkidle' });
        assert.ok(await brand.evaluate(img => img.complete && img.naturalWidth > 0), 'Brand must survive reload');
        assert.deepEqual(errors, [], 'No browser errors');
      }
      await page.screenshot({ path: path.join(__dirname, `../previews/brand-${before ? 'before-' : ''}${name}.png`) });
      console.log(`${name}: ${before ? 'before screenshot saved' : 'brand, favicon assets, layout and reload passed'}`);
      await context.close();
    }
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
