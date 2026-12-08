import {
  RoundState, Move, Rng, Tile, legalMoves, applyMove, armEnd, isDouble, sideOf, fivesCount,
} from './engine.ts';

export type BotLevel = 'easy' | 'medium' | 'strong';

function unseenWith(s: RoundState, p: number, v: number): number {
  // сколько костей с числом v ещё не вышло и не лежит у меня
  let seen = 0;
  const has = (t: Tile) => t.a === v || t.b === v;
  if (s.root && has(s.root)) seen++;
  for (const a of s.arms) for (const pl of a.tiles) if (has(pl.tile)) seen++;
  for (const t of s.hands[p]) if (has(t)) seen++;
  return s.maxPip + 1 - seen;
}

function evaluate(s: RoundState, p: number, move: Move, level: BotLevel): number {
  if (move.t === 'end') {
    if (s.mode === 'fives') { const c = fivesCount(s); return c % 5 === 0 ? c * 3 : -1; }
    return -1;
  }
  if (move.t !== 'play') return 0;
  const tile = s.hands[p].find(t => t.id === move.tile)!;
  const sim: RoundState = structuredClone(s);
  const before = sim.roundScore[p];
  applyMove(sim, p, move);
  if (!sim.hands[p].length) return 10000;

  let val = tile.a + tile.b + (isDouble(tile) ? 4 : 0);
  if (s.mode === 'fives') {
    val += (sim.roundScore[p] - before) * 3;
    // серия дублей ещё не закончена — оценим сумму концов как есть
    if (sim.chain) { const c = fivesCount(sim); if (c % 5 === 0) val += c * 2; }
  }
  if (level !== 'strong') return val;

  const mine = sim.hands[p];
  const myArms = sim.mode === 'mexican'
    ? sim.arms.filter(a => a.owner === p || a.mex || a.open)
    : sim.arms;
  const ends = myArms.map(armEnd);
  // подвижность: сколько моих костей подойдёт к новым концам
  val += 1.5 * Math.min(6, mine.filter(t => ends.includes(t.a) || ends.includes(t.b)).length);

  if (sim.mode === 'mexican') {
    const arm = s.arms.find(a => a.id === move.arm)!;
    if (arm.owner === p) val += arm.open ? 6 : 2;
    if (isDouble(tile) && !mine.some(t => t.a === tile.a || t.b === tile.a)) val -= 6;
    return val;
  }

  // блокировка: следующий соперник не имеет чисел на концах
  let np = (p + 1) % sim.n;
  while (sideOf(sim, np) === sideOf(sim, p) && np !== p) np = (np + 1) % sim.n;
  const allEnds = sim.arms.map(armEnd);
  for (const v of new Set(allEnds)) {
    if (sim.voids[np].includes(v)) val += 3;
    if (unseenWith(sim, p, v) === 0) val += 4;
  }
  if (sim.mode === 'fives') {
    // не оставлять сопернику лёгкие очки: штраф, если конец легко довести до кратного 5
    const c = fivesCount(sim);
    if (c % 5 !== 0 && (c % 5 === 4 || c % 5 === 1)) val -= 1;
    // 0-0 и старший дубль на руках вместе — это −75, стараемся сбросить
    const pair = mine.some(t => t.a === 0 && t.b === 0) && mine.some(t => t.a === sim.maxPip && t.b === sim.maxPip);
    if (pair) val -= 9;
  }
  return val;
}

export function chooseMove(s: RoundState, p: number, level: BotLevel, rng: Rng = Math.random): Move {
  const moves = legalMoves(s, p);
  if (moves.length === 1) return moves[0];
  if (level === 'easy') {
    const plays = moves.filter(m => m.t !== 'end');
    const pool = plays.length ? plays : moves;
    return pool[Math.floor(rng() * pool.length)];
  }
  let best = moves[0], bestVal = -Infinity;
  for (const m of moves) {
    const v = evaluate(s, p, m, level) + rng() * 0.01;
    if (v > bestVal) { bestVal = v; best = m; }
  }
  return best;
}
