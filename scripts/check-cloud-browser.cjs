// Real browser smoke checks. Authentication and live cloud writes need the owner's account.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.JPMAP_PORT = '18765';
process.env.JPMAP_HOST = '127.0.0.1';
const server = require('../server.js');
(async () => {
  let browser;
  try {
    if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    fs.mkdirSync(path.join(__dirname, '../previews'), { recursive: true });
    for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }]]) {
      const context = await browser.newContext({ viewport, acceptDownloads: true });
      const page = await context.newPage(), errors = [], failedResources = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', response => {
        if (response.url().startsWith('http://127.0.0.1:18765/') && response.status() >= 400) failedResources.push(`${response.status()} ${response.url()}`);
      });
      const baseUrl = process.argv.includes('--online') ? 'https://xzqxh.github.io/JPmap/' : 'http://127.0.0.1:18765/';
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.locator('#cloudBtn').click();
      await page.locator('#cloudLoginForm').waitFor({ state: 'visible' });
      await page.locator('#cloudSignupTab').click();
      await page.locator('#cloudPasswordConfirmField').waitFor({ state: 'visible' });
      await page.locator('[name="account"]').fill('browser-validation@example.invalid');
      await page.locator('[name="password"]').fill('ValidationPassword123');
      await page.locator('[name="passwordConfirm"]').fill('DifferentPassword123');
      let signupRequests = 0;
      page.on('request', request => { if (request.url().includes('/auth/v1/signup')) signupRequests++; });
      await page.locator('#cloudAuthSubmit').click();
      await page.getByText('两次输入的密码不一致', { exact: true }).waitFor();
      assert.equal(signupRequests, 0, 'Mismatched passwords must not create an account or send email');
      await page.screenshot({ path: path.join(__dirname, `../previews/signup-${name}.png`) });
      await page.locator('#cloudLoginTab').click();
      // Test the actual vendored SDK even while the owner's project is not configured.
      await page.addScriptTag({ url: new URL('assets/vendor/supabase.js', baseUrl).href });
      await page.waitForFunction(() => window.supabase && window.JP_SYNC_CHANGE, { timeout: 25000 });
      const api = await page.evaluate(() => {
        const app = window.supabase.createClient('https://sdk-interface-check.supabase.co', 'sb_publishable_interface_check', { auth: { persistSession: false, autoRefreshToken: false } });
        return { auth: typeof app.auth.getSession, rpc: typeof app.rpc };
      });
      assert.equal(api.auth, 'function'); assert.equal(api.rpc, 'function');
      if (process.argv.includes('--probe-cloud') && name === 'desktop') {
        const probe = await page.evaluate(async () => {
          const config = window.JP_SUPABASE_CONFIG;
          if (!config?.url || !config?.publishableKey) return { missingConfig: true };
          const app = window.supabase.createClient(config.url, config.publishableKey, { auth: { persistSession: false } });
          try {
            const result = await Promise.race([app.rpc('jpmap_load', {}), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 12000))]);
            return { code: result.error?.code, message: result.error?.message, rows: Array.isArray(result.data) ? result.data.length : undefined };
          } catch (error) { return { message: error.message }; }
        });
        console.log('Live anonymous read probe (no login or writes):', JSON.stringify(probe));
        assert.equal(probe.missingConfig, undefined, 'Real Supabase project configuration required');
        assert.equal(probe.code, '42501', 'Expected initialized database to deny anonymous access; missing functions, invalid keys and network errors are not success');
      }
      await page.screenshot({ path: path.join(__dirname, `../previews/cloud-${name}.png`) });
      await page.locator('#cloudBackupGroup > summary').click();
      const downloadEvent = page.waitForEvent('download');
      await page.locator('#cloudExportBtn').click();
      const download = await downloadEvent;
      const exported = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
      assert.equal(exported.format, 'jpmap-backup-v1');
      assert.equal(exported.payload.places.length, 0);
      assert.equal(exported.payload.flights.length, 0);
      assert.equal(exported.payload.works.length, 0);
      assert.equal(exported.payload.trip, null);
      exported.payload.places = [{ id: 'test-place', name: '浏览器验证地点', category: 'sight', lat: 35, lng: 139, date: '2028-04-10', note: '浏览器备份恢复验证' }];
      exported.payload.trip = { startDate: '2028-04-10', endDate: '2028-04-12' };
      page.on('dialog', prompt => prompt.accept());
      await page.locator('#cloudImportFile').setInputFiles({ name: 'jpmap-test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('jpmap-prototype-v1'))?.places?.[0]?.note === '浏览器备份恢复验证');
      assert.equal(await page.locator('[data-day="2028-04-10"]').count(), 1);
      await page.locator('#cloudBackups summary').click();
      await page.locator('#cloudRestoreBtn').click();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('jpmap-prototype-v1')).places.length === 0);
      await page.locator('#closeCloudBtn').click();
      assert.equal(await page.locator('#cloudDialog').isVisible(), false);
      await page.locator('#calendarSettingsBtn').click();
      await page.locator('#tripSettingsForm [name="startDate"]').fill('2028-12-30');
      await page.locator('#tripSettingsForm [name="endDate"]').fill('2029-01-02');
      await page.locator('#tripSettingsForm button[type="submit"]').click();
      assert.equal(await page.locator('[data-day="2029-01-02"]').count(), 1);
      await page.screenshot({ path: path.join(__dirname, `../previews/empty-trip-${name}.png`) });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#cloudBtn').waitFor();
      assert.equal(await page.locator('[data-day="2029-01-02"]').count(), 1);
      assert.equal(await page.locator('.flight-card').count(), 0);
      assert.equal(await page.locator('.itinerary-stop').count(), 0);
      assert.deepEqual(errors, []); assert.deepEqual(failedResources, []);
      console.log(`${name}: login UI, real SDK interfaces, backup export/import/restore, reload and local assets passed`);
      await context.close();
    }
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
