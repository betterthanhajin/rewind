import { conversationPath, conversationUrl, searchConversations, type Conversation, type OutlineItem } from './conversations.ts';

export const PIN_PREFIX = 'rewind:pin:';
export const ALIAS_LIMIT = 60;
export const pinKey = (id: string, itemId: string) => PIN_PREFIX + JSON.stringify([id, itemId]);

type PinDetails = { folder: string; tags: string[]; note: string };

const clean = (value: unknown) => typeof value === 'string' ? value.normalize().trim().replace(/\s+/g, ' ') : '';

function uniqueTags(values: unknown[]) {
  const names = new Map<string, string>();
  for (const value of values) {
    const tag = clean(value).replace(/^#+/, '').trim();
    const key = tag.toLowerCase();
    if (tag && !names.has(key)) names.set(key, tag);
  }
  return [...names.values()];
}

export function parseTags(input: string) {
  return uniqueTags(input.split(/[,，、]|\s+(?=#)/));
}

function pinDetails({ folder, tags, note }: Partial<PinDetails>): PinDetails {
  return {
    folder: clean(folder),
    tags: Array.isArray(tags) ? uniqueTags(tags) : [],
    note: typeof note === 'string' && note.trim() ? note : '',
  };
}

export function pinChoices(pins: Pin[]) {
  const byName = (a: string, b: string) => a.localeCompare(b, 'ko');
  return {
    folders: [...new Set(pins.map(pin => pin.folder).filter(Boolean))].sort(byName),
    tags: uniqueTags(pins.flatMap(pin => pin.tags)).sort(byName),
  };
}

export type Pin = PinDetails & Pick<Conversation, 'id' | 'title' | 'url'> & {
  key: string;
  alias: string;
  item: OutlineItem;
  pinnedAt: number;
};

export type ResolvedPin = Pin & { storageKeys: string[] };

export function createPin(conversation: Pick<Conversation, 'id' | 'url' | 'title'>, item: OutlineItem,
  alias: string, pinnedAt = Date.now(), details: Partial<PinDetails> = {}): Pin {
  const { id, title, url } = conversation;
  return { key: pinKey(id, item.id), id, title, url: conversationUrl(url, id),
    item, alias: alias.trim().slice(0, ALIAS_LIMIT), pinnedAt, ...pinDetails(details) };
}

export function readPins(data: Record<string, unknown>): Pin[] {
  const pins: Pin[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith(PIN_PREFIX) || !value || typeof value !== 'object') continue;
    const pin = value as Pin;
    const { id, item, url } = pin;
    if (!id || typeof id !== 'string' || typeof url !== 'string' || conversationPath(url) !== id ||
        typeof pin.title !== 'string' || typeof pin.alias !== 'string' || !Number.isFinite(pin.pinnedAt) ||
        !item || typeof item.id !== 'string' || !item.id || key !== pinKey(id, item.id) ||
        typeof item.text !== 'string' || !item.text.trim() || typeof item.title !== 'string' ||
        !(item.position === null || Number.isFinite(item.position)) || !Number.isInteger(item.index)) continue;
    pins.push({ ...pin, ...pinDetails(pin), key, url: conversationUrl(url, id) });
  }
  return pins.sort((a, b) => b.pinnedAt - a.pinnedAt);
}

// Keep the original storage key for edits if ChatGPT replaces a temporary turn ID.
export function pinIndex(conversations: Conversation[], pins: Pin[]) {
  const chats = new Map(conversations.map(c => [c.id, c]));
  const index = new Map<string, ResolvedPin>();
  for (const pin of pins) {
    const chat = chats.get(pin.id);
    let target = chat?.items.find(item => item.id === pin.item.id);
    if (chat && !target && pin.item.id.startsWith('fallback-') && pin.item.position !== null) {
      const matches = chat.items.filter(item => item.position === pin.item.position && item.text === pin.item.text);
      if (matches.length === 1) target = matches[0];
    }
    const resolved = chat && target ? { ...pin, item: target, url: chat.url, title: chat.title } : pin;
    const key = pinKey(pin.id, resolved.item.id);
    // An interrupted migration can leave both keys. One unpin must remove both.
    const previous = index.get(key);
    const winner = previous && key !== pin.key ? previous : resolved;
    index.set(key, { ...winner, storageKeys: [...(previous?.storageKeys ?? []), pin.key] });
  }
  return index;
}

export function searchLibrary(conversations: Conversation[], pins: Map<string, Pin>, query: string) {
  if (!query.trim()) return [];
  // A pin is still usable when the original index is gone or incomplete.
  const chats = new Map(conversations.map(c => [c.id, c]));
  for (const pin of pins.values()) {
    const chat = chats.get(pin.id);
    if (chat?.items.some(item => item.id === pin.item.id)) continue;
    const { id, title, url, pinnedAt: updatedAt } = pin;
    chats.set(id, chat ? { ...chat, items: [...chat.items, pin.item] }
      : { id, title, url, updatedAt, items: [pin.item] });
  }
  return searchConversations([...chats.values()], query, (chat, item) => {
    const pin = pins.get(pinKey(chat.id, item.id));
    if (pin) return [pin.alias, pin.note, pin.folder, ...pin.tags.map(tag => '#' + tag)].join('\n');
  });
}
