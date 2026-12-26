import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
const manifest = JSON.parse(await fs.readFile('dist/manifest.json', 'utf8'));
assert.equal(manifest.version, pkg.version, 'Package and manifest versions must match');

const zip = new JSZip();
const files = [
  'manifest.json', manifest.side_panel.default_path, manifest.background.service_worker, 'vault.js',
  ...manifest.content_scripts.flatMap(script => script.js), ...Object.values(manifest.icons),
  ...(await fs.readdir('dist/assets')).filter(name => /\.(js|css)$/.test(name)).map(name => 'assets/' + name),
];
for (const file of new Set(files)) {
  zip.file(file, await fs.readFile('dist/' + file), { date: new Date('2000-01-01T00:00:00Z'), createFolders: false });
}
await fs.mkdir('release', {recursive: true});
const target = `release/rewind-${manifest.version}.zip`;
await fs.writeFile(target, await zip.generateAsync({type:'nodebuffer', compression:'DEFLATE'}));
console.log(target);
