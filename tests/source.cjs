const fs = require('node:fs');
const path = require('node:path');
module.exports = (...files) => files.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')).join('\n');
