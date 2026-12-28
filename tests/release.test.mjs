import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));

test('release version and resources work without mandatory tabs or history access', () => {
  assert.equal(manifest.version, pkg.version);
  assert.deepEqual(manifest.permissions.toSorted(), ['sidePanel', 'storage']);
  assert.deepEqual(manifest.optional_permissions, ['history']);
  for (const size of [16, 32, 48, 128]) {
    const bytes = readFileSync(new URL('../public/' + manifest.icons[size], import.meta.url));
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
});
