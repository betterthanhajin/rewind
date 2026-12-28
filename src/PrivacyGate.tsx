import { useEffect, useState, type ReactNode } from 'react';
import { CONSENT, send, workerReady } from './lib/library';
import { Dialog } from './Dialogs';

type Screen = 'loading' | 'review' | 'paused' | 'active';

export function PrivacyGate({ children }: { children: ReactNode }) {
  const [screen, setScreen] = useState<Screen>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [deleted, setDeleted] = useState(false);

  useEffect(() => {
    let current = true;
    function update(value: unknown) {
      setScreen(value === true ? 'active' : value === false ? 'paused' : 'review');
      setError('');
      setConfirm(false);
      setDeleted(false);
    }
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local' || !(CONSENT in changes)) return;
      current = false;
      update(changes[CONSENT].newValue);
    };
    chrome.storage.onChanged.addListener(changed);
    void chrome.storage.local.get(CONSENT).then(data => {
      if (current) update(data[CONSENT]);
    }).catch(() => {
      if (!current) return;
      setScreen('review');
      setError('설정을 읽지 못했어요. 패널을 다시 열어 주세요.');
    });
    return () => {
      current = false;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, []);

  async function choose(action: 'accept' | 'decline' | 'erase') {
    setBusy(true);
    setError('');
    try {
      if (!await workerReady()) {
        setError('Rewind가 응답하지 않아요. Chrome의 확장 프로그램 관리에서 Rewind를 새로고침한 뒤 패널을 다시 열어 주세요.');
        return;
      }
      await send('rewind:' + action);
      setScreen(action === 'accept' ? 'active' : 'paused');
      setDeleted(action === 'erase');
    } catch {
      setError(action === 'accept' ? '기록을 안전하게 열지 못해 저장을 시작하지 않았어요. 저장 공간을 확인하고 다시 시도해 주세요.'
        : '요청을 완료하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setConfirm(false);
      setBusy(false);
    }
  }

  if (screen === 'active') return children;
  if (screen === 'loading') return null;
  return <main data-privacy="">
    <header><div className="brand">
      <img src="/icons/rewind-48.png" width="29" height="29" alt="" />
      <h1>Rewind</h1>
    </div></header>
    <section className="start">
      {screen === 'review' ? <>
        <h2>내 질문을 이 기기에 저장할까요?</h2>
        <p>질문을 검색하고 원문으로 돌아갈 수 있도록, ChatGPT 화면에 표시된 내 질문과 위치, 대화 제목과 주소를 자동으로 저장해요. 패널을 닫아도 열어 둔 탭에서 계속 저장해요.</p>
        <h3>이 Chrome 프로필에만 보관해요</h3>
        <p>질문과 대화 정보, 직접 적은 별명, 메모, 폴더, 태그를 암호화해요. Rewind는 답변을 저장하거나 기록을 외부로 보내지 않아요. 같은 프로필을 쓰는 사람은 기록을 볼 수 있어요.</p>
        <p>이전 버전의 기록은 동의한 뒤 암호화해요. 동의하지 않으면 기존 기록은 그대로 남고, 직접 삭제할 수 있어요.</p>
        <p>설정에서 언제든 동의를 철회할 수 있어요. Chrome 방문 기록은 따로 연결해야 해요.</p>
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => void choose('decline')}>동의하지 않기</button>
          <button className="primary" disabled={busy} onClick={() => void choose('accept')}>동의하고 시작</button>
        </div>
      </> : <>
        <h2>질문 자동 저장이 꺼져 있어요</h2>
        <p>Rewind는 ChatGPT 질문과 Chrome 방문 기록을 읽지 않아요.</p>
        {deleted ? <p role="status">이 프로필의 Rewind 기록을 삭제했어요.</p> :
          <p>저장해 둔 기록이 있다면 그대로 남아요. 이전 버전에서 옮기지 않은 기록은 동의할 때까지 암호화되지 않아요.</p>}
        <button className="secondary" disabled={busy} onClick={() => { setScreen('review'); setError(''); }}>동의 내용 보기</button>
        {!deleted && <div className="actions"><button className="remove" disabled={busy}
          onClick={() => setConfirm(true)}>이 기기 기록 삭제</button></div>}
      </>}
      {busy && <p role="status">처리 중이에요.</p>}
      {error && <p role="alert">{error}</p>}
    </section>
    {confirm && <Dialog title="저장한 기록을 모두 삭제할까요?" onClose={() => setConfirm(false)} busy={busy}>
      <p>이 Chrome 프로필에 저장한 Rewind 질문, 고정, 메모와 암호화 키를 지워요. 되돌릴 수 없어요.</p>
      <p>ChatGPT 원문과 Chrome 방문 기록, 내려받은 파일은 그대로 남아요.</p>
      <div className="actions">
        <button className="secondary" disabled={busy} onClick={() => setConfirm(false)}>취소</button>
        <button className="remove" disabled={busy} onClick={() => void choose('erase')}>모두 삭제</button>
      </div>
    </Dialog>}
  </main>;
}
