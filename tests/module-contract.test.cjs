const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const publicFiles = require('../scripts/public-files.cjs');

test('index.html loads stylesheets in head, vendors MapLibre locally, and has no unpkg CDN references', () => {
  const headMatch = indexHtml.match(/<head>([\s\S]*?)<\/head>/i);
  const bodyMatch = indexHtml.match(/<body>([\s\S]*?)<\/body>/i);
  assert.ok(headMatch && bodyMatch);
  const head = headMatch[1], body = bodyMatch[1];

  for (const css of ['assets/vendor/maplibre-gl.css', 'styles.css', 'weather.css', 'cloud-sync.css']) {
    assert.ok(head.includes(`href="${css}"`), `${css} must be linked in <head>`);
  }
  assert.doesNotMatch(body, /<link\b[^>]*rel=["']stylesheet["']/i, 'No stylesheet link should remain in <body>');
  assert.doesNotMatch(indexHtml, /unpkg\.com/i, 'index.html must not depend on unpkg.com');
  assert.ok(indexHtml.includes('src="assets/vendor/maplibre-gl.js"'));
  assert.doesNotMatch(indexHtml, /\.(?:js|css)\?v=/, 'Source index.html should not hardcode cache-bust versions');
});

test('classic scripts load in valid dependency order with no duplicate top-level declarations', () => {
  const scripts = [...indexHtml.matchAll(/<script\b[^>]*src="([^"?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
  const pos = file => {
    const idx = scripts.indexOf(file);
    assert.ok(idx >= 0, `${file} must be loaded in index.html`);
    return idx;
  };
  const order = [
    ['trip-data.js', 'cloud-sync.js'],
    ['weather.js', 'weather-ui.js'],
    ['place-search.js', 'place-search-ui.js'],
    ['assets/vendor/maplibre-gl.js', 'map-core.js'],
    ['legacy-flights.js', 'app-state.js'],
    ['airports.js', 'navigation.js'],
    ['app-state.js', 'map-core.js'],
    ['app-state.js', 'nearby-ui.js'],
    ['app-state.js', 'flight-ui.js'],
    ['app-state.js', 'itinerary-ui.js'],
    ['map-core.js', 'nearby-ui.js'],
    ['flight-ui.js', 'itinerary-ui.js'],
    ['itinerary-ui.js', 'map-controls.js'],
    ['map-controls.js', 'app.js']
  ];
  for (const [before, after] of order) {
    assert.ok(pos(before) < pos(after), `${before} must load before ${after}`);
  }
  assert.equal(scripts.at(-1), 'app.js', 'app.js must load last');

  // Verify no duplicate top-level lexical/function declarations across split global classic scripts.
  const globalScripts = ['legacy-flights.js', 'airports.js', 'app-state.js', 'navigation.js', 'map-core.js', 'nearby-ui.js', 'flight-ui.js', 'itinerary-ui.js', 'map-controls.js', 'app.js'];
  const combined = globalScripts.map(file => {
    const code = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotThrow(() => new vm.Script(code, { filename: file }));
    return code;
  }).join('\n;\n');
  assert.doesNotThrow(() => new vm.Script(combined, { filename: 'combined-global-scripts.js' }));
});

test('build-pages stamps every local JS/CSS reference in _site/index.html with an 8-char sha256 query hash', () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/build-pages.cjs')], { cwd: root });
  const builtHtml = fs.readFileSync(path.join(root, '_site/index.html'), 'utf8');
  const refs = [...builtHtml.matchAll(/\b(?:src|href)="([^"]+)"/g)].map(m => m[1]);
  const localAssets = refs.filter(r => !/^(?:https?:|data:|#)/i.test(r) && /\.(?:js|css)(?:\?|$)/i.test(r));
  assert.ok(localAssets.length >= 20, 'Expected all split local JS/CSS assets in built HTML');
  for (const ref of localAssets) {
    const match = ref.match(/^([^?]+)\?v=([0-9a-f]{8})$/);
    assert.ok(match, `Expected ?v=<8-hex> on ${ref}`);
    assert.ok(publicFiles.includes(match[1]), `${match[1]} must be in public-files.cjs`);
    assert.ok(fs.existsSync(path.join(root, '_site', match[1])), `_site/${match[1]} must exist`);
  }
});
