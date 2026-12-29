export interface Box { x0: number; y0: number; x1: number; y1: number }

const CELL = 256;
const MAX_CELLS = 100;
const key = (cx: number, cy: number) => (cx + 32768) * 65536 + cy + 32768;

export const around = (x: number, y: number, r: number): Box => ({ x0: x - r, y0: y - r, x1: x + r, y1: y + r });
export const overlaps = (a: Box, b: Box) => a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;

/** Looks things up by place, so nothing ever has to loop over the whole map. */
export class Grid<T> {
  private cells = new Map<number, T[]>();
  private big: { item: T; box: Box }[] = [];
  readonly all: T[] = [];

  add(item: T, box: Box) {
    this.all.push(item);
    const [x0, y0, x1, y1] = [box.x0, box.y0, box.x1, box.y1].map((v) => Math.floor(v / CELL));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) {
      this.big.push({ item, box });
      return;
    }
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = key(cx, cy);
        const cell = this.cells.get(k);
        if (cell) cell.push(item);
        else this.cells.set(k, [item]);
      }
    }
  }

  remove(item: T) {
    const drop = (list: T[]) => { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); };
    drop(this.all);
    for (const cell of this.cells.values()) drop(cell);
    this.big = this.big.filter((b) => b.item !== item);
  }

  /** Calls fn for everything near the box. An item on a cell border can come up twice. */
  each(box: Box, fn: (item: T) => void) {
    const x1 = Math.floor(box.x1 / CELL);
    const y1 = Math.floor(box.y1 / CELL);
    for (let cx = Math.floor(box.x0 / CELL); cx <= x1; cx++) {
      for (let cy = Math.floor(box.y0 / CELL); cy <= y1; cy++) this.cells.get(key(cx, cy))?.forEach(fn);
    }
    for (const b of this.big) if (overlaps(b.box, box)) fn(b.item);
  }

  query(box: Box): Set<T> {
    const out = new Set<T>();
    this.each(box, (t) => out.add(t));
    return out;
  }
}
