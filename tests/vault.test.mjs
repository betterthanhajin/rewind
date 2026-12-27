import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKey, seal, unseal, mergeConversation } from '../public/vault.js';

const row = ['rewind:pin:/c/private', { note: '질문을 저장합니다', url: 'https://chatgpt.com/c/private' }];

test('each record encrypts its name and value with a fresh IV and non-exportable key', async () => {
  const key = await createKey();
  assert.equal(key.extractable, false);
  assert.equal(key.algorithm.name, 'AES-GCM');
  assert.equal(key.algorithm.length, 256);
  const a = await seal(key, 'slot', row);
  const b = await seal(key, 'slot', row);
  assert.equal(a.iv.length, 12);
  assert.notDeepEqual(a.iv, b.iv);
  assert.notDeepEqual(Buffer.from(a.cipher), Buffer.from(b.cipher));
  for (const word of ['rewind:', 'private', '질문을']) assert.ok(!Buffer.from(a.cipher).includes(word));
  assert.deepEqual(await unseal(structuredClone(key), 'slot', a), row);
});

test('missing key, wrong profile, swapped records and corrupt data cannot be read', async () => {
  const key = await createKey();
  const rowData = await seal(key, 'slot', row);
  await assert.rejects(unseal(undefined, 'slot', rowData));
  await assert.rejects(unseal(await createKey(), 'slot', rowData));
  await assert.rejects(unseal(key, 'different', rowData));
  new Uint8Array(rowData.cipher)[0] ^= 1;
  await assert.rejects(unseal(key, 'slot', rowData));
});

const turn = id => ({ id, text: 'same text', position: null });
const sample = { id: '/c/test', title: 'Example', url: 'https://chatgpt.com/c/test' };

test('relative order corrects old unnumbered items without persisting layout metadata', () => {
  const old = mergeConversation(null, { ...sample, items: ['C', 'B', 'A'].map(turn) });
  const snapshot = { ...sample, items: [turn('A')], order: ['A', 'B', 'C'] };
  const updated = mergeConversation(old, snapshot);
  assert.deepEqual(updated.items.map(item => item.id), ['A', 'B', 'C']);
  assert.deepEqual(updated.items.map(item => item.index), [1, 2, 3]);
  assert.equal(Object.hasOwn(updated, 'order'), false);
  assert.equal(mergeConversation(updated, snapshot), updated);
});

test('inserting unnumbered items around an anchor preserves other saved questions and numbered turns', () => {
  const old = mergeConversation(null, { ...sample, items: [{ ...turn('first'), position: 0 }, ...['A', 'C', 'E'].map(turn)] });
  const snapshot = { ...sample, items: [turn('B'), turn('C'), turn('D')], order: ['B', 'C', 'C', 'D', 'missing'] };
  const updated = mergeConversation(old, snapshot);
  assert.deepEqual(updated.items.map(item => item.id), ['first', 'A', 'B', 'C', 'D', 'E']);
  assert.equal(updated.items[0].position, 0);
});

test('separate text-only occurrences survive repeated snapshots, even without numeric positions', () => {
  const items = ['fallback-text-hash-0', 'fallback-text-hash-1'].map(turn);
  const snapshot = { ...sample, items };
  const first = mergeConversation(null, snapshot);
  assert.deepEqual(first.items.map(t => t.id), ['fallback-text-hash-0', 'fallback-text-hash-1']);
  assert.equal(mergeConversation(first, snapshot), first);
  const next = mergeConversation(first, { ...sample, items: [turn('different-turn')] });
  assert.equal(next.items.length, 3);
});

test('only a stable ID with a matching numbered turn replaces a missing fallback', () => {
  const old = { ...turn('fallback-0-hash-0'), position: 0 };
  const stable = { ...turn('new-id'), position: 0 };
  const saved = mergeConversation(null, { ...sample, items: [old] });
  assert.deepEqual(mergeConversation(saved, { ...sample, items: [stable] }).items.map(t => t.id), ['new-id']);
  assert.equal(mergeConversation(saved, { ...sample, items: [old, stable] }).items.length, 2);
});
