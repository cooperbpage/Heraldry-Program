import { V, v, add, sub, mul, norm, perp, cross, dot, dist, len, resample, hermite, fromAngle, clamp } from './vec';

export type RibKind = 'main' | 'scroll' | 'leaf';
export type RibEnd = 'eye' | 'tip' | 'open' | 'root' | 'seam';

/**
 * A rib is any stem-like spine: the main stem, a branch scroll, or the rib
 * of a free leaf. Everything else (lobes, fingers, eyes, sheaths) hangs off ribs.
 */
export interface Rib {
  id: number;
  gen: number;
  kind: RibKind;
  pts: V[];
  tan: V[];
  nrm: V[];       // left normal = perp(tan)
  s: number[];    // arc length
  kap: number[];  // signed curvature (+ = turning toward nrm)
  hw: number[];   // half width of the drawn stem
  env: number[];  // foliage envelope radius reserved around the stem
  closed: boolean;
  length: number;
  parent: number;      // -1 for roots
  parentIdx: number;   // sample index on parent
  pole: V | null;      // spiral centre
  b: number;           // spiral growth rate
  endR: number;        // radius at which the spiral stops
  end: RibEnd;
  start: RibEnd;
  children: number[];  // sample indices where children attach
  sense: number;       // +1/-1 spiral turning sense (sign of curvature in the spiral)
  axis?: boolean;      // central axial stalk of a symmetric panel
}

export const DS = 2; // sampling step (px)

export function finalize(r: Omit<Rib, 'tan' | 'nrm' | 's' | 'kap' | 'length'> & Partial<Rib>): Rib {
  const p = r.pts, n = p.length;
  const tan: V[] = [], nrm: V[] = [], s: number[] = [], kap: number[] = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const a = r.closed ? p[(i - 1 + n) % n] : p[Math.max(0, i - 1)];
    const b = r.closed ? p[(i + 1) % n] : p[Math.min(n - 1, i + 1)];
    const t = norm(sub(b, a));
    tan.push(t);
    nrm.push(perp(t));
    if (i > 0) acc += dist(p[i - 1], p[i]);
    s.push(acc);
  }
  for (let i = 0; i < n; i++) {
    const i0 = r.closed ? (i - 2 + n) % n : Math.max(0, i - 2);
    const i1 = r.closed ? (i + 2) % n : Math.min(n - 1, i + 2);
    const span = r.closed ? DS * 4 : Math.max(1e-6, (i1 - i0) * DS);
    kap.push(cross(tan[i0], tan[i1]) / span);
  }
  const length = acc + (r.closed ? dist(p[n - 1], p[0]) : 0);
  return { ...(r as Rib), tan, nrm, s, kap, length };
}

/** Unit direction of travel along a log spiral (pole c, sense sigma, rate b) at p. */
export function spiralDir(p: V, c: V, sigma: number, b: number): V {
  const er = norm(sub(p, c));
  return norm(sub(mul(perp(er), sigma), mul(er, b)));
}

/**
 * Log spiral from p inward toward pole c. Stops at radius rEnd or after
 * maxTurn radians of turning. Returns points sampled every DS.
 */
export function logSpiral(p: V, c: V, sigma: number, b: number, rEnd: number, maxTurn = Infinity): { pts: V[]; r: number[] } {
  const d = sub(p, c);
  const r0 = len(d);
  const th0 = Math.atan2(d.y, d.x);
  const pts: V[] = [p];
  const rs: number[] = [r0];
  const k = Math.sqrt(1 + b * b);
  let phi = 0, r = r0;
  let guard = 0;
  while (r > rEnd && phi < maxTurn && guard++ < 20000) {
    phi += DS / (r * k);
    r = r0 * Math.exp(-b * phi);
    const th = th0 + sigma * phi;
    pts.push(v(c.x + Math.cos(th) * r, c.y + Math.sin(th) * r));
    rs.push(r);
  }
  return { pts, r: rs };
}

/**
 * Find points along rib where a log spiral about pole c leaves the rib
 * tangentially. Returns interpolated attachment points.
 */
export function tangencies(rib: Rib, c: V, b: number, i0: number, i1: number, step = 1) {
  const out: { idx: number; p: V; sigma: number }[] = [];
  let prevF = NaN, prevSig = 0, prevI = -1;
  const n = rib.pts.length;
  for (let k = i0; k <= i1; k += step) {
    const i = rib.closed ? ((k % n) + n) % n : k;
    if (i < 0 || i >= n) continue;
    const p = rib.pts[i], t = rib.tan[i];
    const er = norm(sub(p, c));
    const sig = Math.sign(cross(er, t)) || 1;
    const u = norm(sub(mul(perp(er), sig), mul(er, b)));
    const f = cross(u, t);
    if (prevI >= 0 && sig === prevSig && Math.sign(f) !== Math.sign(prevF) && dot(u, t) > 0.8) {
      const a = Math.abs(prevF) / (Math.abs(prevF) + Math.abs(f) || 1);
      const pa = rib.pts[prevI];
      out.push({ idx: a < 0.5 ? prevI : i, p: add(pa, mul(sub(p, pa), a)), sigma: sig });
    }
    prevF = f; prevSig = sig; prevI = i;
  }
  return out;
}

/** Simple curve from origin with heading into a spiral start (G1 join). */
export function leadIn(o: V, h: V, p: V, t: V, k0 = 0.42, k1 = 0.42): V[] {
  const n = Math.max(8, Math.ceil(dist(o, p) / DS));
  return resample(hermite(o, h, p, t, k0, k1, n * 2), DS);
}

/** Sine wave following a centre path. */
export function wavePath(center: V[], closed: boolean, amp: number, lambda0: number, phase: number): V[] {
  const pts = resample(center, DS, closed);
  const n = pts.length;
  const L = n * DS;
  // closed paths: whole number of waves; open paths: whole number of half-waves
  // so the stem meets the path centre at both ends (mirror seams)
  const waves = closed ? Math.max(2, Math.round(L / lambda0)) : Math.max(1, Math.round((2 * L) / lambda0)) / 2;
  const out: V[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const nn = perp(norm(sub(b, a)));
    const s = i * DS;
    const off = amp * Math.sin((s / L) * waves * Math.PI * 2 + phase);
    out.push(add(pts[i], mul(nn, off)));
  }
  return resample(out, DS, closed);
}

export function clampIndex(r: Rib, i: number) {
  const n = r.pts.length;
  return r.closed ? ((i % n) + n) % n : clamp(i, 0, n - 1);
}

/** Point/frame at arc length s (extrapolates linearly beyond the ends). */
export function frameAt(r: Rib, s: number): { p: V; t: V; n: V; i: number } {
  const n = r.pts.length;
  if (r.closed) {
    const L = r.length;
    s = ((s % L) + L) % L;
  }
  const f = s / DS;
  if (!r.closed && f <= 0) {
    const t = r.tan[0];
    return { p: add(r.pts[0], mul(t, s)), t, n: r.nrm[0], i: 0 };
  }
  if (!r.closed && f >= n - 1) {
    const t = r.tan[n - 1];
    return { p: add(r.pts[n - 1], mul(t, s - r.s[n - 1])), t, n: r.nrm[n - 1], i: n - 1 };
  }
  const i = Math.min(n - 1, Math.floor(f)), a = Math.min(1, f - i);
  const j = r.closed ? (i + 1) % n : Math.min(n - 1, i + 1);
  const t = norm(add(mul(r.tan[i], 1 - a), mul(r.tan[j], a)));
  return { p: add(mul(r.pts[i], 1 - a), mul(r.pts[j], a)), t, n: perp(t), i };
}

export function sampleArr(r: Rib, arr: number[], s: number) {
  const n = arr.length;
  if (r.closed) {
    const L = r.length; s = ((s % L) + L) % L;
    const f = s / DS, i = Math.floor(f) % n, a = f - Math.floor(f);
    return arr[i] * (1 - a) + arr[(i + 1) % n] * a;
  }
  const f = clamp(s / DS, 0, n - 1), i = Math.min(n - 2, Math.floor(f)), a = f - i;
  if (n < 2) return arr[0];
  return arr[i] * (1 - a) + arr[i + 1] * a;
}

export { fromAngle };
