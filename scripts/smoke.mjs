// Дымовой тест сервера: два человека и бот играют полные раунды во всех режимах.
// Запуск: сервер должен работать (npm start), затем `node scripts/smoke.mjs`.
import { io } from 'socket.io-client';

const URL = process.env.URL || 'http://localhost:3001';
const call = (s, ev, d) => new Promise(r => s.emit(ev, d ?? {}, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

async function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  await new Promise(r => s.on('connect', r));
  await call(s, 'hello', { pid: 'smoke-' + name + '-' + Math.random() });
  const c = { s, name, view: null, chat: [] };
  s.on('state', v => { c.view = v; });
  s.on('chat', m => c.chat.push(m));
  return c;
}

function autoplay(c) {
  c.s.on('state', v => {
    if (v.phase !== 'play' || v.round.current !== v.you) return;
    const legal = v.round.legal;
    if (!legal.length || (legal.length === 1 && legal[0].t === 'pass')) return; // пас сервер делает сам
    const mv = legal.find(m => m.t === 'play') ?? legal[0];
    setTimeout(() => c.s.emit('move', mv, () => {}), 5);
  });
}

for (const mode of ['classic', 'kozel', 'mexican', 'fives']) {
  const a = await client('Аня'), b = await client('Боря');
  const { code } = await call(a.s, 'create', { name: 'Аня' });
  const j = await call(b.s, 'join', { code, name: 'Боря' });
  if (j.error) throw new Error(j.error);
  a.s.emit('addBot', { level: 'strong' });
  a.s.emit('addBot', { level: 'easy' });
  a.s.emit('settings', { mode, teams: true, limit: 60, rounds: 2 });
  b.s.emit('chat', { text: 'привет' });
  await wait(100);
  if (a.view.seats.length !== 4) throw new Error('мест: ' + a.view.seats.length);
  if (!a.view.settings.teams) throw new Error('команды не включились');
  if (!a.chat.some(m => m.text === 'привет')) throw new Error('чат не дошёл');
  // чужая рука не должна утекать
  autoplay(a); autoplay(b);
  await call(a.s, 'start');
  await wait(50);
  if (a.view.round.hands) throw new Error('чужие руки видны во время игры');
  const t0 = Date.now();
  let rounds = 0, lastRound = -1;
  while (a.view.phase !== 'gameEnd') {
    if (a.view.phase === 'roundEnd' && a.view.roundNo !== lastRound) { lastRound = a.view.roundNo; rounds++; a.s.emit('next'); }
    if (Date.now() - t0 > 240000) throw new Error(`${mode}: игра не закончилась, фаза ${a.view.phase}`);
    await wait(50);
  }
  const r = a.view.result;
  console.log(`${mode}: ок — раундов ${a.view.roundNo}, счёт ${a.view.totals.join('/')}, победители ${r.winners.join(',')}, рейтинг ${r.ratingDelta.join(',')}`);
  if (!r.rated) throw new Error('игра с двумя людьми должна быть рейтинговой');
  a.s.close(); b.s.close();
}
console.log('Все режимы прошли.');
process.exit(0);
