import { CONSENT } from './lib/library';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getChatGPTHistory, type HistoryConversation } from './lib/chatHistory';
import { conversationPath } from './lib/conversations';

const HISTORY_KEY = 'rewind:history-enabled';
const permission: chrome.permissions.Permissions = { permissions: ['history'] };

export function useHistory() {
  const [connected, setConnected] = useState(false);
  const [visits, setVisits] = useState<HistoryConversation[]>([]);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++request.current;
    try {
      // An upgrade can retain a formerly required permission. Require an explicit opt-in too.
      const flags = await chrome.storage.local.get([CONSENT, HISTORY_KEY]);
      const enabled = flags[CONSENT] === true && flags[HISTORY_KEY] === true;
      const allowed = enabled && await chrome.permissions.contains(permission);
      if (current !== request.current) return;
      setConnected(allowed);
      const results = allowed ? await getChatGPTHistory() : [];
      if (current !== request.current) return;
      setVisits(results);
      setNow(Date.now());
      setError('');
    } catch {
      if (current !== request.current) return;
      setVisits([]);
      setError('방문 기록을 읽지 못했어요. Chrome에서 권한을 확인해 주세요.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(refresh, 0);
    const invalidate = () => { request.current += 1; };
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && HISTORY_KEY in changes) void refresh();
    };
    chrome.storage.onChanged.addListener(onStorage);
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    return () => {
      invalidate();
      window.clearTimeout(timer);
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.permissions.onAdded.removeListener(refresh);
      chrome.permissions.onRemoved.removeListener(refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (!connected) return;
    const history = chrome.history;
    const onVisit = (item: chrome.history.HistoryItem) => {
      if (item.url && conversationPath(item.url)) void refresh();
    };
    const clock = window.setInterval(() => setNow(Date.now()), 60000);
    history.onVisited.addListener(onVisit);
    history.onVisitRemoved.addListener(refresh);
    return () => {
      window.clearInterval(clock);
      history.onVisited.removeListener(onVisit);
      history.onVisitRemoved.removeListener(refresh);
    };
  }, [connected, refresh]);

  async function toggle() {
    try {
      const changed = connected ? await chrome.permissions.remove(permission)
        : await chrome.permissions.request(permission);
      if (changed) {
        if (connected) await chrome.storage.local.remove(HISTORY_KEY);
        else await chrome.storage.local.set({ [HISTORY_KEY]: true });
        await refresh();
      } else setError(connected ? '연결을 해제하지 못했어요.' : '권한을 허용하지 않아 방문 기록을 연결하지 않았어요.');
    } catch {
      setError('방문 기록 권한을 바꾸지 못했어요. Chrome에서 권한을 확인해 주세요.');
    }
  }

  return { connected, visits, now, toggle, error };
}
