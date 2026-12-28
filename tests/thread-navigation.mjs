import assert from 'node:assert/strict';

// ChatGPT keeps earlier threads mounted. The active thread only renders a window
// of turns, with opaque keys and no numeric turn attributes.
const id = n => 'abcdefab-cdef-4000-b000-' + String(n).padStart(12, '0');
const turn = n => ({ id: id(n), text: 'Question ' + (n === 6 ? 0 : n), position: null });
const turns = Array.from({length: 10}, (_, n) => turn(n));
const html = `<!doctype html><title>Example</title>
  <div class="thread-scroll-container" hidden>
    <div data-user-message-bubble="true">Previous thread</div>
  </div>
  <div class="thread-scroll-container" style="height:0;overflow:auto">
    <div data-user-message-bubble="true">Another thread</div>
  </div>
  <div class="thread-scroll-container" id="active" style="height:400px;overflow:auto;position:relative;overflow-anchor:none">
    <div style="height:4000px"><div id="window" style="position:absolute"></div></div>
  </div>
  <script>
    const box = document.getElementById('active');
    const slot = document.getElementById('window');
    const turns = ${JSON.stringify(turns)};
    function render() {
      const n = Math.floor(box.scrollTop / 400);
      const item = turns[n];
      if (slot.firstElementChild?.dataset.turnKey === item.id) return;
      slot.style.top = (n * 400 + 200) + 'px';
      slot.innerHTML = '<div data-virtualized-turn><div data-turn-key="' + item.id +
        '"><div data-user-message-bubble="true">' + item.text + '</div></div></div>';
    }
    window.move = n => { box.scrollTop = n * 400; render(); };
    box.addEventListener('scroll', render);
    window.move(9);
  </script>`;

const read = (page, n) => page.evaluate(async i => {
  if (i !== undefined) window.move(i);
  const { items } = await window.sendToContent({type:'rewind:get-outline'});
  return items;
}, n);
const expectTarget = async (page, n) => {
  const result = await page.evaluate(async item => {
    const response = await window.sendToContent({type:'rewind:scroll-to', conversationId:'/c/demo', item});
    const box = document.querySelector('#active');
    const el = box.querySelector('[data-user-message-bubble]');
    const rect = el.getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    return { success:response.success, id:el.closest('[data-turn-key]').dataset.turnKey,
      highlighted:!!el.style.outline, visible:rect.top >= frame.top && rect.bottom <= frame.bottom };
  }, turn(n));
  assert.deepEqual(result, {success:true, id:id(n), highlighted:true, visible:true});
};

export async function checkThreads(check, contentPage) {
  const open = options => contentPage({ html, items: [], ...options });
  await check('consent and resume exclude both hidden and zero-height threads', async () => {
    const {page, context} = await open({enabled:false});
    const set = enabled => page.evaluate(enabled => window.sendToContent({type:'rewind:state', enabled}), enabled);
    await set(true);
    assert.deepEqual((await read(page)).map(i => i.id), [id(9)]);
    await set(false);
    await page.evaluate(() => {
      const old = document.querySelector('[hidden]');
      old.replaceWith(old.cloneNode(true));
    });
    await set(true);
    assert.deepEqual((await read(page, 8)).map(i => i.id), [id(8), id(9)]);
    await context.close();
  });
  await check('visibility-only transition waits for the active thread and automatically resumes', async () => {
    const {page, context} = await open({enabled:false});
    await page.evaluate(async () => {
      const previous = document.querySelector('[hidden]');
      previous.hidden = false;
      await window.sendToContent({type:'rewind:state', enabled:true});
      await window.sendToContent({type:'rewind:get-outline'});
      previous.style.display = 'none';
    });
    await page.waitForFunction(() => window.data['rewind:conversation:/c/demo'].items.length, null, {timeout:3000});
    const items = await page.evaluate(() => window.data['rewind:conversation:/c/demo'].items);
    assert.deepEqual(items.map(item => item.id), [id(9)]);
    await context.close();
  });
  await check('opaque IDs retain thread order across disjoint scroll windows, revisits and equal text', async () => {
    const {page, context} = await open();
    for (const n of [4, 6, 0, 2, 4]) await read(page, n);
    const items = await read(page);
    assert.deepEqual(items.map(item => item.id), [0, 2, 4, 6, 9].map(id));
    assert.ok(items.every((item, index) => item.index === index + 1 && item.position === null));
    await context.close();
  });
  await check('active scroller handles unseen and saved UUID targets in both directions', async () => {
    const {page, context} = await open();
    await expectTarget(page, 6);
    await expectTarget(page, 0);
    await expectTarget(page, 9);
    await read(page, 2);
    await expectTarget(page, 5);
    await context.close();
  });
  await check('stale order from a previous version cannot send a jump past either boundary', async () => {
    const {page, context} = await open({items:[turn(9), turn(5), turn(0)]});
    await expectTarget(page, 5);
    await read(page, 0);
    await expectTarget(page, 7);
    await context.close();
  });
  await check('a layout change cannot make a cached offset the final destination', async () => {
    const {page, context} = await open();
    await read(page, 0);
    await page.evaluate(() => { [turns[9], turns[3]] = [turns[3], turns[9]]; });
    await expectTarget(page, 9);
    await context.close();
  });
  await check('user interruption stops a UUID search without retrying in the other direction', async () => {
    const {page, context} = await open();
    const {success, stopped, top} = await page.evaluate(async item => {
      const box = document.querySelector('#active');
      let stopped;
      box.addEventListener('scroll', () => {
        stopped = box.scrollTop;
        window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}));
      }, {once:true});
      const response = await window.sendToContent({type:'rewind:scroll-to', item});
      return {success:response.success, stopped, top:box.scrollTop};
    }, turn(0));
    assert.equal(success, false);
    assert.ok(stopped < 3600);
    assert.equal(top, stopped);
    await context.close();
  });

// The first question stays mounted, but a late layout update pushes it
  // outside the scrolling region after the initial highlight.
  const layout = `<!doctype html>
    <div class="thread-scroll-container" id="thread" style="height:400px;overflow:auto;overflow-anchor:none">
      <div id="space" style="height:4000px">
        <div data-turn-key="first" data-content-search-turn-key="fallback-turn-0" style="padding-top:80px"><div data-user-message-bubble="true">Same</div></div>
        <div data-turn-key="second" style="padding-top:1500px"><div data-user-message-bubble="true">Same</div></div>
      </div>
    </div>`;
  const start = async () => {
    const {page, context} = await contentPage({html:layout, items:[]});
    await page.evaluate(async () => {
      window.jump = id => window.sendToContent({type:'rewind:scroll-to', item:{id, text:'Same', position:id === 'first' ? 0 : null}});
      window.shift = () => {
        document.querySelector('#space').style.height = '5193px';
        document.querySelector('#thread').scrollTop = 1193;
      };
      await window.jump('first');
    });
    await page.waitForFunction(() => !!document.querySelector('[data-user-message-bubble]').style.outline);
    return {page, context};
  };
  await check('late layout shifts keep the highlighted question in view until the highlight ends', async () => {
    const {page, context} = await start();
    const top = () => page.locator('#thread').evaluate(el => el.scrollTop);
    await page.waitForTimeout(300);
    await page.evaluate(() => window.shift());
    await page.waitForFunction(() => document.querySelector('#thread').scrollTop === 0, null, {timeout:900});
    await page.evaluate(() => {
      const first = document.querySelector('[data-turn-key="first"]');
      first.innerHTML = '<div data-user-message-bubble="true">Same</div>';
      window.shift();
    });
    await page.waitForFunction(() => document.querySelector('#thread').scrollTop === 0, null, {timeout:900});
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.shift());
    await page.waitForTimeout(250);
    assert.equal(await top(), 1193);
    await context.close();
  });
  for (const action of ['wheel','touchstart','pointerdown','PageDown','Escape','route','revoke','new jump','different ID']) {
    await check('no late correction after ' + action, async () => {
      const {page, context} = await start();
      await page.evaluate(async action => {
        if (action === 'route') history.pushState({}, '', '/c/other');
        else if (action === 'revoke') await window.sendToContent({type:'rewind:state',enabled:false});
        else if (action === 'new jump') await window.jump('second');
        else if (action === 'different ID') document.querySelector('[data-turn-key]').dataset.turnKey = 'other';
        else if (action === 'PageDown' || action === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown',{key:action}));
        else window.dispatchEvent(new Event(action));
        if (action !== 'new jump') window.shift();
      }, action);
      await page.waitForTimeout(320);
      const top = await page.locator('#thread').evaluate(el => el.scrollTop);
      if (action === 'new jump') assert.ok(top > 1300);
      else assert.equal(top,1193);
      await context.close();
    });
  }
}
