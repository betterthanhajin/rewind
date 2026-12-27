import {
  conversationPath, conversationUrl, readConversations, STORAGE_PREFIX, type Conversation, type OutlineItem,
} from './conversations.ts';
import { ALIAS_LIMIT, createPin, pinIndex, pinKey, readPins, type Pin } from './pins.ts';

export type Backup = {
  format: 'rewind';
  version: 1;
  createdAt: number;
  conversations: Conversation[];
  pins: Omit<Pin, 'key'>[];
};

function copyItem({ id, index, position, title, text }: OutlineItem): OutlineItem {
  return { id, index, position, title, text };
}

// The portable format never contains Chrome storage keys or transient state.
export function createBackup(data: Record<string, unknown>, createdAt = Date.now()): Backup {
  const conversations = readConversations(data);
  const pins = [...pinIndex(conversations, readPins(data)).values()].map(pin => ({
    id: pin.id, title: pin.title, url: pin.url, item: copyItem(pin.item), pinnedAt: pin.pinnedAt,
    alias: pin.alias, folder: pin.folder, tags: pin.tags, note: pin.note,
  }));
  return validate({ format: 'rewind', version: 1, createdAt, conversations, pins });
}

function fields(value: unknown, names: string[]) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
}

const text = (value: unknown) => typeof value === 'string';
const timestamp = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
const target = ({ id, title, url }: Pick<Conversation, 'id' | 'title' | 'url'>) =>
  text(id) && text(title) && text(url) && conversationPath(url) === id && conversationUrl(url, id) === url;

function validItem(item: OutlineItem) {
  return fields(item, ['id', 'index', 'position', 'title', 'text']) &&
    text(item.id) && !!item.id.trim() && text(item.title) && text(item.text) && !!item.text.trim() &&
    Number.isSafeInteger(item.index) && item.index > 0 &&
    (item.position === null || (Number.isSafeInteger(item.position) && item.position >= 0));
}

function validate(raw: unknown) {
  const file = raw as Backup;
  const invalid = new Error('Invalid Rewind backup');
  if (!fields(raw, ['format', 'version', 'createdAt', 'conversations', 'pins']) ||
    file.format !== 'rewind' || file.version !== 1 || !timestamp(file.createdAt) ||
    !Array.isArray(file.conversations) || !Array.isArray(file.pins)) throw invalid;

  const chats = new Map<string, Map<string, string>>();
  for (const chat of file.conversations) {
    if (!fields(chat, ['id', 'title', 'url', 'updatedAt', 'items']) ||
      !target(chat) || !timestamp(chat.updatedAt) || !Array.isArray(chat.items) || !chat.items.length ||
      !chat.items.every(validItem) || chats.has(chat.id)) throw invalid;
    const turns = new Map(chat.items.map(item => [item.id, item.text]));
    if (turns.size !== chat.items.length) throw invalid;
    chats.set(chat.id, turns);
  }
  const pins = new Set<string>();
  for (const pin of file.pins) {
    if (!fields(pin, ['id', 'title', 'url', 'item', 'pinnedAt', 'alias', 'folder', 'tags', 'note']) ||
      !target(pin) || !validItem(pin.item) || !timestamp(pin.pinnedAt) ||
      !text(pin.alias) || pin.alias.length > ALIAS_LIMIT || !text(pin.folder) || !text(pin.note) ||
      !Array.isArray(pin.tags) || !pin.tags.every(text)) throw invalid;
    const key = pinKey(pin.id, pin.item.id);
    const original = chats.get(pin.id)?.get(pin.item.id);
    if (pins.has(key) || (original !== undefined && original !== pin.item.text)) throw invalid;
    pins.add(key);
  }
  return file;
}

export function parseBackup(contents: string): Backup {
  return validate(JSON.parse(contents));
}

// Across devices the same turn may have a temporary ID on one side. Only
// reconcile it when the position is known, unique and the text also agrees.
function findTurn(items: OutlineItem[]) {
  const byId = new Map(items.map(item => [item.id, item]));
  const byPosition = new Map<number, OutlineItem | null>();
  for (const item of items) {
    if (item.position !== null) byPosition.set(item.position, byPosition.has(item.position) ? null : item);
  }
  return (item: OutlineItem) => {
    const exact = byId.get(item.id);
    if (exact || item.position === null) return exact;
    const other = byPosition.get(item.position);
    if (other?.text === item.text && (item.id.startsWith('fallback-') || other.id.startsWith('fallback-'))) return other;
  };
}

function mergeRestoredTurns(previous: OutlineItem[], incoming: OutlineItem[]) {
  const find = findTurn(previous);
  const localIndexes = new Map(previous.map((item, index) => [item.id, index]));
  const insertions = new Map<number, OutlineItem[]>();
  const numbered: OutlineItem[] = [];
  let added = 0;
  let before = previous.length;

  // Insert unnumbered turns before the earliest local anchor that follows them
  // in the backup. Preserve both local order and the order of restored turns.
  for (let index = incoming.length - 1; index >= 0; index--) {
    const item = incoming[index];
    const local = find(item);
    if (local) {
      if (item.position === null && local.position === null) {
        before = Math.min(before, localIndexes.get(local.id)!);
      }
    } else {
      added++;
      if (item.position === null) {
        const group = insertions.get(before) ?? [];
        group.push(item);
        insertions.set(before, group);
      } else {
        numbered.push(item);
      }
    }
  }
  if (!added) return { items: previous, added };

  const items = previous.flatMap((item, index) => {
    const group = insertions.get(index);
    return group ? [...group.reverse(), item] : item;
  }).concat(insertions.get(previous.length)?.reverse() ?? [], numbered.reverse())
    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity))
    .map((item, index) => ({ ...item, index: index + 1 }));
  return { items, added };
}

export function planRestore(data: Record<string, unknown>, file: Backup) {
  const writes: Record<string, Conversation | Pin> = {};
  const added = { questions: 0, pins: 0 };
  const skipped = { questions: 0, pins: 0 };
  const chats = new Map(readConversations(data).map(chat => [chat.id, chat]));

  for (const incoming of file.conversations) {
    const key = STORAGE_PREFIX + incoming.id;
    const current = chats.get(incoming.id);
    if (!current && Object.hasOwn(data, key)) throw new Error('Unreadable local conversation');
    const { items, added: restored } = mergeRestoredTurns(current?.items ?? [], incoming.items);
    skipped.questions += incoming.items.length - restored;
    if (!restored) continue;
    const merged = { ...(current ?? incoming), items };
    writes[key] = merged;
    chats.set(incoming.id, merged);
    added.questions += restored;
  }

  const existing = pinIndex([...chats.values()], readPins(data));
  const lookups = new Map<string, ReturnType<typeof findTurn>>();
  for (const incoming of file.pins) {
    const chat = chats.get(incoming.id);
    if (!lookups.has(incoming.id)) lookups.set(incoming.id, findTurn(chat?.items ?? []));
    const item = lookups.get(incoming.id)!(incoming.item) ?? incoming.item;
    const key = pinKey(incoming.id, item.id);
    if (item.text !== incoming.item.text || existing.has(key) || Object.hasOwn(data, key) || Object.hasOwn(writes, key)) {
      skipped.pins++;
      continue;
    }
    writes[key] = createPin(chat ?? incoming, item, incoming.alias, incoming.pinnedAt, incoming);
    added.pins++;
  }
  return { writes, added, skipped };
}
