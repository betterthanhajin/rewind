import { downloadFile } from './lib/download';
import { useState } from 'react';
import { Dialog } from './Dialogs';
import { Icon } from './Icon';
import { exportMarkdown } from './lib/markdown';
import type { Pin } from './lib/pins';

function ExportDialog({ pins, onClose }: { pins: Pin[]; onClose: () => void }) {
  const [selected, setSelected] = useState(() => new Set(pins.map(pin => pin.key)));
  const [notes, setNotes] = useState(true);
  const [links, setLinks] = useState(false);
  const [error, setError] = useState('');
  const rows = pins.filter(pin => selected.has(pin.key));
  const all = pins.length === rows.length;

  function toggle(key: string) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  }

  function save() {
    if (!rows.length) return;
    try {
      downloadFile(exportMarkdown(rows, { notes, links }), 'text/markdown');
      onClose();
    } catch {
      setError('파일을 만들지 못했어요. 질문 수를 줄여 다시 시도해 주세요.');
    }
  }

  return <Dialog title="마크다운 내보내기" onClose={onClose}>
    <div className="export-options">
      <div className="export-heading">
        <h3 aria-live="polite">{pins.length}개 중 {rows.length}개 선택</h3>
        <button onClick={() => setSelected(new Set(all ? [] : pins.map(pin => pin.key)))}>
          {all ? '전체 해제' : '전체 선택'}
        </button>
      </div>
      <div className="export-list">
        {pins.map(pin => <label key={pin.key}>
          <input type="checkbox" checked={selected.has(pin.key)} onChange={() => toggle(pin.key)} />
          <span className="export-entry">
            <span className="clamp">{pin.alias || pin.item.title}</span>
            <small className="truncate">{pin.title} · 질문 {pin.item.index}</small>
          </span>
        </label>)}
      </div>
      <label><input type="checkbox" checked={notes} onChange={event => setNotes(event.target.checked)} />메모 포함</label>
      <label><input type="checkbox" checked={links} onChange={event => setLinks(event.target.checked)} />대화 제목과 링크 포함</label>
      <p className="hint">선택한 질문의 본문과 별명, 폴더, 태그를 한 파일(.md)에 저장해요. 공유하기 전에 개인 정보가 없는지 확인해 주세요.</p>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="secondary" onClick={onClose}>취소</button>
        <button className="primary" disabled={!rows.length} onClick={save}>파일 저장</button>
      </div>
    </div>
  </Dialog>;
}

export function MarkdownExport({ pins }: { pins: Pin[] }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="secondary export-trigger" title="마크다운 내보내기" aria-label="마크다운 내보내기"
      disabled={!pins.length} onClick={() => setOpen(true)}>
      <Icon name="download" size={16} /><span>내보내기</span>
    </button>
    {open && <ExportDialog pins={pins} onClose={() => setOpen(false)} />}
  </>;
}
