import assert from 'node:assert/strict';

// Pause only the outgoing restore, after the panel's last read. Other tabs and
// panels still use the actual service worker and encrypted database.
async function pauseRestore(panel) {
  await panel.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (...args) => {
      if (['rewind:restore', 'rewind:write'].includes(args[0]?.type)) {
        chrome.runtime.sendMessage = send;
        await new Promise(resolve => { window.resumeRestore = resolve; });
      }
      return send(...args);
    };
  });
  await panel.getByRole('button', { name: '복원하기', exact: true }).click();
  await panel.waitForFunction(() => typeof window.resumeRestore === 'function');
}

async function resumeRestore(panel) {
  await panel.evaluate(() => {
    window.resumeRestore();
    delete window.resumeRestore;
  });
  const dialog = panel.getByRole('dialog');
  await dialog.getByRole('alert').or(dialog.getByRole('status')).first().waitFor();
  assert.match(await dialog.innerText(), /기록이 바뀌었어요/, 'stale restore must require review');
}

export async function checkConcurrentRestore(context, panel, backup, records) {
  const [chat] = backup.conversations;
  const key = 'rewind:conversation:' + chat.id;
  const ids = async () => (await records(panel))[key].items.map(item => item.id);
  const file = panel.locator('input[type=file]');
  const select = data => file.setInputFiles({
    name: 'restore.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  const submit = panel.getByRole('button', { name: '복원하기', exact: true });
  await panel.getByRole('button', { name: '설정', exact: true }).click();
  await select({ ...backup, conversations: [{ ...chat, items: [chat.items[1]] }], pins: [] });
  await submit.click();
  await panel.getByText('질문 1개를 복원했어요.').waitFor();
  await select(backup);
  await pauseRestore(panel);

  const tab = await context.newPage();
  await tab.route(chat.url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<title>배포 계획</title><article data-turn-key="third" data-testid="conversation-turn-4"><div data-message-author-role="user">복원 도중 추가한 질문</div></article>',
  }));
  await tab.goto(chat.url);
  await panel.locator('.outline').getByText('복원 도중 추가한 질문').waitFor({ state: 'attached' });
  await tab.close();
  assert.deepEqual(await ids(), ['second', 'third']);
  const afterTab = await records(panel);
  await resumeRestore(panel);
  assert.deepEqual(await records(panel), afterTab, 'no partial writes on stale restore');
  await panel.locator('dialog .excerpt').filter({ hasText: '질문 1개 · 고정 1개' }).waitFor();
  console.log('PASS concurrent tab save survives restore, with no partial pin import');

  await pauseRestore(panel);
  const other = await context.newPage();
  await other.goto(panel.url());
  await other.getByRole('searchbox').fill('배포 전에');
  await other.getByRole('button', { name: /^질문 고정 · 배포 전에/ }).click();
  await other.getByLabel('별명', { exact: true }).fill('다른 창의 고정');
  await other.getByLabel('메모', { exact: true }).fill('기존 메모를 유지합니다');
  await other.getByRole('button', { name: '고정하기' }).click();
  await other.locator('.search-result').getByText('다른 창의 고정').waitFor();
  await other.close();
  const afterPin = await records(panel);
  await resumeRestore(panel);
  assert.deepEqual(await records(panel), afterPin);
  await panel.locator('dialog .excerpt').filter({ hasText: '질문 1개 · 고정 0개' }).waitFor();
  await submit.click();
  await panel.getByText('질문 1개를 복원했어요.').waitFor();
  await panel.reload();
  await panel.locator('.pinned').getByText('다른 창의 고정').waitFor();
  assert.deepEqual(await ids(), ['first', 'second', 'third']);
  assert.deepEqual(Object.values(await records(panel)).filter(r => r.alias).map(r => r.note), ['기존 메모를 유지합니다']);
  await panel.getByRole('button', { name: '설정', exact: true }).click();
  await select(backup);
  await panel.getByText('추가할 기록이 없어요.').waitFor();
  assert.ok(await submit.isDisabled());
  console.log('PASS concurrent pin and note preserved, retry adds the missing question exactly once');
}
