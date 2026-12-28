import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackup, parseBackup, planRestore } from '../src/lib/backup.ts';
import { readConversations, STORAGE_PREFIX } from '../src/lib/conversations.ts';
import { createPin, readPins, pinKey } from '../src/lib/pins.ts';

const first = { id: 'first', text: '먼저 볼 것', title: '먼저 볼 것', position: 0, index: 1 };
const last = { ...first, id: 'last', position: 4, index: 2 };
const chat = { id: '/c/abc', title: '서점 열기', url: 'https://chatgpt.com/g/xyz/c/abc', updatedAt: 123, items: [first, last] };
const key = STORAGE_PREFIX + chat.id;
const pin = createPin(chat, first, '출시', 111, { folder: '기획', tags: ['검토', 'QA'], note: '첫 줄\n둘째 줄' });
const source = { [key]: chat, [pin.key]: pin };
const copy = (data = source) => parseBackup(JSON.stringify(createBackup(data, 999)));

test('backup contains only library fields and round-trips after a fresh install', () => {
  const data = { [key]: { ...chat, url: chat.url+'?private#id', extra:'secret' },
    [pin.key]: { ...pin, extra:'secret', item:{...first, extra:'secret'} },
    'rewind:history-enabled':true, 'rewind:pending-jump:2': { value:'secret' }, other:'secret' };
  const backup = copy(data);
  assert.doesNotMatch(JSON.stringify(backup), /history-enabled|pending-jump|secret|private|rewind:pin:/);
  assert.equal(backup.createdAt,999);
  assert.deepEqual(backup.conversations,[chat]);
  const { writes, added, skipped } = planRestore({}, backup);
  assert.deepEqual(added,{questions:2,pins:1});
  assert.deepEqual(skipped,{questions:0,pins:0});
  assert.deepEqual(writes,source);
  assert.deepEqual(planRestore(writes, backup).writes,{});
});

test('merge missing turns by ID and preserve local titles, notes, tags and unrelated settings', () => {
  const middle = { ...first, id: 'middle', position: 2, index: 2 };
  const local = { [key]: { ...chat, title:'현재 제목', updatedAt:200, items:[first,middle] },
    [pin.key]: { ...pin, note:'현재 메모', alias:'현지 별명', tags:['책방'] }, 'rewind:history-enabled':true };
  const before = structuredClone(local);
  const { writes, added, skipped } = planRestore(local,copy());
  assert.deepEqual(added,{questions:1,pins:0});
  assert.deepEqual(skipped,{questions:1,pins:1});
  assert.deepEqual(Object.keys(writes),[key]);
  const merged = { ...local,...writes };
  assert.deepEqual(readConversations(merged),[{...local[key],items:[first,middle,{...last,index:3}]}]);
  assert.deepEqual(readPins(merged),[local[pin.key]]);
  assert.deepEqual(local,before);
  assert.deepEqual(planRestore(merged,copy()).writes,{});
});

const unnumbered = (...ids) => ids.map((id, i) => ({ id, text: id, title: id, position: null, index: i + 1 }));
const questionIds = items => items.map(item => item.id);

test('partial restore places missing unnumbered turns around shared IDs and re-exports that order', () => {
  const local = { [key]: { ...chat, items: unnumbered('B', 'D') } };
  const backup = copy({ [key]: { ...chat, items: unnumbered('A', 'B', 'C', 'D', 'E', 'F') } });
  const { writes, added, skipped } = planRestore(local, backup);
  const merged = { ...local, ...writes };
  assert.deepEqual(added, { questions: 4, pins: 0 });
  assert.deepEqual(skipped, { questions: 2, pins: 0 });
  assert.deepEqual(questionIds(readConversations(merged)[0].items), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(questionIds(copy(merged).conversations[0].items), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(planRestore(merged, backup).writes, {});
});

test('partial restore keeps local turn order and content when backup anchors disagree', () => {
  const [c, x, a] = unnumbered('C', 'X', 'A');
  const edited = { ...a, text: 'Edited locally', title: 'Edited locally' };
  const local = { [key]: { ...chat, items: [c, x, edited] } };
  const backup = copy({ [key]: { ...chat, items: unnumbered('A', 'B', 'C', 'D') } });
  const { writes } = planRestore(local, backup);
  const [result] = readConversations({ ...local, ...writes });
  assert.deepEqual(questionIds(result.items), ['B', 'C', 'X', 'A', 'D']);
  assert.deepEqual(result.items[3], { ...edited, index: 4 });
});

test('numbered turns keep sorting by position while unnumbered turns use shared IDs', () => {
  const [a, c] = unnumbered('A', 'C');
  const [, b] = unnumbered('A', 'B');
  const middle = { ...first, id: 'middle', position: 2 };
  const local = { [key]: { ...chat, items: [last, a, c] } };
  const backup = copy({ [key]: { ...chat, items: [first, middle, last, a, b, c] } });
  const { writes } = planRestore(local, backup);
  assert.deepEqual(questionIds(writes[key].items), ['first', 'middle', 'last', 'A', 'B', 'C']);
});

test('same question can recover a missing pin but an existing pin always wins', () => {
  assert.deepEqual(planRestore({[key]:chat},copy()).writes,{[pin.key]:pin});
  assert.deepEqual(planRestore({[pin.key]:pin},copy()).writes,{[key]:chat});
  assert.deepEqual(planRestore({},copy({[pin.key]:pin})).writes,{[pin.key]:pin});
  const edited = {...first,text:'내용이 바뀐 질문'};
  assert.deepEqual(planRestore({[key]:{...chat,items:[edited,last]}},copy()).writes,{});
});

test('temporary turn IDs and stable IDs do not duplicate a question or lose its local memo', () => {
  const item = {...first, id:'fallback-0-old-0'};
  const previous = createPin(chat,item,'이전 이름',11,{note:'기존 메모'});
  const older = { [key]:{...chat,items:[item,last]}, [previous.key]:previous };
  assert.deepEqual(planRestore(older, copy()).writes, {});
  assert.deepEqual(planRestore(source, copy(older)).writes, {});
  const migrated = copy({[key]:chat,[previous.key]:previous});
  assert.equal(migrated.pins[0].item.id, first.id);
  assert.equal(planRestore({},migrated).writes[pinKey(chat.id,first.id)].note, '기존 메모');
});

test('reject bad files, unsupported versions, unsafe links, unexpected fields and partial corruption', () => {
  for (const text of ['{', 'null', '# Rewind', '[]','{"format":"rewind","version":1}']) {
    assert.throws(()=>parseBackup(text));
  }
  for (const change of [
    b=>b.format='other', b=>b.version=2, b=>b.createdAt=1e20, b=>b.conversations[0].url='https://other.test/c/abc',
    b=>b.pins[0].url='https://chatgpt.com/c/wrong', b=>b.pins[0].url+='?secret', b=>b.pins[0].item.position=-1,
    b=>b.conversations[0].items[1].text=3, b=>b.conversations[0].items.push(first), b=>b.pins.push(b.pins[0]),
    b=>b.conversations.push(chat), b=>b.pins[0].tags=[null], b=>b.pins[0].note={}, b=>b.pins[0].key='rewind:history-enabled',
    b=>b.pins[0].item.text='다른 질문', b=>b.conversations[0].items[0].extra='unexpected', b=>b['rewind:pending-jump:7']=true,
  ]) {
    const candidate = copy();
    change(candidate);
    assert.throws(()=>parseBackup(JSON.stringify(candidate)),String(change));
  }
});

test('orphan pins and missing metadata from legacy records still work without leaking storage keys', () => {
  const old = {...pin};
  delete old.note;
  delete old.folder;
  delete old.tags;
  const recovered = planRestore({},copy({[pin.key]:old})).writes;
  assert.deepEqual(readPins(recovered),[{...pin,note:'',tags:[],folder:''}]);
  const occupied = {[pin.key]:null};
  assert.deepEqual(planRestore(occupied,copy({[pin.key]:old})).writes,{});
});
