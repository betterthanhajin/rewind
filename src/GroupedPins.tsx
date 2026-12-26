import { useState, type ReactNode } from 'react';
import { Section } from './Section';
import { MarkdownExport } from './MarkdownExport';
import { Icon } from './Icon';
import type { Pin, ResolvedPin, pinChoices } from './lib/pins';

export function PinLabels({ pin }: { pin: Pin }) {
  if (!pin.folder && !pin.tags.length) return null;
  return <span className="pin-labels">
    {pin.folder && <span className="truncate"><Icon name="folder" size={13} />{pin.folder}</span>}
    {pin.tags.length > 0 && <span className="truncate">{pin.tags.map(tag => '#' + tag).join('  ')}</span>}
  </span>;
}

export function GroupedPins({ pins, choices, children }: {
  pins: ResolvedPin[];
  choices: ReturnType<typeof pinChoices>;
  children: (pin: ResolvedPin) => ReactNode;
}) {
  const { folders, tags } = choices;
  // null means any folder. The empty string selects unfiled pins.
  const [folder, setFolder] = useState<string | null>(null);
  const [tag, setTag] = useState('');
  const hasUnfiled = pins.some(pin => !pin.folder);
  const hasFolders = folders.length > 0;
  const hasTags = tags.length > 0;

  // An edit, unpin or update from another panel can remove the last use of a label.
  if (folder !== null && (!hasFolders || (folder ? !folders.includes(folder) : !hasUnfiled))) setFolder(null);
  if (tag && !tags.some(name => name.toLowerCase() === tag)) setTag('');

  const matches = pins.filter(pin =>
    (folder === null || pin.folder === folder) &&
    (!tag || pin.tags.some(name => name.toLowerCase() === tag)));
  const filtering = folder !== null || !!tag;
  return <Section title="고정한 질문" count={matches.length} meta={filtering ? `전체 ${pins.length}개` : undefined}>
    <div className="pin-filters">
      {hasFolders && <select aria-label="폴더로 필터링" value={folder === null ? '' : '/' + folder}
        onChange={event => setFolder(event.target.value ? event.target.value.slice(1) : null)}>
        <option value="">모든 폴더</option>
        {hasUnfiled && <option value="/">미분류</option>}
        {folders.map(name => <option value={'/' + name} key={name}>
          {['미분류', '모든 폴더'].includes(name) ? name + ' (폴더)' : name}
        </option>)}
      </select>}
      {hasTags && <select aria-label="태그로 필터링" value={tag} onChange={event => setTag(event.target.value)}>
        <option value="">모든 태그</option>
        {tags.map(name => <option value={name.toLowerCase()} key={name}>#{name}</option>)}
      </select>}
      {filtering && <button className="icon" aria-label="필터 초기화" title="필터 초기화"
        onClick={() => { setFolder(null); setTag(''); }}><Icon name="close" size={16} /></button>}
      <MarkdownExport pins={matches} />
    </div>
    {matches.length ? <div className="pins">{matches.map(children)}</div>
      : <p className="empty" role="status">조건에 맞는 고정 질문이 없어요.</p>}
  </Section>;
}
