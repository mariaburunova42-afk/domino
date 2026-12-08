import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server, Socket } from 'socket.io';
import {
  RoundState, Move, GameEvent, createRound, legalMoves, applyMove, scoreRound, viewFor, gameWinners,
} from '../engine/engine.ts';
import { chooseMove, BotLevel } from '../engine/bot.ts';
import {
  Settings, RoomView, RoundSummary, GameResult, ChatMsg, LeaderRow, DEFAULT_LIMIT, EMOJIS,
} from '../engine/shared.ts';

const PORT = Number(process.env.PORT) || 3001;
const TURN_MS = Number(process.env.TURN_MS) || 60_000;        // автоход для игрока в сети
const OFFLINE_MS = Number(process.env.OFFLINE_MS) || 180_000; // ожидание отключившегося
const ROOM_TTL_MS = 10 * 60_000;
const NEXT_ROUND_MS = 20_000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// ---------- рейтинг ----------
interface Rating { name: string; rating: number; games: number; wins: number }
const dataDir = path.join(root, 'data');
const ratingsFile = path.join(dataDir, 'ratings.json');
let ratings: Record<string, Rating> = {};
try { ratings = JSON.parse(fs.readFileSync(ratingsFile, 'utf8')); } catch { /* файла ещё нет */ }
function saveRatings() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(ratingsFile, JSON.stringify(ratings));
}
const ratingOf = (pid: string) => ratings[pid]?.rating ?? 1000;
function leaderboard(): LeaderRow[] {
  return Object.values(ratings).filter(r => r.games > 0)
    .sort((a, b) => b.rating - a.rating).slice(0, 20)
    .map(({ name, rating, games, wins }) => ({ name, rating, games, wins }));
}

// ---------- комнаты ----------
interface Seat {
  pid: string | null;       // null — бот
  name: string;
  level: BotLevel;
  socketId: string | null;
  disconnectedAt: number | null;
  gone: boolean;            // вышел из игры сам — бот ходит сразу
}
interface Room {
  code: string;
  hostPid: string;
  settings: Settings;
  seats: Seat[];
  phase: RoomView['phase'];
  totals: number[];
  roundNo: number;
  lastWinner: number | null;  // пятачки: он заходит в следующем коне
  round: RoundState | null;
  summary?: RoundSummary;
  result?: GameResult;
  chat: ChatMsg[];
  timer: NodeJS.Timeout | null;
  deadline?: number;
  autoSeat: number | null;  // за это место до конца хода ходит бот
  emptySince: number | null;
  lastChat: Map<string, number>;
}
const rooms = new Map<string, Room>();
let chatId = 1;

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });

const dist = path.join(root, 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

function newCode(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += abc[Math.floor(Math.random() * abc.length)];
    if (!rooms.has(c)) return c;
  }
}
const cleanName = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Игрок';
const isBot = (s: Seat) => s.pid === null;
const online = (s: Seat) => !isBot(s) && !!s.socketId;
const BOT_NAMES = ['Гроссмейстер', 'Дядя Вася', 'Профессор', 'Шулер', 'Бабушка', 'Капитан', 'Сосед', 'Счетовод', 'Тихоня'];
const LEVEL_NAMES: Record<BotLevel, string> = { easy: 'лёгкий', medium: 'средний', strong: 'сильный' };

function viewOf(room: Room, you: number): RoomView {
  return {
    code: room.code, you,
    host: room.seats.findIndex(s => s.pid === room.hostPid),
    settings: room.settings, phase: room.phase,
    seats: room.seats.map(s => ({
      name: s.name, bot: isBot(s), level: isBot(s) ? s.level : undefined,
      connected: isBot(s) || (!!s.socketId && !s.gone),
      offlineUntil: !isBot(s) && !s.socketId && !s.gone && s.disconnectedAt ? s.disconnectedAt + OFFLINE_MS : undefined,
      rating: s.pid ? ratingOf(s.pid) : undefined,
    })),
    totals: room.totals, roundNo: room.roundNo,
    round: room.round ? viewFor(room.round, you) : undefined,
    deadline: room.deadline, now: Date.now(),
    summary: room.summary, result: room.result,
  };
}
function broadcast(room: Room) {
  room.seats.forEach((s, i) => { if (s.socketId) io.to(s.socketId).emit('state', viewOf(room, i)); });
}
function sysMsg(room: Room, text: string) {
  const msg: ChatMsg = { id: chatId++, seat: null, name: '', text, ts: Date.now() };
  room.chat.push(msg);
  if (room.chat.length > 100) room.chat.shift();
  io.to(room.code).emit('chat', msg);
}

function startRound(room: Room) {
  room.round = createRound({
    mode: room.settings.mode, n: room.seats.length, teams: room.settings.teams, roundNo: room.roundNo,
    starter: room.lastWinner,
  });
  room.phase = 'play';
  room.summary = undefined;
  room.autoSeat = null;
  schedule(room);
  broadcast(room);
}

function finishRound(room: Room) {
  const r = room.round!;
  const deltas = scoreRound(r);
  deltas.forEach((d, i) => { room.totals[i] += d; });
  room.summary = { winner: r.winner!, fish: r.fish, deltas, hands: r.hands };
  room.roundNo++;
  room.lastWinner = r.winner!;
  const fishMsg = room.settings.mode === 'fives'
    ? `Рыба! Её поставил ${room.seats[r.winner!].name} — его кости не в минус.`
    : `Рыба! Раунд за игроком ${room.seats[r.winner!].name}.`;
  sysMsg(room, r.fish ? fishMsg : `${room.seats[r.winner!].name} выходит и забирает раунд.`);
  const teams = r.teams;
  const winSides = gameWinners(room.settings.mode, room.totals, teams, {
    limit: room.settings.limit, rounds: room.settings.rounds, roundsPlayed: room.roundNo,
  });
  if (winSides) {
    room.phase = 'gameEnd';
    const winners = room.seats.map((_, i) => i).filter(i => winSides.includes(teams ? i % 2 : i));
    room.result = applyRatings(room, winners);
    sysMsg(room, `Игра окончена. Победа: ${winners.map(i => room.seats[i].name).join(', ')}.`);
    clearTimer(room);
  } else {
    room.phase = 'roundEnd';
    clearTimer(room);
    room.deadline = Date.now() + NEXT_ROUND_MS;
    room.timer = setTimeout(() => { if (room.phase === 'roundEnd') startRound(room); }, NEXT_ROUND_MS);
  }
}

function applyRatings(room: Room, winners: number[]): GameResult {
  const humans = room.seats.map((s, i) => ({ s, i })).filter(x => !isBot(x.s));
  const rated = humans.length >= 2;
  const ratingDelta: (number | null)[] = room.seats.map(() => null);
  if (rated) {
    const n = room.seats.length;
    const winGain = Math.round(24 * (n - winners.length) / Math.max(1, n - 1)) + 8;
    const loss = Math.round((winGain * winners.length) / Math.max(1, n - winners.length));
    for (const { s, i } of humans) {
      const r = (ratings[s.pid!] ??= { name: s.name, rating: 1000, games: 0, wins: 0 });
      const won = winners.includes(i);
      const d = won ? winGain : -Math.max(4, loss);
      r.name = s.name; r.games++; if (won) r.wins++;
      r.rating = Math.max(100, r.rating + d);
      ratingDelta[i] = d;
    }
    saveRatings();
  }
  return { winners, ratingDelta, rated };
}

function clearTimer(room: Room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  room.deadline = undefined;
}

/** Решает, кто и когда делает следующий ход. Вызывается после любого изменения. */
function schedule(room: Room) {
  clearTimer(room);
  const r = room.round;
  if (room.phase !== 'play' || !r || r.over) return;
  const p = r.current;
  const seat = room.seats[p];
  if (room.autoSeat !== null && room.autoSeat !== p) room.autoSeat = null;
  const moves = legalMoves(r, p);
  const botDelay = 700 + Math.random() * 800;
  const act = (level: BotLevel, delay: number) => {
    room.timer = setTimeout(() => doMove(room, p, chooseMove(r, p, level)), delay);
  };
  if (isBot(seat)) return act(seat.level, botDelay);
  if (seat.gone || room.autoSeat === p) return act('strong', botDelay);
  if (moves.length === 1 && moves[0].t === 'pass') return act('strong', 1200);
  if (!seat.socketId) {
    const until = (seat.disconnectedAt ?? Date.now()) + OFFLINE_MS;
    const wait = until - Date.now();
    if (wait <= 0) return act('strong', botDelay);
    room.deadline = until;
    room.timer = setTimeout(() => schedule(room), wait + 20);
    return;
  }
  room.deadline = Date.now() + TURN_MS;
  room.timer = setTimeout(() => {
    room.autoSeat = p;
    sysMsg(room, `${seat.name} думает слишком долго — ход делает бот.`);
    doMove(room, p, chooseMove(r, p, 'strong'));
  }, TURN_MS);
}

function doMove(room: Room, p: number, move: Move): string | null {
  const r = room.round;
  if (room.phase !== 'play' || !r) return 'Сейчас нельзя ходить';
  let events: GameEvent[];
  try { events = applyMove(r, p, move); } catch (e) { return (e as Error).message; }
  io.to(room.code).emit('events', events);
  if (r.over) finishRound(room); else schedule(room);
  broadcast(room);
  return null;
}

function normalizeSettings(room: Room) {
  const s = room.settings;
  const n = room.seats.length;
  if (!(n >= 4 && n % 2 === 0)) s.teams = false;
  s.limit = Math.min(100000, Math.max(20, Math.round(s.limit) || DEFAULT_LIMIT[s.mode]));
  s.rounds = Math.min(16, Math.max(1, Math.round(s.rounds) || 5));
}

// ---------- сокеты ----------
io.on('connection', (socket: Socket) => {
  let room: Room | null = null;
  let pid = '';
  const mySeat = () => (room ? room.seats.findIndex(s => s.pid === pid) : -1);
  const isHost = () => !!room && room.hostPid === pid;

  function attach(r: Room, seatIdx: number) {
    room = r;
    const seat = r.seats[seatIdx];
    if (seat.socketId && seat.socketId !== socket.id) io.sockets.sockets.get(seat.socketId)?.leave(r.code);
    seat.socketId = socket.id;
    seat.disconnectedAt = null;
    seat.gone = false;
    r.emptySince = null;
    socket.join(r.code);
    socket.emit('chatHistory', r.chat);
    if (r.phase === 'play' && r.round?.current === seatIdx) { r.autoSeat = null; schedule(r); }
    broadcast(r);
  }

  socket.on('hello', (d: { pid: string }, ack?: Function) => {
    pid = String(d?.pid ?? '').slice(0, 64);
    ack?.({ rating: ratings[pid] ?? null });
  });

  socket.on('create', (d: { name: string }, ack?: Function) => {
    if (!pid) return ack?.({ error: 'Нет идентификатора' });
    leave();
    const code = newCode();
    const r: Room = {
      code, hostPid: pid,
      settings: { mode: 'classic', limit: DEFAULT_LIMIT.classic, rounds: 5, teams: false },
      seats: [{ pid, name: cleanName(d?.name), level: 'strong', socketId: null, disconnectedAt: null, gone: false }],
      phase: 'lobby', totals: [0], roundNo: 0, lastWinner: null, round: null, chat: [],
      timer: null, autoSeat: null, emptySince: null, lastChat: new Map(),
    };
    rooms.set(code, r);
    attach(r, 0);
    ack?.({ code });
  });

  socket.on('join', (d: { code: string; name: string }, ack?: Function) => {
    if (!pid) return ack?.({ error: 'Нет идентификатора' });
    const code = String(d?.code ?? '').toUpperCase().trim();
    const r = rooms.get(code);
    if (!r) return ack?.({ error: 'Комната не найдена' });
    if (room && room !== r) leave();
    const existing = r.seats.findIndex(s => s.pid === pid);
    if (existing >= 0) {
      if (r.phase === 'lobby') r.seats[existing].name = cleanName(d?.name);
      attach(r, existing);
      return ack?.({ code });
    }
    if (r.phase !== 'lobby') return ack?.({ error: 'Игра уже идёт' });
    if (r.seats.length >= 10) return ack?.({ error: 'Комната заполнена' });
    r.seats.push({ pid, name: cleanName(d?.name), level: 'strong', socketId: null, disconnectedAt: null, gone: false });
    r.totals.push(0);
    normalizeSettings(r);
    attach(r, r.seats.length - 1);
    sysMsg(r, `${cleanName(d?.name)} заходит в комнату.`);
    ack?.({ code });
  });

  socket.on('settings', (d: Partial<Settings>) => {
    if (!room || !isHost() || room.phase !== 'lobby') return;
    const s = room.settings;
    if (d.mode && d.mode in DEFAULT_LIMIT && d.mode !== s.mode) { s.mode = d.mode; s.limit = DEFAULT_LIMIT[d.mode]; }
    if (typeof d.limit === 'number') s.limit = d.limit;
    if (typeof d.rounds === 'number') s.rounds = d.rounds;
    if (typeof d.teams === 'boolean') s.teams = d.teams;
    normalizeSettings(room);
    broadcast(room);
  });

  socket.on('addBot', (d: { level: BotLevel }) => {
    if (!room || !isHost() || room.phase !== 'lobby' || room.seats.length >= 10) return;
    const level: BotLevel = ['easy', 'medium', 'strong'].includes(d?.level) ? d.level : 'medium';
    const used = new Set(room.seats.map(s => s.name));
    const base = BOT_NAMES.find(n => !used.has(n)) ?? 'Бот ' + room.seats.length;
    room.seats.push({ pid: null, name: base, level, socketId: null, disconnectedAt: null, gone: false });
    room.totals.push(0);
    normalizeSettings(room);
    broadcast(room);
  });

  socket.on('removeSeat', (d: { index: number }) => {
    if (!room || !isHost() || room.phase !== 'lobby') return;
    const seat = room.seats[d?.index];
    if (!seat || seat.pid === pid) return;
    if (seat.socketId) {
      io.to(seat.socketId).emit('kicked');
      io.sockets.sockets.get(seat.socketId)?.leave(room.code);
    }
    room.seats.splice(d.index, 1);
    room.totals.pop();
    normalizeSettings(room);
    broadcast(room);
  });

  socket.on('moveSeat', (d: { index: number; dir: number }) => {
    if (!room || !isHost() || room.phase !== 'lobby') return;
    const i = d?.index, j = i + (d?.dir > 0 ? 1 : -1);
    if (!room.seats[i] || !room.seats[j]) return;
    [room.seats[i], room.seats[j]] = [room.seats[j], room.seats[i]];
    broadcast(room);
  });

  socket.on('start', (_d: unknown, ack?: Function) => {
    if (!room || !isHost() || room.phase !== 'lobby') return;
    if (room.seats.length < 2) return ack?.({ error: 'Нужно минимум два игрока. Добавьте бота.' });
    normalizeSettings(room);
    room.totals = room.seats.map(() => 0);
    room.roundNo = 0;
    room.lastWinner = null;
    room.result = undefined;
    sysMsg(room, 'Игра начинается!');
    startRound(room);
    ack?.({});
  });

  socket.on('move', (move: Move, ack?: Function) => {
    if (!room) return;
    const p = mySeat();
    if (p < 0 || room.round?.current !== p) return ack?.({ error: 'Сейчас не ваш ход' });
    room.autoSeat = null;
    const err = doMove(room, p, move);
    ack?.(err ? { error: err } : {});
  });

  socket.on('next', () => {
    if (!room || !isHost()) return;
    if (room.phase === 'roundEnd') startRound(room);
    else if (room.phase === 'gameEnd') {
      room.phase = 'lobby';
      room.round = null; room.summary = undefined; room.result = undefined;
      room.totals = room.seats.map(() => 0);
      room.roundNo = 0;
      room.lastWinner = null;
      // вышедшие из игры места освобождаются
      room.seats = room.seats.filter(s => isBot(s) || !s.gone);
      room.totals = room.seats.map(() => 0);
      normalizeSettings(room);
      broadcast(room);
    }
  });

  socket.on('chat', (d: { text: string }) => {
    if (!room) return;
    const i = mySeat();
    const text = String(d?.text ?? '').trim().slice(0, 200);
    if (i < 0 || !text) return;
    const last = room.lastChat.get(pid) ?? 0;
    if (Date.now() - last < 800) return;
    room.lastChat.set(pid, Date.now());
    const msg: ChatMsg = { id: chatId++, seat: i, name: room.seats[i].name, text, ts: Date.now() };
    room.chat.push(msg);
    if (room.chat.length > 100) room.chat.shift();
    io.to(room.code).emit('chat', msg);
  });

  socket.on('emoji', (d: { e: string }) => {
    if (!room || !EMOJIS.includes(d?.e)) return;
    const i = mySeat();
    if (i >= 0) io.to(room.code).emit('emoji', { seat: i, e: d.e });
  });

  socket.on('leaderboard', (_d: unknown, ack?: Function) => ack?.(leaderboard()));
  socket.on('leave', () => leave());
  socket.on('disconnect', () => {
    if (!room) return;
    const i = mySeat();
    const seat = room.seats[i];
    if (!seat || seat.socketId !== socket.id) return;
    seat.socketId = null;
    seat.disconnectedAt = Date.now();
    afterDeparture(room, i, false);
  });

  function leave() {
    if (!room) return;
    const r = room, i = mySeat();
    room = null;
    socket.leave(r.code);
    if (i < 0) return;
    const seat = r.seats[i];
    seat.socketId = null;
    seat.disconnectedAt = Date.now();
    afterDeparture(r, i, true);
  }

  function afterDeparture(r: Room, i: number, explicit: boolean) {
    const seat = r.seats[i];
    if (r.phase === 'lobby') {
      if (explicit) {
        r.seats.splice(i, 1);
        r.totals.pop();
        normalizeSettings(r);
        sysMsg(r, `${seat.name} выходит из комнаты.`);
      }
    } else if (explicit) {
      seat.gone = true;
      sysMsg(r, `${seat.name} выходит из игры — за него играет бот.`);
    } else {
      sysMsg(r, `${seat.name} не в сети. Ждём 3 минуты, потом ходить будет бот.`);
    }
    // передать права создателя
    const hostSeat = r.seats.find(s => s.pid === r.hostPid);
    if (!hostSeat || !online(hostSeat)) {
      const next = r.seats.find(online);
      if (next) r.hostPid = next.pid!;
    }
    if (!r.seats.some(online)) r.emptySince = Date.now();
    if (!r.seats.some(s => !isBot(s))) { clearTimer(r); rooms.delete(r.code); return; }
    if (r.phase === 'play' && r.round?.current === i) schedule(r);
    broadcast(r);
  }
});

setInterval(() => {
  for (const r of rooms.values()) {
    if (r.emptySince && Date.now() - r.emptySince > ROOM_TTL_MS) { clearTimer(r); rooms.delete(r.code); }
  }
}, 30_000).unref();

server.listen(PORT, () => console.log(`Домино: сервер слушает http://localhost:${PORT}`));

export { LEVEL_NAMES };
