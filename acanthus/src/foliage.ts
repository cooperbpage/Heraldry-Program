import { V, v, add, sub, mul, norm, dist, fromAngle, hermite, mix, clamp, rot, perp, smoothPoly } from './vec';
import { Rng } from './rng';
import type { Params } from './params';
import type { Structure } from './compose';
import { Rib, DS, frameAt, sampleArr } from './rib';
import { RibHash } from './hash';

/**
 * FOLIAGE
 *
 * Acanthus construction rules applied here:
 *  - Leaves are built from lobes; each lobe is a little hand of 2-5 pointed
 *    "fingers" that fan out and curl toward the growth direction.
 *  - Lobes spring from under the stem (the stem doubles as the leaf's midrib)
 *    and sweep forward along the flow; base-ward lobes overlap tip-ward ones.
 *  - Where one lobe overlaps the next, a small teardrop "eye" is left.
 *  - Lobes grow into the space available: every point of the field is shared
 *    between the nearest stems (a Voronoi split), with the convex side of a
 *    curve given the larger share - so foliage swells on the outside of scrolls
 *    and stays tight inside them.
 *  - "Pipes" (raised veins) run from each lobe's root into its leading finger.
 *  - Leaf tips turn over in the direction of their scroll.
 *  - Branch points are covered by a sheathing leaf (calyx), so stems never
 *    simply touch - they grow out of one another.
 */

export type Fill = 'paper' | 'ink' | 'none';
export interface Shape { paths: V[][]; closed: boolean; fill: Fill; w: number }

const DEG = Math.PI / 180;

interface Ctx {
  P: Params;
  S: Structure;
  rng: Rng;
  hash: RibHash;
  out: Shape[];
  minLobe: number;
  ext: Map<number, { pos: number[]; neg: number[] }>;
}

export function buildFoliage(S: Structure, P: Params): Shape[] {
  const ctx: Ctx = {
    P, S, rng: new Rng(P.seed + '|foliage'), hash: new RibHash(S.ribs), out: [],
    minLobe: Math.max(3, S.scale * 0.009), ext: new Map(),
  };
  for (const r of S.ribs) ctx.ext.set(r.id, computeExtents(ctx, r));

  const order = S.ribs.slice().sort((a, b) => (b.gen - a.gen) || (b.id - a.id));
  for (const r of order) {
    // leaf ribs whose base sits on the parent: draw lobes, rib, tip
    drawLobes(ctx, r);
    drawRib(ctx, r);
    drawTerminal(ctx, r);
    if (P.sheaths) for (const ci of r.children) drawSheath(ctx, r, ci, 1);
    if (r.start === 'root') drawSheath(ctx, r, 0, 1.9);
  }
  return ctx.out;
}

// ------------------------------------------------------------------ extents

function lobeCap(ctx: Ctx, r: Rib) {
  const base = ctx.S.envCap0 * mix(1.0, 1.6, ctx.P.lobeSize);
  return base * Math.pow(0.86, r.gen) * (r.kind === 'leaf' ? 0.85 : 1);
}

function sideShare(ctx: Ctx, r: Rib, i: number, side: number) {
  const k = r.kap[i] * side; // >0: concave side
  const strength = clamp(Math.abs(r.kap[i]) * ctx.S.scale * 0.25, 0, 1);
  const a = ctx.P.asymmetry * strength;
  return k > 0 ? 0.5 - 0.12 * a : 0.5 + 0.2 * a;
}

function computeExtents(ctx: Ctx, r: Rib) {
  const n = r.pts.length;
  const pos = new Array(n).fill(0), neg = new Array(n).fill(0);
  const cap = lobeCap(ctx, r) * 1.1;
  const B = ctx.S.boundary;
  for (let i = 0; i < n; i += 2) {
    for (const side of [1, -1]) {
      const nn = mul(r.nrm[i], side);
      const hw = r.hw[i];
      const kap = r.kap[i];
      const concave = kap * side > 0;
      const R = Math.abs(kap) > 1e-6 ? 1 / Math.abs(kap) : Infinity;
      const f = sideShare(ctx, r, i, side);
      const kOther = f / (1 - f);
      const win = clamp(2.5 * (hw + cap), 24, Math.max(24, Math.PI * R * 0.85));
      let e = 0;
      for (let t = 1.5; t <= cap; t += 1.5) {
        if (concave && hw + t > R * 0.85) break;
        const q = add(r.pts[i], mul(nn, hw + t));
        const dO = ctx.hash.nearest(q, r.id, r.s[i], win, cap * 2 + 4);
        const dB = B.bdist(q);
        if (t > kOther * dO || t > 6 * dB) break;
        e = t;
      }
      (side > 0 ? pos : neg)[i] = e;
    }
  }
  for (let i = 1; i < n; i += 2) {
    const j = Math.min(n - 1, i + 1);
    pos[i] = Math.min(pos[i - 1], pos[j]); neg[i] = Math.min(neg[i - 1], neg[j]);
  }
  return { pos: smoothMin(pos, 3, r.closed), neg: smoothMin(neg, 3, r.closed) };
}

function smoothMin(a: number[], k: number, closed: boolean) {
  const n = a.length;
  const m = a.map((_, i) => {
    let mn = Infinity;
    for (let d = -k; d <= k; d++) {
      let j = i + d;
      if (closed) j = ((j % n) + n) % n; else if (j < 0 || j >= n) continue;
      mn = Math.min(mn, a[j]);
    }
    return mn;
  });
  return m.map((_, i) => {
    let s = 0, c = 0;
    for (let d = -k; d <= k; d++) {
      let j = i + d;
      if (closed) j = ((j % n) + n) % n; else if (j < 0 || j >= n) continue;
      s += m[j]; c++;
    }
    return s / c;
  });
}

function extAt(ctx: Ctx, r: Rib, side: number, s: number) {
  const e = ctx.ext.get(r.id)!;
  return sampleArr(r, side > 0 ? e.pos : e.neg, s);
}

// ------------------------------------------------------------------ mapping

/** Map leaf-local flat coords (x along stem, y away from stem) to world. */
function mapper(r: Rib, side: number, s0: number) {
  return (pt: V): V => {
    const s = s0 + pt.x;
    const f = frameAt(r, s);
    const hw = sampleArr(r, r.hw, s);
    const kap = sampleArr(r, r.kap, s) * side;
    let y = hw * 0.55 + pt.y;
    if (kap > 1e-6) {
      const R = (1 / kap) * 0.9;
      y = R * Math.tanh(y / R);
    }
    return add(f.p, mul(f.n, side * y));
  };
}

// ------------------------------------------------------------------ lobes

interface FlatLobe { outline: V[]; veins: V[][]; eye: V[] | null; front: V; h: number; xmax: number }

interface LobeSpec {
  h: number;        // reach away from the stem
  w: number;        // length of attachment along the stem
  alpha: number;    // axis angle from the stem direction (rad)
  k: number;        // number of fingers
  curl: number;     // 0..1.5 extra forward curl (leaf tips curl most)
  fan: number;      // fan spread multiplier
}

/**
 * One acanthus lobe in flat coordinates (x along the stem, y away from it).
 * Anatomy: a "palm" springing from under the stem, from which 1-6 lanceolate
 * fingers fan out. The back fingers are short and point outward; the front
 * finger is the longest and curls forward with the growth. Sinuses between
 * fingers are cut deep, almost to the palm.
 */
function lobeFlat(ctx: Ctx, L: LobeSpec): FlatLobe {
  const { P, rng } = ctx;
  const J = P.jitter;
  const { h, w, alpha, k } = L;
  const spread = mix(55, 105, Math.min(1, (k - 1) / 4)) * L.fan * DEG * rng.jit(1, 0.12 * J);
  const backA = spread * 0.58, frontA = spread * 0.42;
  const curlAng = mix(5, 60, P.curl) * DEG * L.curl;
  const pnt = mix(0.25, 0.97, P.pointed);
  const depth = mix(0.55, 0.85, P.pointed);

  const phi: number[] = [], len: number[] = [];
  for (let j = 0; j < k; j++) {
    const u = k === 1 ? 1 : j / (k - 1);
    phi.push(k === 1 ? alpha : alpha + backA - u * spread);
    len.push(mix(0.55, 1.0, Math.pow(u, 0.9)) * rng.jit(1, 0.1 * J));
  }
  // palm centre Q, palm radius rp, finger reach rf: solve scale so max height = h
  const ax = fromAngle(alpha);
  const qd = 0.5, rpU = 0.17, rfU = 0.5;
  let ymaxU = 0;
  for (let j = 0; j < k; j++) ymaxU = Math.max(ymaxU, qd * Math.sin(alpha) + (rpU + rfU * len[j]) * Math.sin(Math.max(phi[j], 0.15)));
  const ell = h / Math.max(0.25, ymaxU);
  const M = v(0.4 * w, 0);
  const Q = add(M, mul(ax, qd * ell));
  const rp = rpU * ell, rf = rfU * ell;
  const T: V[] = [], dirs: number[] = [];
  for (let j = 0; j < k; j++) {
    const u = k === 1 ? 1 : j / (k - 1);
    // fingers bend forward; the curl grows toward the leading finger
    const bend = curlAng * (0.35 + 0.65 * u);
    const base = add(Q, fromAngle(phi[j], rp));
    const tip = add(base, fromAngle(phi[j] - bend * 0.5, rf * len[j]));
    T.push(tip);
    dirs.push(phi[j] - bend);
  }
  const arrive = (j: number) => fromAngle(dirs[j] - (1 - pnt) * 90 * DEG);
  const leave = (j: number) => fromAngle(dirs[j] + Math.PI + (1 - pnt) * 90 * DEG);

  const Rb = v(0, 0), Rf = v(w, 0);
  const pts: V[] = [];
  const push = (seg: V[]) => { if (pts.length) seg = seg.slice(1); pts.push(...seg); };
  // back edge: a full convex curve rising from under the stem
  const backDir = norm(rot(norm(sub(T[0], Rb)), 30 * DEG));
  push(hermite(Rb, backDir, T[0], arrive(0), 0.5, 0.4, 16));
  for (let j = 0; j < k - 1; j++) {
    const pm = (phi[j] + phi[j + 1]) / 2 - curlAng * 0.2;
    const rs = rp + rf * Math.min(len[j], len[j + 1]) * (1 - depth);
    const Sj = add(Q, fromAngle(pm, rs));
    // sinus: narrow, slightly rounded at the bottom
    const into = fromAngle(pm + Math.PI);
    const sd = fromAngle(pm - 90 * DEG);
    const a = norm(add(mul(into, 0.75), mul(sd, 0.25 + (1 - pnt) * 0.5)));
    const b2 = norm(add(mul(into, -0.75), mul(sd, 0.25 + (1 - pnt) * 0.5)));
    push(hermite(T[j], leave(j), Sj, a, 0.38, 0.25, 9));
    push(hermite(Sj, b2, T[j + 1], arrive(j + 1), 0.25, 0.45, 9));
  }
  // front edge: sweeps back down under the stem, concave
  const fd = fromAngle(-95 * DEG);
  push(hermite(T[k - 1], leave(k - 1), Rf, fd, 0.45, 0.5, 18));

  const veins: V[][] = [];
  const vein = P.veins;
  if (vein > 0.05 && h > ctx.minLobe * 3.5) {
    // the pipe: a raised channel from the root into the leading finger
    const tipF = T[k - 1];
    const a0 = v(M.x + 0.08 * w, 0.04 * h);
    const fingerBase = add(Q, fromAngle(phi[k - 1], rp));
    const end = add(fingerBase, mul(sub(tipF, fingerBase), 0.72));
    veins.push(hermite(a0, norm(sub(Q, a0)), end, fromAngle(dirs[k - 1]), 0.45, 0.4, 16));
    if (vein > 0.5 && k > 1) {
      const off = mul(perp(norm(sub(end, a0))), 0.055 * h);
      veins.push(hermite(add(a0, mul(off, 0.6)), norm(sub(Q, a0)), add(add(fingerBase, mul(sub(tipF, fingerBase), 0.35)), off),
        fromAngle(dirs[k - 1]), 0.45, 0.4, 12));
    }
    if (vein > 0.3) {
      for (let j = 0; j < k - 1; j++) {
        const fb = add(Q, fromAngle(phi[j], rp * 0.55));
        const e = add(add(Q, fromAngle(phi[j], rp)), mul(sub(T[j], add(Q, fromAngle(phi[j], rp))), 0.6));
        veins.push(hermite(fb, fromAngle(phi[j]), e, fromAngle(dirs[j]), 0.4, 0.4, 8));
      }
    }
  }
  let xmax = 0;
  for (const p of pts) xmax = Math.max(xmax, p.x);
  return { outline: pts, veins, eye: null, front: Rf, h, xmax };
}

/**
 * Lay acanthus leaves along one side of a stem. A leaf is a run of 3-5 lobes,
 * graduated small -> large, ending in a longer, more strongly curled tip lobe
 * (the turn-over). Base-ward lobes overlap those nearer the tip; a teardrop
 * eye sits in each overlap.
 */
function drawLobes(ctx: Ctx, r: Rib) {
  const { P, rng } = ctx;
  const cap = lobeCap(ctx, r);
  const J = P.jitter;
  for (const side of [1, -1]) {
    const lobes: { s: number; flat: FlatLobe; eye: boolean }[] = [];
    let s = r.start === 'open' && !r.closed ? Math.max(r.hw[0] * 2, 4) : 0;
    if (r.start === 'root') s = Math.min(r.length * 0.08, ctx.S.envCap0 * 1.2);
    let sEnd = r.length;
    if (r.end === 'tip') sEnd = r.length - Math.max(4, r.env[r.pts.length - 1] * 1.0);
    if (r.end === 'eye') sEnd = r.length - Math.max(8, r.endR * (P.terminal === 'rosette' ? 1.1 : 1.5));
    if (r.closed) sEnd = r.length + s;
    // stagger the two sides by half a leaf
    if (side < 0) s += rng.range(0.2, 0.6) * Math.min(cap, extAt(ctx, r, side, s) + 1) * 2;
    let guard = 0;
    const nLobes = clamp(Math.round(mix(2.5, 5.4, P.lobeDensity) + rng.range(-0.5, 0.5)), 2, 6);
    while (s < sEnd && guard++ < 200) {
      // size of this leaf from the room available along its length
      let H = Math.min(cap, extAt(ctx, r, side, s + 4));
      let acc = 0;
      for (let q = 0; q < 5; q++) acc += extAt(ctx, r, side, s + (q + 0.5) * Math.max(H, 6) * 0.8);
      H = Math.min(cap, Math.max(H, acc / 5));
      H *= rng.jit(1, 0.12 * J);
      if (H < ctx.minLobe) { s += 4; continue; }
      const m = H < ctx.minLobe * 3 ? 2 : nLobes;
      let sj = s;
      let placed = 0;
      for (let j = 0; j < m; j++) {
        const u = m === 1 ? 1 : j / (m - 1);
        const isTip = j === m - 1;
        // graduated: base lobes smaller, swelling, the tip lobe long and curled
        const prof = isTip ? 0.95 : mix(0.55, 1.0, Math.sin(Math.PI * 0.5 * (j + 1) / m));
        let h = H * prof;
        h = Math.min(h, extAt(ctx, r, side, sj + h * 0.6) * 0.98, extAt(ctx, r, side, sj + h * 1.3) * 1.1);
        if (h < ctx.minLobe) break;
        const w = h * mix(0.6, 0.38, P.lobeDensity) * (isTip ? 0.9 : 1) * rng.jit(1, 0.08 * J);
        if (sj + w * 0.5 > sEnd) break;
        const concave = sampleArr(r, r.kap, sj) * side > 0;
        let alpha = mix(mix(75, 50, u), mix(38, 14, u), P.sweep) * rng.jit(1, 0.08 * J);
        if (isTip) alpha *= 0.8;
        if (concave) alpha *= 0.85;
        let k = Math.round(P.fingers + (isTip ? 1 : 0) + rng.range(-0.6, 0.4) * J);
        if (h < ctx.minLobe * 4) k = Math.min(k, 3);
        if (h < ctx.minLobe * 2.5) k = Math.min(k, 2);
        k = clamp(k, 1, 7);
        const flat = lobeFlat(ctx, { h, w, alpha: alpha * DEG, k, curl: isTip ? 1.5 : 0.7 + 0.3 * u, fan: isTip ? 0.85 : 1 });
        lobes.push({ s: sj, flat, eye: !isTip });
        placed++;
        sj += Math.max(w, flat.xmax * mix(0.7, 0.42, P.lobeDensity)) * (isTip ? 1.0 : 0.85);
      }
      s = placed ? sj + H * 0.15 : s + 4;
    }
    for (let i = lobes.length - 1; i >= 0; i--) {
      const { s: s0, flat, eye } = lobes[i];
      const m = mapper(r, side, s0);
      ctx.out.push({ paths: [flat.outline.map(m)], closed: true, fill: 'paper', w: 1 });
      for (const vn of flat.veins) ctx.out.push({ paths: [vn.map(m)], closed: false, fill: 'none', w: 0.55 });
      if (eye && P.eyes > 0.02 && i + 1 < lobes.length && flat.h > ctx.minLobe * 3.5) {
        ctx.out.push({ paths: [lobeEye(flat, P.eyes).map(m)], closed: true, fill: 'ink', w: 0.5 });
      }
    }
  }
}

/** Teardrop eye just ahead of a lobe's front root, pointing out along the sinus. */
function lobeEye(fl: FlatLobe, size: number): V[] {
  const h = fl.h, Rf = fl.front;
  const re = Math.max(0.7, h * mix(0.025, 0.075, size));
  const c = v(Rf.x + re * 0.2, 0.1 * h + re);
  const tipA = 70 * DEG;
  const tip = add(c, fromAngle(tipA, re * 3.6));
  const e: V[] = [];
  e.push(...hermite(tip, fromAngle(tipA + Math.PI), add(c, fromAngle(tipA + Math.PI / 2, re)), fromAngle(tipA + Math.PI), 0.4, 0.3, 8));
  for (let a = 1; a < 12; a++) e.push(add(c, fromAngle(tipA + Math.PI / 2 + (a / 12) * Math.PI, re)));
  const last = add(c, fromAngle(tipA - Math.PI / 2, re));
  e.push(...hermite(last, fromAngle(tipA), tip, fromAngle(tipA + Math.PI), 0.3, 0.4, 8));
  return e;
}

// ------------------------------------------------------------------ stems

function drawRib(ctx: Ctx, r: Rib) {
  const { P } = ctx;
  const n = r.pts.length;
  const L: V[] = [], Rr: V[] = [];
  for (let i = 0; i < n; i++) {
    let hw = r.hw[i];
    if (r.start === 'root') hw *= 1 + 0.5 * Math.exp(-(i * DS) / (r.hw[0] * 4));
    L.push(add(r.pts[i], mul(r.nrm[i], hw)));
    Rr.push(add(r.pts[i], mul(r.nrm[i], -hw)));
  }
  if (r.closed) {
    ctx.out.push({ paths: [L, Rr], closed: true, fill: 'paper', w: 1 });
  } else {
    const end = r.pts[n - 1], t = r.tan[n - 1], hwE = r.hw[n - 1];
    const cap: V[] = [];
    for (let a = 1; a < 8; a++) {
      const ang = -Math.PI / 2 + (a / 8) * Math.PI;
      cap.push(add(end, add(mul(t, Math.cos(ang) * hwE * (r.end === 'tip' ? 2.5 : 1)), mul(r.nrm[n - 1], -Math.sin(ang) * hwE))));
    }
    const poly = [...L, ...cap, ...Rr.reverse()];
    ctx.out.push({ paths: [poly], closed: true, fill: 'paper', w: 1 });
  }
  // flutes and beads (the stem as a fluted, beaded rib)
  const minHw = 2.6;
  if (P.flutes) {
    for (const side of [1, -1]) {
      const seg: V[] = [];
      for (let i = 0; i < n; i++) {
        if (r.hw[i] < minHw || (!r.closed && (i < 4 || i > n - 4))) {
          if (seg.length > 6) ctx.out.push({ paths: [seg.slice()], closed: false, fill: 'none', w: 0.5 });
          seg.length = 0;
          continue;
        }
        seg.push(add(r.pts[i], mul(r.nrm[i], side * r.hw[i] * (P.beads ? 0.5 : 0.3))));
      }
      if (seg.length > 6) ctx.out.push({ paths: [seg], closed: r.closed && seg.length === n, fill: 'none', w: 0.5 });
    }
  }
  if (P.beads && r.gen <= 1 && r.kind !== 'leaf') {
    let s = r.hw[0] * 3;
    const sEnd = r.closed ? r.length : r.length * 0.9;
    while (s < sEnd) {
      const f = frameAt(r, s);
      const hw = sampleArr(r, r.hw, s);
      if (hw < 3) break;
      const rx = hw * 0.55, ry = hw * 0.26;
      const e: V[] = [];
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        e.push(add(f.p, add(mul(f.t, Math.cos(ang) * rx), mul(f.n, Math.sin(ang) * ry))));
      }
      ctx.out.push({ paths: [e], closed: true, fill: 'none', w: 0.5 });
      s += hw * 2.1;
    }
  }
}

// ------------------------------------------------------------------ terminals

function drawTerminal(ctx: Ctx, r: Rib) {
  const { P, rng } = ctx;
  const n = r.pts.length;
  if (r.closed || n < 3) return;
  const end = r.pts[n - 1], t = r.tan[n - 1];
  if (r.end === 'tip') {
    // turned-over leaf tip: a small three-finger fan curling with the scroll
    const size = Math.max(ctx.minLobe * 1.5, Math.min(r.env[n - 1] * 1.6, lobeCap(ctx, r) * 0.7));
    drawTipFan(ctx, end, t, r.nrm[n - 1], size, r.sense, r.hw[n - 1]);
    return;
  }
  if (r.end !== 'eye' || !r.pole) return;
  const hwE = r.hw[n - 1];
  if (P.terminal === 'rosette') {
    const Rr = dist(end, r.pole) + hwE * 0.6;
    drawRosette(ctx, r.pole, Rr, rng.int(5, 8), rng.range(0, Math.PI * 2));
  } else if (P.terminal === 'eye') {
    const c = add(end, mul(r.nrm[n - 1], 0));
    const rr = Math.max(hwE * 2, 2.5);
    ctx.out.push({ paths: [circle(c, rr)], closed: true, fill: 'paper', w: 1 });
    ctx.out.push({ paths: [circle(c, rr * 0.45)], closed: true, fill: 'none', w: 0.6 });
  } else {
    const size = Math.max(ctx.minLobe * 2, dist(end, r.pole) * 1.3);
    drawTipFan(ctx, end, t, r.nrm[n - 1], size, r.sense, hwE);
  }
}

function circle(c: V, r: number, n = 24): V[] {
  const out: V[] = [];
  for (let i = 0; i < n; i++) out.push(add(c, fromAngle((i / n) * Math.PI * 2, r)));
  return out;
}

function drawRosette(ctx: Ctx, c: V, R: number, np: number, a0: number) {
  const { P } = ctx;
  // outer petals
  for (let layer = 0; layer < 2; layer++) {
    const Rl = layer === 0 ? R : R * 0.62;
    const off = layer === 0 ? a0 : a0 + Math.PI / np;
    for (let i = 0; i < np; i++) {
      const a = off + (i / np) * Math.PI * 2;
      const halfW = (Math.PI / np) * 0.95;
      const base1 = add(c, fromAngle(a - halfW * 0.5, Rl * 0.2));
      const base2 = add(c, fromAngle(a + halfW * 0.5, Rl * 0.2));
      const tip = add(c, fromAngle(a + mix(0, 0.25, P.curl), Rl));
      const td = fromAngle(a + mix(0, 0.25, P.curl));
      const pnt = mix(0.2, 0.8, P.pointed);
      const petal = [
        ...hermite(base1, fromAngle(a - halfW * 1.3), tip, fromAngle(a + (1 - pnt) * 1.2), 0.6, 0.35, 10),
        ...hermite(tip, fromAngle(a + Math.PI - (1 - pnt) * 1.2), base2, fromAngle(a + Math.PI + halfW * 1.3), 0.35, 0.6, 10).slice(1),
      ];
      void td;
      ctx.out.push({ paths: [petal], closed: true, fill: 'paper', w: layer === 0 ? 1 : 0.8 });
      if (layer === 0 && P.veins > 0.3) {
        ctx.out.push({ paths: [[add(c, fromAngle(a, Rl * 0.3)), add(c, fromAngle(a + 0.05, Rl * 0.75))]], closed: false, fill: 'none', w: 0.5 });
      }
    }
  }
  ctx.out.push({ paths: [circle(c, R * 0.22)], closed: true, fill: 'paper', w: 0.9 });
  ctx.out.push({ paths: [circle(c, R * 0.09, 12)], closed: true, fill: 'ink', w: 0.5 });
}

/** A turned-over leaf tip: three fingers, the middle one leading, curling with `sense`. */
function drawTipFan(ctx: Ctx, base: V, t: V, n: V, size: number, sense: number, hw: number) {
  const { P } = ctx;
  // curling direction in world: rotate tangent toward the spiral's sense
  const curl = mix(0.1, 0.9, P.curl) * sense;
  const toW = (p: V) => add(base, add(mul(t, p.x), mul(n, p.y)));
  const fingers = clamp(Math.round(P.fingers), 2, 5);
  const pts: V[] = [];
  const w0 = Math.max(hw * 1.2, size * 0.22);
  const startL = v(-size * 0.25, w0), startR = v(-size * 0.25, -w0);
  const tips: V[] = [], dirs: number[] = [];
  const spread = 95 * DEG;
  for (let j = 0; j <= fingers; j++) {
    const u = j / fingers; // 0 = left(+n) ... 1 = right(-n)
    const a = spread / 2 - u * spread + curl * 0.6;
    const lenF = size * mix(0.65, 1.0, 1 - Math.abs(u - 0.5) * 1.6) * (1 + 0.15 * Math.sin(a) * sense);
    tips.push(add(v(size * 0.05, 0), fromAngle(a, lenF)));
    dirs.push(a + curl * 0.9);
  }
  const pnt = mix(0.3, 0.97, P.pointed);
  // traverse from left (+n) to right (-n): clockwise in this frame
  const arrive = (j: number) => fromAngle(dirs[j] - (1 - pnt) * Math.PI / 2);
  const leave = (j: number) => fromAngle(dirs[j] + Math.PI + (1 - pnt) * Math.PI / 2);
  const push = (seg: V[]) => { if (pts.length) seg = seg.slice(1); pts.push(...seg); };
  push(hermite(startL, fromAngle(70 * DEG), tips[0], arrive(0), 0.45, 0.35, 12));
  for (let j = 0; j < fingers; j++) {
    const am = (Math.atan2(tips[j].y, tips[j].x) + Math.atan2(tips[j + 1].y, tips[j + 1].x)) / 2;
    const sj = fromAngle(am, size * 0.5);
    const sd = fromAngle(am - Math.PI / 2);
    push(hermite(tips[j], leave(j), sj, sd, 0.4, 0.3, 8));
    push(hermite(sj, sd, tips[j + 1], arrive(j + 1), 0.3, 0.4, 8));
  }
  push(hermite(tips[fingers], leave(fingers), startR, fromAngle(-110 * DEG + Math.PI), 0.35, 0.45, 12));
  ctx.out.push({ paths: [pts.map(toW)], closed: true, fill: 'paper', w: 1 });
  if (P.veins > 0.1) {
    const mid = Math.floor(fingers / 2);
    for (let j = 0; j <= fingers; j++) {
      if (P.veins < 0.4 && j !== mid) continue;
      const tp = tips[j];
      const a = v(-size * 0.1, 0);
      ctx.out.push({ paths: [hermite(a, v(1, 0), mul(tp, 0.7), norm(tp), 0.4, 0.4, 8).map(toW)], closed: false, fill: 'none', w: 0.5 });
    }
  }
}

// ------------------------------------------------------------------ sheaths

/**
 * Calyx / sheathing leaf at a node: two leaves clasp the stem from either
 * side, their roots crossing the stem's centre so the junction is hidden -
 * the new stem appears to grow out of the cup.
 */
function drawSheath(ctx: Ctx, r: Rib, i: number, scale: number) {
  const { P } = ctx;
  const hw = Math.max(r.hw[i], 1.5);
  const s0 = r.s[i];
  const reach = Math.max(hw * 2.2, ctx.minLobe * 1.6) * scale + (scale > 1 ? ctx.S.envCap0 * 0.25 : 0);
  const span = reach * 0.75;
  const k = clamp(Math.round(P.fingers), 2, 4);
  const back = s0 - reach * 0.55;
  for (const side of [-1, 1]) {
    const m0 = mapper(r, side, back);
    const flat = lobeFlat(ctx, { h: reach, w: span, alpha: mix(58, 34, P.sweep) * DEG, k, curl: 0.9, fan: 0.9 });
    // drop the root across the stem's centre line
    const drop = (p: V) => v(p.x, p.y - hw * 1.25 * Math.max(0, 1 - p.y / (reach * 0.35)));
    const m = (p: V) => m0(drop(p));
    ctx.out.push({ paths: [flat.outline.map(m)], closed: true, fill: 'paper', w: 1 });
    for (const vn of flat.veins) ctx.out.push({ paths: [vn.map(m)], closed: false, fill: 'none', w: 0.5 });
  }
}

export { smoothPoly };
