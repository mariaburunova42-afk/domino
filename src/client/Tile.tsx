import React from 'react';

// 3×3 для 0–9, 4×4 для 10–15
const P3: number[][] = [
  [], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8],
  [0, 2, 3, 5, 6, 8], [0, 2, 3, 4, 5, 6, 8], [0, 1, 2, 3, 5, 6, 7, 8], [0, 1, 2, 3, 4, 5, 6, 7, 8],
];
const RING = [0, 1, 2, 3, 4, 7, 8, 11, 12, 13, 14, 15];
const P4: Record<number, number[]> = {
  10: [0, 1, 2, 3, 5, 10, 12, 13, 14, 15],
  11: [0, 1, 2, 3, 5, 6, 9, 12, 13, 14, 15],
  12: RING,
  13: [...RING, 5],
  14: [...RING, 5, 10],
  15: [...RING, 5, 6, 10],
};
export const PIP_COLORS = [
  '#000', '#1b6fd1', '#1f9d55', '#d63a3a', '#8a4bd6', '#e08a1c', '#12a3a8', '#c2337f',
  '#5b7a1f', '#4a4ed8', '#b5651d', '#0e7c86', '#9c2f2f', '#3d6a8a', '#7a5c00', '#444',
];

function Half({ n, colored }: { n: number; colored: boolean }) {
  const big = n > 9;
  const cells = big ? P4[n] : P3[n];
  const size = big ? 16 : 9;
  return (
    <div className={'half' + (big ? ' g4' : '')} style={{ color: colored ? PIP_COLORS[n] : '#1c1a17' }}>
      {Array.from({ length: size }, (_, i) => <i key={i} className={cells.includes(i) ? 'pip' : ''} />)}
    </div>
  );
}

export interface TileProps {
  a: number; b: number;
  u?: number;              // ширина кости в пикселях
  horiz?: boolean;
  colored?: boolean;
  back?: boolean;
  className?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
}

export function TileView({ a, b, u, horiz, colored, back, className = '', style, onClick }: TileProps) {
  return (
    <div
      className={`tile ${horiz ? 'h' : ''} ${back ? 'back' : ''} ${className}`}
      style={{ ...(u ? { fontSize: u } : null), ...style }}
      onClick={onClick}
    >
      {!back && <><Half n={a} colored={!!colored} /><span className="bar" /><Half n={b} colored={!!colored} /></>}
    </div>
  );
}
