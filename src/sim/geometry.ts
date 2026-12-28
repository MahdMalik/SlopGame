export interface Vec { x: number; y: number }
export interface Seg { x1: number; y1: number; x2: number; y2: number }

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const angleTo = (a: Vec, b: Vec) => Math.atan2(b.y - a.y, b.x - a.x);
/** Wraps an angle to [-PI, PI]. */
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function pointSegDist(px: number, py: number, s: Seg): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? clamp(((px - s.x1) * dx + (py - s.y1) * dy) / len2, 0, 1) : 0;
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}

export function segDist(a: Seg, b: Seg): number {
  const cross = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) =>
    (px - ox) * (qy - oy) - (py - oy) * (qx - ox);
  const d1 = cross(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
  const d2 = cross(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
  const d3 = cross(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
  const d4 = cross(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  return Math.min(
    pointSegDist(a.x1, a.y1, b), pointSegDist(a.x2, a.y2, b),
    pointSegDist(b.x1, b.y1, a), pointSegDist(b.x2, b.y2, a),
  );
}
