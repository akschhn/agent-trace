// The page loads these files as plain scripts, so the tests load them the same way.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'src', `${name}.js`), 'utf8');
const scripts = ['prices', 'session', 'findings', 'analyse', 'format', 'sample'].map(read).join('\n');

module.exports = vm.runInThisContext(`${scripts}\n({ Prices, Findings, Analysis, Format, sampleSession })`);
