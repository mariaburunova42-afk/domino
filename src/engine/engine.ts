// Чистая логика домино: без сети и DOM. Используется сервером, ботом и тестами.

export type Mode = 'classic' | 'kozel' | 'mexican' | 'fives';

export interface Tile { id: number; a: number; b: number }
export interface Placed { tile: Tile; inV: number; outV: number }
export interface Arm {
  id: string;            // 'L' | 'R' | 'U' | 'D' | 'p<i>' | 'mex'
  startValue: number;
  tiles: Placed[];
  owner?: number;        // мексиканский поезд: владелец ветки
  mex?: boolean;         // общий поезд
  open?: boolean;        // ветка открыта для всех
}

/** Пятачки: место первого дубля на столе — он и даёт две боковые стороны. */
export interface SpinnerAt { arm: string; i: number }   // arm: 'root' | 'L' | 'R'; i — номер кости в ветке

export type Move =
  | { t: 'play'; tile: number; arm: string }
  | { t: 'draw' }
  | { t: 'pass' }
  | { t: 'end' };

export type GameEvent =
  | { e: 'play'; p: number; tile: Tile; arm: string }
  | { e: 'draw'; p: number }
  | { e: 'pass'; p: number }
  | { e: 'score'; p: number; pts: number }
  | { e: 'over'; winner: number; fish: boolean };

export interface RoundState {
  mode: Mode;
  maxPip: number;
  n: number;
  teams: boolean;
  hands: Tile[][];
  boneyard: Tile[];
  root: Tile | null;
  arms: Arm[];
  spinner: SpinnerAt | null;   // пятачки: первый дубль, от которого растут 4 стороны
  current: number;
  starterTile: number | null;  // кость, с которой обязан зайти первый игрок (null — на выбор)
  lastPlayer: number | null;   // кто последним положил кость (пятачки: он «ставит рыбу»)
  drew: boolean;               // мексиканский поезд: уже брал из базара в этот ход
  chain: boolean;              // идёт серия дублей (козёл, пятачки)
  played: boolean;             // игрок поставил кость в этот ход
  pendingDouble: string | null;// мексиканский поезд: ветка с неприкрытым дублем
  voids: number[][];           // числа, которых у игрока, судя по игре, нет
  roundScore: number[];        // очки, набранные в ходе раунда (пятачки)
  over: boolean;
  winner: number | null;
  fish: boolean;
}

export type Rng = () => number;

export function setFor(mode: Mode, n: number): { maxPip: number; hand: number } {
  if (mode === 'mexican') {
    if (n <= 4) return { maxPip: 9, hand: 8 };
    if (n <= 8) return { maxPip: 12, hand: 9 };
    return { maxPip: 15, hand: 10 };
  }
  if (n <= 4) return { maxPip: 6, hand: 7 };
  if (n <= 6) return { maxPip: 9, hand: 7 };
  if (n <= 8) return { maxPip: 12, hand: 9 };
  return { maxPip: 15, hand: 10 };
}

export function makeSet(maxPip: number): Tile[] {
  const tiles: Tile[] = [];
  let id = 0;
  for (let a = 0; a <= maxPip; a++) for (let b = a; b <= maxPip; b++) tiles.push({ id: id++, a, b });
  return tiles;
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const isDouble = (t: Tile) => t.a === t.b;
/** Пятачки: этими костями заходить нельзя — пусто-пусто и старший дубль набора. */
export const noStart = (t: Tile, maxPip: number) => isDouble(t) && (t.a === 0 || t.a === maxPip);
export const pips = (hand: Tile[]) => hand.reduce((s, t) => s + t.a + t.b, 0);
export const sideOf = (s: { teams: boolean }, p: number) => (s.teams ? p % 2 : p);

export function createRound(opts: {
  mode: Mode; n: number; teams?: boolean; roundNo?: number; rng?: Rng;
  starter?: number | null;   // пятачки: кто закончил прошлый кон, тот заходит
}): RoundState {
  const { mode, n } = opts;
  const rng = opts.rng ?? Math.random;
  const roundNo = opts.roundNo ?? 0;
  const { maxPip, hand } = setFor(mode, n);
  let tiles = makeSet(maxPip);
  const s: RoundState = {
    mode, maxPip, n, teams: !!opts.teams && n >= 4 && n % 2 === 0,
    hands: [], boneyard: [], root: null, arms: [], spinner: null,
    current: 0, starterTile: null, lastPlayer: null, drew: false, chain: false, played: false,
    pendingDouble: null,
    voids: Array.from({ length: n }, () => []),
    roundScore: new Array(n).fill(0),
    over: false, winner: null, fish: false,
  };

  if (mode === 'mexican') {
    const v = (((maxPip - roundNo) % (maxPip + 1)) + maxPip + 1) % (maxPip + 1);
    s.root = tiles.find(t => t.a === v && t.b === v)!;
    tiles = tiles.filter(t => t !== s.root);
    for (let i = 0; i < n; i++) s.arms.push({ id: 'p' + i, startValue: v, tiles: [], owner: i, open: false });
    s.arms.push({ id: 'mex', startValue: v, tiles: [], mex: true });
    s.current = roundNo % n;
  }

  shuffle(tiles, rng);
  for (let i = 0; i < n; i++) s.hands.push(tiles.splice(0, hand));
  s.boneyard = tiles;

  const starter = opts.starter;
  if (mode === 'fives' && starter != null && starter >= 0 && starter < n) {
    // пятачки: следующий кон начинает победитель прошлого, кость — любая, кроме запрещённых
    s.current = starter;
    s.starterTile = null;
  } else if (mode !== 'mexican') {
    let best: { p: number; t: Tile; key: number } | null = null;
    const consider = (p: number, t: Tile, key: number) => { if (!best || key > best.key) best = { p, t, key }; };
    s.hands.forEach((h, p) => h.forEach(t => {
      if (mode === 'fives' && noStart(t, maxPip)) return; // этой костью не зайти
      if (isDouble(t)) {
        // классика и пятачки — старший дубль; козёл — младший, но 0-0 в последнюю очередь
        const key = mode === 'kozel' ? (t.a === 0 ? 1000 : 2000 - t.a) : 1000 + t.a;
        consider(p, t, key);
      } else consider(p, t, t.a + t.b);
    }));
    s.current = best!.p;
    s.starterTile = best!.t.id;
  }
  return s;
}

/** Пятачки: вертушка прикрыта с двух сторон — открываем две боковые ветки. */
function openSides(s: RoundState) {
  const sp = s.spinner;
  if (!sp || s.arms.some(a => a.id === 'U')) return;
  const L = s.arms.find(a => a.id === 'L')!, R = s.arms.find(a => a.id === 'R')!;
  if (sp.arm === 'root') {
    if (!L.tiles.length || !R.tiles.length) return;
    s.arms.push({ id: 'U', startValue: s.root!.a, tiles: [] }, { id: 'D', startValue: s.root!.a, tiles: [] });
    return;
  }
  const arm = sp.arm === 'L' ? L : R;
  if (arm.tiles.length <= sp.i + 1) return;   // дубль ещё на конце ветки, не прикрыт
  const v = arm.tiles[sp.i].outV;
  s.arms.push({ id: 'U', startValue: v, tiles: [] }, { id: 'D', startValue: v, tiles: [] });
}

export function armEnd(arm: Arm): number {
  return arm.tiles.length ? arm.tiles[arm.tiles.length - 1].outV : arm.startValue;
}

/** Все варианты «кость → ветка» для игрока, без учёта очерёдности хода. */
export function legalPlays(s: RoundState, p: number): Move[] {
  const hand = s.hands[p];
  if (!s.root) {
    if (s.starterTile !== null) {
      return hand.filter(t => t.id === s.starterTile).map(t => ({ t: 'play' as const, tile: t.id, arm: 'root' }));
    }
    let open = hand;
    if (s.mode === 'fives') {
      const ok = hand.filter(t => !noStart(t, s.maxPip));
      if (ok.length) open = ok; // запрет снимается, только если других костей вовсе нет
    }
    return open.map(t => ({ t: 'play' as const, tile: t.id, arm: 'root' }));
  }
  let arms: Arm[];
  if (s.mode === 'mexican') {
    arms = s.pendingDouble
      ? s.arms.filter(a => a.id === s.pendingDouble)
      : s.arms.filter(a => a.owner === p || a.mex || a.open);
  } else arms = s.arms;
  const out: Move[] = [];
  for (const t of hand) for (const arm of arms) {
    const v = armEnd(arm);
    if (t.a === v || t.b === v) out.push({ t: 'play', tile: t.id, arm: arm.id });
  }
  return out;
}

export function legalMoves(s: RoundState, p: number): Move[] {
  if (s.over || p !== s.current) return [];
  const plays = legalPlays(s, p);
  if (s.chain) {
    const doubles = plays.filter(m => m.t === 'play' && isDouble(s.hands[p].find(t => t.id === m.tile)!));
    return [...doubles, { t: 'end' }];
  }
  if (plays.length) return plays;
  if (s.mode === 'mexican') return !s.drew && s.boneyard.length ? [{ t: 'draw' }] : [{ t: 'pass' }];
  return s.boneyard.length ? [{ t: 'draw' }] : [{ t: 'pass' }];
}

/** Пятачки: сумма открытых концов. */
export function fivesCount(s: RoundState): number {
  if (!s.root) return 0;
  const get = (id: string) => s.arms.find(a => a.id === id);
  const L = get('L')!, R = get('R')!;
  const endOf = (arm: Arm) => {
    const last = arm.tiles[arm.tiles.length - 1];
    return isDouble(last.tile) ? last.outV * 2 : last.outV;
  };
  const rootDouble = isDouble(s.root);
  let sum = 0;
  if (!L.tiles.length && !R.tiles.length) return s.root.a + s.root.b;
  sum += L.tiles.length ? endOf(L) : rootDouble ? s.root.a * 2 : s.root.a;
  sum += R.tiles.length ? endOf(R) : rootDouble ? s.root.b * 2 : s.root.b;
  for (const id of ['U', 'D']) {
    const arm = get(id);
    if (arm && arm.tiles.length) sum += endOf(arm);
  }
  return sum;
}

function recordVoids(s: RoundState, p: number) {
  if (!s.root) return;
  const arms = s.mode === 'mexican'
    ? (s.pendingDouble ? s.arms.filter(a => a.id === s.pendingDouble) : s.arms.filter(a => a.owner === p || a.mex || a.open))
    : s.arms;
  for (const a of arms) {
    const v = armEnd(a);
    if (!s.voids[p].includes(v)) s.voids[p].push(v);
  }
}

function finish(s: RoundState, winner: number, fish: boolean, ev: GameEvent[]) {
  s.over = true; s.winner = winner; s.fish = fish; s.chain = false;
  ev.push({ e: 'over', winner, fish });
}

function endTurn(s: RoundState, ev: GameEvent[]) {
  const p = s.current;
  if (s.mode === 'fives' && s.played) {
    const c = fivesCount(s);
    if (c > 0 && c % 5 === 0) { s.roundScore[p] += c; ev.push({ e: 'score', p, pts: c }); }
  }
  s.chain = false; s.drew = false; s.played = false;
  if (!s.hands[p].length) return finish(s, p, false, ev);
  s.current = (p + 1) % s.n;
  checkBlocked(s, ev);
}

function checkBlocked(s: RoundState, ev: GameEvent[]) {
  if (s.boneyard.length) return;
  for (let i = 0; i < s.n; i++) if (legalPlays(s, i).length) return;
  if (s.mode === 'fives') {
    // пятачки: рыбу поставил тот, кто положил последнюю кость — его кости не считаются
    return finish(s, s.lastPlayer ?? s.current, true, ev);
  }
  // «рыба»: побеждает сторона с наименьшей суммой точек
  const sideSum = new Map<number, number>();
  s.hands.forEach((h, i) => sideSum.set(sideOf(s, i), (sideSum.get(sideOf(s, i)) ?? 0) + pips(h)));
  let bestSide = -1, bestSum = Infinity;
  for (const [side, sum] of sideSum) if (sum < bestSum) { bestSum = sum; bestSide = side; }
  let winner = -1;
  s.hands.forEach((h, i) => {
    if (sideOf(s, i) === bestSide && (winner < 0 || pips(h) < pips(s.hands[winner]))) winner = i;
  });
  finish(s, winner, true, ev);
}

const sameMove = (a: Move, b: Move) =>
  a.t === b.t && (a.t !== 'play' || (a.tile === (b as any).tile && a.arm === (b as any).arm));

/** Применяет ход (меняет состояние). Бросает ошибку, если ход недопустим. */
export function applyMove(s: RoundState, p: number, move: Move): GameEvent[] {
  if (!legalMoves(s, p).some(m => sameMove(m, move))) throw new Error('Недопустимый ход');
  const ev: GameEvent[] = [];
  const hand = s.hands[p];

  if (move.t === 'draw') {
    recordVoids(s, p);
    hand.push(s.boneyard.pop()!);
    s.drew = true;
    ev.push({ e: 'draw', p });
    return ev;
  }
  if (move.t === 'pass') {
    recordVoids(s, p);
    if (s.mode === 'mexican') s.arms.find(a => a.owner === p)!.open = true;
    ev.push({ e: 'pass', p });
    endTurn(s, ev);
    return ev;
  }
  if (move.t === 'end') { endTurn(s, ev); return ev; }

  const tile = hand.splice(hand.findIndex(t => t.id === move.tile), 1)[0];
  s.played = true;
  s.lastPlayer = p;
  ev.push({ e: 'play', p, tile, arm: move.arm });

  if (move.arm === 'root') {
    s.root = tile;
    s.starterTile = null;
    s.arms = [
      { id: 'L', startValue: tile.a, tiles: [] },
      { id: 'R', startValue: tile.b, tiles: [] },
    ];
    if (s.mode === 'fives' && isDouble(tile)) s.spinner = { arm: 'root', i: -1 };
  } else {
    const arm = s.arms.find(a => a.id === move.arm)!;
    const v = armEnd(arm);
    arm.tiles.push({ tile, inV: v, outV: tile.a === v ? tile.b : tile.a });
    if (s.mode === 'mexican') {
      if (arm.owner === p) arm.open = false;
      if (s.pendingDouble === arm.id) s.pendingDouble = null;
    }
    // первый дубль на столе становится вертушкой, даже если зашли не дублем
    if (s.mode === 'fives' && !s.spinner && isDouble(tile) && (arm.id === 'L' || arm.id === 'R')) {
      s.spinner = { arm: arm.id, i: arm.tiles.length - 1 };
    }
    openSides(s);
  }

  if (!hand.length) { endTurn(s, ev); return ev; }

  if (isDouble(tile)) {
    if (s.mode === 'mexican') {
      // дубль: обязан походить ещё раз и прикрыть его
      s.pendingDouble = move.arm;
      s.drew = false;
      checkBlocked(s, ev);
      return ev;
    }
    if (s.mode === 'kozel' || s.mode === 'fives') {
      const more = legalPlays(s, p).some(m => m.t === 'play' && isDouble(hand.find(t => t.id === m.tile)!));
      if (more) { s.chain = true; return ev; }
    }
  }
  endTurn(s, ev);
  return ev;
}

/** Пятачки: штраф за оставшиеся кости. */
export function fivesPenalty(hand: Tile[], maxPip: number): number {
  if (!hand.length) return 0;
  const hasZero = hand.some(t => t.a === 0 && t.b === 0);
  const hasTop = hand.some(t => t.a === maxPip && t.b === maxPip);
  if (hasZero && hasTop) return 75; // пусто-пусто и старший дубль остались вместе
  if (hand.length === 1 && isDouble(hand[0])) {
    if (hand[0].a === 0) return 25;
    if (hand[0].a === maxPip) return 50;
  }
  const sum = pips(hand);
  if (sum < 5) return 0;
  if (sum % 5 === 0) return sum;
  return Math.round(sum / 10) * 10;
}

/** Изменение счёта каждого игрока по итогам раунда. */
export function scoreRound(s: RoundState): number[] {
  const d = new Array(s.n).fill(0);
  const w = s.winner!;
  const wSide = sideOf(s, w);
  const hp = s.hands.map(pips);
  if (s.mode === 'classic') {
    d[w] = hp.reduce((sum, v, i) => sum + (sideOf(s, i) === wSide ? 0 : v), 0);
  } else if (s.mode === 'kozel') {
    hp.forEach((v, i) => { if (sideOf(s, i) !== wSide) d[i] = v; });
  } else if (s.mode === 'mexican') {
    hp.forEach((v, i) => { d[i] = v; });
  } else {
    s.hands.forEach((h, i) => {
      // рыба: тому, кто её поставил, кости не в минус
      const pen = s.fish && i === w ? 0 : fivesPenalty(h, s.maxPip);
      d[i] = s.roundScore[i] - pen;
    });
  }
  return d;
}

/** В каких режимах выигрывает наименьший счёт. */
export const lowWins = (mode: Mode) => mode === 'kozel' || mode === 'mexican';

/** Итог игры: null, если игра продолжается, иначе номера победивших сторон. */
export function gameWinners(
  mode: Mode, totals: number[], teams: boolean,
  opts: { limit: number; rounds: number; roundsPlayed: number },
): number[] | null {
  const sides = new Map<number, number>();
  totals.forEach((v, i) => { const sd = teams ? i % 2 : i; sides.set(sd, (sides.get(sd) ?? 0) + v); });
  const vals = [...sides.values()];
  const done = mode === 'mexican' ? opts.roundsPlayed >= opts.rounds : vals.some(v => v >= opts.limit);
  if (!done) return null;
  const best = lowWins(mode) ? Math.min(...vals) : Math.max(...vals);
  return [...sides.entries()].filter(([, v]) => v === best).map(([sd]) => sd);
}

export interface PlayerView {
  mode: Mode; maxPip: number; n: number; teams: boolean;
  hand: Tile[]; counts: number[]; boneyard: number;
  root: Tile | null; arms: Arm[]; spinner: SpinnerAt | null;
  current: number; legal: Move[]; chain: boolean;
  pendingDouble: string | null; roundScore: number[];
  ends: number; over: boolean; winner: number | null; fish: boolean;
  hands?: Tile[][];
}

export function viewFor(s: RoundState, p: number): PlayerView {
  return {
    mode: s.mode, maxPip: s.maxPip, n: s.n, teams: s.teams,
    hand: s.hands[p] ?? [], counts: s.hands.map(h => h.length), boneyard: s.boneyard.length,
    root: s.root, arms: s.arms, spinner: s.spinner,
    current: s.current, legal: legalMoves(s, p), chain: s.chain,
    pendingDouble: s.pendingDouble, roundScore: s.roundScore,
    ends: s.mode === 'fives' ? fivesCount(s) : 0,
    over: s.over, winner: s.winner, fish: s.fish,
    hands: s.over ? s.hands : undefined,
  };
}
