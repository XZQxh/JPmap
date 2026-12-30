// Serve the allowlisted prototype files on the local network; no dependencies required.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const publicFiles = require('./scripts/public-files.cjs');
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml'
};
const routes = new Map(publicFiles.map(file => ['/' + file, file]));
routes.set('/', 'index.html');
routes.set('/favicon.ico', 'assets/favicon.ico');
const server = http.createServer((req, res) => {
  const file = routes.get(new URL(req.url, 'http://localhost').pathname);
  if (!file) { res.writeHead(404); res.end('Not found'); return; }
  const filename = path.join(__dirname, file);
  fs.readFile(filename, (error, data) => {
    if (error) {
      console.error('Could not read', filename, error);
      res.writeHead(500); res.end('Could not read requested file'); return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/plain; charset=utf-8', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});
const port = Number(process.env.JPMAP_PORT) || 8765;
const host = process.env.JPMAP_HOST || '0.0.0.0';
server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} is occupied. Restart the existing map server to use the updated settings.` : error.message); process.exitCode = 1; });
server.listen(port, host, () => {
  console.log(`Japan travel map: http://127.0.0.1:${port}`);
  if (host === '0.0.0.0') {
    const addresses = new Set(Object.values(os.networkInterfaces()).flat().filter(address => address && address.family === 'IPv4' && !address.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address.address)).map(address => address.address));
    for (const address of addresses) console.log(`LAN / phone: http://${address}:${port}`);
  }
  console.log(`Listening on ${host}:${port}\nKeep this window open. Press Ctrl+C to stop.`);
});
module.exports = server;
