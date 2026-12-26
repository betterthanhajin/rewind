import assert from 'node:assert/strict';

// Only the nearby turns exist in the DOM. Between long replies there may be
// no question elements at all, even though the library has a complete outline.
const url = 'https://chatgpt.com/c/long-thread';
const fixture = `<!doctype html><meta charset="utf-8"><title>Long thread</title>
  <style>body{margin:0}#thread{height:795px;overflow:auto;position:relative;overflow-anchor:none}</style>
  <div class="thread-scroll-container" id="thread"><div style="height:56196px"></div></div>
  <script>
    history.scrollRestoration = 'manual';
    const box = document.querySelector('#thread');
    const render = () => [136, 4149, 53073].forEach((top, i) => {
      const row = document.getElementById('q' + i);
      if (top < box.scrollTop - 3100 || top > box.scrollTop + box.clientHeight + 1200) {
        row?.remove();
        return;
      }
      if (row) return;
      const turn = document.createElement('div');
      turn.id = 'q' + i;
      turn.style.cssText = 'position:absolute;top:' + top + 'px';
      turn.dataset.turnKey = '00000000-0000-4000-b000-00000000000' + i;
      turn.innerHTML = '<div data-user-message-bubble="true">' + (i === 1 ? '중간 질문' : '같은 질문') + '</div>';
      box.append(turn);
    });
    box.addEventListener('scroll', render);
    box.scrollTop = box.scrollHeight;
    render();
  </script>`;

export async function checkLongThread(context, panel, records) {
  const chat = await context.newPage();
  await chat.route(url, route => route.fulfill({contentType:'text/html; charset=utf-8', body:fixture}));
  await chat.goto(url);
  await chat.bringToFront();
  await panel.reload();
  const outline = panel.locator('.outline .message');
  const thread = chat.locator('#thread');
  const saved = async () => (await records(panel))['rewind:conversation:/c/long-thread'];
  await chat.locator('#q2').waitFor();
  await outline.first().waitFor();
  await thread.evaluate(box => { box.scrollTop = 2952; });
  await outline.nth(2).waitFor();
  const before = await saved();
  assert.deepEqual(before.items.map(item => item.id.slice(-1)), ['0','1','2']);

  await thread.evaluate(box => { box.scrollTop = 16481; });
  await chat.locator('[data-user-message-bubble]').waitFor({state:'detached'});
  await panel.reload();
  await panel.getByRole('searchbox').waitFor();
  await outline.nth(2).waitFor();
  assert.deepEqual(await outline.locator('.clamp').allTextContents(), ['같은 질문','중간 질문','같은 질문']);
  assert.deepEqual(await saved(), before);
  console.log('PASS saved outline survives an empty viewport and panel reload without writing records');

  const jump = async n => {
    await outline.nth(n).click();
    await chat.waitForFunction(i => {
      const bubble = document.querySelector('#q' + i + ' [data-user-message-bubble]');
      if (!bubble?.style.outline) return false;
      const rect = bubble.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= document.querySelector('#thread').clientHeight;
    }, n, {timeout: 16500});
  };
  await chat.reload();
  await chat.locator('#q2').waitFor();
  await panel.reload();
  await outline.nth(2).waitFor();
  await jump(0);
  await jump(2);
  await jump(1);
  assert.deepEqual((await saved()).items, before.items);
  console.log('PASS one click reaches the first, last and middle turns across a 56k thread after reload');

  await chat.goto('https://chatgpt.com/');
  await panel.reload();
  await panel.locator('.start').waitFor();
  assert.equal(await outline.count(), 0);
  await chat.close();
  console.log('PASS leaving a long chat removes its saved outline from the current tab');
}
