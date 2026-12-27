import * as vault from './vault.js';

const CONSENT = 'rewind:consent:v1';
const HISTORY = 'rewind:history-enabled';
const PENDING = 'rewind:pending-jump:';
const hosts = chrome.runtime.getManifest().host_permissions;
const access = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

async function broadcast(enabled) {
  const tabs = await chrome.tabs.query({ url: hosts });
  for (const tab of tabs) {
    // A suspended tab must not block the consent queue. It rechecks access when restored.
    void chrome.tabs.sendMessage(tab.id, { type: 'rewind:state', enabled }).catch(() => {});
  }
}

async function setConsent(enabled, wasEnabled) {
  if (enabled) {
    const legacy = await chrome.storage.local.get(null);
    try {
      await vault.migrate(legacy);
    } catch (error) {
      vault.lock();
      throw error;
    }
    const old = Object.keys(legacy).filter(key => vault.isRecord(key) || key.startsWith(PENDING) || key === HISTORY);
    if (old.length) await chrome.storage.local.remove(old);
  }
  await chrome.storage.local.set({ [CONSENT]: enabled });
  if (!enabled) vault.lock();
  if (enabled || wasEnabled) await broadcast(enabled).catch(() => {});
  if (!enabled) {
    await chrome.storage.session.clear();
    await chrome.storage.local.remove(HISTORY);
    await chrome.permissions.remove({ permissions: ['history'] }).catch(() => {});
  }
  return { enabled };
}

function changed() {
  void chrome.runtime.sendMessage({ type: 'rewind:records-changed' }).catch(() => {});
}

async function panelRequest(message, enabled) {
  switch (message.type) {
    case 'rewind:decline':
      return setConsent(false, enabled);
    case 'rewind:accept':
      return enabled ? { enabled } : setConsent(true, enabled);
    case 'rewind:erase':
      if (enabled) throw new Error('Revoke first');
      await vault.erase();
      await chrome.storage.session.clear();
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ [CONSENT]: false });
      return {};
  }
  if (!enabled) throw new Error('Disabled');
  await vault.unlock();
  if (message.type === 'rewind:list') return { records: vault.allRecords(), revision: vault.revision() };
  if (message.type === 'rewind:restore') {
    // The queue holds this check and the entire IndexedDB commit in one operation.
    if (message.revision !== vault.revision()) return { committed: false };
    await vault.write(message.values);
    changed();
    return { committed: true };
  }
  if (message.type === 'rewind:write') {
    const expected = message.expected;
    const keys = [...Object.keys(message.values), ...(message.remove ?? [])];
    if (!keys.every(key => key.startsWith('rewind:pin:') && expected && Object.hasOwn(expected, key))) {
      throw new Error('Expected pin values required');
    }
    // Compare and commit inside the same queue slot. Unrelated snapshots are harmless.
    for (const [key, original] of Object.entries(expected)) {
      if (!key.startsWith('rewind:pin:')) throw new Error('Pin edits only');
      if (JSON.stringify(vault.record(key) ?? null) !== JSON.stringify(original)) return { committed: false };
    }
    await vault.write(message.values, message.remove);
    changed();
    return { committed: true };
  }
  throw new Error('Invalid command');
}

async function request(message, sender) {
  if (sender.id !== chrome.runtime.id) throw new Error('Unknown sender');
  await access;
  const enabled = (await chrome.storage.local.get(CONSENT))[CONSENT] === true;
  if (message.type === 'rewind:access') return { enabled };
  if (sender.url === chrome.runtime.getURL('index.html')) return panelRequest(message, enabled);
  if (!enabled || sender.tab?.id == null || sender.frameId !== 0) throw new Error('Disabled');
  // Use the current tab URL, since pushState can change routes within one content script.
  const url = new URL((await chrome.tabs.get(sender.tab.id)).url);
  const match = url.pathname.match(/^\/(?:g\/[^/]+\/)?c\/([^/]+)\/?$/);
  if (!match || !['https://chatgpt.com','https://chat.openai.com'].includes(url.origin)) return {};
  const id = '/c/' + match[1];
  if (message.type === 'rewind:take-pending-jump') {
    const key = PENDING + sender.tab.id;
    const pending = (await chrome.storage.session.get(key))[key];
    if (!pending) return { pending: null };
    if (!Number.isFinite(pending.createdAt) || Date.now() - pending.createdAt > 60000) {
      await chrome.storage.session.remove(key);
      return { pending: null };
    }
    if (pending.conversationId !== id || message.conversationId !== id) return { pending: null };
    await chrome.storage.session.remove(key);
    return { pending };
  }
  if (message.type !== 'rewind:snapshot') throw new Error('Panel only');
  const { snapshot } = message;
  if (snapshot.id !== id || snapshot.url !== url.origin + url.pathname) return {};
  await vault.unlock();
  const prefix = 'rewind:conversation:';
  const previous = vault.record(prefix + id) ?? vault.record(prefix + url.pathname);
  const conversation = vault.mergeConversation(previous, snapshot);
  if (conversation !== previous) {
    await vault.write({ [prefix + id]: conversation });
    changed();
  }
  return { conversation };
}

// Serialize migration, updates from different tabs, and revocation. Never expose the library to tabs.
let queue = Promise.resolve();
const commands = new Set(['rewind:access', 'rewind:accept', 'rewind:decline', 'rewind:erase',
  'rewind:list', 'rewind:write', 'rewind:restore', 'rewind:snapshot', 'rewind:take-pending-jump']);
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!commands.has(message?.type)) return;
  const task = queue.then(() => request(message, sender));
  queue = task.then(() => {}, () => {});
  task.then(sendResponse, () => sendResponse({ error: 'Rewind request failed' }));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  void chrome.storage.session.remove(PENDING + tabId);
});
