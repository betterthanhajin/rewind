import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conversationPath, readConversations } from '../src/lib/conversations.ts';
import { createPin, parseTags, pinChoices, pinKey, readPins, searchLibrary, pinIndex } from '../src/lib/pins.ts';

const first = {id: 'turn:0', text: '처음 질문', title: '처음 질문', position: 0, index: 1};
const other = {...first, id: 'turn:2', position: 2, index: 2};
const chat = {id: '/c/demo', title: '배포 계획', url: 'https://chatgpt.com/g/project/c/demo', updatedAt: 123, items: [first, other]};
const pin = createPin(chat, first, '  배포 절차 ', 100);

test('pin keys are scoped per conversation and question, independent from index writes', () => {
  const second = createPin({...chat, id:'/c/b', url:'https://chatgpt.com/c/b'}, first, '', 200);
  assert.notEqual(pin.key, second.key);
  assert.equal(pin.key, pinKey(chat.id, first.id));
  assert.equal(pin.alias, '배포 절차');
  const data = { [pin.key]: pin, [second.key]: second, 'rewind:conversation:/c/demo': chat };
  assert.deepEqual(readConversations(data), [chat]);
  delete data['rewind:conversation:/c/demo'];
  assert.deepEqual(readPins(data).map(p => p.key), [second.key, pin.key]);
  assert.equal(readPins(data)[1].item.position, 0);
  assert.equal(readPins(data)[1].url, chat.url);
  delete data[pin.key];
  assert.deepEqual(readPins(data).map(p => p.key), [second.key]);
});

test('pins must have a valid ChatGPT target and matching key', () => {
  for (const broken of [null, {}, {...pin, item: {...first, text: 3}}, {...pin, alias: false},
    {...pin, url: 'https://bad.test/c/demo'}, {...pin, url: 'https://chatgpt.com/c/wrong'},
    {...pin, item: {...first, id: 'wrong'}}]) {
    assert.deepEqual(readPins({[pin.key]:broken}), []);
  }
  assert.equal(conversationPath('http://chatgpt.com/c/demo'), null);
  assert.equal(conversationPath('https://chatgpt.com:9000/c/demo'), null);
  const [repaired] = readConversations({'rewind:conversation:/c/demo': {...chat, title: {}, url:'/c/demo'}});
  assert.equal(repaired.title, '제목 없는 대화');
  assert.equal(repaired.url, 'https://chatgpt.com/c/demo');
});

test('alias hits, text hits and conversation titles never duplicate a pin', () => {
  const keys = pinIndex([chat], [pin]);
  assert.deepEqual(searchLibrary([chat], keys, ' 배포 ').map(r => r.item?.id), [first.id]);
  assert.deepEqual(searchLibrary([chat], keys, '처음').map(r => r.item?.position), [0,2]);
  assert.equal(searchLibrary([chat], keys, '계획')[0].item, null);
  assert.equal(searchLibrary([], pinIndex([], [pin]), '절차')[0].item.position, 0);
  assert.deepEqual(searchLibrary([chat], keys, ' '), []);
});

test('fallback ID upgrades keep the pin on the same turn, even with repeated text', () => {
  const fallback = createPin(chat, {...first, id: 'fallback-0-old-0'}, 'FIRST', 20);
  const keys = pinIndex([chat], [fallback]);
  assert.equal(keys.get(pinKey(chat.id, first.id)).key, fallback.key);
  assert.equal(keys.has(pinKey(chat.id, other.id)), false);
  const result = searchLibrary([chat], keys, 'first');
  assert.equal(result.length, 1);
  assert.equal(result[0].item.id, first.id);
});

test('all migrated copies of a pin are removable together and the canonical alias wins', () => {
  const stale = createPin(chat, {...first, id:'fallback-0-old-0'}, '지난 별명', 300);
  const restored = pinIndex([chat], [stale, pin]);
  assert.equal(restored.size, 1);
  const only = restored.get(pin.key);
  assert.equal(only.alias, '배포 절차');
  assert.deepEqual(only.storageKeys.toSorted(), [pin.key, stale.key].toSorted());
});

test('pre-folder pins and malformed metadata stay searchable without rewriting storage', () => {
  const old = {...pin};
  delete old.folder;
  delete old.tags;
  for (const value of [old, {...old, folder: 17, tags: {bad: true}}]) {
    const [loaded] = readPins({[pin.key]: value});
    assert.equal(loaded.alias, '배포 절차');
    assert.equal(loaded.folder, '');
    assert.deepEqual(loaded.tags, []);
    assert.equal(loaded.item.position, 0);
  }
  assert.ok(!('folder' in old));
});

test('pin organization preserves display case and handles Korean, hashes and duplicates', () => {
  const organized = createPin(chat, first, pin.alias, 100, {
    folder:'  개인   프로젝트  ', tags: [' #React ', 'react', '웹 성능', '#', 'C#', '웹  성능', ''],
  });
  assert.equal(organized.folder, '개인 프로젝트');
  assert.deepEqual(organized.tags, ['React', '웹 성능', 'C#']);
  const [restored] = readPins({[organized.key]: {...organized, tags: [...organized.tags, 3, null]}});
  assert.deepEqual(restored, organized);
  assert.equal(restored.key, pin.key);
  assert.equal(restored.pinnedAt, 100);
});

test('folder and tag search returns the pinned turn once, including when the index is gone', () => {
  const tagged = createPin(chat, first, '배포 절차', 100, {folder:'배포 자료', tags:['배포', 'Typescript']});
  for (const chats of [[chat], []]) {
    const index = pinIndex(chats, [tagged]);
    for (const keyword of ['배포', '자료', 'typescript', '#TypeScript']) {
      assert.deepEqual(searchLibrary(chats, index, keyword).map(r=>r.item?.id), [first.id]);
    }
  }
});

test('tag input accepts hashtags, Korean punctuation and multi-word tags without splitting C#', () => {
  const tags = parseTags(' #프론트 #개발, 기획 자료，#C#、#개발, , # ');
  assert.deepEqual(tags, ['프론트', '개발', '기획 자료', 'C#']);
  const choices = pinChoices([{...pin, tags:['SQL'], folder:'개발'}, {...pin, tags:['sql'], folder:'개발'}, pin]);
  assert.deepEqual(choices, {folders:['개발'], tags:['SQL']});
});

test('Korean aliases, titles and questions from older records match decomposed or composed input', () => {
  const legacy = { ...pin, alias:'가나다'.normalize('NFD') };
  const sample = { ...chat, title: '웹사이트'.normalize('NFD'), items:[{...first,text:'인사말'.normalize('NFD')}] };
  const index = pinIndex([sample],[legacy]);
  for (const word of ['가나다', '웹사이트', '인사말']) {
    for (const form of ['NFC', 'NFD']) {
      assert.equal(searchLibrary([sample],index,word.normalize(form)).length, 1);
    }
  }
  assert.equal(legacy.alias,'가나다'.normalize('NFD'));
});

test('multiple lines of plain text stay on the pin, never on the jump target', () => {
  const note = '다시 볼 부분\n  <input>에 넣을 값\n마지막 줄';
  const saved = createPin(chat, first, '배포 절차', 100, { folder:'개발', tags:['QA'], note });
  const [restored] = readPins({[saved.key]:saved});
  assert.equal(restored.note, note);
  assert.equal(restored.folder, '개발');
  assert.deepEqual(restored.tags, ['QA']);
  assert.deepEqual(restored.item, first);
  assert.equal('note' in restored.item, false);
  assert.equal(createPin(chat, first, '', 100, {note:'  \n  '}).note, '');
});

test('a missing or invalid note does not hide existing pins or change their labels', () => {
  const legacy = {...pin, folder:'개발', tags:['QA']};
  delete legacy.note;
  for (const record of [legacy, {...legacy, note:{}}, {...legacy, note:21}]) {
    const [loaded] = readPins({[pin.key]:record});
    assert.deepEqual(loaded, {...legacy, note:''});
  }
  assert.ok(!('note' in legacy));
});

test('notes are searchable across ID upgrades without leaking into other identical questions', () => {
  const saved = createPin(chat, {...first, id:'fallback-0-old-0'}, '배포', 100,
    {note:'배포 전에\n' + '새로고침'.normalize('NFD') + ' 확인'});
  for (const chats of [[chat], []]) {
    const pins = pinIndex(chats, [saved]);
    for (const query of ['배포','새로고침']) {
      const matches = searchLibrary(chats, pins, query);
      assert.deepEqual(matches.map(result => result.item?.position), [0]);
    }
  }
});
