(() => {
  let enabled = false;
  const sleep = ms => new Promise(resolve => window.setTimeout(resolve, ms));
  const normalizeText = text => (text || '').replace(/\s+/g, ' ').trim();
  const conversationId = () => {
    const match = location.pathname.match(/^\/(?:g\/[^/]+\/)?c\/([^/]+)\/?$/);
    return match ? `/c/${match[1]}` : null;
  };
  const title = () => document.title.replace(/\s*[-|]\s*ChatGPT.*$/i, '').trim() || '제목 없는 대화';
  const hash = text => {
    let value = 0;
    for (let i = 0; i < text.length; i++) value = ((value << 5) - value + text.charCodeAt(i)) | 0;
    return (value >>> 0).toString(36);
  };

  let path = '';
  let routeVersion = 0;
  let routeReadyAt = 0;
  let saveQueue = Promise.resolve();
  let currentJump;
  let pendingCheck = null;
  let owners = new WeakMap();
  const offsets = new Map();

  const syncRoute = () => {
    if (enabled && path !== location.pathname) {
      path = location.pathname;
      offsets.clear();
      routeVersion++;
      currentJump?.abort();
      routeReadyAt = Date.now() + 700;
      window.setTimeout(() => {
        void refresh().then(handlePendingJump).catch(console.error);
      }, 750);
      return true;
    }
    return false;
  };

  const threadSelector = '[data-app-action="timeline-scroll"], .thread-scroll-container';
  // Hidden cached threads can still have textContent. Offscreen turns in the
  // active scroller, on the other hand, are legitimate search targets.
  const rendered = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible'
    && !el.closest('[hidden], [inert], [aria-hidden="true"]');
  const liveThread = el => el.clientHeight > 0 && el.clientWidth > 0 && rendered(el);
  const bubbles = () => {
    // A cached thread may become active without mounting any new nodes.
    // Limit attribute observation to the scrollers, not the entire document.
    for (const thread of document.querySelectorAll(threadSelector)) {
      observer.observe(thread, { attributeFilter: ['class', 'style', 'hidden', 'inert', 'aria-hidden'] });
    }
    const visible = selector => [...document.querySelectorAll(selector)].filter(el => {
      const thread = el.closest(threadSelector);
      return (!thread || liveThread(thread)) && rendered(el);
    });
    const primary = visible('[data-user-message-bubble="true"]');
    const nodes = primary.length ? primary : visible('[data-message-author-role="user"]');
    // During an animated route change, wait for one unambiguous conversation.
    const threads = new Set(nodes.map(el => el.closest(threadSelector)));
    return threads.size > 1 ? [] : nodes;
  };

  const scrollContainer = bubble => {
    if (!bubble) {
      const live = [...document.querySelectorAll(threadSelector)].filter(liveThread);
      return live.length === 1 && live[0].scrollHeight > live[0].clientHeight ? live[0] : null;
    }
    const thread = bubble.closest(threadSelector);
    if (thread && thread.scrollHeight > thread.clientHeight) return thread;
    for (let el = bubble.parentElement; el && el !== document.body; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    }
    return thread || document.scrollingElement;
  };

  // Layout is a local navigation hint, never a turn ID or a portable position.
  // Only the relative order of known IDs travels with the current snapshot.
  const observedOrder = entries => {
    if (!entries.some(({item}) => item.position === null)) return;
    const container = scrollContainer(entries[0].element);
    if (!container) return;
    const origin = container === document.scrollingElement ? 0 : container.getBoundingClientRect().top;
    const base = container.scrollTop - origin;
    for (const {item, element} of entries) {
      if (item.position !== null || item.id.startsWith('fallback-text-')) continue;
      offsets.set(item.id, base + element.getBoundingClientRect().top);
    }
    if (offsets.size > 1) return [...offsets.keys()].sort((a, b) => offsets.get(a) - offsets.get(b));
  };
  const positionOf = bubble => {
    const elements = [bubble, bubble.closest('[data-content-search-turn-key]'),
      bubble.closest('[data-chatgpt-search-unit-key]'), bubble.closest('[data-turn-key]'),
      bubble.closest('[data-testid^="conversation-turn-"]')].filter(Boolean);
    for (const el of elements) {
      for (const name of ['data-content-search-turn-key', 'data-chatgpt-search-unit-key', 'data-turn-key', 'data-testid']) {
        const match = el.getAttribute(name)?.match(/(?:fallback-turn-|conversation-turn-)(\d+)/);
        if (match) return Number(match[1]); // Zero is a valid first turn.
      }
    }
    return null; // A visible DOM index is not a position in a virtualized conversation.
  };
  const collect = () => {
    if (!enabled) return [];
    syncRoute();
    const id = conversationId();
    if (!id || Date.now() < routeReadyAt) return [];
    const occurrences = new Map();
    const entries = [];
    for (const bubble of bubbles()) {
      const text = normalizeText(bubble.innerText || bubble.textContent);
      if (!text) continue;
      const owner = owners.get(bubble);
      // A SPA URL can change while the old conversation DOM is still mounted.
      if (owner && owner.id !== id && owner.text === text) continue;
      owners.set(bubble, { id, text });
      const turn = bubble.closest('[data-turn-key]') || bubble.closest('[data-content-search-turn-key]') ||
        bubble.closest('[data-chatgpt-search-unit-key]') || bubble.closest('[data-testid^="conversation-turn-"]') || bubble;
      const position = positionOf(bubble);
      const nativeId = bubble.closest('[data-message-id]')?.getAttribute('data-message-id');
      const turnId = turn.getAttribute('data-turn-key');
      const searchId = bubble.closest('[data-chatgpt-search-message-ids]')?.getAttribute('data-chatgpt-search-message-ids');
      const occurrence = occurrences.get(text) || 0;
      occurrences.set(text, occurrence + 1);
      const messageId = turnId || nativeId || searchId || `fallback-${position ?? 'text'}-${hash(text)}-${occurrence}`;
      const item = { id: messageId, position, title: text.length > 70 ? `${text.slice(0, 70)}...` : text, text };
      entries.push({ item, element: bubble });
    }
    return entries;
  };

  const saveCurrentItems = () => {
    const task = async () => {
      if (!enabled) return null;
      const entries = collect();
      const id = conversationId();
      const version = routeVersion;
      if (!id || Date.now() < routeReadyAt || !entries.length) return null;
      // Capture all metadata before async reads; never combine two routes.
      const snapshot = { id, title: title(), url: `${location.origin}${location.pathname}`, items: entries.map(e => e.item) };
      snapshot.order = observedOrder(entries);
      const response = await chrome.runtime.sendMessage({ type: 'rewind:snapshot', snapshot });
      syncRoute();
      if (!enabled || version !== routeVersion || conversationId() !== id) return null;
      if (response?.error) throw new Error('Could not save conversation');
      return response?.conversation ?? null;
    };
    const next = saveQueue.then(task, task);
    saveQueue = next.catch(() => {});
    return next;
  };

  const findTarget = (entries, target) => {
    const exact = entries.find(e => e.item.id === target.id && (!target.text || e.item.text === normalizeText(target.text)));
    if (exact) return exact;
    // Stable IDs can change across ChatGPT DOM versions. Only use unambiguous text fallback.
    if (!target.text) return null;
    const matches = entries.filter(e => e.item.text === normalizeText(target.text));
    // A single visible duplicate may be far from the stored turn in a virtualized thread.
    if (Number.isFinite(target.position)) {
      const samePosition = matches.filter(e => e.item.position === target.position);
      return samePosition.length === 1 ? samePosition[0] : null;
    }
    return null; // Without a position, the exact ID is the only reliable match.
  };
  const inView = element => {
    if (!element.isConnected) return false;
    const rect = element.getBoundingClientRect();
    const frame = scrollContainer(element)?.getBoundingClientRect();
    const top = Math.max(0, frame?.top ?? 0);
    const bottom = Math.min(innerHeight, frame?.bottom ?? innerHeight);
    // A question taller than the viewport cannot fit in full.
    const visible = Math.min(rect.bottom, bottom) - Math.max(rect.top, top);
    return visible > 0 && visible >= Math.min(rect.height, bottom - top) - 1;
  };

  const reveal = ({ element, item }, active, controller) => {
    const highlight = '2px solid rgba(80, 80, 80, 0.55)';
    const center = el => el.scrollIntoView({ behavior: 'instant', block: 'center' });
    let old = element.style.outline;
    center(element);
    element.style.outline = highlight;

    // Lazy rendering can shift the scroll anchor after the initial jump. Only
    // correct during the highlight, without delaying the response to the panel.
    const duration = 1400;
    const end = performance.now() + duration;
    const timer = window.setTimeout(() => controller.abort(), duration);
    const check = window.setInterval(() => {
      if (!active() || document.hidden || performance.now() >= end) return controller.abort();
      if (inView(element)) return;
      // The initial lookup may use a legacy position. Never follow a different
      // turn with the same position and text after identifying the actual turn.
      const match = collect().find(e => e.item.id === item.id && e.item.text === item.text)?.element;
      if (!match) return; // A virtualized turn may briefly be unmounted.
      if (match !== element) {
        element.style.outline = old;
        element = match;
        old = element.style.outline;
        element.style.outline = highlight;
      }
      if (!inView(element)) center(element);
    }, 120);
    controller.signal.addEventListener('abort', () => {
      window.clearTimeout(timer);
      window.clearInterval(check);
      element.style.outline = old;
    }, { once: true });
  };

  const findAndScroll = async (requested, expectedId = conversationId()) => {
    syncRoute();
    const version = routeVersion;
    currentJump?.abort();
    const controller = new AbortController();
    currentJump = controller;
    const { signal } = controller;
    const cancel = () => controller.abort();
    let highlighted = false;
    const onKey = event => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Escape', ' '].includes(event.key)) cancel();
    };
    const options = { signal, passive: true, capture: true };
    window.addEventListener('wheel', cancel, options);
    window.addEventListener('touchstart', cancel, options);
    window.addEventListener('pointerdown', cancel, options);
    window.addEventListener('keydown', onKey, options);
    const active = () => {
      syncRoute();
      return enabled && !signal.aborted && version === routeVersion && conversationId() === expectedId;
    };
    try {
      let target = typeof requested === 'string' ? { id: requested } : requested;
      if (!expectedId || !target || typeof target.id !== 'string') return false;
      // A text hash and viewport-relative occurrence are not stable across scroll windows.
      if (target.id.startsWith('fallback-text-')) return false;
      const conversation = await saveCurrentItems();
      if (!target.text) target = conversation?.items.find(item => item.id === target.id) || target;
      const deadline = Date.now() + 15000;
      let entries = collect();
      // Wait for the destination conversation to render before attempting a jump.
      while (active() && !entries.length && (Date.now() < routeReadyAt || !scrollContainer()) && Date.now() < deadline) {
        await sleep(150);
        entries = collect();
      }
      if (!active()) return false;
      let found = findTarget(entries, target);
      const show = entry => {
        reveal(entry, active, controller);
        highlighted = true;
        return true;
      };
      if (found) return show(found);
      const container = scrollContainer(entries[0]?.element);
      if (!container) return false;
      const positions = entries.map(e => e.item.position).filter(p => p !== null);
      const numbered = Number.isFinite(target.position) && positions.length > 0;
      const start = container.scrollTop;
      const atTop = start <= 0;
      const atBottom = start + container.clientHeight >= container.scrollHeight - 1;
      const saved = conversation?.items ?? [];
      const targetIndex = saved.findIndex(item => item.id === target.id);
      const currentIndex = saved.findIndex(item => item.id === entries[0]?.item.id);
      const hint = numbered ? undefined : offsets.get(target.id);
      // After a reload the pixel offsets are gone. Probe a known edge first.
      // Partial outlines may have gaps, so still require an actual ID match.
      let probe;
      if (hint !== undefined) probe = hint - container.clientHeight * 0.25;
      else if (target.position === 0 || (!numbered && (targetIndex === 0 ||
        (targetIndex < 0 && target.index === 1)))) probe = 0;
      else if (!numbered && targetIndex > 0 && targetIndex === saved.length - 1) probe = container.scrollHeight;
      let direction;
      if (numbered) direction = target.position > Math.max(...positions) ? 1 : -1;
      else if (atTop || atBottom) direction = atTop ? 1 : -1;
      else if (hint !== undefined) direction = hint > start ? 1 : -1;
      else if (currentIndex >= 0 && targetIndex >= 0) direction = targetIndex > currentIndex ? 1 : -1;
      else direction = start < container.clientHeight ? 1 : -1;

      // Keep overlapping viewports so short questions aren't skipped. Budget
      // the wait per render over the scroll range, with time left for lazy loads.
      const stride = Math.max(1, container.clientHeight * 0.7);
      const steps = Math.max(1, Math.ceil(container.scrollHeight / stride));
      const renderWait = Math.min(180, Math.max(45, Math.floor(10000 / steps)));
      let canReverse = !numbered && !atTop && !atBottom;
      let unchanged = 0;
      let signature = '';
      const scrollBehavior = container.style.scrollBehavior;
      container.style.scrollBehavior = 'auto';
      try {
        for (let step = 0; active() && Date.now() < deadline; step++) {
          if (!container.isConnected || (container !== document.scrollingElement && !liveThread(container))) break;
          const before = container.scrollTop;
          if (step === 0 && probe !== undefined) {
            container.scrollTo({ top: probe, behavior: 'instant' });
          } else if (step === 1 && probe !== undefined) {
            // An estimate that missed must not skip the intervening turns.
            container.scrollTo({ top: start, behavior: 'instant' });
          } else if (canReverse && unchanged >= 4) {
            direction *= -1;
            canReverse = false;
            unchanged = 0;
            container.scrollTo({ top: start, behavior: 'instant' });
          } else {
            container.scrollBy({ top: direction * stride, behavior: 'instant' });
          }
          const wait = (step === 0 && probe !== undefined) || unchanged ? 180 : renderWait;
          await sleep(Math.min(wait, deadline - Date.now()));
          if (!active()) return false;
          entries = collect();
          found = findTarget(entries, target);
          if (found) {
            void saveCurrentItems().catch(console.error);
            return show(found);
          }
          const nextSignature = entries.map(e => e.item.id).join('|');
          unchanged = Math.abs(container.scrollTop - before) < 1 && signature === nextSignature ? unchanged + 1 : 0;
          signature = nextSignature;
          if (unchanged >= 8) break; // Allow lazy rendering at the boundary, then stop.
        }
      } finally {
        container.style.scrollBehavior = scrollBehavior;
      }
      return false;
    } finally {
      if (!highlighted) cancel();
    }
  };

  const handlePendingJump = () => {
    if (!enabled || pendingCheck) return pendingCheck;
    const version = routeVersion;
    pendingCheck = (async () => {
      const id = conversationId();
      if (!id) return;
      const response = await chrome.runtime.sendMessage({ type: 'rewind:take-pending-jump', conversationId: id });
      if (!enabled || version !== routeVersion || !response?.pending) return;
      const success = await findAndScroll(response.pending.item, id);
      await chrome.runtime.sendMessage({ type: 'rewind:jump-result', success }).catch(() => {});
    })().catch(console.error).finally(() => { pendingCheck = null; });
    return pendingCheck;
  };

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'rewind:state') {
      accessVersion++;
      if (suspended) {
        sendResponse({});
        return;
      }
      setEnabled(message.enabled === true);
      sendResponse({});
      return;
    }
    if (!enabled) {
      sendResponse({ conversation: null, items: [], success: false });
      return;
    }
    if (message.type === 'rewind:get-outline') {
      saveCurrentItems().then(conversation => sendResponse({
        conversationId: enabled ? conversationId() : null, conversation, items: conversation?.items ?? [],
      }))
        .catch(error => sendResponse({ conversation: null, error: String(error) }));
      return true;
    }
    if (message.type === 'rewind:scroll-to') {
      findAndScroll(message.item ?? message.id, message.conversationId ?? conversationId())
        .then(success => sendResponse({ success })).catch(error => sendResponse({ success: false, error: String(error) }));
      return true;
    }
  });

  const refresh = async () => {
    await saveCurrentItems();
    if (enabled) await chrome.runtime.sendMessage({ type: 'rewind:outline-updated' }).catch(() => {});
  };
  let updateTimer;
  const observer = new MutationObserver(() => {
    window.clearTimeout(updateTimer);
    updateTimer = window.setTimeout(() => { void refresh().catch(console.error); }, 400);
  });
  let routeTimer;
  let accessVersion = 0;
  let suspended = false;
  function setEnabled(next) {
    if (enabled === next) return;
    enabled = next;
    routeVersion++;
    currentJump?.abort();
    if (!enabled) {
      observer.disconnect();
      window.clearTimeout(updateTimer);
      window.clearInterval(routeTimer);
      owners = new WeakMap();
      offsets.clear();
      path = '';
      return;
    }
    path = location.pathname;
    routeReadyAt = 0;
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    routeTimer = window.setInterval(syncRoute, 300);
    void refresh().then(handlePendingJump).catch(console.error);
  }
  // A cached page may miss a broadcast, or receive an old startup reply after revocation.
  function checkAccess() {
    const version = ++accessVersion;
    void chrome.runtime.sendMessage({ type: 'rewind:access' }).then(response => {
      if (version === accessVersion && !suspended) setEnabled(response?.enabled === true);
    }).catch(() => setEnabled(false));
  }
  function suspend() {
    suspended = true;
    accessVersion++;
    setEnabled(false);
  }
  function resume() {
    if (!suspended) return;
    suspended = false;
    checkAccess();
  }
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', resume);
  document.addEventListener('freeze', suspend);
  document.addEventListener('resume', resume);
  checkAccess();
})();
