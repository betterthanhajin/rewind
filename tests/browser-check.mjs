// Run after npm run build. Requires Playwright and an installed Chromium.
import assert from 'node:assert/strict';
import { checkThreads } from './thread-navigation.mjs';
import { mergeConversation } from '../public/vault.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.REWIND_PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.REWIND_CHROMIUM ? { executablePath: process.env.REWIND_CHROMIUM } : {}),
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-zygote'],
});
const results = [];
const check = async (name, run) => { await run(); results.push(name); console.log(`PASS ${name}`); };
const item = n => ({ id: `msg-${n}`, index: n + 1, position: n * 2, title: `Question ${n}`, text: `Question ${n}` });
const fixture = `<!doctype html><html><head><title>Fixture ChatGPT</title></head><body>
<div class="thread-scroll-container" style="height:400px;width:600px;overflow:auto;position:relative">
<div style="height:10000px;position:relative" id="space"><div id="messages"></div></div></div>
<script>
window.prefix = 'Question';
window.renderMessages = () => {
 const box = document.querySelector('.thread-scroll-container');
 const first = Math.floor(box.scrollTop / 400);
 document.getElementById('messages').innerHTML = Array.from({length:3},(_,i)=>first+i).filter(n=>n<25).map(n=>
 '<article data-turn-key="msg-'+n+'" data-content-search-turn-key="fallback-turn-'+(n*2)+'" style="position:absolute;top:'+(n*400)+'px;height:300px;width:550px">'+
 '<div data-user-message-bubble="true">'+window.prefix+' '+n+'</div></article>').join('');
};
document.querySelector('.thread-scroll-container').addEventListener('scroll',window.renderMessages);
document.querySelector('.thread-scroll-container').scrollTop=7600;
window.renderMessages();
</script></body></html>`;

async function contentPage({ source = 'public/content.js', pending = false, enabled = true, html = fixture, items = Array.from({length:25},(_,n)=>item(n)) } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route('https://chatgpt.com/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('https://chatgpt.com/c/demo');
  await page.exposeFunction('mergeConversation', mergeConversation);
  await page.evaluate(({ items, pending, enabled }) => {
    window.reads=0;
    const queryAll = document.querySelectorAll.bind(document);
    document.querySelectorAll = sel => {
      if (sel.includes('data-user-message') || sel.includes('data-message-author')) window.reads++;
      return queryAll(sel);
    };
    window.data = { 'rewind:conversation:/c/demo': {
      id:'/c/demo', title:'Fixture ChatGPT', url:location.href, updatedAt:1, items,
    } };
    window.pending = pending ? { conversationId:'/c/demo', item:items[0], createdAt:Date.now() } : null;
    window.jumpResults=[];window.takeCount=0;window.contentListeners=[];
    window.chrome = {
      storage:{ local: {
        get:async keys => {
          await Promise.resolve();
          const selected=keys==null?window.data:Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,window.data[k]]));
          return structuredClone(selected);
        },
        set:async values => {Object.assign(window.data,structuredClone(values));},
        remove:async key => {delete window.data[key];},
      } },
      runtime:{
        onMessage:{addListener:fn=>window.contentListeners.push(fn)},
        sendMessage:async message=>{
          if(message.type==='rewind:access')return {enabled};
          if(message.type==='rewind:snapshot'){
            const key='rewind:conversation:'+message.snapshot.id;
            const conversation=await window.mergeConversation(window.data[key],message.snapshot);
            window.data[key]=conversation;
            return {conversation};
          }
          if(message.type==='rewind:take-pending-jump'){
            window.takeCount++;const pending=window.pending;window.pending=null;return {pending};
          }
          if(message.type==='rewind:jump-result')window.jumpResults.push(message);
          return {};
        },
      },
    };
    window.sendToContent=message=>new Promise(resolve=>window.contentListeners[0](message,{},resolve));
  }, { items, pending, enabled });
  await page.addScriptTag({ path:path.resolve(root,source) });
  await page.waitForTimeout(100);
  return { page, context };
}
try {
  await check('no question DOM access, observer or pending lookup before consent or after revocation', async () => {
    const {page,context}=await contentPage({enabled:false});
    const inspect=()=>page.evaluate(()=>[window.reads,window.takeCount]);
    await page.evaluate(()=>window.renderMessages());
    await page.evaluate(()=>window.sendToContent({type:'rewind:get-outline'}));
    await page.waitForTimeout(520);
    assert.deepEqual(await inspect(),[0,0]);
    await page.evaluate(()=>window.sendToContent({type:'rewind:state',enabled:true}));
    await page.waitForFunction(()=>window.takeCount===1);
    await page.evaluate(()=>window.sendToContent({type:'rewind:state',enabled:false}));
    const stopped=await inspect();
    assert.ok(stopped[0]>0);
    await page.evaluate(()=>{
      history.pushState({},'', '/c/paused');
      window.renderMessages();
    });
    await page.waitForTimeout(1200);
    assert.deepEqual(await inspect(),stopped);
    await context.close();
  });
  await checkThreads(check, contentPage);
  if (process.env.REWIND_ORIGINAL_CONTENT) {
    await check('original code reproduces the offscreen first-question failure', async () => {
      const {page,context}=await contentPage({source:process.env.REWIND_ORIGINAL_CONTENT});
      const response=await page.evaluate(()=>window.sendToContent({type:'rewind:scroll-to',id:'msg-0'}));
      assert.equal(response.success,false);
      await context.close();
    });
  }
  await check('a text-only identity never highlights the wrong copy of a repeated question', async () => {
    const { page, context } = await contentPage();
    const item = await page.evaluate(async () => {
      document.body.innerHTML = '<div data-message-author-role="user">같은 질문</div>';
      const response = await window.sendToContent({type: 'rewind:get-outline'});
      return response.items.find(entry => entry.text === '같은 질문');
    });
    assert.ok(item.id.startsWith('fallback-text-'));
    await page.evaluate(() => {
      document.body.innerHTML = '<article><div data-message-author-role="user">같은 질문</div></article>';
    });
    const result = await page.evaluate(item => window.sendToContent({
      type: 'rewind:scroll-to', conversationId: '/c/demo', item,
    }), item);
    assert.equal(result.success, false);
    await context.close();
  });
  await check('a repeated question in view cannot steal a jump to the first turn', async () => {
    const { page, context } = await contentPage();
    await page.locator('[data-turn-key="msg-19"] div').evaluate(el => { el.textContent = 'Question 0'; });
    const response = await page.evaluate(item => window.sendToContent({
      type: 'rewind:scroll-to', conversationId: '/c/demo', item,
    }), { ...item(0), id: 'fallback-0-old-0' });
    assert.equal(response.success, true);
    assert.ok(await page.locator('[data-turn-key="msg-0"]').isVisible(), 'selected the wrong repeated question');
    await context.close();
  });
  await check('offscreen position zero is found and highlighted without repeated jumps', async () => {
    const {page,context}=await contentPage();
    const response=await page.evaluate(item=>window.sendToContent({type:'rewind:scroll-to',conversationId:'/c/demo',item}),item(0));
    assert.equal(response.success,true);
    const position=await page.locator('.thread-scroll-container').evaluate(el=>el.scrollTop);
    assert.ok(position<100);
    await page.waitForTimeout(1000);
    assert.equal(await page.locator('.thread-scroll-container').evaluate(el=>el.scrollTop),position);
    await context.close();
  });
  await check('offscreen middle question is found by a bounded directional search', async () => {
    const {page,context}=await contentPage();
    const response=await page.evaluate(item=>window.sendToContent({type:'rewind:scroll-to',conversationId:'/c/demo',item}),item(10));
    assert.equal(response.success,true);
    assert.ok(await page.getByText('Question 10',{exact:true}).isVisible());
    await context.close();
  });
  await check('pending jump from another conversation reaches first question exactly once', async () => {
    const {page,context}=await contentPage({pending:true});
    await page.waitForFunction(()=>window.jumpResults.length>0);
    assert.equal(await page.evaluate(()=>window.jumpResults[0].success),true);
    assert.equal(await page.evaluate(()=>window.takeCount),1);
    assert.equal(await page.locator('.thread-scroll-container').evaluate(el=>el.scrollTop),0);
    await context.close();
  });
  await check('SPA transition never saves the previous DOM under a new conversation ID', async () => {
    const {page,context}=await contentPage();
    await page.evaluate(()=>history.pushState({},'', '/c/new'));
    await page.evaluate(()=>window.sendToContent({type:'rewind:get-outline'}));
    await page.waitForTimeout(900);
    assert.equal(await page.evaluate(()=>window.data['rewind:conversation:/c/new']),undefined);
    await page.evaluate(()=>{window.prefix='New question';document.title='New conversation';window.renderMessages();});
    const response=await page.evaluate(()=>window.sendToContent({type:'rewind:get-outline'}));
    assert.equal(response.conversation.id,'/c/new');
    assert.ok(response.conversation.items.every(i=>i.text.startsWith('New question')));
    assert.ok((await page.evaluate(()=>window.data['rewind:conversation:/c/demo'].items)).every(i=>i.text.startsWith('Question')));
    await context.close();
  });
  await check('home page is excluded from the index', async () => {
    const {page,context}=await contentPage();
    await page.evaluate(()=>history.pushState({},'', '/'));
    const response=await page.evaluate(()=>window.sendToContent({type:'rewind:get-outline'}));
    assert.equal(response.conversation,null);
    assert.equal(await page.evaluate(()=>window.data['rewind:conversation:/']),undefined);
    await context.close();
  });

  await check('built side panel: title/question results, first-item navigation and seven-day history', async () => {
    const context=await browser.newContext({timezoneId:'Asia/Seoul'});
    const page=await context.newPage();
    page.setDefaultTimeout(3000);
    await page.setViewportSize({width: 320, height: 740});
    await page.route('http://rewind.test/**',route=>{
      const url=new URL(route.request().url());
      const file=path.join(root,'dist',url.pathname==='/'?'index.html':url.pathname.slice(1));
      const contentType=file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html';
      return route.fulfill({contentType,body:fs.readFileSync(file)});
    });
    await page.addInitScript(()=>{
      const event=()=>({addListener(){},removeListener(){}});
      const items=[{id:'zero',index:1,position:0,text:'첫 번째 질문',title:'첫 번째 질문'},
        {id:'one',index:2,position:2,text:'다른 질문',title:'다른 질문'}];
      const now=Date.now();const start=new Date(now);start.setHours(0,0,0,0);start.setDate(start.getDate()-6);
      let revision=0;
      window.data={
        'rewind:consent:v1':true,
        'rewind:conversation:/c/other':{id:'/c/other',title:'JDBC 공부',url:'https://chatgpt.com/c/other',updatedAt:now,items},
      };
      window.activeTab={id:7,url:'https://chatgpt.com/c/current',active:true};
      window.updates=[];window.messages=[];window.granted=true;window.historyReads=0; // A previous version required history.
      window.chrome={
        storage:{local:{get:async()=>window.data,set:async values=>{
          if(window.full) throw new Error('No storage left');
          Object.assign(window.data,values);
        },remove:async key=>delete window.data[key]},onChanged:event()},
        runtime:{onMessage:event(),sendMessage:async({type,values,remove=[],revision:expected})=>{
          if(type==='rewind:list')return {records:structuredClone(window.data),revision:String(revision)};
          if(type==='rewind:restore'){
            if(expected!==String(revision))return {committed:false};
            await chrome.storage.local.set(values);
            revision++;
            return {committed:true};
          }
          if(type==='rewind:write'){
            await chrome.storage.local.set(values);
            for(const key of remove)await chrome.storage.local.remove(key);
            revision++;
            return {committed:true};
          }
          throw new Error('Unexpected message: '+type);
        }},
        permissions:{contains:async()=>window.granted, request:async()=>!window.deny && (window.granted=true),
          remove:async()=>{window.granted=false;return true;}, onAdded:event(), onRemoved:event()},
        tabs:{query:async()=>[window.activeTab],update:async(id,change)=>{window.updates.push({id,...change});return window.activeTab;},
          sendMessage:async(id,message)=>{window.messages.push(message);return {conversation:{id:'/c/current',title:'Current',url:window.activeTab.url,items:[],updatedAt:now}};},
          onActivated:event(),onUpdated:event()},
        history:{onVisited:event(),onVisitRemoved:event(),search:async()=>{window.historyReads++;return [
          {url:'https://chatgpt.com/c/recent',title:'Recent',lastVisitTime:now-1000},
          {url:'https://chatgpt.com/c/boundary',title:'Boundary',lastVisitTime:start.getTime()},
          {url:'https://chatgpt.com/c/old',title:'Older history',lastVisitTime:start.getTime()-1},
        ];}},
      };
      window.chrome.storage.session=window.chrome.storage.local;
    });
    await page.goto('http://rewind.test/');
    await page.getByRole('searchbox').waitFor();
    assert.equal(await page.evaluate(()=>window.historyReads),0);
    const settings = page.getByRole('button',{name:'설정',exact:true});
    await settings.click();
    await page.getByRole('button',{name:'방문 기록 연결'}).click();
    await page.getByRole('button',{name:'닫기'}).click();
    await page.getByText('최근 방문', {exact:true}).waitFor();
    assert.equal(await page.locator('.conversation-card.unindexed').count(),2);
    await page.getByRole('searchbox').fill('JDBC');
    assert.equal(await page.locator('.search-result').count(),1);
    assert.ok(await page.getByText('JDBC 공부', {exact:true}).isVisible());
    await page.getByRole('searchbox').fill('첫 번째');
    assert.equal(await page.locator('.search-result').count(),1);
    const newPin=page.getByRole('button',{name:/^질문 고정/});
    await newPin.click();
    await page.getByLabel('별명',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'alias');
    await page.getByLabel('별명', {exact:true}).fill('취소할 내용');
    await page.keyboard.press('Escape');
    await newPin.click();
    const alias=page.getByLabel('별명',{exact:true});
    assert.equal(await alias.inputValue(),'');
    const note = page.getByLabel('메모',{exact:true});
    const text = '첫 줄 <input>\n둘째 줄 / 기록';
    assert.equal(await note.inputValue(),'');
    await note.fill(text);
    await alias.fill('다시 볼 SQL');
    const folder = page.getByLabel('폴더', {exact:true});
    const tags = page.getByLabel('태그', {exact:true});
    await folder.fill('공부');
    await tags.fill('DB, #정리, db');
    await page.evaluate(()=>{ window.full=true; });
    await page.getByRole('button',{name:'고정하기'}).click();
    await page.getByRole('alert').waitFor();
    assert.equal(await alias.inputValue(),'다시 볼 SQL');
    assert.equal(await note.inputValue(),text);
    assert.equal(await folder.inputValue(),'공부');
    assert.equal(await tags.inputValue(),'DB, #정리, db');
    await page.evaluate(()=>{ window.full=false; });
    await page.getByRole('button',{name:'고정하기'}).click();
    await page.getByRole('searchbox').fill('sql');
    await page.locator('.search-result').getByText('다시 볼 SQL').waitFor();
    assert.equal(await page.locator('.search-result').count(),1);
    await page.locator('.search-result').click();
    const pending=await page.evaluate(()=>window.data['rewind:pending-jump:7']);
    assert.equal(pending.item.position,0);
    assert.equal(pending.item.id,'zero');
    assert.ok(!JSON.stringify(pending).includes('둘째 줄'));
    assert.equal(await page.evaluate(()=>window.updates[0].url),'https://chatgpt.com/c/other');
    await page.getByRole('searchbox').fill('');
    assert.ok(await page.getByText('고정한 질문', {exact:true}).isVisible());
    const preview=page.locator('.pinned .note-preview');
    assert.equal(await preview.locator('input').count(),0);
    await page.setViewportSize({width:320, height:568});
    await preview.click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'note');
    assert.ok(await page.getByRole('button',{name:'저장',exact:true}).evaluate(el => {
      const rect = el.getBoundingClientRect();
      return document.elementFromPoint(rect.left + 8, rect.top + 8) === el;
    }), 'save is visible before scrolling in a short panel');
    assert.equal(await note.inputValue(),text);
    await note.fill('취소할 메모');
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:/^고정 편집/}).first().click();
    assert.equal(await note.inputValue(),text);
    assert.equal(await folder.inputValue(),'공부');
    assert.equal(await tags.inputValue(),'DB, 정리');
    await note.fill('인덱스 구조 다시 읽기');
    await alias.fill('데이터베이스 기초');
    await page.getByRole('button',{name:'저장',exact:true}).click();
    await page.getByText('데이터베이스 기초',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('searchbox').fill('인덱스 구조');
    await page.locator('.note-preview').click();
    assert.equal(await note.inputValue(),'인덱스 구조 다시 읽기');
    await note.fill('');
    await page.getByRole('button',{name:'저장', exact:true}).click();
    await page.getByText('검색 결과가 없어요.').waitFor();
    await page.getByRole('searchbox').fill('');
    await page.locator('.pinned').getByText('데이터베이스 기초').waitFor();
    assert.equal(await preview.count(),0);
    await page.getByRole('searchbox').fill('다른 질문');
    await newPin.click();
    assert.equal(await page.locator('datalist option[value="공부"]').count(),1);
    await note.fill('파일에서 제외할 메모');
    await page.getByRole('button',{name:'#정리',exact:true}).click();
    await page.getByRole('button',{name:'고정하기'}).click();
    await page.getByRole('searchbox').fill('');
    const byFolder=page.getByLabel('폴더로 필터링');
    const byTag=page.getByLabel('태그로 필터링');
    await byFolder.selectOption({label:'미분류'});
    assert.equal(await page.locator('.pinned').count(),1);
    assert.equal(await page.locator('details:has(.pin-filters) .count').textContent(),'1');
    const markdown = page.getByRole('button',{name:'마크다운 내보내기'});
    const saveFile = page.getByRole('button',{name:'파일 저장'});
    await markdown.click();
    assert.equal(await page.locator('.export-list input').count(),1);
    assert.equal(await page.getByLabel('대화 제목과 링크 포함').isChecked(),false);
    await page.getByLabel('대화 제목과 링크 포함').check();
    await page.getByLabel('메모 포함',{exact:true}).uncheck();
    const [filteredFile] = await Promise.all([page.waitForEvent('download'),saveFile.click()]);
    const filteredText = fs.readFileSync(await filteredFile.path(),'utf8');
    assert.match(filteredText,/다른 질문/);
    assert.match(filteredText,/https:\/\/chatgpt.com\/c\/other/);
    assert.doesNotMatch(filteredText,/첫 번째 질문|데이터베이스 기초|파일에서 제외할 메모/);
    await byTag.selectOption({label:'#DB'});
    await page.getByText('조건에 맞는 고정 질문이 없어요.').waitFor();
    assert.ok(await markdown.isDisabled());
    await page.getByRole('button',{name:'필터 초기화'}).click();
    assert.equal(await page.locator('.pinned').count(),2);
    await markdown.click();
    assert.equal(await page.locator('.export-list input:checked').count(),2);
    await page.getByRole('button',{name:'전체 해제'}).click();
    assert.ok(await saveFile.isDisabled());
    await page.locator('.export-list').getByText('데이터베이스 기초').click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const [oneFile] = await Promise.all([page.waitForEvent('download'),saveFile.click()]);
    const oneText = fs.readFileSync(await oneFile.path(),'utf8');
    assert.match(oneText,/데이터베이스 기초/);
    assert.doesNotMatch(oneText,/다른 질문|https:|파일에서 제외할 메모/);
    await byTag.selectOption({label:'#정리'});
    assert.equal(await page.locator('.pinned').count(),2);
    await byFolder.selectOption({label:'공부'});
    assert.equal(await page.locator('.pinned').count(),1);
    await page.locator('.pinned .pin').click();
    await folder.fill('프로젝트');
    await tags.fill('');
    await page.getByRole('button',{name:'저장',exact:true}).click();
    await byFolder.selectOption({label:'프로젝트'});
    await page.getByText('조건에 맞는 고정 질문이 없어요.').waitFor();
    await page.getByRole('button',{name:'필터 초기화'}).click();
    await page.getByRole('searchbox').fill('#정리');
    assert.equal(await page.locator('.search-result').count(),1);
    await page.locator('.result .pin').click();
    await page.getByRole('button',{name:'고정 해제',exact:true}).click();
    await page.getByRole('button',{name:'해제하고 메모 삭제',exact:true}).click();
    await page.getByRole('searchbox').fill('프로젝트');
    await page.locator('.search-result').getByText('데이터베이스 기초').waitFor();
    await page.getByRole('searchbox').fill('');
    await page.locator('.pinned .pin').click();
    await page.getByRole('button',{name:'고정 해제',exact:true}).click();
    await page.getByText('데이터베이스 기초',{exact:true}).waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>Object.keys(window.data).filter(k=>k.startsWith('rewind:pin:')).length),0);
    await page.getByRole('searchbox').fill('Older history');
    await page.getByRole('button',{name:/Older history/}).waitFor();
    await settings.click();
    await page.getByRole('button',{name:'연결 해제'}).click();
    await page.getByRole('button',{name:'닫기'}).click();
    await page.getByText('검색 결과가 없어요.').waitFor();
    const beforeDeny = await page.evaluate(()=>{window.deny=true;return window.historyReads});
    await settings.click();
    await page.getByRole('button',{name:'방문 기록 연결'}).click();
    await page.getByRole('alert').waitFor();
    await page.getByRole('button',{name:'닫기'}).click();
    assert.equal(await page.evaluate(()=>window.historyReads),beforeDeny);
    await page.getByRole('searchbox').fill('첫 번째');
    await page.locator('.search-result').waitFor();
    // Storage changes after preview must never overwrite an edit on this device.
    await settings.click();
    await page.getByRole('button',{name:'백업 파일 저장'}).click();
    const passphrase = '브라우저 테스트 전용 비밀번호';
    await page.getByLabel('백업 비밀번호',{exact:true}).fill(passphrase);
    await page.getByLabel('비밀번호 확인',{exact:true}).fill(passphrase);
    let downloads=0;
    page.on('download',()=>{downloads++});
    // This HTTP fixture has no Web Crypto. An encryption error must not start a plaintext download.
    await page.getByRole('button',{name:'암호화하여 저장'}).click();
    await page.getByRole('alert').filter({hasText:'암호화'}).waitFor();
    assert.equal(downloads,0);
    await page.getByLabel('비밀번호로 보호').uncheck();
    const [jsonFile] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button',{name:'암호화 없이 저장'}).click(),
    ]);
    const payload = JSON.parse(fs.readFileSync(await jsonFile.path(),'utf8'));
    const [chat] = payload.conversations;
    const {id,title,url} = chat;
    payload.pins = chat.items.map((item,i) => ({
      id,title,url,item,pinnedAt:123,alias:'가져온 별명 '+i,note:'내 메모',tags:['공부'],folder:'개발',
    }));
    const input = page.locator('input[type=file]');
    const submit = page.getByRole('button',{name:'복원하기',exact:true});
    const selectFile = () => input.setInputFiles({name:'backup.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(payload))});
    const original = await page.evaluate(()=>window.data);
    await input.setInputFiles({name:'truncated.json',mimeType:'application/json',buffer:Buffer.from([0xe0,0x90])});
    await page.getByRole('alert').filter({hasText:'JSON'}).waitFor();
    // Let Chrome read the file directly. Copying 16 MB over the Playwright
    // connection can exhaust the timeout before the upload handler even runs.
    const temp = fs.mkdtempSync(path.join(root, '.rewind-upload-'));
    try {
      const large = path.join(temp, 'large.json');
      fs.writeFileSync(large, Buffer.alloc(16*1024*1024+1));
      await input.setInputFiles(large);
      await page.getByRole('alert').filter({hasText:'16MB'}).waitFor();
    } finally {
      fs.rmSync(temp, {recursive:true, force:true});
    }
    assert.deepEqual(await page.evaluate(()=>window.data),original);
    await selectFile();
    await page.getByText('질문 0개 · 고정 2개',{exact:true}).waitFor();
    const prior = await page.evaluate(pin=>{
      const key = 'rewind:pin:'+JSON.stringify([pin.id,pin.item.id]);
      window.data[key] = {...pin,key,note:'보호할 메모'};
      return window.data;
    },payload.pins[0]);
    await submit.click();
    await page.getByText(/기록이 바뀌었어요/).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.data),prior);
    await page.getByText('질문 0개 · 고정 1개',{exact:true}).waitFor();
    await page.evaluate(()=>{window.full=true;});
    await submit.click();
    await page.getByRole('alert').filter({hasText:'저장 공간'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.data),prior);
    await page.evaluate(()=>{window.full=false;});
    await submit.click();
    await page.getByText('고정 1개를 복원했어요.').waitFor();
    await page.getByRole('button',{name:'닫기'}).click();
    await page.getByRole('searchbox').fill('보호할 메모');
    await page.locator('.search-result').getByText('가져온 별명 0').waitFor();
    await page.getByRole('searchbox').fill('내 메모');
    await page.locator('.search-result').getByText('가져온 별명 1').waitFor();
    assert.equal(await page.evaluate(()=>window.historyReads),beforeDeny);
    await context.close();
  });
  console.log(`Browser checks passed: ${results.length}`);
} finally { await browser.close(); }
