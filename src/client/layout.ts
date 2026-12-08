import type { Arm, Tile } from '../engine/engine.ts';

export interface Cell { key: string; x: number; y: number; rot: number; first: number; second: number }
export interface Target { arm: string; x: number; y: number; rot: number }
export interface Layout { cells: Cell[]; targets: Target[]; minX: number; maxX: number; minY: number; maxY: number }

// направления по часовой стрелке (ось Y вниз): влево, вверх, вправо, вниз
const DIRS = [[-1, 0], [0, -1], [1, 0], [0, 1]];
// поворот кости, нарисованной вертикально (первое число сверху), чтобы она «смотрела» по направлению
const ROT = [90, 180, 270, 0];
const START_DIR: Record<string, number> = { L: 0, U: 1, R: 2, D: 3 };

/**
 * Раскладка цепочки «вертушкой»: каждая ветка идёт от центра и поворачивает по часовой стрелке,
 * когда упирается в границу своего уровня. Уровни вложены, поэтому ветки не пересекаются.
 */
export function layoutChain(root: Tile | null, arms: Arm[], wide: boolean): Layout {
  const cells: Cell[] = [];
  const targets: Target[] = [];
  if (!root) return { cells, targets: [{ arm: 'root', x: 0, y: 0, rot: 0 }], minX: -2, maxX: 2, minY: -2, maxY: 2 };

  const X0 = wide ? 8 : 3.5, Y0 = wide ? 3.5 : 7, G = 4.5;
  const rootDouble = root.a === root.b;
  cells.push({ key: 't' + root.id, x: 0, y: 0, rot: rootDouble ? 0 : 270, first: root.a, second: root.b });
  const hx = rootDouble ? 0.5 : 1;

  for (const arm of arms) {
    let dir = START_DIR[arm.id];
    if (dir === undefined) continue;
    let px = arm.id === 'L' ? -hx : arm.id === 'R' ? hx : 0;
    let py = arm.id === 'U' ? -1 : arm.id === 'D' ? 1 : 0;
    let seg = 0;
    // предыдущая кость — дубль, стоящий поперёк (от него поворачиваем с торца)
    let perp: { x: number; y: number } | null = (arm.id === 'L' || arm.id === 'R') && rootDouble ? { x: 0, y: 0 } : null;

    const step = (double: boolean) => {
      const [dx, dy] = DIRS[dir];
      const lim = (dx !== 0 ? X0 : Y0) + seg * G;
      const beyond = dx < 0 ? px <= -lim : dx > 0 ? px >= lim : dy < 0 ? py <= -lim : py >= lim;
      if (beyond) {
        const nd = (dir + 1) % 4;
        const [nx, ny] = DIRS[nd];
        let cx: number, cy: number;
        if (perp) {
          cx = perp.x + nx * 2; cy = perp.y + ny * 2;
          px = perp.x + nx * 3; py = perp.y + ny * 3;
        } else {
          const qx = px - dx * 0.5, qy = py - dy * 0.5;
          cx = qx + nx * 1.5; cy = qy + ny * 1.5;
          px = qx + nx * 2.5; py = qy + ny * 2.5;
        }
        dir = nd; seg++; perp = null;
        return { x: cx, y: cy, rot: ROT[dir] };
      }
      if (double) {
        const c = { x: px + dx * 0.5, y: py + dy * 0.5 };
        px += dx; py += dy; perp = c;
        return { x: c.x, y: c.y, rot: dx !== 0 ? 0 : 90 };
      }
      const c = { x: px + dx, y: py + dy };
      px += dx * 2; py += dy * 2; perp = null;
      return { x: c.x, y: c.y, rot: ROT[dir] };
    };

    for (const pl of arm.tiles) {
      const c = step(pl.tile.a === pl.tile.b);
      cells.push({ key: 't' + pl.tile.id, ...c, first: pl.inV, second: pl.outV });
    }
    const g = step(false);
    targets.push({ arm: arm.id, ...g });
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of [...cells, ...targets]) {
    minX = Math.min(minX, c.x - 1.2); maxX = Math.max(maxX, c.x + 1.2);
    minY = Math.min(minY, c.y - 1.2); maxY = Math.max(maxY, c.y + 1.2);
  }
  return { cells, targets, minX, maxX, minY, maxY };
}
