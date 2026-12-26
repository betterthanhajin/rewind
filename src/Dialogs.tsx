import { writeRecords } from './lib/library';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { ALIAS_LIMIT, createPin, parseTags, type pinChoices, type ResolvedPin } from './lib/pins';
import type { Conversation, OutlineItem } from './lib/conversations';

type Close = { onClose: () => void };

export function Dialog({ title, onClose, children, focusNote, busy }: Close & {
  title: string; children: ReactNode; focusNote?: boolean; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const field = focusNote ? dialog.querySelector('textarea')
      : dialog.querySelector('input[type=password]') ?? dialog.querySelector('input:not([hidden])');
    if (field instanceof HTMLElement) field.focus();
    return () => dialog.close();
  }, [focusNote]);
  return <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="dialog-heading">
      <h2>{title}</h2>
      <button type="button" className="icon" aria-label="닫기" disabled={busy} onClick={onClose}><Icon name="close" /></button>
    </div>
    {children}
  </dialog>;
}

export type EditTarget = { conversation: Pick<Conversation, 'id' | 'url' | 'title'>; item: OutlineItem; pin?: ResolvedPin; focusNote?: boolean };

export function PinDialog({ target, choices, refresh, onClose }: Close & {
  target: EditTarget; choices: ReturnType<typeof pinChoices>; refresh: () => Promise<void>;
}) {
  const { conversation, item, pin } = target;
  const [alias, setAlias] = useState(pin?.alias ?? '');
  const [note, setNote] = useState(pin?.note ?? '');
  const [confirmUnpin, setConfirmUnpin] = useState(false);
  const [folder, setFolder] = useState(pin?.folder ?? '');
  const [tags, setTags] = useState(pin?.tags.join(', ') ?? '');
  const selected = parseTags(tags);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function save(remove: boolean) {
    if (pending) return;
    setError('');
    if (remove && !confirmUnpin && (pin?.note || note.trim())) {
      setConfirmUnpin(true);
      return;
    }
    setPending(true);
    try {
      if (remove && pin) {
        await writeRecords({}, pin.storageKeys);
      } else {
        const next = createPin(conversation, item, alias, pin?.pinnedAt, {folder, tags: selected, note});
        // A resolved fallback can have a newer ID than the original stored key.
        const legacy = pin?.storageKeys.filter(key => key !== next.key);
        await writeRecords({ [next.key]: next }, legacy);
      }
      await refresh();
      onClose();
    } catch {
      setPending(false);
      setError(remove ? '고정을 해제하지 못했어요. 다시 시도해 주세요.'
        : '고정 내용을 저장하지 못했어요. Chrome 저장 공간을 확인해 주세요.');
    }
  }

  if (confirmUnpin) {
    const back = () => { setError(''); setConfirmUnpin(false); };
    return <Dialog key="confirm" title="고정을 해제할까요?" onClose={back}>
      <p>이 질문에 쓴 메모도 함께 지워져요. 원래 질문은 검색할 수 있어요.</p>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="secondary" disabled={pending} onClick={back}>계속 편집</button>
        <button className="remove" disabled={pending} onClick={() => void save(true)}>해제하고 메모 삭제</button>
      </div>
    </Dialog>;
  }

  return <Dialog title={pin ? '고정한 질문 편집' : '질문 고정'} onClose={onClose} focusNote={target.focusNote}>
    <form onSubmit={event => { event.preventDefault(); void save(false); }}>
      <p className="excerpt">{item.text}</p>
      <label htmlFor="alias">별명</label>
      <input id="alias" maxLength={ALIAS_LIMIT} placeholder="비우면 질문 내용으로 표시해요"
        value={alias} onChange={event => setAlias(event.target.value)} />
      <label htmlFor="note">메모</label>
      <textarea id="note" rows={3} value={note} placeholder="다시 볼 이유나 다음에 할 일을 적어 보세요."
        onChange={event => setNote(event.target.value)} />
      <label htmlFor="folder">폴더</label>
      <input id="folder" list="folders" placeholder="미분류 · 새 폴더 이름 입력" autoComplete="off"
        value={folder} onChange={event => setFolder(event.target.value)} />
      <datalist id="folders">{choices.folders.map(name => <option key={name} value={name} />)}</datalist>
      <label htmlFor="tags">태그</label>
      <input id="tags" placeholder="예) 디자인, 참고 자료" autoComplete="off" aria-describedby="tag-hint"
        value={tags} onChange={event => setTags(event.target.value)} />
      <p className="hint" id="tag-hint">{choices.tags.length ? '쉼표로 구분하거나 아래 태그를 눌러 보세요.' : '태그가 여러 개라면 쉼표로 구분해 주세요.'}</p>
      {choices.tags.length > 0 && <div className="tag-options">
        {choices.tags.map(tag => {
          const same = (name: string) => name.toLowerCase() === tag.toLowerCase();
          const active = selected.some(same);
          return <button type="button" key={tag} aria-pressed={active}
            onClick={() => setTags((active ? selected.filter(name => !same(name)) : [...selected, tag]).join(', '))}>
            #{tag}
          </button>;
        })}
      </div>}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        {pin && <button type="button" disabled={pending} className="remove" onClick={() => void save(true)}>고정 해제</button>}
        <button type="button" disabled={pending} className="secondary" onClick={onClose}>취소</button>
        <button type="submit" disabled={pending} className="primary">{pin ? '저장' : '고정하기'}</button>
      </div>
    </form>
  </Dialog>;
}
