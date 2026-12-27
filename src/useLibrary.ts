import { getRecords } from './lib/library';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { conversationPath, readConversations, type Conversation, type OutlineItem } from './lib/conversations';
import { PIN_PREFIX, readPins } from './lib/pins';

const getCurrentTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
const createPendingJump = (conversationId: string, item: OutlineItem) => ({ conversationId, item, createdAt: Date.now() });

export function useLibrary() {
  const [current, setCurrent] = useState<{ id: string; outline?: Conversation } | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  // Long replies can leave the tab with no mounted questions. Keep the
  // saved outline only for the tab and route that answered the last request.
  // A restore can update the saved conversation without changing the page.
  const currentConversation = conversations.find(chat => chat.id === current?.id) ?? current?.outline ?? null;
  const [pinRecords, setPinRecords] = useState<Record<string, unknown>>({});
  const pins = useMemo(() => readPins(pinRecords), [pinRecords]);
  const libraryRequest = useRef(0);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const requestId = useRef(0);

  const refreshConversations = useCallback(async () => {
    const request = ++libraryRequest.current;
    try {
      const data = await getRecords();
      if (request !== libraryRequest.current) return;
      setConversations(readConversations(data));
      // Keep original values for conflict checks, including pre-folder pins.
      setPinRecords(Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith(PIN_PREFIX))));
    } catch { setNotice('저장한 대화를 읽지 못했어요. Rewind를 다시 열어 주세요.'); }
  }, []);

  const refreshCurrentConversation = useCallback(async () => {
    const request = ++requestId.current;
    try {
      const tab = await getCurrentTab();
      const id = conversationPath(tab?.url ?? '');
      if (tab?.id == null || !id) {
        if (request === requestId.current) setCurrent(null);
        return;
      }
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'rewind:get-outline' });
      const active = await getCurrentTab();
      if (request !== requestId.current || active?.id !== tab.id || conversationPath(active.url ?? '') !== id) return;
      if (response?.error) setNotice('질문을 저장하지 못했어요. Chrome 저장 공간을 확인해 주세요.');
      if (response?.conversation?.id === id) setCurrent({ id, outline: response.conversation });
      else if (!response?.error && response?.conversationId === id) setCurrent({ id });
      else setCurrent(null);
    } catch {
      if (request === requestId.current) setCurrent(null);
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const refreshAll = () => {
      void refreshCurrentConversation();
      void refreshConversations();
    };
    const timer = window.setTimeout(refreshAll, 0);
    const onMessage = (message: { type?: string; success?: boolean; reason?: string }) => {
      if (message.type === 'rewind:records-changed') void refreshConversations();
      if (message.type === 'rewind:outline-updated') {
        void refreshCurrentConversation();
      }
      if (message.type === 'rewind:jump-result') {
        setNotice(message.success ? '' : '질문을 찾지 못했어요. 대화가 다 열리면 다시 눌러 주세요.');
      }
    };
    const onActivated = () => { setCurrent(null); refreshAll(); };
    const onUpdated = (_tabId: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
      if (tab.active && (change.url || change.status === 'complete')) {
        if (change.url) setCurrent(null);
        refreshAll();
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    const invalidateRequests = () => { requestId.current += 1; };
    return () => {
      invalidateRequests();
      window.clearTimeout(timer);
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [refreshCurrentConversation, refreshConversations]);

  const openConversation = async (conversation: { id: string; url: string }, item?: OutlineItem | null) => {
    setNotice('');
    const id = conversationPath(conversation.url);
    if (!id || id !== conversation.id) {
      setNotice('대화 주소를 확인할 수 없어요.');
      return;
    }
    let pendingKey: string | null = null;
    try {
      const tab = await getCurrentTab();
      if (tab?.id == null) throw new Error('No active tab');
      if (item?.id.startsWith('fallback-text-')) {
        setNotice('이 질문의 위치 정보가 없어 대화만 열 수 있어요.');
        if (conversationPath(tab.url ?? '') === id) return;
        item = null;
      }
      // Without the broad tabs permission, unrelated tabs have no visible URL.
      const target = tab.url?.match(/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//) ? tab
        : await chrome.tabs.create({ url: 'about:blank' });
      if (target.id == null) throw new Error('No destination tab');
      pendingKey = `rewind:pending-jump:${target.id}`;
      if (item && conversationPath(tab.url ?? '') === id) {
        const response = await chrome.tabs.sendMessage(tab.id, {
          type: 'rewind:scroll-to', conversationId: id, item,
        });
        if (!response?.success) setNotice('질문을 찾지 못했어요. 대화가 다 열리면 다시 눌러 주세요.');
        return;
      }
      if (item) {
        await chrome.storage.session.set({ [pendingKey]: createPendingJump(id, item) });
      } else {
        await chrome.storage.session.remove(pendingKey);
      }
      await chrome.tabs.update(target.id, { url: conversation.url });
    } catch {
      if (pendingKey) await chrome.storage.session.remove(pendingKey).catch(() => {});
      setNotice('이동하지 못했어요. ChatGPT 탭을 새로고침해 주세요.');
    }
  };

  return { conversations, currentConversation, pins, pinRecords, loading, notice, setNotice, openConversation, refreshConversations };
}
