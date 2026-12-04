// Render the vector source into browser and iOS fallbacks; no image service needed.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const svg = fs.readFileSync(path.join(root, 'assets/japan-map.svg'), 'utf8');
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`);
    const frames = [];
    for (const size of [16, 32, 48, 180, 512]) {
      await page.setViewportSize({ width: size, height: size });
      // iOS supplies its own corner mask and expects an opaque square image.
      await page.locator('body').evaluate((body, opaque) => { body.style.background = opaque ? '#245a49' : 'transparent'; }, size === 180);
      const png = await page.screenshot({ omitBackground: true });
      if (size === 180) fs.writeFileSync(path.join(root, 'assets/apple-touch-icon.png'), png);
      else if (size === 512) fs.writeFileSync(path.join(root, 'assets/japan-map-512.png'), png);
      else frames.push({ size, png });
    }
    const header = Buffer.alloc(6 + 16 * frames.length);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(frames.length, 4);
    let offset = header.length;
    frames.forEach(({ size, png }, index) => {
      const entry = 6 + index * 16;
      header[entry] = size;
      header[entry + 1] = size;
      header.writeUInt16LE(1, entry + 4);
      header.writeUInt16LE(32, entry + 6);
      header.writeUInt32LE(png.length, entry + 8);
      header.writeUInt32LE(offset, entry + 12);
      offset += png.length;
    });
    fs.writeFileSync(path.join(root, 'assets/favicon.ico'), Buffer.concat([header, ...frames.map(frame => frame.png)]));
    console.log('Rendered favicon.ico (16/32/48), apple-touch-icon.png (180), japan-map-512.png (512)');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
