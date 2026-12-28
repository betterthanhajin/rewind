import { parseBackup, type Backup } from './backup.ts';

// v1: "REWIND", NUL, version, 16-byte salt, 12-byte IV, ciphertext and 16-byte tag.
// The version fixes the algorithms and work factor. Never take them from an input file.
const magic = new TextEncoder().encode('REWIND');
const prefix = new Uint8Array([...magic, 0, 1]);
const ivStart = prefix.length + 16;
const headerLength = ivStart + 12;
const tagLength = 16;
export const MAX_JSON_BYTES = 16 * 1024 * 1024;
export const MAX_FILE_BYTES = headerLength + MAX_JSON_BYTES + tagLength;
export const sizeError = '백업할 수 있는 기록의 크기는 최대 16MB예요.';
export const passwordHint = '비밀번호를 12자 이상 입력해 주세요.';

type Bytes = Uint8Array<ArrayBuffer>;
type FileContents = { kind: 'plain'; file: Backup } | { kind: 'unlock'; bytes: Bytes };

export function validPassword(password: string) {
  return Array.from(password.normalize('NFC').trim()).length >= 12;
}

function validateHeader(bytes: Bytes) {
  if (bytes.length <= headerLength + tagLength || bytes.length > MAX_FILE_BYTES ||
    !prefix.every((value, i) => bytes[i] === value)) throw new Error('Invalid Rewind file');
}

export function inspectBackupFile(buffer: ArrayBuffer, name: string): FileContents {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > MAX_FILE_BYTES) throw new RangeError(sizeError);
  if (name.toLowerCase().endsWith('.rewind') || magic.every((value, i) => bytes[i] === value)) {
    validateHeader(bytes);
    return { kind: 'unlock', bytes };
  }
  if (bytes.length > MAX_JSON_BYTES) throw new RangeError(sizeError);
  return { kind: 'plain', file: parseBackup(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
}

async function deriveKey(password: string, salt: Bytes, usage: 'encrypt' | 'decrypt') {
  const raw = new TextEncoder().encode(password.normalize('NFC'));
  try {
    const material = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
      material, { name: 'AES-GCM', length: 256 }, false, [usage],
    );
  } finally {
    raw.fill(0);
  }
}

function params(header: Bytes) {
  return { name: 'AES-GCM', iv: header.subarray(ivStart), additionalData: header, tagLength: tagLength * 8 };
}

export async function encryptBackup(file: Backup, password: string) {
  if (!validPassword(password)) throw new Error(passwordHint);
  const header = new Uint8Array(headerLength);
  header.set(prefix);
  crypto.getRandomValues(header.subarray(prefix.length));
  const plain = new TextEncoder().encode(JSON.stringify(file));
  try {
    if (plain.length > MAX_JSON_BYTES) throw new RangeError(sizeError);
    const key = await deriveKey(password, header.subarray(prefix.length, ivStart), 'encrypt');
    const cipher = await crypto.subtle.encrypt(params(header), key, plain);
    const bytes = new Uint8Array(header.length + cipher.byteLength);
    bytes.set(header);
    bytes.set(new Uint8Array(cipher), header.length);
    return bytes;
  } finally {
    plain.fill(0);
  }
}

export async function decryptBackup(bytes: Bytes, password: string) {
  validateHeader(bytes);
  const header = bytes.slice(0, headerLength);
  const key = await deriveKey(password, header.subarray(prefix.length, ivStart), 'decrypt');
  const plain = new Uint8Array(await crypto.subtle.decrypt(params(header), key, bytes.subarray(headerLength)));
  try {
    return parseBackup(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } finally {
    plain.fill(0);
  }
}
