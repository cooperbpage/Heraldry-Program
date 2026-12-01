import type { V } from './vec';
import type { Region } from './region';

/**
 * Occupancy grid + Euclidean distance transform. dist(x,y) is the distance
 * from a point to the nearest occupied cell (outside of region or claimed
 * by an already-placed stem's envelope). Used to find the largest empty
 * circle (where the next scroll should grow) and to test collisions.
 */
export class Field {
  w: number; h: number; cell: number; ox: number; oy: number;
  occ: Uint8Array; base: Uint8Array; tabu: Uint8Array;
  d: Float32Array;
  bd: Float32Array;      // distance to the region boundary
  dt: Float32Array;      // true distance to nearest stem envelope or boundary
  /** Boundary counts this many times less than stems (foliage may approach the frame). */
  boundaryWeight = 2.2;

  constructor(x0: number, y0: number, x1: number, y1: number, cell: number) {
    this.cell = cell;
    this.ox = x0 - cell * 2; this.oy = y0 - cell * 2;
    this.w = Math.ceil((x1 - x0) / cell) + 4;
    this.h = Math.ceil((y1 - y0) / cell) + 4;
    this.occ = new Uint8Array(this.w * this.h);
    this.base = new Uint8Array(this.w * this.h);
    this.tabu = new Uint8Array(this.w * this.h);
    this.d = new Float32Array(this.w * this.h);
    this.bd = new Float32Array(this.w * this.h).fill(1e9);
    this.dt = new Float32Array(this.w * this.h);
  }

  /** Mark everything outside the region as occupied (scanline polygon fill). */
  markOutside(r: Region) {
    const { w, h } = this;
    this.occ.fill(1);
    const polys = [r.outer, ...(r.inner ? [r.inner] : [])];
    for (let j = 0; j < h; j++) {
      const y = this.oy + (j + 0.5) * this.cell;
      const xs: number[] = [];
      for (const poly of polys) {
        for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
          const a = poly[i], b = poly[k];
          if ((a.y > y) !== (b.y > y)) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
      }
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const i0 = Math.max(0, Math.ceil((xs[q] - this.ox) / this.cell - 0.5));
        const i1 = Math.min(w - 1, Math.floor((xs[q + 1] - this.ox) / this.cell - 0.5));
        for (let i = i0; i <= i1; i++) this.occ[j * w + i] = 0;
      }
    }
    // keep a copy of the pure-region mask, compute boundary distance, clear stems
    this.base.set(this.occ);
    this.edt(this.base, this.bd);
    this.occ.fill(0);
  }

  markDisk(p: V, r: number, arr: Uint8Array = this.occ) {
    const c = this.cell;
    const ci = (p.x - this.ox) / c - 0.5, cj = (p.y - this.oy) / c - 0.5, rr = r / c;
    const i0 = Math.max(0, Math.floor(ci - rr)), i1 = Math.min(this.w - 1, Math.ceil(ci + rr));
    const j0 = Math.max(0, Math.floor(cj - rr)), j1 = Math.min(this.h - 1, Math.ceil(cj + rr));
    const r2 = rr * rr;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const dx = i - ci, dy = j - cj;
        if (dx * dx + dy * dy <= r2) arr[j * this.w + i] = 1;
      }
  }

  /** Distance used for growth: stems count fully, the frame counts less. */
  compute() {
    this.edt(this.occ, this.d);
    const k = this.boundaryWeight;
    for (let i = 0; i < this.d.length; i++) {
      const bt = this.base[i] ? 0 : this.bd[i];
      this.dt[i] = Math.min(this.d[i], bt);
      if (bt * k < this.d[i]) this.d[i] = bt * k;
    }
  }

  /** Felzenszwalb & Huttenlocher EDT of mask into out. */
  edt(mask: Uint8Array, out: Float32Array) {
    const { w, h } = this;
    const INF = 1e20;
    const f = new Float64Array(Math.max(w, h));
    const dOut = new Float64Array(Math.max(w, h));
    const vv = new Int32Array(Math.max(w, h));
    const z = new Float64Array(Math.max(w, h) + 1);
    const grid = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) grid[i] = mask[i] ? 0 : INF;
    const edt1 = (n: number) => {
      let k = 0;
      vv[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < n; q++) {
        let s = ((f[q] + q * q) - (f[vv[k]] + vv[k] * vv[k])) / (2 * q - 2 * vv[k]);
        while (s <= z[k]) {
          k--;
          s = ((f[q] + q * q) - (f[vv[k]] + vv[k] * vv[k])) / (2 * q - 2 * vv[k]);
        }
        k++;
        vv[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < n; q++) {
        while (z[k + 1] < q) k++;
        const dq = q - vv[k];
        dOut[q] = dq * dq + f[vv[k]];
      }
    };
    for (let i = 0; i < w; i++) {
      for (let j = 0; j < h; j++) f[j] = grid[j * w + i];
      edt1(h);
      for (let j = 0; j < h; j++) grid[j * w + i] = dOut[j];
    }
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) f[i] = grid[j * w + i];
      edt1(w);
      for (let i = 0; i < w; i++) out[j * w + i] = Math.min(1e9, Math.sqrt(dOut[i]) * this.cell);
    }
  }

  /** Distance to nearest occupied (bilinear). Outside grid => 0. */
  dist(p: V): number { return this.sample(this.d, p); }
  /** True distance to the nearest stem envelope or frame. */
  tdist(p: V): number { return this.sample(this.dt, p); }
  /** True distance to the frame. */
  bdist(p: V): number { return this.sample(this.bd, p); }

  sample(d: Float32Array, p: V): number {
    const x = (p.x - this.ox) / this.cell - 0.5, y = (p.y - this.oy) / this.cell - 0.5;
    const i = Math.floor(x), j = Math.floor(y);
    if (i < 0 || j < 0 || i >= this.w - 1 || j >= this.h - 1) return 0;
    const fx = x - i, fy = y - j, w = this.w;
    const a = d[j * w + i], b = d[j * w + i + 1], c = d[(j + 1) * w + i], e = d[(j + 1) * w + i + 1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
  }

  inRegion(p: V): boolean {
    const i = Math.floor((p.x - this.ox) / this.cell), j = Math.floor((p.y - this.oy) / this.cell);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return false;
    return this.base[j * this.w + i] === 0;
  }

  /** Largest empty circle not covered by the tabu mask. */
  argmax(): { p: V; r: number } {
    let best = -1, bi = 0;
    for (let k = 0; k < this.d.length; k++) {
      if (this.tabu[k]) continue;
      if (this.dt[k] > best) { best = this.dt[k]; bi = k; }
    }
    const i = bi % this.w, j = Math.floor(bi / this.w);
    return { p: { x: this.ox + (i + 0.5) * this.cell, y: this.oy + (j + 0.5) * this.cell }, r: best };
  }
}
