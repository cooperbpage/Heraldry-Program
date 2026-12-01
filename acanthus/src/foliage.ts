import { lerp as lerpV, V, v, add, sub, mul, norm, dist, fromAngle, hermite, mix, clamp, rot, perp, smoothPoly } from './vec';
import { Rng } from './rng';
import type { Params } from './params';
import type { Structure } from './compose';
import { Rib, DS, frameAt, sampleArr, finalize } from './rib';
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
    drawRib(ctx, r);
    if (r.axis) {
      // a smooth fluted stalk clasped by two pairs of sheathing leaves
      for (const f of [0.3, 0.62]) drawSheath(ctx, r, Math.round((r.pts.length - 1) * f), 2.2);
    } else drawLobes(ctx, r);
    drawTerminal(ctx, r);
    if (P.sheaths) for (const ci of r.children) drawSheath(ctx, r, ci, 1);
    if (r.start === 'root' && ctx.S.region.center) {
      drawRosette(ctx, r.pts[0], ctx.S.region.bandHalf * 0.5, 6, 0);
    } else if (r.start === 'root') drawSheath(ctx, r, 0, ctx.S.region.axisX != null ? 3.2 : 2.2);
    if (r.end === 'seam') {
      const R = r.endR > 0 ? r.endR : ctx.S.region.bandHalf * 0.5;
      drawRosette(ctx, r.pts[r.pts.length - 1], R, 6, Math.PI / 6);
    }
  }
  return ctx.out;
}

// ------------------------------------------------------------------ extents

function lobeCap(ctx: Ctx, r: Rib) {
  const base = ctx.S.envCap0 * mix(1.3, 2.1, ctx.P.lobeSize);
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
      let t = 1.5;
      while (t <= cap) {
        if (concave && hw + t > R * 0.85) break;
        const q = add(r.pts[i], mul(nn, hw + t));
        const dO = ctx.hash.nearest(q, r.id, r.s[i], win, cap * 2 + 4);
        const dB = B.bdist(q);
        if (t > kOther * dO || t > 6 * dB) break;
        e = t;
        // safe step: the medial limit cannot be reached before this
        const slack = Math.min(kOther * dO - t, 6 * dB - t) / (1 + kOther);
        t += Math.max(1.5, slack * 0.9);
      }
      e = Math.min(e, cap);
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

interface FlatLobe { outline: V[]; veins: V[][]; eye: V[] | null; front: V; h: number; xmax: number; fw: number }

interface LobeSpec {
  h: number;        // reach away from the midrib
  w: number;        // length of attachment along the midrib
  alpha: number;    // axis angle from the midrib direction (rad)
  k: number;        // number of fingers
  curl: number;     // forward curl multiplier (tips curl most)
  fan: number;      // fan spread multiplier
  pointed?: number; // override pointedness 0..1
}

/**
 * One acanthus lobe in flat coordinates (x along the midrib, y away from it).
 * Anatomy: a palm springing from under the midrib, divided into 1-6 curved,
 * tapering finger-blades held in a narrow fan (40-60 deg). Every blade has a
 * convex outer and concave inner edge and bends toward the leaf tip; the
 * leading finger is the longest. Sinus bottoms are rounded; only the finger
 * tips are sharp.
 */
function lobeFlat(ctx: Ctx, L: LobeSpec): FlatLobe {
  const { P, rng } = ctx;
  const J = P.jitter;
  const { h, w, alpha, k } = L;
  const pointed = L.pointed ?? P.pointed;
  const spread = mix(34, 62, Math.min(1, (k - 1) / 4)) * L.fan * DEG * rng.jit(1, 0.1 * J);
  const backA = spread * 0.55;
  const curlAng = mix(8, 55, P.curl) * DEG * L.curl;
  const tau = mix(75, 22, pointed) * DEG; // tip angle
  const depth = mix(0.5, 0.68, pointed);

  const phi: number[] = [], len: number[] = [];
  for (let j = 0; j < k; j++) {
    const u = k === 1 ? 1 : j / (k - 1);
    phi.push(k === 1 ? alpha : alpha + backA - u * spread);
    let l = mix(0.78, 1.0, u);
    if (j === k - 1 && k > 1) l *= 1.25; // leading finger
    len.push(l * rng.jit(1, 0.07 * J));
  }
  const ax = fromAngle(alpha);
  const qd = 0.4, rpU = 0.24, rfU = 0.4;
  let ymaxU = 0;
  for (let j = 0; j < k; j++) ymaxU = Math.max(ymaxU, qd * Math.sin(alpha) + (rpU + rfU * len[j]) * Math.sin(Math.max(phi[j] - curlAng * 0.3, 0.12)));
  const ell = h / Math.max(0.22, ymaxU);
  const M = v(0.4 * w, 0);
  const Q = add(M, mul(ax, qd * ell));
  const rp = rpU * ell, rf = rfU * ell;
  const T: V[] = [], dirs: number[] = [];
  for (let j = 0; j < k; j++) {
    const u = k === 1 ? 1 : j / (k - 1);
    const bend = curlAng * (0.5 + 0.5 * u);
    const base = add(Q, fromAngle(phi[j], rp));
    T.push(add(base, fromAngle(phi[j] - bend * 0.45, rf * len[j])));
    dirs.push(phi[j] - bend);
  }
  const arrive = (j: number) => fromAngle(dirs[j] - tau / 2);
  const leave = (j: number) => fromAngle(dirs[j] + Math.PI + tau / 2);

  const Rb = v(0, 0), Rf = v(w, 0);
  const pts: V[] = [];
  const push = (seg: V[]) => { if (pts.length) seg = seg.slice(1); pts.push(...seg); };
  const backDir = norm(rot(norm(sub(T[0], Rb)), 28 * DEG));
  push(hermite(Rb, backDir, T[0], arrive(0), 0.5, 0.45, 16));
  for (let j = 0; j < k - 1; j++) {
    const pm = (phi[j] + phi[j + 1]) / 2 - curlAng * 0.25;
    const rs = rp + rf * Math.min(len[j], len[j + 1]) * (1 - depth);
    const Sj = add(Q, fromAngle(pm, rs));
    const into = fromAngle(pm + Math.PI), sd = fromAngle(pm - 90 * DEG);
    // rounded sinus bottom
    const a = norm(add(mul(into, 0.5), mul(sd, 0.85)));
    const b2 = norm(add(mul(into, -0.5), mul(sd, 0.85)));
    push(hermite(T[j], leave(j), Sj, a, 0.42, 0.3, 10));
    push(hermite(Sj, b2, T[j + 1], arrive(j + 1), 0.3, 0.5, 10));
  }
  push(hermite(T[k - 1], leave(k - 1), Rf, fromAngle(-100 * DEG), 0.5, 0.5, 18));

  const veins: V[][] = [];
  if (P.veins > 0.05 && h > ctx.minLobe * 3.5) {
    // the pipe: one raised line from the palm into the leading finger
    const tipF = T[k - 1];
    const a0 = v(M.x + 0.05 * w, 0.06 * h);
    const fb = add(Q, fromAngle(phi[k - 1], rp));
    const end = add(fb, mul(sub(tipF, fb), 0.7));
    veins.push(hermite(a0, norm(sub(Q, a0)), end, fromAngle(dirs[k - 1]), 0.45, 0.4, 16));
    if (P.veins > 0.55) {
      for (let j = 0; j < k - 1; j++) {
        const b0 = add(Q, fromAngle(phi[j], rp * 0.6));
        const e = add(add(Q, fromAngle(phi[j], rp)), mul(sub(T[j], add(Q, fromAngle(phi[j], rp))), 0.55));
        veins.push(hermite(b0, fromAngle(phi[j]), e, fromAngle(dirs[j]), 0.4, 0.4, 8));
      }
    }
  }
  let xmax = 0;
  for (const p of pts) xmax = Math.max(xmax, p.x);
  return { outline: pts, veins, eye: null, front: Rf, h, xmax, fw: Math.max(1, rp * spread / Math.max(1, k)) };
}

// ------------------------------------------------------------------ leaves

/** Build a leaf midrib (spine) springing from rib r at arc s0 on `side`. */
function leafSpine(ctx: Ctx, r: Rib, s0: number, side: number, L: number, theta0: number, tipCurl: number): Rib | null {
  const base = frameAt(r, s0);
  let p = add(base.p, mul(base.n, side * sampleArr(r, r.hw, s0) * 0.3));
  const pts: V[] = [p];
  const n = Math.max(6, Math.round(L / DS));
  for (let i = 1; i < n; i++) {
    const u = i / (n - 1);
    const f = frameAt(r, s0 + u * L * 0.9);
    let rel = theta0 * (1 - 0.45 * u);
    const tu = clamp((u - 0.7) / 0.3, 0, 1);
    rel -= tipCurl * tu * tu; // the tip turns over, back toward the stem
    const d = rot(f.t, side * rel);
    p = add(p, mul(d, DS));
    if (!ctx.S.field.inRegion(p) && u > 0.4) break;
    pts.push(p);
  }
  if (pts.length < 6) return null;
  const m = pts.length;
  const hw0 = Math.max(ctx.P.line * 0.8, sampleArr(r, r.hw, s0) * 0.32);
  return finalize({
    id: -1, gen: r.gen + 1, kind: 'leaf', pts, hw: pts.map((_, i) => Math.max(ctx.P.line * 0.45, hw0 * (1 - 0.8 * i / (m - 1)))),
    env: pts.map(() => 0), closed: false, parent: r.id, parentIdx: 0, pole: null, b: 0, endR: 0,
    end: 'tip', start: 'open', children: [], sense: side,
  });
}

/**
 * One acanthus leaf as a single closed silhouette, built the way the leaf is
 * drawn by hand: along the midrib, the "eyes" (sinus bottoms) are set out
 * first; between consecutive eyes each lobe rises as an arc whose edge is cut
 * into 2-6 curved fingers, the leading finger longest and overhanging the next
 * sinus; the tip is a three-finger lobe that turns over. Coordinates: x along
 * the midrib 0..L, y across (+ = outer side). Returns outline + inner lines.
 */
interface LeafFlat { outline: V[]; lines: V[][]; eyes: V[][]; comma: V[]; commaLines: V[][] }

function leafFlat(ctx: Ctx, L: number, Wp: (x: number) => number, Wn: (x: number) => number, nL: number, wrap: number, outerSign = 1): LeafFlat {
  const { P, rng } = ctx;
  const J = P.jitter;
  const tau = mix(100, 32, P.pointed) * DEG;
  const curl = mix(4, 40, P.curl) * DEG;
  const depth = mix(0.75, 1.0, P.pointed);
  const lines: V[][] = [], eyes: V[][] = [];
  const xTip0 = L * 0.8;

  // eye positions: lobes shorten toward the tip
  const eyesAt = (n: number) => {
    const wts: number[] = [];
    for (let i = 0; i < n; i++) wts.push(Math.pow(0.86, i) * rng.jit(1, 0.08 * J));
    const tot = wts.reduce((a, b) => a + b, 0);
    const x0 = L * 0.03;
    const xe: number[] = [x0];
    for (let i = 0; i < n; i++) xe.push(xe[i] + ((xTip0 - x0) * wts[i]) / tot);
    return xe;
  };

  const side = (W: (x: number) => number, sign: number): V[] => {
    // the stem-side edge stays calm: half as many lobes, small, no eyes
    const inner = sign !== outerSign;
    const nS = inner ? Math.max(1, Math.ceil(nL / 2)) : nL;
    const xe = eyesAt(nS);
    const nLs = nS;
    const pts: V[] = [];
    const push = (seg: V[]) => { if (pts.length) seg = seg.slice(1); pts.push(...seg); };
    const ye = (x: number) => (x >= L - 1e-6 ? 0 : Math.max(wrap, W(x) * 0.34));
    for (let i = 0; i <= nLs; i++) {
      const isTip = i === nLs;
      const a = xe[i], b = isTip ? L : xe[i + 1], span = b - a;
      const Wl = Math.max(W(a + span * (isTip ? 0.2 : 0.6)), 1);
      if (Wl < ctx.minLobe) {
        // too small for fingers: plain scallop
        push(hermite(v(a, i === 0 ? wrap : ye(a)), fromAngle(60 * DEG), v(b, ye(b)), fromAngle(-60 * DEG), 0.5, 0.5, 10));
        continue;
      }
      let k = Math.round(P.fingers + (i === 0 ? -1 : 0) + rng.range(-0.4, 0.4) * J);
      if (Wl < ctx.minLobe * 6) k = Math.min(k, 2);
      if (inner) k = Math.min(k, 2);
      k = clamp(k, 1, 6);
      // fingers radiate from a point just above the eye, fanning from an
      // upright back finger to a forward leading finger that overhangs the
      // next sinus
      const ya = i === 0 ? wrap : ye(a), yb = ye(b);
      const Hl = Math.max(W(a + span * (isTip ? 0.25 : 0.6)) - ya, ctx.minLobe);
      // finger tips lie along the lobe's outer edge, rising toward the
      // leading finger; sinuses are cut deep toward the lobe's centre
      const O = v(a + span * 0.5, ya + Hl * 0.25);
      const T: V[] = [], dirs: number[] = [], flen: number[] = [], th: number[] = [];
      for (let j = 0; j < k; j++) {
        const u = k === 1 ? 1 : j / (k - 1);
        const xt = a + span * mix(0.18, 1.08, u);
        const yt = ya + Hl * mix(0.78, 1.0, Math.sin(u * Math.PI * 0.5)) * rng.jit(1, 0.05 * J);
        const tp = v(xt, yt);
        const t = Math.atan2(tp.y - O.y, tp.x - O.x);
        th.push(t);
        T.push(tp);
        dirs.push(t - curl * (0.3 + 0.7 * u) - 24 * DEG);
        flen.push(dist(tp, O));
      }
      push(hermite(v(a, ya), fromAngle(70 * DEG), T[0], fromAngle(dirs[0] - tau / 2), 0.5, 0.45, 14));
      for (let j = 0; j < k - 1; j++) {
        const tm = (th[j] + th[j + 1]) / 2;
        const mid = lerpV(T[j], T[j + 1], 0.5);
        const Sj = lerpV(mid, O, mix(0.24, 0.36, P.pointed) * depth);
        const tg = fromAngle(tm - Math.PI / 2);
        push(hermite(T[j], fromAngle(dirs[j] + Math.PI + tau / 2), Sj, tg, 0.45, 0.3, 10));
        push(hermite(Sj, tg, T[j + 1], fromAngle(dirs[j + 1] - tau / 2), 0.3, 0.5, 10));
      }
      // the leading finger's underside sweeps back down into the next eye
      push(hermite(T[k - 1], fromAngle(dirs[k - 1] + Math.PI + tau / 2), v(b, yb), fromAngle(-95 * DEG), 0.62, 0.55, 18));
      // pipe: a raised line from the lobe's root into its leading finger;
      // short veins run from the lobe centre into the other fingers
      if (P.veins > 0.05 && Wl > ctx.minLobe * 3) {
        const p0 = v(a + span * 0.12, ya + Hl * 0.05);
        const p1 = lerpV(O, T[k - 1], 0.72);
        lines.push(hermite(p0, norm(sub(O, p0)), p1, norm(sub(T[k - 1], O)), 0.45, 0.4, 14).map((q) => v(q.x, q.y * sign)));
        if (P.veins > 0.55) {
          for (let j = 0; j < k - 1; j++) {
            const q0 = lerpV(O, T[j], 0.3), q1 = lerpV(O, T[j], 0.66);
            lines.push([q0, q1].map((q) => v(q.x, q.y * sign)));
          }
        }
      }
      // eye in the sinus ahead of this lobe (not after the last)
      if (!inner && i < nLs && P.eyes > 0.02 && Wl > ctx.minLobe * 3) {
        const re = Math.max(0.8, span * mix(0.025, 0.06, P.eyes));
        const c = v(b - re * 0.2, ye(b) + re * 0.9);
        const tipA = -112 * DEG;
        const tip = add(c, fromAngle(tipA, re * 3));
        const e: V[] = [];
        e.push(...hermite(tip, fromAngle(tipA + Math.PI), add(c, fromAngle(tipA + Math.PI / 2, re)), fromAngle(tipA + Math.PI), 0.4, 0.3, 8));
        for (let q = 1; q < 12; q++) e.push(add(c, fromAngle(tipA + Math.PI / 2 + (q / 12) * Math.PI, re)));
        e.push(...hermite(add(c, fromAngle(tipA - Math.PI / 2, re)), fromAngle(tipA), tip, fromAngle(tipA + Math.PI), 0.3, 0.4, 8));
        eyes.push(e.map((q) => v(q.x, q.y * sign)));
      }
    }
    return pts.map((q) => v(q.x, q.y * sign));
  };

  const top = side(Wp, 1);
  const bot = side(Wn, -1);
  // tip: the blade narrows to a point; over it the turn-over curls back as
  // a smooth comma toward the outer side, its underside marked by lines
  const xa = L * 0.8;
  const pl = top[top.length - 1], pb = bot[bot.length - 1];
  const tipPts: V[] = [pl, pb];
  // turn-over: the tip curls back over the outer side like a breaking wave
  const c = Math.max((L - xa) * 0.9, ctx.minLobe * 1.5);
  const A = v(L - 0.25 * c, 0.02 * c), B = v(L + 0.12 * c, 0.26 * c), C = v(L - 0.3 * c, 0.52 * c);
  const K = v(L - 1.05 * c, 0.3 * c), D = v(L - 0.4 * c, 0.26 * c);
  const comma = [
    ...hermite(A, norm(v(1, 0.45)), B, norm(v(0.1, 1)), 0.45, 0.45, 10),
    ...hermite(B, norm(v(0.1, 1)), C, norm(v(-1, 0.25)), 0.5, 0.45, 12).slice(1),
    ...hermite(C, norm(v(-1, 0.05)), K, norm(v(-0.85, -0.5)), 0.5, 0.35, 12).slice(1),
    ...hermite(K, norm(v(0.97, 0.05)), D, norm(v(1, 0.05)), 0.4, 0.4, 10).slice(1),
    ...hermite(D, norm(v(0.8, -0.6)), A, norm(v(0.7, -0.7)), 0.35, 0.4, 8).slice(1),
  ];
  const commaLines: V[][] = [];
  for (const f of [0.3, 0.6]) {
    const p0 = lerpV(D, A, f * 0.6), p1 = lerpV(C, B, 0.2 + f * 0.4);
    commaLines.push(hermite(p0, norm(v(0.9, 0.4)), p1, norm(v(-0.1, 1)), 0.4, 0.4, 8));
  }
  // midrib: two lines converging toward the tip
  const outline = [...top, ...tipPts.slice(1), ...bot.slice(0, -1).reverse()];
  const fl = (q: V) => v(q.x, q.y * outerSign);
  return { outline, lines, eyes, comma: comma.map(fl), commaLines: commaLines.map((l) => l.map(fl)) };
}

/** Map leaf-flat coords onto a curved spine (y may be either sign). */
function spineMapper(sp: Rib) {
  return (pt: V): V => {
    const f = frameAt(sp, pt.x);
    const kap = sampleArr(sp, sp.kap, pt.x);
    let y = pt.y;
    if (kap * y > 0) {
      const R = (1 / Math.abs(kap)) * 0.9;
      y = Math.sign(y) * R * Math.tanh(Math.abs(y) / R);
    }
    return add(f.p, mul(f.n, y));
  };
}

/**
 * One acanthus leaf on stem r at arc s0: midrib leaving at 20-35 deg and
 * curving with the stem; outline built by leafFlat; base wraps the stem.
 */
function drawLeaf(ctx: Ctx, r: Rib, s0: number, side: number, H: number, opts: { theta0?: number; inner?: number; tries?: number } = {}) {
  const { P, rng } = ctx;
  const J = P.jitter;
  const L = H * mix(1.6, 2.4, P.sweep) * rng.jit(1, 0.1 * J);
  const theta0 = (opts.theta0 ?? mix(40, 25, P.sweep)) * DEG * rng.jit(1, 0.12 * J);
  const tipCurl = mix(4, 30, P.curl) * DEG;
  const spine = leafSpine(ctx, r, s0, side, L, theta0, tipCurl);
  if (!spine) return;
  const Ls = spine.length;
  const Hw = H * 0.6;
  // room between the spine and the parent stem (inner side)
  const roomCache = new Map<number, number>();
  const innerRoom = (x: number) => {
    const key = Math.round(x / 4);
    if (roomCache.has(key)) return roomCache.get(key)!;
    const q = frameAt(spine, x).p;
    let d = Infinity;
    for (let k = -30; k <= 30; k += 3) {
      const ss = s0 + x * 0.9 + k * DS;
      d = Math.min(d, dist(q, frameAt(r, ss).p) - sampleArr(r, r.hw, ss));
    }
    const val = Math.max(0, d - 1);
    roomCache.set(key, val);
    return val;
  };
  const env = (u: number) => Math.pow(Math.sin(Math.PI * clamp(0.06 + u * 0.98, 0, 1)), 0.6);
  const outerW = (x: number) => Hw * env(x / Ls);
  const innerW = (x: number) => Math.min(Hw * 0.55 * (opts.inner ?? 1) * env(x / Ls), Math.max(innerRoom(x) * 0.95, Hw * 0.18 * env(x / Ls)) + 1);
  const nL = clamp(Math.round(mix(2.6, 4.2, P.lobeDensity) + rng.range(-0.3, 0.3) + (H > lobeCap(ctx, r) * 0.8 ? 0.6 : 0)), 2, 5);
  const wrap = Math.max(ctx.P.line, sampleArr(r, r.hw, s0) * 0.6);
  const lf = leafFlat(ctx, Ls, side > 0 ? outerW : innerW, side > 0 ? innerW : outerW, nL, wrap, side);
  // leafFlat's +y is the spine's left normal; outer side is `side`
  const m = spineMapper(spine);
  // never let the frame slice a leaf: shrink it, or drop it
  const margin = P.line * 3;
  const world = lf.outline.map(m);
  const outside = world.some((q) => ctx.S.field.bdist(q) < margin) || lf.comma.some((q) => ctx.S.field.bdist(m(q)) < margin);
  if (outside) {
    if ((opts.tries ?? 0) < 2) drawLeaf(ctx, r, s0, side, H * 0.72, { ...opts, tries: (opts.tries ?? 0) + 1 });
    return;
  }
  ctx.out.push({ paths: [lf.outline.map(m)], closed: true, fill: 'paper', w: 1 });
  for (const ln of lf.lines) ctx.out.push({ paths: [ln.map(m)], closed: false, fill: 'none', w: 0.42 });
  for (const e of lf.eyes) ctx.out.push({ paths: [e.map(m)], closed: true, fill: 'ink', w: 0.4 });
  ctx.out.push({ paths: [lf.comma.map(m)], closed: true, fill: 'paper', w: 1 });
  for (const ln of lf.commaLines) ctx.out.push({ paths: [ln.map(m)], closed: false, fill: 'none', w: 0.42 });
  // midrib
  const mid: V[] = [], mid2: V[] = [];
  const hwm = Math.max(P.line * 0.6, wrap * 0.45);
  for (let x = 0; x < Ls * 0.82; x += DS) {
    const t = 1 - x / (Ls * 0.9);
    mid.push(m(v(x, hwm * t))); mid2.push(m(v(x, -hwm * t)));
  }
  if (mid.length > 2) {
    ctx.out.push({ paths: [mid], closed: false, fill: 'none', w: 0.5 });
    ctx.out.push({ paths: [mid2], closed: false, fill: 'none', w: 0.5 });
  }
}

function drawMidrib(ctx: Ctx, r: Rib) {
  const n = r.pts.length;
  const Lp: V[] = [], Rp: V[] = [];
  const cut = Math.max(2, Math.round(n * 0.86));
  for (let i = 0; i < cut; i++) {
    Lp.push(add(r.pts[i], mul(r.nrm[i], r.hw[i])));
    Rp.push(add(r.pts[i], mul(r.nrm[i], -r.hw[i])));
  }
  ctx.out.push({ paths: [[...Lp, r.pts[cut], ...Rp.reverse()]], closed: true, fill: 'paper', w: 0.8 });
}

/** The turn-over at the end of a spine: a curled tip lobe with underside lines. */
function drawTurnoverAt(ctx: Ctx, spine: Rib, h: number, side: number) {
  const { P } = ctx;
  const w = h * 0.5;
  const s0 = spine.length * 0.8;
  const m = mapper(spine, side, s0);
  const k = clamp(Math.round(P.fingers) - 1, 2, 4);
  const flat = lobeFlat(ctx, { h, w, alpha: 38 * DEG, k, curl: 1.5, fan: 0.9 });
  ctx.out.push({ paths: [flat.outline.map(m)], closed: true, fill: 'paper', w: 1 });
  // underside: parallel contour lines across the fold
  for (const f of [0.3, 0.5, 0.7]) {
    const a = v(w * 0.1 + h * 0.12 * f, h * 0.1), b = v(w * 0.5 + h * 0.5 * f, h * (0.35 + 0.35 * f));
    ctx.out.push({ paths: [hermite(a, v(0.55, 0.83), b, v(0.85, 0.5), 0.4, 0.4, 8).map(m)], closed: false, fill: 'none', w: 0.42 });
  }
}

/**
 * Leaves along a stem, one per node, on the side with more room (convex side
 * favoured); bare stem between them; a leaf at least every ~90 deg of arc.
 * Near the eye of a volute leaves go inside the curl, filling it.
 */
function drawLobes(ctx: Ctx, r: Rib) {
  const { P, rng } = ctx;
  const cap = lobeCap(ctx, r);
  const J = P.jitter;
  let s = r.start === 'open' && !r.closed ? Math.max(r.hw[0] * 4, 8) : 0;
  if (r.start === 'root') s = Math.min(r.length * 0.12, ctx.S.envCap0 * 1.6);
  let sEnd = r.length;
  if (r.end === 'tip') sEnd = r.length * 0.7;
  if (r.end === 'eye') sEnd = r.length - Math.max(8, r.endR * 1.2);
  if (r.closed) sEnd = r.length + s;
  const bare = mix(0.3, 0.0, P.lobeDensity);
  const outBias = mix(1, 2.6, P.asymmetry);
  // leaf size graduates along the stem: full at 25-40% of its length,
  // falling to ~0.45 toward a volute's eye
  const grad = (s: number) => {
    const u = clamp(s / Math.max(1, r.length), 0, 1);
    if (r.closed) return 1;
    if (u < 0.3) return mix(0.75, 1, u / 0.3);
    return r.end === 'eye' ? mix(1, 0.45, (u - 0.3) / 0.7) : mix(1, 0.7, (u - 0.3) / 0.7);
  };
  let lastSide = 0, lastL = 0, gapDone = false;
  let guard = 0;
  const leaves: { s: number; side: number; H: number }[] = [];
  while (s < sEnd && guard++ < 200) {
    const k0 = sampleArr(r, r.kap, s + 10);
    const nearEye = r.end === 'eye' && s > r.length * 0.55;
    const room = (side: number) => Math.min(cap, (extAt(ctx, r, side, s + 6) + extAt(ctx, r, side, s + 25) + extAt(ctx, r, side, s + 50)) / 3);
    const score = (side: number) => {
      const convex = k0 * side < 0;
      return room(side) * (convex ? (nearEye ? 0.5 : outBias) : (nearEye ? 2.5 : 1)) * (side === lastSide ? 0.45 : 1);
    };
    const side = score(1) >= score(-1) ? 1 : -1;
    if (side === lastSide && leaves.length && !gapDone) { s += lastL * 0.3; gapDone = true; continue; }
    gapDone = false;
    let acc = 0;
    for (let q = 0; q < 4; q++) acc += extAt(ctx, r, side, s + q * 15);
    const H = Math.min(cap, (acc / 4) * 1.15) * grad(s) * rng.jit(1, 0.1 * J);
    if (H < ctx.minLobe * 3) { s += 6; continue; }
    leaves.push({ s, side, H });
    lastSide = side;
    const Lleaf = H * mix(1.6, 2.4, P.sweep);
    lastL = Lleaf;
    const kap = Math.abs(sampleArr(r, r.kap, s + Lleaf * 0.5));
    let step = Lleaf * 0.62 * (1 + bare) * rng.jit(1, 0.15 * J);
    if (kap > 1e-4) step = Math.min(step, 1.4 / kap);
    s += Math.max(step, 10);
  }
  // draw tip-ward leaves first so base-ward leaves overlap them
  for (let i = leaves.length - 1; i >= 0; i--) drawLeaf(ctx, r, leaves[i].s, leaves[i].side, leaves[i].H);
  // a leaf branch ends in a terminal leaf continuing its line
  if (r.end === 'tip') {
    const H = Math.max(ctx.minLobe * 2.5, Math.min(cap, r.length * 0.28));
    const kEnd = sampleArr(r, r.kap, r.length * 0.85);
    const side = kEnd > 0 ? -1 : 1;
    drawLeaf(ctx, r, r.length * 0.72, side, H, { theta0: 8, inner: 1.2 });
  }
}

/** Teardrop eye in the overlap of two lobes, ~40% out, point toward the midrib. */
function lobeEye(fl: FlatLobe, size: number): V[] {
  const h = fl.h, Rf = fl.front;
  const re = Math.max(0.9, fl.fw * mix(0.35, 0.65, size));
  const c = v(Rf.x + re * 0.8, 0.4 * h);
  const tipA = -105 * DEG;
  const tip = add(c, fromAngle(tipA, re * 3.0));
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
  if ((P.flutes && r.gen === 0) || r.axis) {
    for (const side of [1, -1]) {
      const seg: V[] = [];
      for (let i = 0; i < n; i++) {
        if (r.hw[i] < minHw || (!r.closed && (i < 4 || i > n - 4))) {
          if (seg.length > 6) ctx.out.push({ paths: [seg.slice()], closed: false, fill: 'none', w: 0.42 });
          seg.length = 0;
          continue;
        }
        seg.push(add(r.pts[i], mul(r.nrm[i], side * r.hw[i] * (P.beads ? 0.5 : 0.3))));
      }
      if (seg.length > 6) ctx.out.push({ paths: [seg], closed: r.closed && seg.length === n, fill: 'none', w: 0.5 });
    }
  }
  if (P.beads && r.gen === 0 && r.kind !== 'leaf' && !r.axis) {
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
  if (r.end === 'tip') return;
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

/** Acanthus rosette: radiating acanthus petals around a button. */
function drawRosette(ctx: Ctx, c: V, R: number, np: number, a0: number) {
  const { P } = ctx;
  for (let layer = 0; layer < 2; layer++) {
    const Rl = layer === 0 ? R : R * 0.6;
    const off = layer === 0 ? a0 : a0 + Math.PI / np;
    const k = 3;
    for (let i = 0; i < np; i++) {
      const a = off + (i / np) * Math.PI * 2;
      const radial = fromAngle(a), tang = fromAngle(a - Math.PI / 2);
      const w = (2 * Math.PI * Rl * 0.22) / np * 1.6;
      const origin = add(c, add(mul(radial, Rl * 0.18), mul(tang, -w * 0.5)));
      const toW = (p: V) => add(origin, add(mul(tang, p.x), mul(radial, p.y)));
      const flat = lobeFlat(ctx, { h: Rl * 0.8, w, alpha: 90 * DEG, k, curl: 0.25, fan: 1.25, pointed: 0.15 });
      ctx.out.push({ paths: [flat.outline.map(toW)], closed: true, fill: 'paper', w: layer === 0 ? 1 : 0.85 });
      if (layer === 0 && P.veins > 0.2) for (const vn of flat.veins.slice(0, 1)) ctx.out.push({ paths: [vn.map(toW)], closed: false, fill: 'none', w: 0.42 });
    }
  }
  ctx.out.push({ paths: [circle(c, R * 0.24)], closed: true, fill: 'paper', w: 0.9 });
  ctx.out.push({ paths: [circle(c, R * 0.13, 16)], closed: true, fill: 'none', w: 0.5 });
  ctx.out.push({ paths: [circle(c, R * 0.05, 10)], closed: true, fill: 'ink', w: 0.4 });
}

/**
 * Turn-over: the leaf tip folds back over itself, showing its underside.
 * A strongly curled tip lobe continues the stem's curl; two fold lines mark
 * where the leaf bends over.
 */
function drawTurnover(ctx: Ctx, r: Rib, size: number) {
  const { P } = ctx;
  const n = r.pts.length;
  const kEnd = r.kap[n - 3] || r.sense;
  const side = kEnd > 0 ? -1 : 1; // fold toward the outside of the curl
  const w = size * 0.4;
  const s0 = r.length - w * 0.6;
  const m = mapper(r, side, s0);
  const k = clamp(Math.round(P.fingers), 2, 5);
  const flat = lobeFlat(ctx, { h: size * 0.7, w, alpha: 28 * DEG, k, curl: 2.2, fan: 0.95 });
  ctx.out.push({ paths: [flat.outline.map(m)], closed: true, fill: 'paper', w: 1 });
  for (const vn of flat.veins.slice(0, 1)) ctx.out.push({ paths: [vn.map(m)], closed: false, fill: 'none', w: 0.42 });
  // fold lines across the root of the turned lobe
  for (const f of [0.22, 0.36]) {
    const y0 = 0.02 * size, y1 = 0.42 * size;
    const line = hermite(v(w * f, y0), v(0.35, 1), v(w * f + size * 0.12, y1), v(0.7, 0.7), 0.4, 0.4, 8);
    ctx.out.push({ paths: [line.map(m)], closed: false, fill: 'none', w: 0.42 });
  }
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
  const reach = Math.max(hw * 2.7, ctx.minLobe * 2) * scale + (scale > 1 ? ctx.S.envCap0 * 0.25 : 0);
  const span = reach * 0.75;
  const k = clamp(Math.round(P.fingers), 2, 4);
  const back = s0 - reach * 0.55;
  for (const side of [-1, 1]) {
    const m0 = mapper(r, side, back);
    const flat = lobeFlat(ctx, { h: reach, w: span, alpha: mix(48, 28, P.sweep) * DEG, k, curl: 1.1, fan: 0.9 });
    // drop the root across the stem's centre line
    const drop = (p: V) => v(p.x, p.y - hw * 1.25 * Math.max(0, 1 - p.y / (reach * 0.35)));
    const m = (p: V) => m0(drop(p));
    ctx.out.push({ paths: [flat.outline.map(m)], closed: true, fill: 'paper', w: 1 });
    for (const vn of flat.veins) ctx.out.push({ paths: [vn.map(m)], closed: false, fill: 'none', w: 0.5 });
  }
}

export { smoothPoly };

/** Dev helper: one flat leaf (no stem) for close inspection. */
export function devLeaf(P: Params, L: number, H: number): Shape[] {
  const ctx: Ctx = { P, S: { scale: 600 } as any, rng: new Rng(P.seed + '|dev'), hash: null as any, out: [], minLobe: 3, ext: new Map() };
  const env = (u: number) => Math.pow(Math.sin(Math.PI * clamp(0.06 + u * 0.98, 0, 1)), 0.6);
  const lf = leafFlat(ctx, L, (x) => H * 0.6 * env(x / L), (x) => H * 0.33 * env(x / L), clamp(Math.round(mix(2.6, 4.2, P.lobeDensity)), 2, 5), 3);
  const m = (p: V) => v(p.x + 40, 300 - p.y);
  const out: Shape[] = [{ paths: [lf.outline.map(m)], closed: true, fill: 'paper', w: 1 }];
  for (const l of lf.lines) out.push({ paths: [l.map(m)], closed: false, fill: 'none', w: 0.42 });
  for (const e of lf.eyes) out.push({ paths: [e.map(m)], closed: true, fill: 'ink', w: 0.4 });
  out.push({ paths: [lf.comma.map(m)], closed: true, fill: 'paper', w: 1 });
  for (const l of lf.commaLines) out.push({ paths: [l.map(m)], closed: false, fill: 'none', w: 0.42 });
  return out;
}
