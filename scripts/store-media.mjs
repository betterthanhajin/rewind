// Render the packaged extension in an isolated Chrome profile with synthetic questions.
import { chromium } from 'playwright';
import JSZip from 'jszip';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createPin } from '../src/lib/pins.ts';
import { STORAGE_PREFIX } from '../src/lib/conversations.ts';

const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
const root = path.resolve('release', 'store-' + version);
const images = path.join(root, 'images');
const archive = await JSZip.loadAsync(await fs.readFile(`release/rewind-${version}.zip`), { checkCRC32:true });
const temp = await fs.mkdtemp(path.resolve('release', 'media-'));
const extension = path.join(temp, 'extension');
const asset = async name => fs.readFile(path.join(extension,name));
const logo = await fs.readFile('src/assets/rewind.svg','utf8');
const data = (type,bytes) => 'data:image/'+type+';base64,'+bytes.toString('base64');

function conversation(slug, title, days, questions) {
  const id = '/c/'+slug;
  return { id, title, url:'https://chatgpt.com'+id, updatedAt:Date.now()-days*86400000,
    items:questions.map((text,i) => ({ id:'turn-'+i, index:i+1, position:2*i, text, title:text })) };
}
const book = conversation('book','동네 책방 웹사이트 기획',0,[
  '책방 첫 화면에는 어떤 내용을 담을까요?',
  '주인장의 추천사를 책 표지 옆에 넣고 싶어요.',
  '북토크 신청 폼에는 어떤 항목이 필요할까요?',
  '모바일에서 책 표지 비율을 유지하려면 어떻게 해야 하나요?',
  '배포 전에 확인할 항목을 정리해 주세요.',
]);
const kyoto = conversation('kyoto','교토의 작은 책방과 카페',1,[
  '교토에서 걸어서 들를 수 있는 책방을 추천해 주세요.',
  '비 오는 날에 가기 좋은 찻집도 있을까요?',
  '책방 세 곳을 들르는 산책 코스를 짜 주세요.',
]);
const reading = conversation('club','첫 독서 모임 준비',3,[
  '독서 모임에서 처음 만난 사람들과 어떻게 대화를 시작할까요?',
  '북토크에 초대한 작가에게 건넬 첫 질문을 고민하고 있어요.',
  '참가자들에게 보낼 안내문을 다듬어 주세요.',
]);
const photo = conversation('camera','필름 카메라로 여행 담기',5,[
  '흐린 날에는 어떤 필름이 좋아요?', '역광에서는 노출을 어떻게 맞추나요?',
]);
const fixture = [book,kyoto,reading,photo];
const pins = [
  createPin(book,book.items[4],'배포 체크리스트',book.updatedAt,{folder:'개발',tags:['출시','확인 목록'],note:'휴대폰에서 북토크 신청까지 직접 해 보기.'}),
  createPin(kyoto,kyoto.items[2],'교토 책방 산책',kyoto.updatedAt,{folder:'여행',tags:['교토','책방']}),
  createPin(reading,reading.items[1],'작가에게 묻고 싶은 것',reading.updatedAt,{folder:'독서',tags:['모임']}),
];
const slides = [
  ['01-pins','그때 그 질문으로','바로 돌아가세요','ChatGPT에서 다시 볼 질문을 고정해 두세요.<br>고정 목록에서 누르면 원래 질문이 보여요.'],
  ['02-search','메모 속 단어로도','찾을 수 있어요','‘북토크’로 검색해 보세요.<br>질문과 별명, 메모, 대화 제목을 함께 찾아요.'],
  ['03-organize','다시 볼 이유를','적어 두세요','질문에 별명과 메모를 남겨 보세요.<br>폴더와 태그로 모아 볼 수도 있어요.'],
  ['04-markdown','필요한 질문만','문서로 남기세요','고른 질문을 마크다운 파일로 저장해요.<br>메모와 대화 링크는 따로 선택할 수 있어요.'],
  ['05-backup','기기를 바꿀 때는','백업을 챙기세요','비밀번호로 백업 파일을 보호하고<br>새 기기에서 질문과 메모를 복원하세요.'],
];
let context;
try {
  await fs.mkdir(images,{recursive:true});
  for(const entry of Object.values(archive.files)) {
    const file = path.resolve(extension,entry.name);
    assert.ok(file.startsWith(extension+path.sep) && !entry.dir);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,await entry.async('nodebuffer'));
  }
  const manifest = JSON.parse(await asset('manifest.json'));
  assert.equal(manifest.version,version);
  const icon = await asset(manifest.icons['128']);
  await fs.writeFile(path.join(images,'icon-128.png'),icon);
  context = await chromium.launchPersistentContext(path.join(temp,'profile'),{
    channel:'chromium', headless:true, executablePath:process.env.REWIND_CHROMIUM,
    viewport:{width:408,height:632}, deviceScaleFactor:2,locale:'ko-KR', timezoneId:'Asia/Seoul',
    args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--no-first-run'],
  });
  context.setDefaultTimeout(10000);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const panel = context.pages()[0] ?? await context.newPage();
  const errors = [];
  context.on('weberror',e=>errors.push(e.error().message));
  await context.route('https://**/*',route=>{
    if (route.request().url() !== book.url) return route.abort();
    const html = book.items.map(q=>`<article data-turn-key="${q.id}" data-testid="conversation-turn-${q.position}"><div data-message-author-role="user">${q.text}</div></article>`).join('');
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<title>${book.title}</title>${html}`});
  });
  const url = new URL(manifest.side_panel.default_path,worker.url());
  const seed = Object.fromEntries([...fixture.map(c=>[STORAGE_PREFIX+c.id,c]),...pins.map(pin=>[pin.key,pin])]);
  await worker.evaluate(data=>chrome.storage.local.set(data),seed);
  await panel.goto(url.href);
  await panel.getByRole('button',{name:'동의하고 시작'}).click();
  await panel.getByRole('searchbox').waitFor();
  const tab = await context.newPage();
  await tab.goto(book.url);
  await tab.bringToFront();
  await panel.locator('.outline .question').first().waitFor();
  await panel.locator('.pinned').getByText('배포 체크리스트').waitFor();

  const captures=[];
  async function capture() {
    await panel.mouse.move(0,0);
    await panel.evaluate(async()=>{
      await document.fonts.ready;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    assert.ok(await panel.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const bytes=await panel.screenshot({animations:'disabled',caret:'hide'});
    captures.push(data('png',bytes));
  }
  await capture();
  const search=panel.getByRole('searchbox');
  await search.fill('북토크');
  await panel.locator('.note-preview mark').first().waitFor();
  await capture();
  await search.fill('');
  await panel.locator('.pinned .pin').first().click();
  await panel.locator('#note').waitFor();
  await capture();
  await panel.keyboard.press('Escape');
  await panel.getByRole('button',{name:'마크다운 내보내기'}).click();
  await panel.locator('.export-list input').nth(1).uncheck();
  await capture();
  await panel.keyboard.press('Escape');
  await panel.getByRole('button',{name:'설정', exact:true}).click();
  await panel.getByRole('button',{name:'백업 파일 저장'}).click();
  await panel.locator('#backup-password').waitFor();
  await capture();
  assert.equal(captures.length,slides.length);
  assert.deepEqual(errors,[]);
  await tab.close();
  const canvas=await context.newPage();
  async function render(name,width,height,html) {
    await canvas.setViewportSize({width,height});
    await canvas.setContent(`<!doctype html><html lang="ko"><meta charset="utf-8"><style>
      *{box-sizing:border-box}body{margin:0;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",system-ui,sans-serif}
    </style>${html}</html>`);
    await canvas.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode()))});
    assert.ok(await canvas.evaluate(()=>[...document.querySelectorAll('h1, p')].every(el=>el.scrollWidth<=el.clientWidth)));
    const bytes=await canvas.screenshot({path:path.join(images,name+'.png'),scale:'css'});
    assert.equal(bytes.readUInt32BE(16),width);
    assert.equal(bytes.readUInt32BE(20),height);
    assert.equal(bytes[25],2,'Expected an opaque RGB PNG');
  }
  for (const [i,[name,first,second,detail]] of slides.entries()) {
    await render(name,1280,800,`
      <style>
        body {min-height:100vh;background:radial-gradient(ellipse at 2% 3%,white 0%,#f6f5ff 42%,#dedaff 82%,#c2baff);color:#201c38}
        .brand {position:absolute;top:78px;left:88px;display:flex;align-items:center;gap:14px;font:720 36px system-ui;letter-spacing:-1.8px}
        .brand svg {width:48px;height:48px}
        h1,p{margin:0;width:603px;position:absolute;left:86px;white-space:nowrap}
        h1{font-size:68px;top:264px;line-height:1.2;letter-spacing:-2.4px;font-weight:740}
        h1 span{color:#5243cc}
        p{font-size:26px;top:470px;letter-spacing:-.6px;line-height:1.58;color:#534e6e;font-weight:450}
        .panel{display:block;width:464px;position:absolute;top:50%;transform:translateY(-50%);right:104px;
          box-shadow:0 45px 90px -16px #26147740,0 7px 22px #251b7c19;border-radius:20px}
        .steps{position:absolute;bottom:84px;left:90px;display:flex;gap:8px}
        i{height:6px;border-radius:3px;width:26px;background:#d4cffe}
        i:nth-child(${i+1}){background:#6351df;width:53px}
      </style>
      <svg viewBox="0 0 1280 800" style="position:absolute;inset:0">
        <defs><linearGradient id="ray" x1="0" y1="0" x2=".8" y2=".95"><stop stop-color="#cdc6ff"/><stop offset="1" stop-color="#8170fb"/></linearGradient></defs>
        ${[0,1,2].map((_,j)=>`<path transform="translate(${j*205} 0)" opacity="${[.37,.55,.85][j]}" fill="url(#ray)" d="M677 388 Q605 430 677 478 L1300 932 V-60Z"/>`).join('')}
      </svg>
      <div class="brand">${logo} Rewind</div>
      <h1>${first}<br><span>${second}</span></h1><p>${detail}</p>
      <div class="steps"><i></i><i></i><i></i><i></i><i></i></div>
      <img class="panel" src="${captures[i]}">`);
  }
  for(const [width,height] of [[440,280],[1400,560]]) {
    const offset=(width/height)*140;
    await render('promo-'+width,width,height,`<svg width="${width}" height="${height}" viewBox="${-offset} -140 ${offset*2} 280">
      <defs>
        <linearGradient id="night" x1="0" y1="0" x2=".92" y2=".85"><stop stop-color="#9d90ff"/><stop offset=".55" stop-color="#6b56ed"/><stop offset="1" stop-color="#4738bc"/></linearGradient>
        <linearGradient id="edge" x1="1" y1="0" x2=".3" y2=".65"><stop stop-color="#fafaff" stop-opacity=".05"/><stop offset="1" stop-color="#e5dfff" stop-opacity=".82"/></linearGradient>
        <path id="arrow" d="M-58 -16 L29 -76 Q55 -93 55 -62 V62 Q55 93 29 76 L-58 16 Q-80 0 -58 -16Z"/>
        <filter id="depth" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="3" dy="8" stdDeviation="9" flood-color="#281785" flood-opacity=".26"/></filter>
      </defs>
      <rect x="${-offset}" y="-140" width="${offset*2}" height="280" fill="url(#night)"/>
      ${[3.8,3.14,2.54,2.03,1.57].map((s,i)=>`<use href="#arrow" transform="translate(${4+i*5} 0) scale(${s})" fill="url(#edge)" opacity=".28" stroke="#ffffff" stroke-width=".38"/>`).join('')}
      <g transform="translate(-1 0) scale(.92)" filter="url(#depth)">
        <use href="#arrow" x="47" fill="#d5d0ff"/><use href="#arrow" x="-33" fill="#fff"/>
      </g></svg>`);
  }
  console.log('PASS 5 screenshot compositions from packaged extension, store icon and 2 promo tiles',images);
} finally {
  await context?.close();
  await fs.rm(temp,{recursive:true,force:true});
}
