import { getRecords } from './lib/library';
import { useRef, useState } from 'react';
import { Dialog } from './Dialogs';
import { createBackup, type Backup } from './lib/backup';
import { downloadFile, localDay } from './lib/download';
import { decryptBackup, encryptBackup, MAX_JSON_BYTES, passwordHint, sizeError, validPassword } from './lib/encryptedBackup';

export type BackupRequest = { kind: 'create' } | { kind: 'unlock'; bytes: Uint8Array<ArrayBuffer> };
type Props = {
  request: BackupRequest;
  onClose: () => void;
  onSaved: (message: string) => void;
  onUnlocked: (file: Backup) => Promise<void>;
};

export function BackupDialog({ request, onClose, onSaved, onUnlocked }: Props) {
  const password = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const [protect, setProtect] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const creating = request.kind === 'create';

  async function save(secret: string) {
    const file = createBackup(await getRecords());
    if (!file.pins.length && !file.conversations.length) {
      onSaved('아직 백업할 기록이 없어요.');
      return;
    }
    const name = 'Rewind-backup-' + localDay(new Date(file.createdAt));
    if (protect) {
      const content = await encryptBackup(file, secret);
      downloadFile({ content, filename: name + '.rewind' }, 'application/octet-stream');
    } else {
      const content = JSON.stringify(file);
      if (new Blob([content]).size > MAX_JSON_BYTES) throw new RangeError(sizeError);
      downloadFile({ content, filename: name + '.json' }, 'application/json');
    }
    onSaved('대화 ' + file.conversations.length + '개와 고정 ' + file.pins.length +
      (protect ? '개를 암호화했어요.' : '개를 JSON 파일에 담았어요.'));
  }

  async function submit() {
    if (busy) return;
    const secret = password.current?.value ?? '';
    if (protect && (!secret || (creating && !validPassword(secret)))) {
      setError(creating ? passwordHint : '백업할 때 정한 비밀번호를 입력해 주세요.');
      password.current?.focus();
      return;
    }
    if (creating && protect && secret.normalize('NFC') !== confirmation.current?.value.normalize('NFC')) {
      setError('비밀번호가 일치하지 않아요. 다시 확인해 주세요.');
      confirmation.current?.select();
      return;
    }
    setError('');
    setBusy(true);
    if (password.current) password.current.value = '';
    if (confirmation.current) confirmation.current.value = '';
    try {
      if (request.kind === 'unlock') {
        await onUnlocked(await decryptBackup(request.bytes, secret));
      } else {
        await save(secret);
      }
    } catch (reason) {
      if (request.kind === 'unlock') {
        setError('비밀번호가 맞지 않거나 파일이 손상됐어요. 다시 확인해 주세요.');
      } else if (reason instanceof RangeError) {
        setError(sizeError);
      } else {
        setError(protect ? '암호화하지 못해 파일을 저장하지 않았어요. 다시 시도해 주세요.'
          : '백업 파일을 만들지 못했어요. 저장한 기록을 확인해 주세요.');
      }
      password.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  const action = creating ? (protect ? '암호화하여 저장' : '암호화 없이 저장') : '잠금 해제';
  return <Dialog title={creating ? '백업 파일 만들기' : '백업 잠금 해제'} busy={busy} onClose={onClose}>
    <form autoComplete="off" onSubmit={event => { event.preventDefault(); void submit(); }}>
      {creating && <label className="protection">
        <input type="checkbox" checked={protect} disabled={busy}
          onChange={event => { setError(''); setProtect(event.target.checked); }} />
        비밀번호로 보호
      </label>}
      {protect ? <>
        <p id="password-hint">{creating
          ? '12자 이상으로 정해 주세요. 비밀번호를 잊으면 이 파일을 복원할 수 없어요.'
          : '백업할 때 정한 비밀번호를 입력하면 복원할 내용을 확인할 수 있어요.'}</p>
        <label htmlFor="backup-password">백업 비밀번호</label>
        <input ref={password} id="backup-password" type="password" readOnly={busy}
          autoComplete={creating ? 'new-password' : 'off'} aria-describedby="password-hint" />
        {creating && <>
          <label htmlFor="backup-confirmation">비밀번호 확인</label>
          <input ref={confirmation} id="backup-confirmation" type="password" readOnly={busy} autoComplete="new-password" />
        </>}
      </> : <p>JSON 파일을 가진 사람은 누구나 질문과 메모를 읽을 수 있어요.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>취소</button>
        <button type="submit" className="primary" disabled={busy}>{busy ? '처리 중' : action}</button>
      </div>
    </form>
  </Dialog>;
}
