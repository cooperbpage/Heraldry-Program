import type { V } from './vec';
import type { Rib } from './rib';

interface Entry { x: number; y: number; rib: number; i: number; hw: number }

/** Spatial hash over all rib samples for "distance to some other stem" queries. */
export class RibHash {
  cell: number;
  map = new Map<number, Entry[]>();
  ribs: Rib[];
  constructor(ribs: Rib[], cell = 16) {
    this.cell = cell;
    this.ribs = ribs;
    for (const r of ribs) {
      for (let i = 0; i < r.pts.length; i += 2) {
        const p = r.pts[i];
        const k = this.key(Math.floor(p.x / cell), Math.floor(p.y / cell));
        let a = this.map.get(k);
        if (!a) this.map.set(k, (a = []));
        a.push({ x: p.x, y: p.y, rib: r.id, i, hw: r.hw[i] });
      }
    }
  }
  key(i: number, j: number) { return (i + 4096) * 8192 + (j + 4096); }

  /**
   * Distance from q to the nearest stem surface, ignoring samples of rib
   * `self` within arc window `win` of arc position `s`.
   * Searches up to radius maxR (returns maxR if nothing closer).
   */
  nearest(q: V, self: number, s: number, win: number, maxR: number): number {
    const c = this.cell;
    const ci = Math.floor(q.x / c), cj = Math.floor(q.y / c);
    const R = Math.ceil(maxR / c);
    let best = maxR;
    const selfRib = self >= 0 ? this.ribs[self] : null;
    for (let ring = 0; ring <= R; ring++) {
      // early out: anything in this ring is at least (ring-1)*c away
      if ((ring - 1) * c > best) break;
      for (let dj = -ring; dj <= ring; dj++) {
        for (let di = -ring; di <= ring; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== ring) continue;
          const a = this.map.get(this.key(ci + di, cj + dj));
          if (!a) continue;
          for (const e of a) {
            if (selfRib && e.rib === self) {
              let ds = Math.abs(selfRib.s[e.i] - s);
              if (selfRib.closed) ds = Math.min(ds, selfRib.length - ds);
              if (ds < win) continue;
            }
            const d = Math.hypot(e.x - q.x, e.y - q.y) - e.hw;
            if (d < best) best = d;
          }
        }
      }
    }
    return best;
  }
}
