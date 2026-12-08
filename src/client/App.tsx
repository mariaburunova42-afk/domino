import React, { useEffect, useRef, useState } from 'react';
import type { GameEvent, Mode } from '../engine/engine.ts';
import { setFor } from '../engine/engine.ts';
import {
  RoomView, ChatMsg, LeaderRow, MODE_NAMES, MODE_TAGLINE, RULES, DEFAULT_LIMIT,
} from '../engine/shared.ts';
import { socket, call, pid } from './net.ts';
import { Game } from './Game.tsx';
import { TileView } from './Tile.tsx';

export const LEVELS = { easy: 'лёгкий', medium: 'средний', strong: 'сильный' } as const;
const MODES: Mode[] = ['classic', 'kozel', 'mexican', 'fives'];

export interface Bus {
  onEvents: (fn: (ev: GameEvent[]) => void) => () => void;
  onEmoji: (fn: (d: { seat: number; e: string }) => void) => () => void;
}

export function App() {
  const [view, setView] = useState<RoomView | null>(null);
  const [offset, setOffset] = useState(0); // часы сервера минус местные
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [online, setOnline] = useState(socket.connected);
  const [toast, setToast] = useState('');
  const [name, setName] = useState(localStorage.getItem('domino.name') ?? '');
  const listeners = useRef({ ev: new Set<Function>(), em: new Set<Function>() });
  const nameRef = useRef(name);
  nameRef.current = name;

  const bus = useRef<Bus>({
    onEvents: fn => { listeners.current.ev.add(fn); return () => { listeners.current.ev.delete(fn); }; },
    onEmoji: fn => { listeners.current.em.add(fn); return () => { listeners.current.em.delete(fn); }; },
  }).current;

  function notify(text: string) { setToast(text); setTimeout(() => setToast(t => (t === text ? '' : t)), 3500); }

  useEffect(() => {
    const onConnect = async () => {
      setOnline(true);
      await call('hello', { pid });
      const code = localStorage.getItem('domino.room');
      if (code && nameRef.current) {
        const res = await call<{ error?: string }>('join', { code, name: nameRef.current });
        if (res.error) localStorage.removeItem('domino.room');
      }
    };
    socket.on('connect', onConnect);
    socket.on('disconnect', () => setOnline(false));
    socket.on('state', (v: RoomView) => { setOffset(v.now - Date.now()); setView(v); });
    socket.on('chatHistory', (m: ChatMsg[]) => setChat(m));
    socket.on('chat', (m: ChatMsg) => setChat(c => [...c.slice(-99), m]));
    socket.on('events', (ev: GameEvent[]) => listeners.current.ev.forEach(fn => fn(ev)));
    socket.on('emoji', (d: any) => listeners.current.em.forEach(fn => fn(d)));
    socket.on('kicked', () => { localStorage.removeItem('domino.room'); setView(null); notify('Создатель убрал вас из комнаты'); });
    if (socket.connected) onConnect();
    return () => { socket.removeAllListeners(); };
  }, []);

  function saveName(n: string) { setName(n); localStorage.setItem('domino.name', n); }
  async function enter(event: 'create' | 'join', code?: string) {
    const n = name.trim();
    if (!n) return notify('Введите имя');
    const res = await call<{ code?: string; error?: string }>(event, { code, name: n });
    if (res.error) return notify(res.error);
    localStorage.setItem('domino.room', res.code!);
    history.replaceState(null, '', '?room=' + res.code);
  }
  function leave() {
    socket.emit('leave');
    localStorage.removeItem('domino.room');
    history.replaceState(null, '', location.pathname);
    setView(null); setChat([]);
  }

  return (
    <>
      {!view && <Home name={name} setName={saveName} enter={enter} />}
      {view && view.phase === 'lobby' && <Lobby view={view} chat={chat} leave={leave} notify={notify} />}
      {view && view.phase !== 'lobby' && <Game view={view} offset={offset} chat={chat} bus={bus} leave={leave} notify={notify} />}
      {!online && <div className="offline-bar">Нет связи с сервером, переподключаемся…</div>}
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}

function Home({ name, setName, enter }: { name: string; setName: (n: string) => void; enter: (e: 'create' | 'join', code?: string) => void }) {
  const [code, setCode] = useState(new URLSearchParams(location.search).get('room')?.toUpperCase() ?? '');
  const [board, setBoard] = useState<LeaderRow[]>([]);
  const [rulesMode, setRulesMode] = useState<Mode | null>(null);
  useEffect(() => {
    const load = () => call<LeaderRow[]>('leaderboard').then(setBoard);
    if (socket.connected) load(); else socket.once('connect', load);
  }, []);
  return (
    <div className="home">
      <div className="hero">
        <div className="hero-tiles" aria-hidden>
          <TileView a={6} b={6} u={46} className="float f1" />
          <TileView a={5} b={3} u={46} className="float f2" />
          <TileView a={0} b={4} u={46} className="float f3" />
        </div>
        <h1>Домино</h1>
        <p className="sub">Онлайн-стол на 2–10 игроков. С друзьями и ботами.</p>
      </div>

      <div className="panel entry">
        <label>Ваше имя
          <input value={name} maxLength={16} placeholder="Как вас зовут" onChange={e => setName(e.target.value)} />
        </label>
        <button className="btn gold big" onClick={() => enter('create')}>Создать комнату</button>
        <div className="or"><span>или войти по коду</span></div>
        <div className="join-row">
          <input value={code} maxLength={5} placeholder="КОД" className="code-input"
            onChange={e => setCode(e.target.value.toUpperCase())}
            onKeyDown={e => e.key === 'Enter' && enter('join', code)} />
          <button className="btn" disabled={code.length < 5} onClick={() => enter('join', code)}>Войти</button>
        </div>
      </div>

      <div className="home-grid">
        <div className="panel">
          <h3>Режимы</h3>
          <div className="mode-list">
            {MODES.map(m => (
              <button key={m} className={'mode-row' + (rulesMode === m ? ' on' : '')} onClick={() => setRulesMode(rulesMode === m ? null : m)}>
                <b>{MODE_NAMES[m]}</b><span>{MODE_TAGLINE[m]}</span>
              </button>
            ))}
          </div>
          {rulesMode && <RulesList mode={rulesMode} />}
        </div>
        <div className="panel">
          <h3>Рейтинг</h3>
          {board.length === 0 && <p className="muted">Пока пусто. Рейтинг меняется в играх, где есть хотя бы два человека.</p>}
          <ol className="leaders">
            {board.map((r, i) => (
              <li key={i}><span className="pos">{i + 1}</span><span className="nm">{r.name}</span>
                <span className="muted">{r.wins}/{r.games}</span><b>{r.rating}</b></li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

export function RulesList({ mode }: { mode: Mode }) {
  return <ol className="rules">{RULES[mode].map((r, i) => <li key={i}>{r}</li>)}</ol>;
}

export function ChatPanel({ chat, you }: { chat: ChatMsg[]; you: number }) {
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [chat.length]);
  const send = () => { if (text.trim()) { socket.emit('chat', { text }); setText(''); } };
  return (
    <div className="chat">
      <div className="chat-log" ref={box}>
        {chat.length === 0 && <p className="muted">Сообщений пока нет.</p>}
        {chat.map(m => m.seat === null
          ? <div key={m.id} className="msg sys">{m.text}</div>
          : <div key={m.id} className={'msg' + (m.seat === you ? ' me' : '')}><b>{m.name}</b>{m.text}</div>)}
      </div>
      <div className="chat-input">
        <input value={text} maxLength={200} placeholder="Сообщение…" onChange={e => setText(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && send()} />
        <button className="btn" onClick={send}>➤</button>
      </div>
    </div>
  );
}

function Lobby({ view, chat, leave, notify }: { view: RoomView; chat: ChatMsg[]; leave: () => void; notify: (t: string) => void }) {
  const host = view.you === view.host;
  const s = view.settings;
  const n = view.seats.length;
  const set = (d: Partial<typeof s>) => socket.emit('settings', d);
  const canTeams = n >= 4 && n % 2 === 0;
  const info = setFor(s.mode, Math.max(2, n));
  const total = ((info.maxPip + 1) * (info.maxPip + 2)) / 2;
  const [limitText, setLimitText] = useState(String(s.limit));
  useEffect(() => setLimitText(String(s.limit)), [s.limit]);
  const link = `${location.origin}${location.pathname}?room=${view.code}`;
  const copy = () => navigator.clipboard?.writeText(link).then(() => notify('Ссылка скопирована'), () => notify(link));
  const start = async () => { const r = await call<{ error?: string }>('start'); if (r?.error) notify(r.error); };
  const presets = s.mode === 'kozel' ? [101, 201, 501] : s.mode === 'fives' ? [255, 500, 1000] : [100, 250, 500];

  return (
    <div className="lobby">
      <header className="topbar">
        <button className="btn ghost" onClick={leave}>← Выйти</button>
        <div className="code-box" onClick={copy} title="Скопировать ссылку">
          <span className="muted">Код комнаты</span><b>{view.code}</b><span className="copy">⧉</span>
        </div>
      </header>

      <div className="lobby-grid">
        <section className="panel">
          <h3>Игроки <span className="muted">{n} из 10</span></h3>
          <ul className="seat-list">
            {view.seats.map((seat, i) => (
              <li key={i} className={seat.connected ? '' : 'off'}>
                {s.teams && <span className={'team-dot t' + (i % 2)} />}
                <span className="avatar" data-i={i % 10}>{seat.bot ? '🤖' : seat.name[0]?.toUpperCase()}</span>
                <span className="nm">{seat.name}{i === view.you && <em> (вы)</em>}</span>
                {seat.bot && <span className="tag">{LEVELS[seat.level!]}</span>}
                {i === view.host && <span className="tag gold">создатель</span>}
                {!seat.bot && <span className="muted">{seat.rating}</span>}
                {host && (
                  <span className="seat-ctl">
                    {s.teams && i > 0 && <button onClick={() => socket.emit('moveSeat', { index: i, dir: -1 })}>↑</button>}
                    {s.teams && i < n - 1 && <button onClick={() => socket.emit('moveSeat', { index: i, dir: 1 })}>↓</button>}
                    {i !== view.you && <button onClick={() => socket.emit('removeSeat', { index: i })}>✕</button>}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {s.teams && <p className="muted small">Команды: <span className="team-dot t0" /> против <span className="team-dot t1" />. Места чередуются; стрелками можно пересадить игроков.</p>}
          {host && n < 10 && (
            <div className="bot-add">
              <span className="muted">Добавить бота:</span>
              {(['easy', 'medium', 'strong'] as const).map(l => (
                <button key={l} className="btn small" onClick={() => socket.emit('addBot', { level: l })}>{LEVELS[l]}</button>
              ))}
            </div>
          )}
          <button className="btn ghost wide" onClick={copy}>Пригласить по ссылке</button>
          <p className="muted small">
            Набор на {n} игр.: <b>дубль-{info.maxPip}</b> — числа от 0 до {info.maxPip}, всего {total} костей, по {info.hand} на руки.
            Чем больше игроков, тем больше набор, иначе костей не хватит на раздачу.
          </p>
        </section>

        <section className="panel">
          <h3>Режим</h3>
          <div className="mode-cards">
            {MODES.map(m => (
              <button key={m} disabled={!host} className={'mode-card' + (s.mode === m ? ' on' : '')} onClick={() => set({ mode: m })}>
                <b>{MODE_NAMES[m]}</b><span>{MODE_TAGLINE[m]}</span>
              </button>
            ))}
          </div>
          <div className="opts">
            {s.mode === 'mexican' ? (
              <label className="opt">Раундов
                <span className="chips">
                  {[3, 5, 8, 13].map(v => <button key={v} disabled={!host} className={'chip' + (s.rounds === v ? ' on' : '')} onClick={() => set({ rounds: v })}>{v}</button>)}
                </span>
              </label>
            ) : (
              <label className="opt">Играем до
                <span className="chips">
                  {presets.map(v => <button key={v} disabled={!host} className={'chip' + (s.limit === v ? ' on' : '')} onClick={() => set({ limit: v })}>{v}</button>)}
                  <input type="number" min={20} max={100000} disabled={!host} value={limitText}
                    onChange={e => setLimitText(e.target.value)}
                    onBlur={() => set({ limit: Number(limitText) || DEFAULT_LIMIT[s.mode] })}
                    onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                </span>
              </label>
            )}
            <label className={'opt toggle' + (canTeams ? '' : ' disabled')}>
              <input type="checkbox" disabled={!host || !canTeams} checked={s.teams} onChange={e => set({ teams: e.target.checked })} />
              Командная игра
              <span className="muted small">{canTeams ? 'две команды, очки общие' : 'нужно чётное число игроков, от 4'}</span>
            </label>
          </div>
          {host
            ? <button className="btn gold big wide" disabled={n < 2} onClick={start}>{n < 2 ? 'Добавьте игрока или бота' : 'Начать игру'}</button>
            : <p className="waiting">Ждём, пока создатель начнёт игру…</p>}
        </section>

        <section className="panel rules-panel">
          <h3>Правила: {MODE_NAMES[s.mode]}</h3>
          <RulesList mode={s.mode} />
        </section>

        <section className="panel chat-panel">
          <h3>Чат</h3>
          <ChatPanel chat={chat} you={view.you} />
        </section>
      </div>
    </div>
  );
}
