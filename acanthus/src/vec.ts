export interface V { x: number; y: number }

export const v = (x: number, y: number): V => ({ x, y });
export const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: V, s: number): V => ({ x: a.x * s, y: a.y * s });
export const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
export const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
export const len = (a: V) => Math.hypot(a.x, a.y);
export const dist = (a: V, b: V) => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (a: V): V => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};
/** left-hand perpendicular (rotate +90deg in a y-down screen this is visually clockwise, but we treat math coords consistently) */
export const perp = (a: V): V => ({ x: -a.y, y: a.x });
export const lerp = (a: V, b: V, t: number): V => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const fromAngle = (a: number, r = 1): V => ({ x: Math.cos(a) * r, y: Math.sin(a) * r });
export const angle = (a: V) => Math.atan2(a.y, a.x);
export const rot = (a: V, t: number): V => {
  const c = Math.cos(t), s = Math.sin(t);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
};
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
export const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};

/** Cubic bezier sampled into n+1 points. */
export function bezier(p0: V, p1: V, p2: V, p3: V, n: number): V[] {
  const out: V[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y });
  }
  return out;
}

/** Bezier between two points with given unit tangent directions (Hermite-like). */
export function hermite(p0: V, d0: V, p1: V, d1: V, k0 = 0.38, k1 = 0.38, n = 12): V[] {
  const c = dist(p0, p1);
  return bezier(p0, add(p0, mul(d0, c * k0)), sub(p1, mul(d1, c * k1)), p1, n);
}

/** Resample a polyline at uniform arc length spacing. */
export function resample(pts: V[], ds: number, closed = false): V[] {
  const src = closed ? [...pts, pts[0]] : pts;
  if (src.length < 2) return src.slice();
  const out: V[] = [src[0]];
  let carry = 0;
  for (let i = 1; i < src.length; i++) {
    const a = src[i - 1], b = src[i];
    const L = dist(a, b);
    let t = ds - carry;
    while (t <= L) {
      out.push(lerp(a, b, t / L));
      t += ds;
    }
    carry = L - (t - ds);
  }
  if (!closed) {
    const last = src[src.length - 1];
    if (dist(out[out.length - 1], last) > ds * 0.3) out.push(last);
    else out[out.length - 1] = last;
  } else if (dist(out[out.length - 1], src[0]) < ds * 0.5) out.pop();
  return out;
}

export function polyLength(pts: V[], closed = false) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  if (closed && pts.length > 1) L += dist(pts[pts.length - 1], pts[0]);
  return L;
}

/** Chaikin-ish smoothing preserving endpoints. */
export function smoothPoly(pts: V[], iters = 1, closed = false): V[] {
  let p = pts;
  for (let k = 0; k < iters; k++) {
    const n = p.length;
    const q: V[] = [];
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) { q.push(p[i]); continue; }
      const a = p[(i - 1 + n) % n], b = p[i], c = p[(i + 1) % n];
      q.push({ x: (a.x + 2 * b.x + c.x) / 4, y: (a.y + 2 * b.y + c.y) / 4 });
    }
    p = q;
  }
  return p;
}
