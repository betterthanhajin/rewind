import { useEffect, useMemo, useRef, useState } from 'react';
import { Settings } from './Settings';
import { PinDialog, type EditTarget } from './Dialogs';
import { GroupedPins, PinLabels } from './GroupedPins';
import { Section } from './Section';
import { Icon } from './Icon';
import { recentVisits, type Conversation } from './lib/conversations';
import { pinChoices, pinIndex, pinKey, searchLibrary, type ResolvedPin } from './lib/pins';
import { useHistory } from './useHistory';
import { useLibrary } from './useLibrary';
import './App.css';

const date = new Intl.DateTimeFormat('ko-KR', { month: 'short', day: 'numeric' });
const formatDate = (time: number) => Number.isFinite(time) && time > 0 ? date.format(time) : '';
const chatTitle = (title: string) => title === 'ChatGPT conversation' ? '제목 없는 대화' : title;

function SearchBar({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey ||
        event.target instanceof HTMLInputElement || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, []);
  return <div className="search">
    <Icon name="search" />
    <input ref={input} type="search" aria-label="질문, 메모, 별명, 대화 제목, 폴더, 태그 검색" placeholder="질문, 메모, 별명, 태그 검색"
      value={value} onChange={event => onChange(event.target.value)} />
    {value ? <button className="icon" aria-label="검색어 지우기" onClick={() => { onChange(''); input.current?.focus(); }}>
      <Icon name="close" size={16} /></button> : <kbd>/</kbd>}
  </div>;
}

function Match({ text, keyword }: { text: string; keyword: string }) {
  text = text.normalize();
  const index = text.toLocaleLowerCase().indexOf(keyword.toLocaleLowerCase());
  if (index < 0) return text;
  const start = Math.max(0, index - 24);
  return <>{start > 0 && '…'}{text.slice(start, index)}<mark>{text.slice(index, index + keyword.length)}</mark>
    {text.slice(index + keyword.length, index + keyword.length + 70)}</>;
}

export default function App() {
  const { currentConversation: current, conversations, pins, pinRecords, loading, notice, setNotice,
    openConversation, refreshConversations } = useLibrary();
  const history = useHistory();
  const [search, setSearch] = useState('');
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [settings, setSettings] = useState(false);
  const keyword = search.trim().normalize();
  const pinned = useMemo(() => pinIndex(conversations, pins), [conversations, pins]);
  const pinList = useMemo(() => [...pinned.values()], [pinned]);
  const choices = useMemo(() => pinChoices(pinList), [pinList]);
  const results = useMemo(() => searchLibrary(conversations, pinned, keyword), [conversations, pinned, keyword]);
  const indexedIds = useMemo(() => new Set(conversations.map(c => c.id)), [conversations]);
  const unindexed = useMemo(() => history.visits.filter(c => !indexedIds.has(c.id)), [history.visits, indexedIds]);
  const titleHits = keyword ? unindexed.filter(c => c.title.normalize().toLocaleLowerCase().includes(keyword.toLocaleLowerCase())) : [];
  const recent = useMemo(() => recentVisits(unindexed, history.now), [unindexed, history.now]);
  const others = conversations.filter(c => c.id !== current?.id);
  const total = conversations.reduce((n, c) => n + c.items.length, 0);

  const pinButton = ({ conversation, item, pin }: EditTarget) => {
    if (!pin && item.id.startsWith('fallback-text-')) return null;
    const action = pin ? '고정 편집' : '질문 고정';
    return <button className={pin ? 'icon pin active' : 'icon pin'} title={action}
      aria-label={action + ' · ' + (pin?.alias || item.title)}
      onClick={() => setEdit({ conversation, item, pin })}>
      <Icon name="pin" filled={!!pin} />
    </button>;
  };

  const notePreview = (pin: ResolvedPin) => {
    if (!pin.note) return null;
    const matches = keyword && pin.note.normalize().toLocaleLowerCase().includes(keyword.toLocaleLowerCase());
    return <button className="note-preview" title="메모 편집"
      onClick={() => setEdit({ conversation: pin, item: pin.item, pin, focusNote: true })}>
      <Icon name="note" size={15} />
      <span className="clamp">{matches ? <Match text={pin.note} keyword={keyword} /> : pin.note.slice(0, 180)}</span>
    </button>;
  };

  const conversationRow = (chat: Pick<Conversation, 'id' | 'title' | 'url'>, time: number, count?: number) =>
    <button key={chat.id} className={'conversation-card' + (count == null ? ' unindexed' : '')}
      onClick={() => void openConversation(chat)}>
      <Icon name={count == null ? 'history' : 'chat'} size={16} />
      <span className="truncate">{chatTitle(chat.title)}</span>
      <small>{count != null && `질문 ${count}개 · `}{formatDate(time)}</small>
    </button>;

  return <main>
    <header>
      <div className="brand">
        <img src="/icons/rewind-48.png" width="29" height="29" alt="" />
        <h1>Rewind</h1>
        <span className="stats">대화 {conversations.length}개 · 질문 {total}개</span>
        <button className="icon" aria-label="설정" title="설정" onClick={() => setSettings(true)}><Icon name="settings" size={20} /></button>
      </div>
      <SearchBar value={search} onChange={setSearch} />
    </header>
    {notice && <div role="status" className="notice">{notice}
      <button className="icon" aria-label="안내 닫기" onClick={() => setNotice('')}><Icon name="close" size={15} /></button>
    </div>}
    {loading ? <p className="empty">질문을 불러오고 있어요.</p> : keyword ? <section className="search-results">
      <h2>검색 결과 <span className="count">{results.length + titleHits.length}</span></h2>
      {results.map(({ conversation, item }) => {
        const key = item ? pinKey(conversation.id, item.id) : conversation.id;
        const pin = pinned.get(key);
        return <div className="row result" key={key}>
          <button className="search-result" onClick={() => void openConversation(conversation, item)}>
            {pin?.alias && <strong><Match text={pin.alias} keyword={keyword} /></strong>}
            <span className="clamp"><Match text={item?.text ?? chatTitle(conversation.title)} keyword={keyword} /></span>
            {pin && <PinLabels pin={pin} />}
            <small className="truncate">{item ? chatTitle(conversation.title) : '대화 제목 일치'} · {formatDate(conversation.updatedAt)}</small>
          </button>
          {item && pinButton({ conversation, item, pin })}
          {pin && notePreview(pin)}
        </div>;
      })}
      {titleHits.length > 0 && <h3>방문 기록</h3>}
      {titleHits.map(chat => conversationRow(chat, chat.lastVisitTime))}
      {!results.length && !titleHits.length && <p className="empty">검색 결과가 없어요.</p>}
    </section> : <>
      {pinned.size > 0 && <GroupedPins pins={pinList} choices={choices}>{pin =>
          <div key={pin.key} className="row pinned">
            <button className="destination" onClick={() => void openConversation(pin, pin.item)} title={pin.item.text}>
              <strong className="clamp">{pin.alias || pin.item.title}</strong>
              {pin.alias && <span className="truncate">{pin.item.title}</span>}
              <PinLabels pin={pin} />
              <small className="truncate"><Icon name="chat" size={13} />{chatTitle(pin.title)}</small>
            </button>
            {pinButton({ conversation: pin, item: pin.item, pin })}
            {notePreview(pin)}
          </div>}</GroupedPins>}
      <Section title="현재 대화" count={current?.items.length ?? 0}>
        {current?.items.length ? <div className="outline">
          {current.items.map(item => {
            const pin = pinned.get(pinKey(current.id, item.id));
            return <div key={item.id} className="row question">
              <button className="message" onClick={() => void openConversation(current, item)} title={item.text}>
                <span className="number">{item.index}</span><span className="clamp">{item.title}</span>
              </button>
              {pinButton({ conversation: current, item, pin })}
            </div>;
          })}
          {!pinned.size && <p className="hint">질문 옆의 핀을 눌러 별명과 메모를 남겨 보세요.</p>}
        </div> : <div className="start">
          <strong>다시 보고 싶은 질문을 고정해 보세요.</strong>
          <p>ChatGPT 대화를 열면 여기에 질문이 보여요. 질문 옆의 핀을 누르면 별명과 메모를 남길 수 있어요.</p>
          <a className="secondary" href="https://chatgpt.com/" target="_blank" rel="noreferrer">ChatGPT 열기 <Icon name="arrow" size={14} /></a>
        </div>}
      </Section>
      {others.length > 0 && <Section title="저장한 대화" count={others.length}>
        {others.map(chat => conversationRow(chat, chat.updatedAt, chat.items.length))}
      </Section>}
      {history.connected && <Section title="최근 방문" count={recent.length} meta="최근 7일">
        {recent.map(chat => conversationRow(chat, chat.lastVisitTime))}
        {!recent.length && <p className="empty">최근 7일간 방문한 대화를 모두 저장했어요.</p>}
      </Section>}
      <footer><Icon name="lock" size={13} />이 Chrome 프로필에만 저장해요.</footer>
    </>}
    {edit && <PinDialog target={edit} choices={choices} pinRecords={pinRecords}
      indexed={conversations.some(chat => chat.id === edit.conversation.id && chat.items.some(item => item.id === edit.item.id))}
      onClose={() => setEdit(null)} refresh={refreshConversations} />}
    {settings && <Settings history={history} refresh={refreshConversations} onClose={() => setSettings(false)} />}
  </main>;
}
