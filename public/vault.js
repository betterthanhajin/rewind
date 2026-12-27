// Only the service worker opens this database. The caller serializes all operations.
const text = new TextEncoder();
const decoder = new TextDecoder();
const database = 'rewind-vault';
export const isRecord = key => key.startsWith('rewind:conversation:') || key.startsWith('rewind:pin:');
export const createKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const params = (id, iv) => ({ name: 'AES-GCM', iv, additionalData: text.encode('rewind-v1:' + id) });

export async function seal(key, id, row) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(params(id, iv), key, text.encode(JSON.stringify(row)));
  return { iv, cipher };
}

export async function unseal(key, id, { iv, cipher }) {
  const bytes = await crypto.subtle.decrypt(params(id, iv), key, cipher);
  return JSON.parse(decoder.decode(bytes));
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Database busy'));
  });
}

async function open() {
  const request = indexedDB.open(database, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('meta');
    request.result.createObjectStore('records');
  };
  return result(request);
}

// Prepare ciphertext before starting a transaction. A failed commit leaves the cache untouched.
async function commit(db, key, puts, deletes) {
  const tx = db.transaction(['meta', 'records'], 'readwrite', { durability: 'strict' });
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('Write aborted'));
    try {
      if (key) tx.objectStore('meta').add(key, 'key');
      const records = tx.objectStore('records');
      for (const [id, encrypted] of puts) records.put(encrypted, id);
      for (const id of deletes) records.delete(id);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

async function load(db, initialize) {
  const tx = db.transaction(['meta', 'records']);
  const store = tx.objectStore('records');
  const [key, ids, values] = await Promise.all([
    result(tx.objectStore('meta').get('key')), result(store.getAllKeys()), result(store.getAll()),
  ]);
  if (!key) {
    if (ids.length || !initialize) throw new Error('Missing key');
    await commit(db, await createKey(), [], []);
    return load(db, false);
  }
  const entries = await Promise.all(values.map(async (value, index) => {
    const id = ids[index];
    const [name, data] = await unseal(key, id, value);
    if (!isRecord(name)) throw new Error('Unknown record');
    return [name, { id, data }];
  }));
  const rows = new Map(entries);
  if (rows.size !== entries.length) throw new Error('Duplicate record');
  // A fresh worker or a newly unlocked vault must reject old restore plans.
  return { key, rows, revision: crypto.randomUUID() };
}

let cache;
export function lock() {
  cache = undefined;
}

export async function unlock(initialize = false) {
  if (cache) return;
  const db = await open();
  try {
    cache = await load(db, initialize);
  } finally {
    db.close();
  }
}

export function revision() {
  return cache.revision;
}

export function allRecords() {
  return Object.fromEntries(Array.from(cache.rows, ([name, row]) => [name, row.data]));
}

export function record(name) {
  return cache.rows.get(name)?.data;
}

export async function write(values, remove = []) {
  const { key, rows } = cache;
  const names = Object.keys(values);
  if (![...names, ...remove].every(isRecord)) throw new Error('Invalid write');
  const next = new Map(rows);
  const puts = await Promise.all(names.map(async name => {
    const id = rows.get(name)?.id ?? crypto.randomUUID();
    next.set(name, { id, data: values[name] });
    return [id, await seal(key, id, [name, values[name]])];
  }));
  const deletes = [];
  for (const name of remove) {
    if (next.has(name) && !Object.hasOwn(values, name)) {
      deletes.push(next.get(name).id);
      next.delete(name);
    }
  }
  const db = await open();
  try {
    const updated = { key, rows: next, revision: crypto.randomUUID() };
    await commit(db, null, puts, deletes);
    cache = updated;
  } finally {
    db.close();
  }
}

export async function migrate(legacy) {
  await unlock(true);
  const names = Object.keys(legacy).filter(isRecord);
  if (!names.length) return;
  // Retrying after an interrupted migration must never overwrite a different encrypted copy.
  const same = name => JSON.stringify(record(name)) === JSON.stringify(legacy[name]);
  if (names.some(name => cache.rows.has(name) && !same(name))) throw new Error('Migration conflict');
  await write(Object.fromEntries(names.map(name => [name, legacy[name]])));
  lock();
  await unlock();
  if (!names.every(same)) throw new Error('Verification failed');
}

export async function erase() {
  lock();
  await result(indexedDB.deleteDatabase(database));
}

const normalizeText = text => (text || '').replace(/\s+/g, ' ').trim();
// Virtualized threads can load the last turn first. Insert new turns next
// to the saved turns seen with them, leaving unseen history in its own order.
function alignTurns(items, byId, saved, order) {
  if (!order?.length) return items;
  const observed = new Set(order.filter(id => byId.get(id)?.position === null));
  const anchors = new Set(saved.filter(item => observed.has(item.id)).map(item => item.id));
  if (!anchors.size) return items;
  const groups = [];
  let pending = [];
  for (const id of observed) {
    pending.push(byId.get(id));
    if (anchors.has(id)) {
      groups.push(pending);
      pending = [];
    }
  }
  groups[groups.length - 1] = groups.at(-1).concat(pending);
  let slot = 0;
  return items.flatMap(item => {
    if (!observed.has(item.id)) return [item];
    return anchors.has(item.id) ? groups[slot++] : [];
  });
}

const merge = (saved, current, order) => {
  const map = new Map();
  for (const item of saved) {
    if (item && typeof item.id === 'string' && typeof item.text === 'string' && item.text.trim()) {
      map.set(item.id, { ...item, position: Number.isFinite(item.position) ? item.position : null });
    }
  }
  // Equal text and two unknown positions cannot identify the same turn.
  const visible = new Set(current.map(item => item.id));
  const fallbacks = new Map();
  for (const old of map.values()) {
    if (old.position === null || !old.id.startsWith('fallback-') || visible.has(old.id)) continue;
    fallbacks.set(old.position, fallbacks.has(old.position) ? null : old);
  }
  for (const item of current) {
    const old = fallbacks.get(item.position);
    if (old && !item.id.startsWith('fallback-') && normalizeText(old.text) === item.text) {
      map.delete(old.id);
    }
    map.set(item.id, item);
  }
  const items = [...map.values()].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));
  return alignTurns(items, map, saved, order)
    .map((item, index) => ({ ...item, index: index + 1 }));
};

export function mergeConversation(previous, { order, ...snapshot }) {
  const saved = Array.isArray(previous) ? previous : Array.isArray(previous?.items) ? previous.items : [];
  const items = merge(saved, snapshot.items, order);
  if (previous?.id === snapshot.id && previous.title === snapshot.title && previous.url === snapshot.url &&
      JSON.stringify(previous.items) === JSON.stringify(items)) return previous;
  return { ...snapshot, items, updatedAt: Date.now() };
}
