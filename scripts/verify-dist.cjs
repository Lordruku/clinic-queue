// Validate the files actually shipped to browsers, including JavaScript syntax.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const web = path.join(root, 'dist', 'web');
const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)].map(match => match[1]);
assert.ok(assets.some(asset => asset.endsWith('.js')), 'The entry page must reference a JavaScript bundle');
assert.ok(assets.some(asset => asset.endsWith('.css')), 'The entry page must reference a stylesheet');
for (const asset of assets) {
  assert.ok(fs.statSync(path.join(web, asset)).isFile(), `Missing browser asset: ${asset}`);
}
const scripts = fs.readdirSync(path.join(web, 'assets')).filter(name => name.endsWith('.js'));
for (const name of scripts) {
  const file = path.join(web, 'assets', name);
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `Invalid JavaScript in ${name}: ${(result.stderr || '').slice(-1500)}`);
}
assert.ok(fs.statSync(path.join(root, 'dist', 'server', 'main.js')).isFile(), 'Missing server entry point');
console.log(`Distribution OK: ${assets.length} entry assets, ${scripts.length} JavaScript bundles checked`);
