// Exercise the packaged MV3 extension with real Chrome storage, tabs and messaging.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { chromium } from 'playwright';
import { checkPinEdits, checkPinOnly, checkRestoredOutline } from './pin-edits.mjs';
import { checkLongThread } from './long-thread.mjs';
import { checkConcurrentRestore } from './restore-concurrency.mjs';

const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
const zip = await JSZip.loadAsync(await fs.readFile(`release/rewind-${version}.zip`), { checkCRC32: true });
const files = Object.values(zip.files).filter(entry => !entry.dir);
assert.ok(files.every(entry => /^(manifest\.json|index\.html|background\.js|vault\.js|content\.js|icons\/rewind-\d+\.png|assets\/[\w-]+\.(js|css))$/.test(entry.name)));
const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
assert.equal(manifest.version, version);
const temp = await fs.mkdtemp(path.resolve('release', 'check-'));
const extension = path.join(temp, 'extension');
const profile = path.join(temp, 'profile');
const url = 'https://chatgpt.com/c/fixture';
const fixture = `<!doctype html><html lang="ko"><title>배포 계획</title>
  <body><div class="thread-scroll-container" hidden>
    <div data-user-message-bubble="true">이전 대화의 숨은 질문</div>
  </div><article data-turn-key="first" data-testid="conversation-turn-0">
    <div data-message-author-role="user">버전은 어떻게 정하나요?</div>
  </article><div data-message-author-role="assistant">이 답변은 저장하면 안 됩니다.</div>
  <div style="height:2000px"></div>
  <article data-turn-key="second" data-testid="conversation-turn-2">
    <div data-message-author-role="user">배포 전에 무엇을 확인하나요?</div>
  </article></body></html>`;
let context;
const errors = [];
async function launch(directory = profile) {
  context = await chromium.launchPersistentContext(directory, {
    channel: 'chromium', headless: true,
    executablePath: process.env.REWIND_CHROMIUM,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-first-run'],
  });
  context.setDefaultTimeout(8000);
  await context.route('https://chatgpt.com/**', route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture }));
  context.on('weberror', e => errors.push(e.error().message));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  const panel = context.pages()[0] ?? await context.newPage();
  await panel.goto(`chrome-extension://${id}/index.html`);
  await panel.locator('input[type=search], [data-privacy]').first().waitFor();
  assert.equal(await panel.evaluate(() => chrome.permissions.contains({permissions:['history']})), false);
  assert.equal(await worker.evaluate(async () => (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick), true);
  return panel;
}

try {
  for (const file of files) {
    const dest = path.join(extension, file.name);
    await fs.mkdir(path.dirname(dest), {recursive: true});
    await fs.writeFile(dest, await file.async('nodebuffer'));
  }
  const panel = await launch();
  const records = page => page.evaluate(async () => (await chrome.runtime.sendMessage({type:'rewind:list'})).records);
  const consent = page => page.getByRole('button',{name:'동의하고 시작'}).click();
  const chat = await context.newPage();
  await chat.goto(url);
  await chat.bringToFront();
  await chat.waitForTimeout(600);
  assert.deepEqual(await panel.evaluate(()=>chrome.storage.local.get(null)),{});
  assert.equal(await records(panel),undefined);
  assert.deepEqual(await panel.evaluate(()=>indexedDB.databases()),[]);
  // An unpacked build copied over the old one without Chrome's reload can leave an old worker.
  await panel.evaluate(() => {
    window.requests = [];
    chrome.runtime.sendMessage = async ({type}) => {
      window.requests.push(type);
      return new Promise(()=>{});
    };
  });
  await consent(panel);
  await panel.getByRole('alert').filter({hasText:'새로고침'}).waitFor();
  assert.deepEqual(await panel.evaluate(()=>window.requests),['rewind:access']);
  assert.deepEqual(await panel.evaluate(()=>chrome.storage.local.get(null)),{});
  await panel.reload();
  console.log('PASS unavailable worker cannot queue a delayed consent change');
  await panel.getByRole('button',{name:'동의하지 않기'}).click();
  await panel.reload();
  await panel.getByRole('button',{name:'동의 내용 보기'}).click();
  await consent(panel);
  console.log('PASS empty on first visit and after refusal, explicit consent starts an open tab');
  await panel.getByRole('button', {name:/^질문 고정 · 배포 전에/}).click();
  await panel.getByLabel('별명', {exact:true}).fill('출시 점검');
  await panel.getByLabel('폴더', {exact:true}).fill('개발');
  await panel.getByLabel('태그', {exact:true}).fill('#배포, QA, qa');
  const memo = '이번 주 확인할 일\n태블릿에서 메뉴도 점검하기';
  await panel.getByLabel('메모', {exact:true}).fill(memo);
  await panel.getByRole('button', {name:'고정하기'}).click();
  await panel.locator('.pinned').getByText('출시 점검').waitFor();
  const snapshot = await records(panel);
  assert.deepEqual(snapshot['rewind:conversation:/c/fixture'].items.map(i => i.id), ['first', 'second']);
  console.log('PASS hidden primary markup does not mask the current conversation or enter its records');
  assert.deepEqual(await panel.evaluate(()=>chrome.storage.local.get(null)),{'rewind:consent:v1':true});
  const stored = await panel.evaluate(async () => {
    const read = req => new Promise((res,rej) => {
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const db = await read(indexedDB.open('rewind-vault'));
    const tx = db.transaction(['records','meta']);
    const [ids,rows,key] = await Promise.all([read(tx.objectStore('records').getAllKeys()),
      read(tx.objectStore('records').getAll()),read(tx.objectStore('meta').get('key'))]);
    db.close();
    return {ids,valid:rows.every(r=>Object.keys(r).sort().join()==='cipher,iv' &&
      r.iv.length===12 && r.cipher instanceof ArrayBuffer), exportable:key.extractable};
  });
  assert.equal(stored.ids.length,2);
  assert.ok(stored.ids.every(id=>/^[a-f0-9-]{36}$/.test(id)));
  assert.ok(stored.valid && !stored.exportable);
  assert.equal(JSON.stringify(snapshot).includes('이 답변은'), false);
  assert.equal(Object.keys(snapshot).filter(key => key.startsWith('rewind:pin:')).length, 1);
  console.log('PASS unpacked ZIP, content script, real permissions, local pin');
  await panel.getByRole('button', {name:'마크다운 내보내기'}).click();
  const [download] = await Promise.all([
    panel.waitForEvent('download'),
    panel.getByRole('button', {name:'파일 저장'}).click(),
  ]);
  assert.match(download.suggestedFilename(), /^Rewind-\d{4}-\d{2}-\d{2}\.md$/);
  const md = await fs.readFile(await download.path(), 'utf8');
  for (const value of ['출시 점검','태블릿에서 메뉴도 점검하기','배포 전에 무엇을 확인하나요?', '#QA', '개발']) {
    assert.ok(md.includes(value), 'missing export content: '+value);
  }
  assert.doesNotMatch(md,/버전은 어떻게|이 답변은|https:|rewind:pin/);
  assert.deepEqual(await records(panel), snapshot);
  console.log('PASS downloaded UTF-8 Markdown, only pinned question, no source URL or storage change');
  await panel.getByRole('button', {name:'설정', exact:true}).click();
  const passphrase = '어느 겨울 서점에서 읽은 책';
  const create = panel.getByRole('button',{name:'백업 파일 저장'});
  const protect = panel.getByLabel('비밀번호로 보호',{exact:true});
  const password = panel.getByLabel('백업 비밀번호',{exact:true});
  const confirm = panel.getByLabel('비밀번호 확인',{exact:true});
  const saveEncrypted = panel.getByRole('button',{name:'암호화하여 저장'});
  await create.click();
  assert.ok(await protect.isChecked());
  await password.fill(passphrase);
  await confirm.fill('다른 문장을 썼어요');
  await saveEncrypted.click();
  await panel.getByRole('alert').filter({hasText:'일치하지'}).waitFor();
  await confirm.fill(passphrase);
  const [secure] = await Promise.all([panel.waitForEvent('download'),saveEncrypted.click()]);
  assert.match(secure.suggestedFilename(),/^Rewind-backup-\d{4}-\d{2}-\d{2}\.rewind$/);
  const protectedPath = path.join(temp,'protected.rewind');
  await secure.saveAs(protectedPath);
  const encrypted = await fs.readFile(protectedPath);
  for(const text of [passphrase,memo,'출시 점검',url,'배포 전에']) assert.ok(!encrypted.includes(text));
  assert.deepEqual(await records(panel),snapshot);
  assert.equal(await panel.evaluate(()=>localStorage.length+sessionStorage.length),0);
  await create.click();
  assert.equal(await password.inputValue(),'');
  assert.equal(await confirm.inputValue(),'');
  await protect.uncheck();
  assert.equal(await panel.locator('[type=password]').count(),0);
  const [archive] = await Promise.all([
    panel.waitForEvent('download'), panel.getByRole('button', {name:'암호화 없이 저장'}).click(),
  ]);
  await create.click();
  assert.ok(await protect.isChecked());
  await panel.getByRole('button',{name:'취소'}).click();
  console.log('PASS encrypted by default, mismatch rejected, explicit JSON opt-out and empty credentials on reopen');
  assert.match(archive.suggestedFilename(), /^Rewind-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const backupPath = path.join(temp,'rewind.json');
  await archive.saveAs(backupPath);
  const json = await fs.readFile(backupPath,'utf8');
  assert.doesNotMatch(json,/이 답변은|history-enabled|pending-jump|rewind:pin:/);
  const backup = JSON.parse(json);
  assert.equal(backup.conversations[0].items.length,2);
  assert.equal(backup.pins[0].note,memo);
  assert.deepEqual(await records(panel), snapshot);
  console.log('PASS local JSON download includes indexed questions and pins');
  await context.close();

  const reopened = await launch();
  await reopened.locator('.pinned').getByText('출시 점검').waitFor();
  const folder = reopened.getByLabel('폴더로 필터링');
  const tag = reopened.getByLabel('태그로 필터링');
  await folder.selectOption({label:'개발'});
  await tag.selectOption({label:'#QA'});
  assert.equal(await reopened.locator('.pinned').count(),1);
  assert.equal(await tag.locator('option').count(),3);
  await reopened.getByRole('searchbox').fill('출시');
  await reopened.locator('.search-result').waitFor();
  await reopened.getByRole('searchbox').fill('#qa');
  await reopened.locator('.search-result').getByText('출시 점검').waitFor();
  console.log('PASS folder, deduplicated tags and search after restart');
  await reopened.getByRole('searchbox').fill('태블릿');
  assert.equal(await reopened.locator('.note-preview mark').textContent(), '태블릿');
  await reopened.locator('.note-preview').click();
  assert.equal(await reopened.getByLabel('메모', {exact:true}).inputValue(), memo);
  await reopened.getByRole('button', {name:'취소'}).click();
  console.log('PASS multiline note preserved and searchable after restart');
  const destination = context.waitForEvent('page');
  await reopened.locator('.search-result').click();
  const target = await destination;
  await target.waitForURL(url);
  await target.waitForFunction(() => window.scrollY > 1000 &&
    !!document.querySelector('[data-turn-key="second"] div')?.style.outline);
  assert.match(reopened.url(), /^chrome-extension:/);
  console.log('PASS browser restart, alias search, new tab and jump to the second turn');
  await reopened.getByRole('searchbox').fill('');
  // Simulate an earlier version closing between the two writes of a fallback migration.
  const legacyWrite = await reopened.evaluate(async () => {
    const rows = (await chrome.runtime.sendMessage({type:'rewind:list'})).records;
    const pin = Object.values(rows).find(value => value.alias === '출시 점검');
    const item = { ...pin.item, id:'fallback-2-legacy-0' };
    const key = 'rewind:pin:' + JSON.stringify([pin.id, item.id]);
    return chrome.runtime.sendMessage({type:'rewind:write', expected:{ [key]:null },
      values:{ [key]: { ...pin, key, item, alias:'이전 이름' } }});
  });
  assert.equal(legacyWrite.committed, true);
  // Reopening the panel ensures the new storage snapshot is loaded before unpinning.
  await reopened.reload();
  await reopened.locator('.pinned').getByText('출시 점검').waitFor();
  assert.equal(await reopened.locator('.pinned').count(), 1);
  await reopened.locator('.pinned .pin').click();
  await reopened.getByRole('button', { name: '고정 해제' }).click();
  await reopened.getByRole('button', { name:'계속 편집' }).click();
  assert.equal(await reopened.getByLabel('메모', {exact:true}).inputValue(), memo);
  await reopened.getByRole('button', { name: '고정 해제' }).click();
  await reopened.getByRole('button', { name: '해제하고 메모 삭제' }).click();
  await reopened.locator('.pinned').waitFor({state:'detached'});
  assert.equal(await reopened.evaluate(async () =>
    Object.keys((await chrome.runtime.sendMessage({type:'rewind:list'})).records).some(k => k.startsWith('rewind:pin:'))), false);
  await context.close();

  const last = await launch();
  await last.getByText('저장한 대화', {exact: true}).waitFor();
  assert.equal(await last.locator('.pinned').count(), 0);
  await last.getByRole('searchbox').fill('배포 전에');
  await last.locator('.search-result').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS unpin after restart, indexed question preserved, no page errors');
  await context.close();

  // A second, empty Chrome profile stands in for a different device.
  const destinationProfile = path.join(temp,'destination');
  const fresh = await launch(destinationProfile);
  // A legacy profile must survive an unreadable database without granting consent or dropping data.
  const legacy = {'rewind:conversation:/c/fixture':snapshot['rewind:conversation:/c/fixture']};
  await fresh.evaluate(async rows => {
    await chrome.storage.local.set(rows);
    await new Promise((resolve,reject)=>{
      const req=indexedDB.open('rewind-vault',2);
      req.onsuccess=()=>{req.result.close();resolve();};
      req.onerror=()=>reject(req.error);
    });
  },legacy);
  await consent(fresh);
  await fresh.getByRole('alert').filter({hasText:'시작하지 않았어요'}).waitFor();
  assert.deepEqual(await fresh.evaluate(()=>chrome.storage.local.get(null)),legacy);
  assert.equal(await records(fresh),undefined);
  await fresh.evaluate(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.deleteDatabase('rewind-vault');
    req.onsuccess=()=>resolve();
    req.onerror=()=>reject(req.error);
  }));
  await consent(fresh);
  await fresh.getByRole('searchbox').waitFor();
  assert.deepEqual(await records(fresh),legacy);
  assert.deepEqual(await fresh.evaluate(()=>chrome.storage.local.get(null)),{'rewind:consent:v1':true});
  console.log('PASS migration failure preserves plaintext and denies access, retry verifies and removes old rows');
  await fresh.getByRole('button',{name:'설정',exact:true}).click();
  await fresh.getByRole('button',{name:'동의 철회'}).click();
  await fresh.getByRole('button',{name:'이 기기 기록 삭제'}).click();
  await fresh.getByRole('button',{name:'모두 삭제',exact:true}).click();
  await fresh.getByRole('status').filter({hasText:'삭제했어요'}).waitFor();
  await fresh.getByRole('button',{name:'동의 내용 보기'}).click();
  await consent(fresh);
  await fresh.getByRole('button',{name:'설정', exact:true}).click();
  const chooseFile = fresh.locator('input[type=file]');
  const restore = fresh.getByRole('button',{name:'복원하기',exact:true});
  const before = await records(fresh);
  await chooseFile.setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from(json.slice(0,-2))});
  await fresh.getByRole('alert').waitFor();
  assert.deepEqual(await records(fresh),before);
  await chooseFile.setInputFiles(backupPath);
  await fresh.getByText('질문 2개 · 고정 1개',{exact:true}).waitFor();
  await fresh.getByRole('button',{name:'취소'}).click();
  assert.deepEqual(await records(fresh),before);
  const secret = fresh.getByLabel('백업 비밀번호',{exact:true});
  const open = fresh.getByRole('button',{name:'잠금 해제',exact:true});
  const changed = Buffer.from(encrypted);
  changed[changed.length-1]^=1;
  await chooseFile.setInputFiles({name:'changed.rewind',mimeType:'application/octet-stream',buffer:changed});
  await secret.fill(passphrase);
  await open.click();
  await fresh.getByRole('alert').filter({hasText:'비밀번호'}).waitFor();
  assert.deepEqual(await records(fresh),before);
  await fresh.getByRole('button',{name:'취소'}).click();
  await chooseFile.setInputFiles(protectedPath);
  assert.equal(await secret.inputValue(),'');
  await secret.fill('잘못 입력한 비밀번호입니다');
  await open.click();
  await fresh.getByRole('alert').filter({hasText:'비밀번호'}).waitFor();
  assert.equal(await restore.count(),0);
  assert.deepEqual(await records(fresh),before);
  await secret.fill(passphrase);
  await open.click();
  await fresh.getByText('질문 2개 · 고정 1개',{exact:true}).waitFor();
  assert.equal(await fresh.locator('input[type=password]').count(),0);
  assert.deepEqual(await records(fresh),before);
  console.log('PASS damaged file and wrong password leave storage untouched, unlock only previews');
  await restore.click();
  await fresh.getByText('질문 2개와 고정 1개를 복원했어요.').waitFor();
  assert.deepEqual(await records(fresh),snapshot);
  assert.equal(await fresh.evaluate(()=>chrome.permissions.contains({permissions:['history']})),false);
  await chooseFile.setInputFiles(backupPath);
  await fresh.getByText('추가할 기록이 없어요.').waitFor();
  assert.ok(await restore.isDisabled());
  await context.close();
  const restored = await launch(destinationProfile);
  await restored.getByRole('searchbox').fill('태블릿');
  await restored.locator('.search-result').getByText('출시 점검').waitFor();
  const newTab = context.waitForEvent('page');
  await restored.locator('.search-result').click();
  const restoredTarget = await newTab;
  await restoredTarget.waitForURL(url);
  await restoredTarget.waitForFunction(() => window.scrollY > 1000 &&
    !!document.querySelector('[data-turn-key="second"] div')?.style.outline);
  assert.deepEqual(errors, []);
  console.log('PASS fresh profile rejects damaged file, cancels, restores once, restarts, searches and jumps');
  const oldRevision = await restored.evaluate(async()=> (await chrome.runtime.sendMessage({type:'rewind:list'})).revision);
  assert.ok(oldRevision);
  await restored.getByRole('button',{name:'설정',exact:true}).click();
  await restored.getByRole('button',{name:'동의 철회'}).click();
  await restored.getByRole('button',{name:'동의 내용 보기'}).waitFor();
  assert.equal(await records(restored),undefined);
  await restoredTarget.locator('[data-turn-key="second"] div').evaluate(el=>el.textContent='철회 후 질문');
  await restoredTarget.waitForTimeout(800);
  await restoredTarget.close();
  await restored.getByRole('button',{name:'동의 내용 보기'}).click();
  await consent(restored);
  await restored.locator('.pinned').waitFor();
  const resumed = await records(restored);
  assert.ok(!JSON.stringify(resumed).includes('철회 후 질문'));
  const staleResults = await restored.evaluate(async revision => {
    const values={'rewind:conversation:/c/bogus':{}};
    return Promise.all([
      chrome.runtime.sendMessage({type:'rewind:restore',revision,values}),
      chrome.runtime.sendMessage({type:'rewind:restore',values}),
      chrome.runtime.sendMessage({type:'rewind:write',values}),
    ]);
  },oldRevision);
  assert.equal(staleResults[0].committed,false);
  assert.equal(staleResults[1].committed,false);
  assert.ok(staleResults[2].error);
  assert.deepEqual(await records(restored),resumed);
  console.log('PASS old and missing revisions rejected after reconsent; pin writes cannot modify conversations');
  await restored.getByRole('button',{name:'설정',exact:true}).click();
  await restored.getByRole('button',{name:'동의 철회'}).click();
  await restored.getByRole('button',{name:'이 기기 기록 삭제'}).click();
  await restored.getByRole('button',{name:'모두 삭제',exact:true}).click();
  await restored.getByRole('status').filter({hasText:'삭제했어요'}).waitFor();
  await restored.getByRole('button',{name:'동의 내용 보기'}).click();
  await consent(restored);
  await restored.getByRole('searchbox').waitFor();
  assert.deepEqual(await records(restored),{});
  assert.deepEqual(errors,[]);
  console.log('PASS revoke, stop open tabs, resume and explicitly delete records');
  await checkConcurrentRestore(context, restored, backup, records);
  await checkLongThread(context, restored, records);
  await checkPinEdits(context, restored, records);
  await checkPinOnly(restored, records);
  await checkRestoredOutline(context, restored, records);
  assert.deepEqual(errors, []);
} finally {
  await context?.close();
  await fs.rm(temp, {recursive:true, force:true});
}
