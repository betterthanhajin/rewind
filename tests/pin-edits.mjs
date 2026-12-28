import assert from 'node:assert/strict';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const selectPin = (page, alias) => button(page, '고정 편집 · ' + alias).first().click();
const closeDialog = page => page.locator('dialog').waitFor({ state: 'hidden' });

async function restore(panel, conversations, pins = []) {
  const file = { format: 'rewind', version: 1, createdAt: Date.now(), conversations, pins };
  await button(panel, '설정').click();
  await panel.locator('input[type=file]').setInputFiles({
    name: 'edits.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  await button(panel, '복원하기').click();
  await panel.getByRole('status').filter({ hasText: '복원했어요' }).waitFor();
  await panel.keyboard.press('Escape');
}

export async function checkPinEdits(context, panel, records) {
  const chat = await context.newPage();
  await chat.goto('https://chatgpt.com/c/edit-pin');
  await chat.bringToFront();
  await panel.reload();
  await panel.locator('.outline .pin').first().click();
  await panel.locator('#alias').fill('두 패널');
  await button(panel, '고정하기').click();
  await closeDialog(panel);
  const second = await context.newPage();
  await second.goto(panel.url());
  const stored = async () => Object.values(await records(panel)).find(row => row.id === '/c/edit-pin' && row.item?.id === 'first');

  for (const action of ['저장', '고정 해제']) {
    await selectPin(panel, '두 패널');
    await panel.locator('#alias').fill('내가 쓰던 별명');
    await selectPin(second, '두 패널');
    await second.locator('#note').fill('다른 패널의 메모');
    await button(second, '저장').click();
    await closeDialog(second);
    assert.equal((await stored()).note, '다른 패널의 메모');
    await button(panel, action).click();
    await panel.waitForFunction(() => !document.querySelector('dialog') || document.querySelector('dialog [role=alert]'));
    assert.equal((await stored())?.note, '다른 패널의 메모', action + ' must protect the latest pin');
    assert.equal(await panel.locator('#alias').inputValue(), '내가 쓰던 별명');
    await panel.keyboard.press('Escape');
    await selectPin(panel, '두 패널');
    assert.equal(await panel.locator('#note').inputValue(), '다른 패널의 메모');
    await panel.locator('#note').fill('');
    await button(panel, '저장').click();
    await closeDialog(panel);
    console.log('PASS concurrent pin change blocks stale ' + action + ' without losing the draft');
  }

  await chat.bringToFront();
  await panel.locator('.outline .message').nth(1).waitFor();
  await selectPin(panel, '두 패널');
  await panel.locator('#note').fill('다른 질문과 무관한 메모');
  await chat.locator('[data-turn-key=second] div').evaluate(el => { el.textContent = '수정한 두 번째 질문'; });
  await panel.locator('.outline').getByText('수정한 두 번째 질문').waitFor({ state: 'attached' });
  await button(panel, '저장').click();
  await closeDialog(panel);
  assert.equal((await stored()).note, '다른 질문과 무관한 메모');
  await second.close();
  await chat.close();
  console.log('PASS unrelated conversation writes do not invalidate a pin edit');
}

export async function checkPinOnly(panel, records) {
  for (const note of ['메모 있음', '']) {
    const item = { id: 'only', index: 1, position: null, title: '고정에만 남은 본문', text: '고정에만 남은 본문' };
    const pin = { id: '/c/only', title: '복원', url: 'https://chatgpt.com/c/only', item,
      alias: '고정만 복원', pinnedAt: Date.now(), folder: '', tags: [], note };
    await restore(panel, [], [pin]);
    const before = await records(panel);
    await panel.getByRole('searchbox').fill(item.text);
    await selectPin(panel, pin.alias);
    await button(panel, '고정 해제').click();
    await panel.waitForFunction(() => !document.querySelector('dialog') || !document.querySelector('#alias'));
    assert.deepEqual(await records(panel), before);
    assert.match(await panel.locator('dialog p').first().innerText(), /검색할 수 없|검색 결과에서 사라/);
    await button(panel, '계속 편집').click();
    await button(panel, '고정 해제').click();
    await panel.locator('dialog .remove').click();
    await closeDialog(panel);
    await panel.getByText('검색 결과가 없어요.').waitFor();
    await panel.getByRole('searchbox').fill('');
    console.log('PASS pin-only restore warns before removing the last searchable copy, note=' + !!note);
  }
}

export async function checkRestoredOutline(context, panel, records) {
  const chat = await context.newPage();
  await chat.goto('https://chatgpt.com/c/refresh');
  await chat.bringToFront();
  await panel.reload();
  const outline = panel.locator('.outline .message');
  await outline.nth(1).waitFor();
  const key = 'rewind:conversation:/c/refresh';
  const origin = (await records(panel))[key];
  const extra = { id: 'third', index: 3, text: '방금 복원한 질문', position: 4, title: '방금 복원한 질문' };
  await restore(panel, [{ ...origin, items: [...origin.items, extra] }]);
  assert.equal((await records(panel))[key].items.length, 3);
  await outline.nth(2).waitFor({ timeout: 2500 });
  assert.match(await outline.nth(2).innerText(), /방금 복원한 질문/);
  await chat.close();
  console.log('PASS restoring into the open conversation refreshes its outline without a reload');
}
