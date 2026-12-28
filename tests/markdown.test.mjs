import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportMarkdown } from '../src/lib/markdown.ts';

const pin = {
  id: '/c/abc', title: '출시 계획', url: 'https://chatgpt.com/g/project/c/abc?utm_source=x#anchor',
  alias: '출시 점검', pinnedAt: 10, folder: '개발', tags: ['배포', 'QA'],
  note: '오전 리허설\r\n  준비물 확인\n\n저녁에 배포',
  item: { id: 'secret-id', title: '짧은 제목', text: '가'.repeat(110) + ' 마지막 문장' },
  storageKeys: ['절대 내보내지 않을 키'],
};
const date = new Date(2026, 0, 2, 0, 10);
const options = { notes: true, links: false };

test('exports full text in selection order with plain multiline notes and a local date', () => {
  const second = {...pin, alias:'다음 질문', note:'', folder:'', tags:[]};
  const { filename, content } = exportMarkdown([pin, second], options, date);
  assert.equal(filename,'Rewind-2026-01-02.md');
  assert.match(content, /^# Rewind/);
  assert.ok(content.includes(pin.item.text));
  assert.ok(content.indexOf('## 출시 점검') < content.indexOf('## 다음 질문'));
  assert.ok(content.includes('개발') && content.includes('#배포') && content.includes('#QA'));
  assert.match(content,/오전 리허설 {2}\n>   준비물 확인\n>\n> 저녁에 배포/);
  assert.equal(content.match(/\*\*메모\*\*/g)?.length,1);
  for (const secret of ['secret-id','절대 내보내지 않을 키','https://','/c/abc','짧은 제목']) assert.ok(!content.includes(secret));
});

test('note and source options are independent and only validated conversation URLs are linked', () => {
  const { content } = exportMarkdown([pin], {notes:false, links:true}, date);
  assert.ok(content.includes('https://chatgpt.com/g/project/c/abc'));
  assert.doesNotMatch(content,/리허설|저녁에|utm_source|#anchor/);
  for (const url of ['https://example.com/c/abc', 'https://chatgpt.com/c/other']) {
    assert.doesNotMatch(exportMarkdown([{...pin,url}],{...options,links:true},date).content, /https:/);
  }
});

test('plain content cannot become an image, HTML or extra heading in a Markdown reader', () => {
  const special = {...pin, alias:'한 줄\n## 제목', note:'![외부](https://example.com/i)\n<img src="x">\n# 문서\n~~~'};
  const {content}=exportMarkdown([special], options, date);
  assert.doesNotMatch(content,/!\[외부\]|<img|\n> # 문서|\n> ~~~/);
  assert.equal(content.match(/^## /gm)?.length,1);
  assert.ok(content.includes('외부'));
  assert.ok(content.includes('문서'));
});

test('unlabelled pins still have a heading, with no empty note or category rows', () => {
  const legacy = {...pin, alias:'', tags:[], folder:'', note:''};
  const {content} = exportMarkdown([legacy], options, date);
  assert.match(content,/^## 질문 1$/m);
  assert.doesNotMatch(content,/\*\*(폴더|태그|메모)\*\*|undefined/);
});
