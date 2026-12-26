import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { createBackup } from '../src/lib/backup.ts';
import { createPin } from '../src/lib/pins.ts';
import { decryptBackup, encryptBackup, inspectBackupFile, MAX_FILE_BYTES } from '../src/lib/encryptedBackup.ts';

const password = '책방에서 만난 겨울 손님 2026';
const item = { id:'first', text:'첫 번째 비공개 질문', title:'첫 번째 비공개 질문', index:1, position:0 };
const chat = { id:'/c/private', url:'https://chatgpt.com/c/private', title:'기획 초안', items:[item], updatedAt:100 };
const pin = createPin(chat,item,'책방의 겨울',110,{note:'나만의 메모\n두 번째 줄',folder:'계획',tags:['기획']});
const backup = createBackup({['rewind:conversation:'+chat.id]:chat,[pin.key]:pin},120);
const json = new TextEncoder().encode(JSON.stringify(backup));

test('encrypted file protects all library fields and opens with the original Unicode password', async()=>{
  const bytes = await encryptBackup(backup,password);
  const parsed = inspectBackupFile(bytes.buffer,'backup.rewind');
  assert.equal(parsed.kind,'unlock');
  for(const value of [password,chat.title,chat.url,item.text,pin.alias,pin.note,pin.folder,'conversations']) {
    assert.equal(Buffer.from(bytes).includes(value),false);
  }
  assert.deepEqual(await decryptBackup(parsed.bytes,password.normalize('NFD')),backup);
  const another = await encryptBackup(backup,password);
  assert.notDeepEqual(bytes.slice(8,24),another.slice(8,24));
  assert.notDeepEqual(bytes.slice(24,36),another.slice(24,36));
  assert.notDeepEqual(bytes.slice(36),another.slice(36));
});

test('v1 bytes interoperate with Node AES-256-GCM and PBKDF2-SHA256', async()=>{
  const bytes = await encryptBackup(backup,password);
  assert.deepEqual([...bytes.slice(0,8)],[82,69,87,73,78,68,0,1]);
  const key = pbkdf2Sync(password,bytes.slice(8,24),600000,32,'sha256');
  const cipher = createDecipheriv('aes-256-gcm',key,bytes.slice(24,36));
  cipher.setAAD(bytes.slice(0,36));
  cipher.setAuthTag(bytes.slice(-16));
  const data = Buffer.concat([cipher.update(bytes.slice(36,-16)),cipher.final()]);
  assert.equal(data.toString('utf8'),JSON.stringify(backup));
});

test('wrong credentials, damaged or truncated backups and unknown versions never yield data', async()=>{
  const bytes = await encryptBackup(backup,password);
  await assert.rejects(decryptBackup(bytes,password+' '));
  await assert.rejects(decryptBackup(bytes.slice(0,-1),password));
  for (const index of [8,24,36,bytes.length-1]) {
    const damaged=bytes.slice();
    damaged[index]^=1;
    await assert.rejects(decryptBackup(damaged,password));
  }
  for (const index of [0,7]) {
    const unsupported=bytes.slice();
    unsupported[index]^=1;
    assert.throws(()=>inspectBackupFile(unsupported.buffer,'backup.rewind'));
  }
  assert.throws(()=>inspectBackupFile(bytes.slice(0,40).buffer,'backup.rewind'));
});

test('legacy JSON still loads, but plaintext cannot masquerade as an encrypted file', async()=>{
  assert.deepEqual(inspectBackupFile(json.buffer,'file.json'),{kind:'plain',file:backup});
  assert.throws(()=>inspectBackupFile(json.buffer,'file.rewind'));
  assert.throws(()=>inspectBackupFile(new ArrayBuffer(MAX_FILE_BYTES+1),'file.rewind'));
  assert.throws(()=>inspectBackupFile(new ArrayBuffer(16*1024*1024+1),'file.json'),/16MB/);
  for(const invalid of ['', '                ', '짧은 비밀번호']) {
    await assert.rejects(encryptBackup(backup,invalid));
  }
});
