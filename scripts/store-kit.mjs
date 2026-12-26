import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

const read = file => fs.readFile(file,'utf8').then(s=>s.trim());
const {version} = JSON.parse(await read('package.json'));
const root = path.resolve('release','store-'+version);
const name = 'rewind-'+version+'.zip';
const bytes = await fs.readFile('release/'+name);
const extension = await JSZip.loadAsync(bytes,{checkCRC32:true});
const manifest = JSON.parse(await extension.file('manifest.json').async('string'));
const hash = createHash('sha256').update(bytes).digest('hex');
const out = new JSZip();
async function add(file,content) {
  await fs.writeFile(path.join(root,file),content);
  out.file(file,content,{createFolders:false,date:new Date('2000-01-01T00:00:00Z')});
}
const listing = await read('store/description.ko.txt');
const dashboard = JSON.parse(await read('store/dashboard.json'));
const reviewer = await read('store/reviewer.en.txt');
const privacy = await read('PRIVACY.md');
const checklist = await read('store/README.md');
assert.equal(version,manifest.version);
assert.ok(privacy.includes('버전 '+version) && checklist.includes(name));
assert.ok(Object.keys(extension.files).every(file =>
  /^(manifest\.json|index\.html|content\.js|background\.js|vault\.js|icons\/rewind-\d+\.png|assets\/[\w-]+\.(css|js))$/.test(file)));
assert.equal(manifest.manifest_version,3);
assert.ok(manifest.description.length<=132 && listing.length<=16000 && reviewer.length<=2000);
assert.deepEqual(Object.keys(dashboard.permissions).sort(),[...manifest.permissions,...manifest.optional_permissions,'host_permissions'].sort());
assert.deepEqual(manifest.content_scripts[0].matches, manifest.host_permissions);
assert.ok(manifest.host_permissions.every(pattern=>dashboard.permissions.host_permissions.includes(new URL(pattern).host)));
for(const host of manifest.host_permissions) assert.ok(privacy.includes(new URL(host).host));
for(const source of [listing,reviewer,privacy,checklist,JSON.stringify(dashboard)]) {
  assert.doesNotMatch(source,/trycloudflare|\/Users\/|rewind-demo-2026|TODO|FIXME|\u2014/i);
}
const media={};
for(const file of ['icon-128','01-pins','02-search','03-organize','04-markdown','05-backup','promo-440','promo-1400']) {
  const target = 'images/'+file+'.png';
  const image = await fs.readFile(path.join(root,target));
  const dims = {'icon-128':[128,128],'promo-440':[440,280],'promo-1400':[1400,560]};
  assert.deepEqual([image.readUInt32BE(16),image.readUInt32BE(20)],dims[file]??[1280,800]);
  if (file==='icon-128') assert.deepEqual(image,await extension.file(manifest.icons['128']).async('nodebuffer'));
  else assert.equal(image[25],2);
  media[file]='data:image/png;base64,'+image.toString('base64');
  out.file(target,image,{createFolders:false,date:new Date('2000-01-01T00:00:00Z')});
}
const esc = s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const inline = s=>esc(s).replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,'<a href="$2" rel="noreferrer">$1</a>')
  .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>');
// The two authored Markdown documents use paragraphs, headings, lists and one table.
function documentBody(markdown) {
  return markdown.split(/\n\n+/).map(block=>{
    if(block.startsWith('# ')) return '<h1>'+inline(block.slice(2))+'</h1>';
    if(block.startsWith('## ')) return '<h2>'+inline(block.slice(3))+'</h2>';
    if(block.startsWith('|')) return '<dl>'+block.split('\n').slice(2).map(row=>{
      const [,field,body]=row.split('|');
      return '<dt>'+inline(field)+'</dt><dd>'+inline(body)+'</dd>';
    }).join('')+'</dl>';
    if(/^(?:- |1\. )/.test(block)) {
      const list=block.startsWith('-')?'ul':'ol';
      return '<'+list+'>'+block.split('\n').map(line=>'<li>'+inline(line.replace(/^(?:- |\d+\. )/,'').replace('[ ] ',''))+'</li>').join('')+'</'+list+'>';
    }
    return '<p>'+inline(block)+'</p>';
  }).join('\n');
}
function html(title,body,script='') {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';img-src data:;script-src ${script?"'unsafe-inline'":"'none'"}">
    <title>${esc(title)}</title><style>
    *{box-sizing:border-box}body{margin:0;background:#f7f7fc;color:#212232;font:16px/1.75 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",sans-serif;letter-spacing:-.02em;word-break:keep-all;overflow-wrap:anywhere}
    main{max-width:850px;padding:24px 18px 52px;margin:auto}header,nav,.row{display:flex;align-items:center;gap:10px}
    header{font-size:24px;font-weight:750;letter-spacing:-.055em;margin-bottom:16px}header small{margin-left:auto;letter-spacing:0;font-size:13px;color:#5243cc}
    header img{width:44px;margin-left:-6px;margin-right:-6px}section,article,details{background:white;border:1px solid #e3e2f0;padding:clamp(16px,4vw,34px);border-radius:18px;margin:14px 0}
    h1,h2,h3,p{margin:0}h1{font-size:clamp(23px,4vw,31px);letter-spacing:-.05em;line-height:1.4}h2{font-size:21px;line-height:1.45;margin:28px 0 12px}h2:first-child{margin-top:0}h3,dt,summary{font-size:16px;font-weight:700}p,li{margin:10px 0}ul,ol{padding-left:21px}dd{margin:2px 0 16px}a{color:#5243cc}code{font-size:.9em}
    .muted,small{font-size:14px;color:#5f6078}pre{white-space:pre-wrap;margin:7px 0;font:inherit;line-height:1.65;font-size:15px;color:#424258;word-break:normal}
    .f+.f{border-top:1px solid #e9e9f5;margin-top:19px;padding-top:19px}.row{justify-content:space-between;margin-bottom:6px}
    button{border:none;font-family:inherit;font-size:13px;font-weight:600;color:#5243cc;padding:8px 13px;background:#f2f0ff;border-radius:9px;cursor:pointer}
    summary{cursor:pointer}details{padding-block:18px}figure{margin:0}figure img,.tiles img{width:100%;display:block;border-radius:12px}
    nav{justify-content:space-between;margin-top:12px}nav span{font-size:14px}
    .tiles{display:grid;align-items:center;gap:10px;grid-template-columns:2fr 3fr;margin-top:14px}footer{font-size:12px;color:#666680}
    </style></head><body><main><header><img alt="" src="${media['icon-128']}">Rewind<small>${version}</small></header>${body}</main>${script}</body></html>`;
}
const policy = html('Rewind 개인정보 처리방침','<article>'+documentBody(privacy)+'</article>');
const field = (label,content)=>`<div class="f"><div class="row"><h3>${esc(label)}</h3><button type="button" data-copy>복사</button></div><pre>${esc(content)}</pre></div>`;
const images=Object.keys(media).slice(1,6);
const titles=['질문 고정','검색','별명과 메모','마크다운 내보내기','백업과 복원'];
const gallery=`<figure>${images.map((key,i)=>`<div class="scene" ${i?'hidden':''}><img src="${media[key]}" alt="${titles[i]} 화면"></div>`).join('')}
  <nav aria-label="스토어 화면"><button type="button" data-step="-1">이전</button><span aria-live="polite" id="caption">1 / 5 · 질문 고정</span><button type="button" data-step="1">다음</button></nav></figure>`;
const fields=`<section>${field('이름',manifest.name)}${field('요약',manifest.description)}${field('상세 설명',listing)}</section>`;
const script=`<script>
  const slides=[...document.querySelectorAll('.scene')],labels=${JSON.stringify(titles)};
  let index=0;
  function show(step){index=(index+step+slides.length)%slides.length;
    slides.forEach((el,i)=>el.hidden=i!==index);
    document.getElementById('caption').textContent=(index+1)+' / '+slides.length+' · '+labels[index];
  }
  for(const b of document.querySelectorAll('[data-step]'))b.onclick=()=>show(Number(b.dataset.step));
  document.addEventListener('keydown',e=>{if(e.key==='ArrowRight')show(1);if(e.key==='ArrowLeft')show(-1)});
  for(const b of document.querySelectorAll('[data-copy]'))b.onclick=async()=>{
    const el=b.closest('.f').querySelector('pre');
    try{await navigator.clipboard.writeText(el.textContent);b.textContent='복사했어요'}
    catch{const range=document.createRange();range.selectNodeContents(el);const s=getSelection();s.removeAllRanges();s.addRange(range);b.textContent='직접 복사해 주세요'}
    setTimeout(()=>{b.textContent='복사'},2000)
  };
</script>`;
const tiles=`<details><summary>홍보 이미지 2장</summary><div class="tiles"><img alt="소형 타일" src="${media['promo-440']}"><img alt="대형 타일" src="${media['promo-1400']}"></div></details>`;
const review=html('Rewind 스토어 등록 자료',gallery+`<section><h1>Chrome 웹 스토어 등록 자료</h1>
  <p>한국어 · ${esc(dashboard.category)} · 제출 전 검토용</p>
  <p class="muted">공개 처리방침 주소, 저장 전 동의와 기록 보호 방법, 실제 로그인 환경을 확인한 뒤 제출하세요. 설치 파일은 ${name}입니다.</p>
  </section>`+tiles+`<details><summary>제출 전 확인과 데이터 신고 항목</summary>${documentBody(checklist)}</details>`+fields+
  `<details><summary>권한과 단일 목적</summary>${field('단일 목적',dashboard.purpose)}${Object.entries(dashboard.permissions).map(pair=>field(...pair)).join('')}${field('원격 코드 사용',dashboard.remoteCode)}</details>
   <details><summary>심사자용 영문 안내</summary>${field('Test instructions',reviewer)}</details>
   <details><summary>개인정보 처리방침</summary>${documentBody(privacy)}</details>
   <footer>${name} · SHA-256<br>${hash}</footer>`,script);
await add('review.html',review);
await add('privacy.html',policy);
await add('PRIVACY.md',privacy+'\n');
await add('README.md',checklist+'\n');
await add('reviewer.en.txt',reviewer+'\n');
await add('description.ko.txt',listing+'\n');
await add('dashboard.json',JSON.stringify({name:manifest.name,summary:manifest.description,...dashboard},null,2)+'\n');
await add('extension.sha256',hash+'  '+name+'\n');
const kit='release/rewind-'+version+'-store-kit.zip';
await fs.writeFile(kit,await out.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
console.log('Store kit:',kit,'Extension SHA-256:',hash);
