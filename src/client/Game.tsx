import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { GameEvent, Move } from '../engine/engine.ts';
import { lowWins } from '../engine/engine.ts';
import { RoomView, ChatMsg, MODE_NAMES, EMOJIS } from '../engine/shared.ts';
import { socket, call, sfx, soundOn, setSound } from './net.ts';
import { Board } from './Board.tsx';
import { TileView } from './Tile.tsx';
import { Bus, ChatPanel, RulesList } from './App.tsx';

interface Props {
  view: RoomView; offset: number; chat: ChatMsg[]; bus: Bus;
  leave: () => void; notify: (t: string) => void;
}
interface Pop { id: number; seat: number; text: string; kind: 'score' | 'emoji' | 'note' }
let popId = 1;

function useNow(active: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => tick(x => x + 1), 250);
    return () => clearInterval(t);
  }, [active]);
}

export function Game({ view, offset, chat, bus, leave, notify }: Props) {
  const round = view.round!;
  const you = view.you;
  const myTurn = view.phase === 'play' && round.current === you;
  const [selected, setSelected] = useState<number | null>(null);
  const [pops, setPops] = useState<Pop[]>([]);
  const [panel, setPanel] = useState<'chat' | 'score' | 'rules' | null>(null);
  const [seenChat, setSeenChat] = useState(chat.length);
  const [sound, setSnd] = useState(soundOn.value);
  const [emojiOpen, setEmojiOpen] = useState(false);
  useNow(true);

  const addPop = (seat: number, text: string, kind: Pop['kind']) => {
    const id = popId++;
    setPops(p => [...p, { id, seat, text, kind }]);
    setTimeout(() => setPops(p => p.filter(x => x.id !== id)), 2200);
  };

  useEffect(() => bus.onEvents((evs: GameEvent[]) => {
    for (const ev of evs) {
      if (ev.e === 'play') sfx.place();
      else if (ev.e === 'draw') { sfx.draw(); addPop(ev.p, 'берёт', 'note'); }
      else if (ev.e === 'pass') { sfx.pass(); addPop(ev.p, 'пас', 'note'); }
      else if (ev.e === 'score') { sfx.score(); addPop(ev.p, '+' + ev.pts, 'score'); }
      else if (ev.e === 'over') { ev.fish ? sfx.fish() : sfx.win(); }
    }
  }), []);
  useEffect(() => bus.onEmoji(d => addPop(d.seat, d.e, 'emoji')), []);
  useEffect(() => { if (myTurn) sfx.turn(); setSelected(null); }, [myTurn, round.current]);
  useEffect(() => { if (panel === 'chat') setSeenChat(chat.length); }, [panel, chat.length]);

  const legal = round.legal;
  const armsByTile = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const mv of legal) if (mv.t === 'play') m.set(mv.tile, [...(m.get(mv.tile) ?? []), mv.arm]);
    return m;
  }, [legal]);
  const canDraw = legal.some(m => m.t === 'draw');
  const canEnd = legal.some(m => m.t === 'end');

  async function send(move: Move) {
    setSelected(null);
    const res = await call<{ error?: string }>('move', move);
    if (res?.error) notify(res.error);
  }
  function clickTile(id: number) {
    const arms = armsByTile.get(id);
    if (!myTurn || !arms) return;
    if (arms.length === 1) return send({ t: 'play', tile: id, arm: arms[0] });
    setSelected(selected === id ? null : id);
  }

  const now = Date.now() + offset;
  const sideTotal = (i: number) => round.teams
    ? view.totals.reduce((s, v, j) => s + (j % 2 === i % 2 ? v : 0), 0)
    : view.totals[i];
  const live = (i: number) => (view.phase === 'play' ? round.roundScore[i] : 0);
  const sideLive = (i: number) => round.teams
    ? round.roundScore.reduce((s, v, j) => s + (j % 2 === i % 2 ? v : 0), 0) : round.roundScore[i];

  let status = '';
  if (view.phase === 'play') {
    if (!myTurn) status = `Ходит ${view.seats[round.current].name}`;
    else if (canDraw) status = 'Нечем ходить — берите из базара';
    else if (canEnd) status = 'Можно выставить ещё дубль или завершить ход';
    else if (legal.length === 1 && legal[0].t === 'pass') status = 'Нечем ходить — пас';
    else if (selected !== null) status = 'Выберите, куда поставить';
    else if (round.pendingDouble) status = 'Ваш ход — нужно прикрыть дубль';
    else status = 'Ваш ход';
  }

  const handU = round.hand.length > 21 ? 30 : round.hand.length > 12 ? 36 : 44;
  const unread = Math.max(0, chat.length - seenChat);
  const goal = view.settings.mode === 'mexican'
    ? `раунд ${Math.min(view.roundNo + (view.phase === 'play' ? 1 : 0), view.settings.rounds)} из ${view.settings.rounds}`
    : `до ${view.settings.limit}`;

  return (
    <div className="game">
      <header className="topbar">
        <button className="btn ghost icon" onClick={() => { if (confirmLeave()) leave(); }} title="Выйти">←</button>
        <div className="title">
          <b>{MODE_NAMES[view.settings.mode]}</b>
          <span className="muted">{goal} · {view.code}</span>
        </div>
        <div className="top-actions">
          <button className="btn ghost icon" onClick={() => setPanel('rules')} title="Правила">?</button>
          <button className="btn ghost icon" onClick={() => setPanel('score')} title="Счёт">🏆</button>
          <button className="btn ghost icon" onClick={() => { setSound(!sound); setSnd(!sound); }} title="Звук">{sound ? '🔊' : '🔇'}</button>
          <button className="btn ghost icon" onClick={() => setPanel('chat')} title="Чат">💬{unread > 0 && <i className="badge">{unread}</i>}</button>
        </div>
      </header>

      <div className={'players n' + Math.min(10, view.seats.length)}>
        {view.seats.map((seat, i) => {
          const turn = view.phase === 'play' && round.current === i;
          const left = turn && view.deadline ? Math.max(0, view.deadline - now) : 0;
          const total = seat.offlineUntil ? 180000 : 60000;
          const offLeft = seat.offlineUntil ? Math.max(0, seat.offlineUntil - now) : 0;
          return (
            <div key={i} className={`chip-player ${turn ? 'turn' : ''} ${i === you ? 'me' : ''} ${seat.connected ? '' : 'off'} ${round.teams ? 'team' + (i % 2) : ''}`}>
              <div className="avatar" data-i={i % 10}
                style={turn && view.deadline ? { ['--p' as any]: `${Math.min(100, (left / total) * 100)}%` } : undefined}>
                <span>{seat.bot ? '🤖' : seat.name[0]?.toUpperCase()}</span>
              </div>
              <div className="pinfo">
                <span className="nm">{i === you ? 'Вы' : seat.name}</span>
                <span className="meta">
                  <i className="mini-tile" />{round.counts[i]}
                  <b>{view.totals[i] + live(i)}</b>
                </span>
                {!seat.connected && <span className="offl">{offLeft > 0 ? `не в сети · ${fmt(offLeft)}` : 'играет бот'}</span>}
              </div>
              {pops.filter(p => p.seat === i).map(p => <span key={p.id} className={'pop ' + p.kind}>{p.text}</span>)}
            </div>
          );
        })}
      </div>

      <div className="table">
        <div className="felt">
          <Board round={round} seats={view.seats} you={you}
            targetArms={myTurn && selected !== null ? armsByTile.get(selected) ?? null : null}
            onTarget={arm => selected !== null && send({ t: 'play', tile: selected, arm })} />
          {round.mode === 'fives' && round.root && (
            <div className={'ends' + (round.ends % 5 === 0 && round.ends > 0 ? ' hit' : '')}>
              <span>сумма концов</span><b>{round.ends}</b>
            </div>
          )}
          <button className={'boneyard' + (myTurn && canDraw ? ' glow' : '')} disabled={!(myTurn && canDraw)} onClick={() => send({ t: 'draw' })}>
            <span className="stack"><i /><i /><i /></span>
            <b>{round.boneyard}</b><span>базар</span>
          </button>
          {round.teams && (
            <div className="team-score">
              <span className="t0">{sideTotal(0) + (view.phase === 'play' ? sideLive(0) : 0)}</span>
              <i>:</i>
              <span className="t1">{sideTotal(1) + (view.phase === 'play' ? sideLive(1) : 0)}</span>
            </div>
          )}
        </div>
      </div>

      <footer className={'handbar' + (myTurn ? ' myturn' : '')}>
        <div className="status">
          <span>{status}</span>
          {myTurn && view.deadline && <span className="clock">{fmt(Math.max(0, view.deadline - now))}</span>}
          {myTurn && canEnd && <button className="btn gold small" onClick={() => send({ t: 'end' })}>Завершить ход</button>}
          <div className="emoji-wrap">
            <button className="btn ghost icon" onClick={() => setEmojiOpen(!emojiOpen)}>😊</button>
            {emojiOpen && (
              <div className="emoji-bar">
                {EMOJIS.map(e => <button key={e} onClick={() => { socket.emit('emoji', { e }); setEmojiOpen(false); }}>{e}</button>)}
              </div>
            )}
          </div>
        </div>
        <div className="hand">
          {round.hand.map((t, idx) => {
            const playable = myTurn && armsByTile.has(t.id);
            return (
              <TileView key={t.id} a={t.a} b={t.b} u={handU} colored={round.maxPip > 6}
                className={`in-hand ${playable ? 'playable' : ''} ${selected === t.id ? 'selected' : ''} ${myTurn && !playable ? 'dim' : ''}`}
                style={{ animationDelay: `${Math.min(idx, 14) * 40}ms` }}
                onClick={() => clickTile(t.id)} />
            );
          })}
          {round.hand.length === 0 && <span className="muted">Костей нет</span>}
        </div>
      </footer>

      {panel && (
        <div className="drawer-wrap" onClick={() => setPanel(null)}>
          <aside className="drawer" onClick={e => e.stopPropagation()}>
            <div className="drawer-head">
              <h3>{panel === 'chat' ? 'Чат' : panel === 'score' ? 'Счёт' : 'Правила: ' + MODE_NAMES[view.settings.mode]}</h3>
              <button className="btn ghost icon" onClick={() => setPanel(null)}>✕</button>
            </div>
            {panel === 'chat' && <ChatPanel chat={chat} you={you} />}
            {panel === 'rules' && <RulesList mode={view.settings.mode} />}
            {panel === 'score' && <ScoreTable view={view} />}
          </aside>
        </div>
      )}

      {view.phase !== 'play' && view.summary && <RoundEnd view={view} now={now} leave={leave} />}
    </div>
  );
}

function confirmLeave() { return window.confirm('Выйти из игры? За вас продолжит играть бот.'); }
function fmt(ms: number) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function ScoreTable({ view, deltas }: { view: RoomView; deltas?: number[] }) {
  const teams = view.round!.teams;
  const rows = view.seats.map((s, i) => ({ s, i, total: view.totals[i] + (view.phase === 'play' ? view.round!.roundScore[i] : 0) }));
  const low = lowWins(view.settings.mode);
  // пятачки: показываем отдельно набранное за раунд и штраф за оставшиеся кости
  const gained = view.round!.roundScore;
  const split = !!deltas && view.settings.mode === 'fives';
  rows.sort((a, b) => (low ? a.total - b.total : b.total - a.total));
  return (
    <table className="score-table">
      <thead><tr><th>Игрок</th>{split && <th>Набрано</th>}{split && <th>Штраф</th>}{deltas && <th>{split ? 'Итог' : 'Раунд'}</th>}<th>Счёт</th></tr></thead>
      <tbody>
        {rows.map(({ s, i, total }) => (
          <tr key={i} className={i === view.you ? 'me' : ''}>
            <td>{teams && <span className={'team-dot t' + (i % 2)} />}{s.name}</td>
            {split && <td className={gained[i] > 0 ? 'plus' : ''}>{gained[i] > 0 ? '+' : ''}{gained[i]}</td>}
            {split && <td className={gained[i] - deltas![i] > 0 ? 'minus' : ''}>{gained[i] - deltas![i] > 0 ? '−' + (gained[i] - deltas![i]) : 0}</td>}
            {deltas && <td className={deltas[i] === 0 ? '' : (deltas[i] > 0) !== low ? 'plus' : 'minus'}>{deltas[i] > 0 ? '+' : ''}{deltas[i]}</td>}
            <td><b>{total}</b></td>
          </tr>
        ))}
      </tbody>
      {teams && (
        <tfoot>
          {[0, 1].map(t => (
            <tr key={t}><td><span className={'team-dot t' + t} />Команда {t + 1}</td>{split && <td />}{split && <td />}{deltas && <td />}
              <td><b>{view.totals.reduce((a, v, j) => a + (j % 2 === t ? v : 0), 0)}</b></td></tr>
          ))}
        </tfoot>
      )}
    </table>
  );
}

function RoundEnd({ view, now, leave }: { view: RoomView; now: number; leave: () => void }) {
  const sum = view.summary!;
  const over = view.phase === 'gameEnd';
  const host = view.you === view.host;
  const res = view.result;
  const iWon = !!res?.winners.includes(view.you);
  const colored = view.round!.maxPip > 6;
  const confetti = useRef(Array.from({ length: 60 }, () => ({
    left: Math.random() * 100, delay: Math.random() * 1.2, dur: 2.4 + Math.random() * 2, hue: Math.floor(Math.random() * 360),
  }))).current;
  const myDelta = res?.ratingDelta[view.you];
  return (
    <div className="modal-wrap">
      {over && iWon && <div className="confetti">{confetti.map((c, i) => (
        <i key={i} style={{ left: c.left + '%', animationDelay: c.delay + 's', animationDuration: c.dur + 's', background: `hsl(${c.hue} 85% 60%)` }} />
      ))}</div>}
      <div className={'modal' + (over ? ' final' : '')}>
        {over ? (
          <>
            <div className="crown">{iWon ? '👑' : '🎲'}</div>
            <h2>{iWon ? 'Победа!' : 'Игра окончена'}</h2>
            <p className="lead">Победа: <b>{res!.winners.map(i => view.seats[i].name).join(', ')}</b></p>
            {res!.rated && myDelta != null && (
              <p className={'rating-delta ' + (myDelta >= 0 ? 'plus' : 'minus')}>Рейтинг: {myDelta >= 0 ? '+' : ''}{myDelta}</p>
            )}
            {!res!.rated && <p className="muted small">Рейтинг не изменился: он считается в играх, где есть хотя бы два человека.</p>}
          </>
        ) : (
          <>
            <div className="crown">{sum.fish ? '🐟' : '🏁'}</div>
            <h2>{sum.fish ? 'Рыба!' : `${view.seats[sum.winner].name} выходит`}</h2>
            {view.settings.mode === 'fives' && <p className="muted small">Итог раунда = набранные очки минус штраф за кости, оставшиеся на руках.</p>}
            {sum.fish && <p className="lead">Никто не может походить. Меньше всего точек у игрока <b>{view.seats[sum.winner].name}</b>.</p>}
          </>
        )}
        <ScoreTable view={view} deltas={sum.deltas} />
        <div className="left-hands">
          {sum.hands.map((h, i) => h.length > 0 && (
            <div key={i} className="left-hand">
              <span className="nm">{view.seats[i].name}</span>
              <span className="lh-tiles">{h.map(t => <TileView key={t.id} a={t.a} b={t.b} u={15} colored={colored} />)}</span>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          {over && <button className="btn ghost" onClick={leave}>Выйти</button>}
          {host
            ? <button className="btn gold big" onClick={() => socket.emit('next')}>{over ? 'В лобби' : 'Следующий раунд'}</button>
            : <span className="muted">{over ? 'Ждём создателя комнаты…' : 'Следующий раунд скоро начнётся…'}</span>}
          {!over && view.deadline && <span className="muted small">авто через {Math.max(0, Math.ceil((view.deadline - now) / 1000))} с</span>}
        </div>
      </div>
    </div>
  );
}
