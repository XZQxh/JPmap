// Package only browser assets for GitHub Pages, leaving local tools and previews out.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '_site');
const publicFiles = require('./public-files.cjs');
const hashes = new Map();

function fileHash(file) {
  if (!hashes.has(file)) {
    const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex').slice(0, 8);
    hashes.set(file, digest);
  }
  return hashes.get(file);
}

fs.rmSync(output, { recursive: true, force: true });
for (const file of publicFiles) {
  const target = path.join(output, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, file), target);
}

// Add content-hash query strings to local CSS/JS references in the built HTML for reliable cache invalidation.
const indexPath = path.join(output, 'index.html');
const html = fs.readFileSync(indexPath, 'utf8').replace(
  /\b(src|href)="([^"?#]+\.(?:js|css))(?:\?[^"]*)?"/g,
  (match, attr, asset) => {
    if (/^(?:https?:|data:|#)/i.test(asset) || !publicFiles.includes(asset)) return match;
    return `${attr}="${asset}?v=${fileHash(asset)}"`;
  }
);
fs.writeFileSync(indexPath, html);
fs.writeFileSync(path.join(output, '.nojekyll'), '');
console.log('GitHub Pages files ready in _site/');
