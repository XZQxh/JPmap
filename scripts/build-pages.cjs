// Package only browser assets for GitHub Pages, leaving local tools and previews out.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '_site');
const publicFiles = require('./public-files.cjs');
fs.rmSync(output, { recursive: true, force: true });
for (const file of publicFiles) {
  const target = path.join(output, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, file), target);
}
fs.writeFileSync(path.join(output, '.nojekyll'), '');
console.log('GitHub Pages files ready in _site/');

