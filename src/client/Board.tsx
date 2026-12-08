import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PlayerView } from '../engine/engine.ts';
import type { SeatView } from '../engine/shared.ts';
import { layoutChain } from './layout.ts';
import { TileView } from './Tile.tsx';

interface Props {
  round: PlayerView;
  seats: SeatView[];
  you: number;
  targetArms: string[] | null;       // куда можно поставить выбранную кость
  onTarget: (arm: string) => void;
}

function useSize(ref: React.RefObject<HTMLDivElement>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return size;
}

export function Board(props: Props) {
  return props.round.mode === 'mexican' ? <TrainBoard {...props} /> : <ChainBoard {...props} />;
}

function ChainBoard({ round, targetArms, onTarget }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(ref);
  const [z, setZ] = useState(1);
  const colored = round.maxPip > 6;
  const lay = useMemo(() => layoutChain(round.root, round.arms, w >= h), [round.root, round.arms, w >= h]);
  const bw = lay.maxX - lay.minX, bh = lay.maxY - lay.minY;
  const W = w * z, H = h * z;
  const fit = Math.max(5, Math.min(46, w / bw, h / bh)) || 20;
  const u = fit * z;
  const cx = (lay.minX + lay.maxX) / 2, cy = (lay.minY + lay.maxY) / 2;
  const pos = (x: number, y: number) => ({ left: W / 2 + (x - cx) * u, top: H / 2 + (y - cy) * u });
  // при первом увеличении показываем центр стола
  useEffect(() => {
    const el = ref.current;
    if (el && z > 1) el.scrollTo({ left: (W - w) / 2, top: (H - h) / 2 });
  }, [z]);

  return (
    <>
      <div className={'board' + (z > 1 ? ' zoomed' : '')} ref={ref}>
        <div className="world" style={{ width: W || '100%', height: H || '100%' }}>
          {w > 0 && lay.cells.map(c => (
            <div key={c.key} className="cell" style={{ ...pos(c.x, c.y), transform: `translate(-50%,-50%) rotate(${c.rot}deg)` }}>
              <TileView a={c.first} b={c.second} u={u} colored={colored} className="placed" />
            </div>
          ))}
          {w > 0 && targetArms && lay.targets.filter(t => targetArms.includes(t.arm)).map(t => (
            <div
              key={'g' + t.arm} className="cell target"
              style={{ ...pos(t.x, t.y), transform: `translate(-50%,-50%) rotate(${t.rot}deg)`, fontSize: u }}
              onClick={() => onTarget(t.arm)}
            />
          ))}
          {!round.root && !targetArms && <div className="board-hint">Стол пуст — первый ход</div>}
        </div>
      </div>
      {(fit < 22 || z > 1) && (
        <div className="zoom">
          <button onClick={() => setZ(v => Math.min(4, v * 1.5))} title="Увеличить">+</button>
          <button onClick={() => setZ(v => Math.max(1, v / 1.5))} disabled={z <= 1} title="Уменьшить">−</button>
        </div>
      )}
    </>
  );
}

function TrainBoard({ round, seats, you, targetArms, onTarget }: Props) {
  const colored = round.maxPip > 6;
  const rows = useRef<Record<string, HTMLDivElement | null>>({});
  const lens = round.arms.map(a => a.tiles.length).join(',');
  useEffect(() => {
    for (const el of Object.values(rows.current)) if (el) el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
  }, [lens]);
  // своя ветка сверху, потом общий поезд, потом остальные
  const order = [...round.arms].sort((a, b) => rank(a) - rank(b));
  function rank(a: (typeof round.arms)[number]) { return a.owner === you ? -2 : a.mex ? -1 : a.owner!; }
  const u = round.arms.length > 8 ? 15 : round.arms.length > 5 ? 17 : 20;
  return (
    <div className="board trains">
      {order.map(arm => {
        const can = !!targetArms?.includes(arm.id);
        const owner = arm.owner !== undefined ? seats[arm.owner] : null;
        const pending = round.pendingDouble === arm.id;
        return (
          <div
            key={arm.id}
            className={`train ${can ? 'can' : ''} ${arm.open ? 'open' : ''} ${arm.owner === round.current ? 'turn' : ''} ${pending ? 'pending' : ''}`}
            onClick={() => can && onTarget(arm.id)}
          >
            <div className="train-label">
              <span className="train-name">{arm.mex ? '🚂 Общий поезд' : arm.owner === you ? 'Моя ветка' : owner?.name}</span>
              {arm.open && <span className="tag open">открыта</span>}
              {pending && <span className="tag warn">прикрыть дубль</span>}
            </div>
            <div className="train-row" ref={el => { rows.current[arm.id] = el; }}>
              <TileView a={round.root!.a} b={round.root!.b} u={u} colored={colored} className="hub" />
              {arm.tiles.map(pl => (
                <TileView key={pl.tile.id} a={pl.inV} b={pl.outV} u={u} horiz colored={colored}
                  className={'placed' + (pl.tile.a === pl.tile.b ? ' dbl' : '')} />
              ))}
              {can && <span className="train-ghost" style={{ fontSize: u }} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}
