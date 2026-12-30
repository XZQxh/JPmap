// Keep MapLibre GL JS local so using the map does not depend on an external CDN.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'node_modules/maplibre-gl');
const output = path.join(root, 'assets/vendor');
fs.mkdirSync(output, { recursive: true });
fs.copyFileSync(path.join(source, 'dist/maplibre-gl.js'), path.join(output, 'maplibre-gl.js'));
fs.copyFileSync(path.join(source, 'dist/maplibre-gl.css'), path.join(output, 'maplibre-gl.css'));
fs.copyFileSync(path.join(source, 'LICENSE.txt'), path.join(output, 'maplibre-gl-LICENSE'));
const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
fs.writeFileSync(path.join(output, 'maplibre-version.json'), JSON.stringify({ package: pkg.name, version: pkg.version, license: pkg.license }, null, 2) + '\n');
console.log(`Vendored official ${pkg.name} ${pkg.version}`);
