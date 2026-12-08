// Проверка автохода и отключения. Запуск на отдельном сервере с короткими таймерами:
//   PORT=3002 TURN_MS=1500 OFFLINE_MS=3000 npm start
//   URL=http://localhost:3002 node scripts/timers.mjs
import { io } from 'socket.io-client';

const URL = process.env.URL || 'http://localhost:3002';
const call = (s, ev, d) => new Promise(r => s.emit(ev, d ?? {}, r));
const wait = ms => new Promise(r => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('ОШИБКА:', m); process.exit(1); } };

function connect(pid) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, view: null };
  s.on('state', v => { c.view = v; });
  return new Promise(r => s.on('connect', async () => { await call(s, 'hello', { pid }); r(c); }));
}

const a = await connect('t-a-' + Date.now()), b = await connect('t-b-' + Date.now());
const bPid = 't-b2-' + Date.now();
const b2 = await connect(bPid);
b.s.close();
const { code } = await call(a.s, 'create', { name: 'Аня' });
await call(b2.s, 'join', { code, name: 'Боря' });
await call(a.s, 'start');
await wait(100);

// 1. Автоход: никто не ходит, через TURN_MS сервер делает ход сам
const placed = v => (v.round.root ? 1 : 0) + v.round.arms.reduce((n, x) => n + x.tiles.length, 0);
const before = placed(a.view);
await wait(2600);
assert(placed(a.view) > before || a.view.round.counts.some((c, i) => c !== 7), 'автоход не сработал');
console.log('автоход: ок');

// 2. Отключение: Боря пропадает, игра ждёт его OFFLINE_MS, потом ходит бот
b2.s.close();
await wait(200);
const seatB = a.view.seats[1];
assert(!seatB.connected && seatB.offlineUntil, 'место не помечено как отключённое');
// доводим ход до Бори: Аня ходит сама, если её очередь
for (let i = 0; i < 40 && a.view.round.current !== 1; i++) {
  const mv = a.view.round.legal.find(m => m.t === 'play') ?? a.view.round.legal[0];
  if (mv) await call(a.s, 'move', mv);
  await wait(60);
}
assert(a.view.round.current === 1, 'ход не дошёл до отключённого игрока');
const left = a.view.seats[1].offlineUntil - a.view.now;
if (left > 400) {
  const snap = JSON.stringify(a.view.round.counts);
  await wait(Math.min(left - 300, 800));
  assert(a.view.round.current === 1 && JSON.stringify(a.view.round.counts) === snap, 'бот походил раньше времени');
  console.log('ожидание отключённого: ок');
}
const tilesB = a.view.round.counts[1], onTable = placed(a.view);
await wait(Math.max(0, left) + 1200);
assert(a.view.phase !== 'play' || a.view.round.counts[1] !== tilesB || placed(a.view) > onTable, 'бот не походил за отключённого');
assert(!a.view.seats[1].offlineUntil || a.view.seats[1].offlineUntil <= a.view.now, 'отсчёт не истёк');
console.log('ход бота за отключённого: ок, сейчас ходит место', a.view.round.current);

// 3. Возврат: тот же pid получает своё место и руку
const b3 = await connect(bPid);
const r = await call(b3.s, 'join', { code, name: 'Боря' });
await wait(150);
assert(!r.error && b3.view && b3.view.you === 1, 'не удалось вернуться на своё место');
assert(b3.view.seats[1].connected, 'место осталось отключённым');
assert(b3.view.round.hand.length === b3.view.round.counts[1], 'рука не совпадает');
console.log('возврат игрока: ок');

// 4. Посторонний не может зайти в идущую игру
const c = await connect('t-c-' + Date.now());
const rc = await call(c.s, 'join', { code, name: 'Чужой' });
assert(rc.error, 'посторонний вошёл в идущую игру');
console.log('вход в идущую игру закрыт: ок');
process.exit(0);
