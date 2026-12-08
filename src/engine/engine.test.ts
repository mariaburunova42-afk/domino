import { describe, it, expect } from 'vitest';
import {
  createRound, legalMoves, legalPlays, applyMove, scoreRound, fivesPenalty, fivesCount, makeSet, setFor,
  gameWinners, Mode, RoundState, Tile,
} from './engine.ts';
import { layoutChain } from '../client/layout.ts';
import { chooseMove, BotLevel } from './bot.ts';

function rngFrom(seed: number) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}
const T = (a: number, b: number, id = a * 100 + b): Tile => ({ id, a, b });

describe('наборы', () => {
  it('размеры наборов', () => {
    expect(makeSet(6).length).toBe(28);
    expect(makeSet(9).length).toBe(55);
    expect(makeSet(12).length).toBe(91);
    expect(makeSet(15).length).toBe(136);
  });
  it('костей хватает на раздачу для 2–10 игроков во всех режимах', () => {
    for (const mode of ['classic', 'kozel', 'mexican', 'fives'] as Mode[]) {
      for (let n = 2; n <= 10; n++) {
        const s = createRound({ mode, n, rng: rngFrom(n) });
        const { hand, maxPip } = setFor(mode, n);
        expect(s.hands.every(h => h.length === hand)).toBe(true);
        const total = makeSet(maxPip).length - (mode === 'mexican' ? 1 : 0);
        expect(s.boneyard.length).toBe(total - n * hand);
      }
    }
  });
});

describe('пятачки: штраф', () => {
  const pen = (...ts: [number, number][]) => fivesPenalty(ts.map(([a, b], i) => T(a, b, i)), 6);
  it('таблица штрафов', () => {
    expect(pen([1, 3])).toBe(0);      // 4
    expect(pen([2, 3])).toBe(5);      // 5
    expect(pen([3, 3])).toBe(10);     // 6
    expect(pen([6, 5], [1, 2])).toBe(10); // 14
    expect(pen([6, 5], [1, 3])).toBe(15); // 15
    expect(pen([6, 5], [2, 3])).toBe(20); // 16
    expect(pen([6, 6], [6, 5], [0, 1])).toBe(20); // 24
    expect(pen([6, 6], [6, 5], [0, 2])).toBe(25); // 25
    expect(pen([6, 6], [6, 5], [0, 3])).toBe(30); // 26
    expect(pen([6, 6], [6, 5], [6, 4], [0, 2])).toBe(35); // 35
  });
  it('особые кости', () => {
    expect(pen([0, 0])).toBe(25);
    expect(pen([6, 6])).toBe(50);
    expect(fivesPenalty([T(9, 9)], 9)).toBe(50);
    expect(pen([0, 0], [0, 1])).toBe(0); // не единственная кость
    expect(pen()).toBe(0);
  });
  it('0-0 и старший дубль вместе → 75', () => {
    expect(pen([0, 0], [6, 6])).toBe(75);
    expect(pen([0, 0], [6, 6], [3, 4])).toBe(75);
    expect(fivesPenalty([T(0, 0), T(9, 9), T(1, 2)], 9)).toBe(75);
    expect(pen([0, 0], [6, 5])).toBe(10); // 11, старшего дубля нет
  });
});

function manual(mode: Mode, hands: Tile[][], boneyard: Tile[] = []): RoundState {
  const s = createRound({ mode, n: hands.length, rng: rngFrom(1) });
  s.hands = hands; s.boneyard = boneyard; s.current = 0;
  s.starterTile = hands[0][0].id;
  return s;
}

describe('пятачки: игра', () => {
  it('первый дубль открывает 4 стороны после закрытия с двух', () => {
    const s = manual('fives', [
      [T(5, 5), T(5, 1), T(5, 3), T(0, 1)],
      [T(5, 6), T(5, 4), T(5, 2), T(2, 2)],
    ]);
    applyMove(s, 0, { t: 'play', tile: 505, arm: 'root' });
    expect(s.roundScore[0]).toBe(10); // 5+5
    expect(s.arms.map(a => a.id)).toEqual(['L', 'R']);
    applyMove(s, 1, { t: 'play', tile: 506, arm: 'L' }); // концы 6 и 5-5 → 16
    expect(s.roundScore[1]).toBe(0);
    applyMove(s, 0, { t: 'play', tile: 501, arm: 'R' }); // 6 + 1 = 7
    expect(s.arms.map(a => a.id)).toEqual(['L', 'R', 'U', 'D']);
    applyMove(s, 1, { t: 'play', tile: 504, arm: 'U' }); // 6+1+4 = 11
    expect(fivesCount(s)).toBe(11);
    applyMove(s, 0, { t: 'play', tile: 503, arm: 'D' }); // 6+1+4+3 = 14
    expect(fivesCount(s)).toBe(14);
  });
  it('несколько дублей за ход, очки один раз в конце', () => {
    const s = manual('fives', [
      [T(6, 4), T(1, 1)],
      [T(6, 6), T(4, 4), T(0, 3)],
    ]);
    applyMove(s, 0, { t: 'play', tile: 604, arm: 'root' }); // 10
    expect(s.roundScore[0]).toBe(10);
    applyMove(s, 1, { t: 'play', tile: 606, arm: 'L' });
    expect(s.chain).toBe(true);
    expect(s.current).toBe(1);
    expect(s.roundScore[1]).toBe(0);
    applyMove(s, 1, { t: 'play', tile: 404, arm: 'R' }); // 12 + 8 = 20
    expect(s.roundScore[1]).toBe(20);
    expect(s.current).toBe(0);
  });
  it('рыба: ставивший её не в минус, остальные штрафуются', () => {
    const s = manual('fives', [
      [T(1, 1), T(6, 6)],
      [T(2, 2), T(3, 4)],
    ]);
    applyMove(s, 0, { t: 'play', tile: 101, arm: 'root' });
    expect(s.over).toBe(true);
    expect(s.fish).toBe(true);
    expect(s.winner).toBe(0);                  // рыбу поставил игрок 0
    expect(scoreRound(s)).toEqual([0, -10]);   // 6-6 у рыбака не считается; 11 → −10
  });
  it('первый дубль не на заходе тоже открывает боковые стороны', () => {
    const s = manual('fives', [
      [T(6, 4), T(4, 4), T(4, 2), T(4, 1)],
      [T(6, 3), T(3, 5), T(2, 2), T(0, 1)],
    ]);
    applyMove(s, 0, { t: 'play', tile: 604, arm: 'root' });  // заход не дублем
    expect(s.spinner).toBe(null);
    applyMove(s, 1, { t: 'play', tile: 603, arm: 'L' });     // конец L = 3
    applyMove(s, 0, { t: 'play', tile: 404, arm: 'R' });     // первый дубль на столе
    expect(s.spinner).toEqual({ arm: 'R', i: 0 });
    expect(s.arms.map(a => a.id)).toEqual(['L', 'R']);       // ещё не прикрыт — сторон нет
    expect(fivesCount(s)).toBe(11);                          // 3 + 4x2
    applyMove(s, 1, { t: 'play', tile: 305, arm: 'L' });     // конец L = 5
    applyMove(s, 0, { t: 'play', tile: 402, arm: 'R' });     // дубль прикрыт с двух сторон
    expect(s.arms.map(a => a.id)).toEqual(['L', 'R', 'U', 'D']);
    expect(s.arms.find(a => a.id === 'U')!.startValue).toBe(4);
    expect(fivesCount(s)).toBe(7);                           // 5 + 2, пустые боковые не считаются
    expect(legalPlays(s, 0).map(m => (m as { arm: string }).arm).sort()).toEqual(['D', 'U']);
  });
  it('нельзя заходить 0-0 и старшим дублем', () => {
    const s = manual('fives', [[T(0, 0), T(6, 6), T(5, 3)], [T(1, 2)]]);
    s.starterTile = null;
    expect(legalMoves(s, 0)).toEqual([{ t: 'play', tile: 503, arm: 'root' }]);
  });
  it('первый кон: заходная кость никогда не 0-0 и не 6-6', () => {
    for (let seed = 1; seed < 40; seed++) {
      const s = createRound({ mode: 'fives', n: 4, rng: rngFrom(seed) });
      const t = s.hands[s.current].find(x => x.id === s.starterTile)!;
      expect(t.a === t.b && (t.a === 0 || t.a === 6)).toBe(false);
    }
  });
  it('следующий кон заходит закончивший предыдущий, костью на выбор', () => {
    const s = createRound({ mode: 'fives', n: 4, starter: 2, rng: rngFrom(7) });
    expect(s.current).toBe(2);
    expect(s.starterTile).toBe(null);
    const banned = s.hands[2].filter(t => t.a === t.b && (t.a === 0 || t.a === 6)).map(t => t.id);
    const ids = legalMoves(s, 2).map(m => (m as { tile: number }).tile);
    expect(legalMoves(s, 0)).toEqual([]);
    expect(ids.length).toBe(s.hands[2].length - banned.length);
    for (const b of banned) expect(ids).not.toContain(b);
  });
});

describe('козёл и классика', () => {
  it('козёл: заход с младшего дубля, 0-0 в последнюю очередь', () => {
    for (let seed = 1; seed < 30; seed++) {
      const s = createRound({ mode: 'kozel', n: 4, rng: rngFrom(seed) });
      const t = s.hands[s.current].find(x => x.id === s.starterTile)!;
      const doubles = s.hands.flat().filter(x => x.a === x.b && x.a > 0).map(x => x.a);
      if (doubles.length) expect(t.a).toBe(Math.min(...doubles));
    }
  });
  it('классика: победитель получает точки остальных', () => {
    const s = manual('classic', [[T(3, 3)], [T(6, 5), T(1, 1)], [T(0, 2)]]);
    applyMove(s, 0, { t: 'play', tile: 303, arm: 'root' });
    expect(s.over).toBe(true);
    expect(scoreRound(s)).toEqual([15, 0, 0]);
  });
  it('козёл: проигравшие записывают свои точки', () => {
    const s = manual('kozel', [[T(3, 3)], [T(6, 5), T(1, 1)], [T(0, 2)]]);
    applyMove(s, 0, { t: 'play', tile: 303, arm: 'root' });
    expect(scoreRound(s)).toEqual([0, 13, 2]);
  });
  it('команды: напарник победителя не штрафуется', () => {
    const s = manual('kozel', [[T(3, 3)], [T(6, 5)], [T(0, 2)], [T(1, 1)]]);
    s.teams = true;
    applyMove(s, 0, { t: 'play', tile: 303, arm: 'root' });
    expect(scoreRound(s)).toEqual([0, 11, 0, 2]);
  });
  it('недопустимый ход отклоняется', () => {
    const s = createRound({ mode: 'classic', n: 2, rng: rngFrom(3) });
    expect(() => applyMove(s, s.current, { t: 'pass' })).toThrow();
    expect(() => applyMove(s, 1 - s.current, { t: 'draw' })).toThrow();
  });
});

describe('мексиканский поезд', () => {
  it('пас открывает ветку, дубль требует прикрытия', () => {
    const s = createRound({ mode: 'mexican', n: 2, rng: rngFrom(5) });
    const v = s.root!.a;
    s.hands = [[T(v, 3), T(3, 3), T(3, 1), T(8, 8)], [T(0, 1), T(0, 2)]];
    s.boneyard = [];
    s.current = 0;
    applyMove(s, 0, { t: 'play', tile: v * 100 + 3, arm: 'p0' });
    expect(legalMoves(s, 1)).toEqual([{ t: 'pass' }]);
    applyMove(s, 1, { t: 'pass' });
    expect(s.arms.find(a => a.id === 'p1')!.open).toBe(true);
    applyMove(s, 0, { t: 'play', tile: 303, arm: 'p0' });
    expect(s.current).toBe(0);
    expect(s.pendingDouble).toBe('p0');
    expect(legalMoves(s, 0)).toEqual([{ t: 'play', tile: 301, arm: 'p0' }]);
  });
});

describe('раскладка стола', () => {
  // кость занимает 1x2 клетки, повёрнутая — 2x1
  const box = (c: { x: number; y: number; rot: number }) =>
    c.rot % 180 === 0 ? { x: c.x, y: c.y, w: 1, h: 2 } : { x: c.x, y: c.y, w: 2, h: 1 };
  it('кости на столе не накладываются друг на друга', () => {
    for (let n = 2; n <= 4; n++) {
      for (let g = 0; g < 6; g++) {
        const rng = rngFrom(n * 97 + g + 1);
        const s = createRound({ mode: 'fives', n, rng });
        while (!s.over) {
          applyMove(s, s.current, chooseMove(s, s.current, 'strong', rng));
          for (const wide of [true, false]) {
            const cells = layoutChain(s.root, s.arms, wide, s.spinner).cells.map(box);
            for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
              const a = cells[i], b = cells[j];
              const hit = Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.01
                && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 0.01;
              if (hit) throw new Error('наложение: n=' + n + ' g=' + g + ' wide=' + wide
                + ' ' + JSON.stringify(a) + ' ' + JSON.stringify(b));
            }
          }
        }
      }
    }
  });
});

describe('итог игры', () => {
  it('лимит и стороны', () => {
    expect(gameWinners('classic', [50, 99], false, { limit: 100, rounds: 5, roundsPlayed: 3 })).toBeNull();
    expect(gameWinners('classic', [50, 120], false, { limit: 100, rounds: 5, roundsPlayed: 3 })).toEqual([1]);
    expect(gameWinners('kozel', [50, 120, 10], false, { limit: 101, rounds: 5, roundsPlayed: 3 })).toEqual([2]);
    expect(gameWinners('fives', [300, 100, 250, 100], true, { limit: 500, rounds: 5, roundsPlayed: 3 })).toEqual([0]);
    expect(gameWinners('mexican', [30, 20], false, { limit: 0, rounds: 5, roundsPlayed: 4 })).toBeNull();
    expect(gameWinners('mexican', [30, 20], false, { limit: 0, rounds: 5, roundsPlayed: 5 })).toEqual([1]);
  });
});

describe('симуляция бот против бота', () => {
  const levels: BotLevel[] = ['easy', 'medium', 'strong'];
  for (const mode of ['classic', 'kozel', 'mexican', 'fives'] as Mode[]) {
    it(`${mode}: партии для 2–10 игроков доигрываются`, () => {
      for (let n = 2; n <= 10; n++) {
        for (let g = 0; g < 12; g++) {
          const rng = rngFrom(n * 1000 + g + 1);
          const teams = n % 2 === 0 && n >= 4 && g % 2 === 0;
          const s = createRound({ mode, n, teams, roundNo: g, rng });
          const total = s.hands.flat().length + s.boneyard.length + (s.root ? 1 : 0);
          let steps = 0;
          while (!s.over) {
            const p = s.current;
            const mv = chooseMove(s, p, levels[(p + g) % 3], rng);
            applyMove(s, p, mv);
            if (++steps > 5000) throw new Error(`зависание: ${mode} n=${n} g=${g}`);
          }
          const onBoard = (s.root ? 1 : 0) + s.arms.reduce((x, a) => x + a.tiles.length, 0);
          expect(onBoard + s.hands.flat().length + s.boneyard.length).toBe(total);
          for (const a of s.arms) {
            let v = a.startValue;
            for (const pl of a.tiles) { expect(pl.inV).toBe(v); v = pl.outV; }
          }
          const d = scoreRound(s);
          expect(d.length).toBe(n);
          expect(d.every(Number.isFinite)).toBe(true);
        }
      }
    });
  }
});
