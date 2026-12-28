import { test } from 'node:test';
import assert from 'node:assert/strict';
let instance = 0;
async function setup(data, consent = true) {
  let listener;
  globalThis.chrome = {
    sidePanel: { setPanelBehavior: async () => {} },
    tabs: { onRemoved: { addListener() {} }, get: async () => ({url:'https://chatgpt.com/c/demo'}) },
    runtime: {
      id: 'rewind', getURL: file => 'chrome-extension://rewind/'+file,
      getManifest: () => ({host_permissions:['https://chatgpt.com/*']}),
      onMessage: { addListener(fn) { listener = fn; } },
    },
    storage: {
      local: {
        setAccessLevel: async ({accessLevel}) => assert.equal(accessLevel,'TRUSTED_CONTEXTS'),
        get: async key => {
          assert.equal(key, 'rewind:consent:v1');
          return { [key]: consent };
        },
      },
      session: {
        get: async key => ({ [key]: data[key] }),
        remove: async key => { delete data[key]; },
      },
    },
  };
  await import('../public/background.js?test='+(++instance));
  return (tabId, conversationId, type='rewind:take-pending-jump') => new Promise(resolve => listener(
    { type, conversationId }, { id:'rewind', tab:{id:tabId}, frameId:0, url:'https://chatgpt.com/c/demo' }, resolve));
}
test('pending first question is consumed once by the correct tab and conversation', async () => {
  const pending = { conversationId: '/c/demo', item: { id: 'first', position: 0 }, createdAt: Date.now() };
  const data = { 'rewind:pending-jump:1': pending };
  const take = await setup(data);
  assert.equal((await take(2, '/c/demo')).pending, null);
  assert.equal((await take(1, '/c/other')).pending, null);
  assert.equal((await take(1, '/c/demo')).pending.item.position, 0);
  assert.equal((await take(1, '/c/demo')).pending, null);
});
test('expired pending jumps never trigger unexpected navigation', async () => {
  const data = { 'rewind:pending-jump:1': { conversationId: '/c/demo', createdAt: Date.now() - 61000 } };
  assert.equal((await (await setup(data))(1, '/c/demo')).pending, null);
  assert.equal(Object.keys(data).length, 0);
});

test('a tab cannot opt in, export, erase or change the whole library', async () => {
  const call = await setup({});
  for (const command of ['accept', 'decline', 'write', 'restore', 'list', 'erase']) {
    const response = await call(1, '/c/demo', 'rewind:'+command);
    assert.ok(response.error);
  }
});

test('an unapproved tab cannot consume a pending jump or trigger a save', async () => {
  const data = { 'rewind:pending-jump:1': { conversationId: '/c/demo', createdAt: Date.now() } };
  const call = await setup(data, false);
  assert.ok((await call(1, '/c/demo')).error);
  assert.ok((await call(1, '/c/demo', 'rewind:snapshot')).error);
  assert.equal(Object.keys(data).length,1);
});
