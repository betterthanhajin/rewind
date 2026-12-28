import { commitRestore, getRecords, getSnapshot, send } from './lib/library';
import { useRef, useState } from 'react';
import { Dialog } from './Dialogs';
import { Icon } from './Icon';
import { planRestore, type Backup } from './lib/backup';
import { inspectBackupFile, MAX_FILE_BYTES, sizeError } from './lib/encryptedBackup';
import { BackupDialog, type BackupRequest } from './BackupDialog';
import type { useHistory } from './useHistory';

type Preview = { file: Backup; plan: ReturnType<typeof planRestore> };
type Props = {
  history: ReturnType<typeof useHistory>;
  onClose: () => void;
  refresh: () => Promise<void>;
};

export function Settings({ history, onClose, refresh }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [request, setRequest] = useState<BackupRequest | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  function begin() {
    setError('');
    setStatus('');
    setBusy(true);
  }

  async function review(file: Backup) {
    try {
      const plan = planRestore(await getRecords(), file);
      setPreview({ file, plan });
    } catch {
      setError('이 기기의 기록을 읽지 못해 복원을 중단했어요.');
    } finally {
      setRequest(null);
    }
  }

  async function inspect(upload: File) {
    begin();
    try {
      if (upload.size > MAX_FILE_BYTES) throw new RangeError(sizeError);
      const contents = inspectBackupFile(await upload.arrayBuffer(), upload.name);
      if (contents.kind === 'unlock') setRequest(contents);
      else await review(contents.file);
    } catch (reason) {
      setError(reason instanceof RangeError ? sizeError : '파일을 읽을 수 없어요. Rewind 백업(.rewind)이나 JSON 파일을 선택해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  async function restore({ file, plan }: Preview) {
    if (!Object.keys(plan.writes).length) return;
    begin();
    try {
      // Another panel or a ChatGPT tab could have saved a change during review.
      const { records, revision } = await getSnapshot();
      const next = planRestore(records, file);
      const changed = JSON.stringify(next) !== JSON.stringify(plan);
      if (changed || !await commitRestore(next.writes, revision)) {
        const latest = changed ? next : planRestore(await getRecords(), file);
        setPreview({ file, plan: latest });
        setError('이 기기의 기록이 바뀌었어요. 복원할 내용을 다시 확인해 주세요.');
        return;
      }
      setPreview(null);
      const { questions, pins } = next.added;
      const counts = [questions && '질문 ' + questions + '개', pins && '고정 ' + pins + '개'];
      setStatus(counts.filter(Boolean).join('와 ') + '를 복원했어요.');
      await refresh();
    } catch {
      setError('복원하지 못했어요. Chrome 저장 공간을 확인하고 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  if (request) return <BackupDialog request={request} onClose={() => setRequest(null)}
    onSaved={message => { setRequest(null); setStatus(message); }} onUnlocked={review} />;

  if (preview) {
    const { added, skipped } = preview.plan;
    const empty = !added.questions && !added.pins;
    const cancel = () => { setPreview(null); setError(''); };
    return <Dialog key="restore" title="복원할 내용 확인" onClose={cancel} busy={busy}>
      <p>{new Date(preview.file.createdAt).toLocaleString('ko-KR', { dateStyle: 'long', timeStyle: 'short' })} 백업</p>
      <h3>새로 추가할 기록</h3>
      <p className="excerpt">질문 {added.questions}개 · 고정 {added.pins}개</p>
      <h3>건너뛸 기록</h3>
      <p>질문 {skipped.questions}개 · 고정 {skipped.pins}개</p>
      <p>같은 질문이나 고정이 있으면 이 기기의 기록을 유지해요. 별명과 메모도 덮어쓰지 않아요.</p>
      {empty && <p role="status">추가할 기록이 없어요.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="secondary" disabled={busy} onClick={cancel}>{empty ? '돌아가기' : '취소'}</button>
        <button className="primary" disabled={empty || busy} onClick={() => void restore(preview)}>
          {busy ? '복원 중' : '복원하기'}
        </button>
      </div>
    </Dialog>;
  }

  return <Dialog key="settings" title="설정" onClose={onClose} busy={busy}>
    <h3>백업과 복원</h3>
    <p>저장한 모든 질문과 대화 제목, 주소, 별명, 메모, 폴더, 태그를 한 파일에 담아요.</p>
    <div className="actions backup-actions">
      <button className="secondary" disabled={busy} onClick={() => {
        setStatus(''); setError(''); setRequest({ kind: 'create' });
      }}>백업 파일 저장</button>
      <button className="secondary" disabled={busy} onClick={() => picker.current?.click()}>파일 불러오기</button>
      <input ref={picker} hidden type="file" accept=".rewind,.json,application/json,application/octet-stream" aria-label="백업 파일 선택"
        onChange={event => {
          const upload = event.target.files?.[0];
          event.target.value = '';
          if (upload) void inspect(upload);
        }} />
    </div>
    <p className="hint">새 백업은 기본으로 암호화해요. 이전에 저장한 JSON 파일도 불러올 수 있어요.</p>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <hr />
    <h3>Chrome 방문 기록</h3>
    <p>연결하면 최근 7일간 방문한 ChatGPT 대화를 보여 드려요. 더 오래된 대화도 제목으로 검색할 수 있어요.</p>
    <button className="secondary" onClick={() => void history.toggle()}>
      {history.connected ? '연결 해제' : '방문 기록 연결'}
    </button>
    {history.error && <p role="alert">{history.error}</p>}
    <hr />
    <h3><Icon name="lock" size={15} /> 이 기기에 저장하는 정보</h3>
    <p>패널을 닫아도 ChatGPT에 표시된 질문과 대화 정보를 이 Chrome 프로필에 암호화해 저장해요. 같은 프로필을 쓰는 사람은 볼 수 있어요.</p>
    <p>동의를 철회하면 질문 저장과 방문 기록 조회를 멈춰요. 저장해 둔 기록은 다음 화면에서 삭제할 수 있어요.</p>
    <button className="secondary" disabled={busy} onClick={async () => {
      begin();
      try {
        await send('rewind:decline');
      } catch {
        setError('동의를 철회하지 못했어요. 다시 시도해 주세요.');
        setBusy(false);
      }
    }}>동의 철회</button>
  </Dialog>;
}
