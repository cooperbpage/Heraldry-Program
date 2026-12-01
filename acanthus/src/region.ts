import { V, v, add, mul, norm, perp, sub, resample, smoothPoly, dist } from './vec';
import type { Params } from './params';

export interface Region {
  bbox: { x0: number; y0: number; x1: number; y1: number };
  outer: V[];
  inner: V[] | null;
  frame: V[][]; // closed polylines to draw as frame
  /** Border mode: the band centre line, oriented in the flow direction. */
  center: { pts: V[]; closed: boolean } | null;
  bandHalf: number;
  /** Symmetry axis x for mirrored fills (region is the left half). */
  axisX: number | null;
  /** Border symmetry: mirror lines (the region is one quadrant / half). */
  mirrorX: number | null;
  mirrorY: number | null;
  /** Frieze: width of the module that is grown once and repeated. */
  repeatX?: number | null;
}

/** Period of the running wave stem in border modes. */
export function waveLength(P: Params, half: number) {
  return half * 2 * (1.6 + (3.0 - 1.6) * P.waves);
}

/** Sutherland-Hodgman clip of a polygon against x>=c / x<=c / y>=c / y<=c. */
export function clipHalf(poly: V[], axis: 'x' | 'y', c: number, keepGreater: boolean): V[] {
  const out: V[] = [];
  const inside = (p: V) => (keepGreater ? p[axis] >= c : p[axis] <= c);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) {
      const t = (c - a[axis]) / (b[axis] - a[axis]);
      out.push(v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
    }
  }
  return out;
}

function signedArea(p: V[]) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i], r = p[(i + 1) % p.length];
    a += q.x * r.y - r.x * q.y;
  }
  return a / 2;
}

export function roundedRect(x0: number, y0: number, x1: number, y1: number, r: number, ds = 2): V[] {
  r = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  const pts: V[] = [];
  const arc = (cx: number, cy: number, a0: number) => {
    const n = Math.max(1, Math.ceil((r * Math.PI) / 2 / ds));
    for (let i = 0; i <= n; i++) {
      const a = a0 + (i / n) * (Math.PI / 2);
      pts.push(v(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
    }
  };
  // clockwise on screen (y down): top edge left->right
  arc(x1 - r, y0 + r, -Math.PI / 2);
  arc(x1 - r, y1 - r, 0);
  arc(x0 + r, y1 - r, Math.PI / 2);
  arc(x0 + r, y0 + r, Math.PI);
  return resample(pts, ds, true);
}

export function ellipsePoly(cx: number, cy: number, rx: number, ry: number, ds = 2): V[] {
  const n = Math.max(64, Math.ceil((Math.PI * (rx + ry)) / ds));
  const pts: V[] = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    pts.push(v(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry));
  }
  return resample(pts, ds, true);
}

/** Heater shield; corners softened by smoothing. */
export function shieldPoly(x0: number, y0: number, x1: number, y1: number, ds = 2, soften = 6): V[] {
  const w = x1 - x0, h = y1 - y0, cx = (x0 + x1) / 2;
  const yMid = y0 + h * 0.4;
  const raw: V[] = [v(x0, y0), v(x1, y0), v(x1, yMid)];
  // right flank: quadratic-ish curve to the point
  const n = 40;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const a = v(x1, yMid), c1 = v(x1, yMid + (y1 - yMid) * 0.55), c2 = v(cx + w * 0.22, y1 - (y1 - yMid) * 0.12), b = v(cx, y1);
    const u = 1 - t;
    raw.push(v(u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y));
  }
  const right = raw.slice(3);
  for (let i = right.length - 2; i >= 0; i--) raw.push(v(2 * cx - right[i].x, right[i].y));
  raw.push(v(x0, yMid));
  let p = resample(raw, ds, true);
  p = smoothPoly(p, soften, true);
  return resample(p, ds, true);
}

/** Offset a smooth closed polygon along its vertex normals (positive = outward). */
export function offsetClosed(p: V[], d: number): V[] {
  const ccw = signedArea(p) > 0; // in y-down screen coords, positive area = clockwise visually
  const n = p.length;
  const out: V[] = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i - 1 + n) % n], b = p[(i + 1) % n];
    const t = norm(sub(b, a));
    // outward normal for a polygon with positive signed area (screen clockwise) is (t.y, -t.x)
    const o = ccw ? v(t.y, -t.x) : v(-t.y, t.x);
    out.push(add(p[i], mul(o, d)));
  }
  return out;
}

function ensureClockwise(p: V[]) {
  // y-down: positive signed area == clockwise on screen
  return signedArea(p) > 0 ? p : p.slice().reverse();
}

function baseShape(shape: string, x0: number, y0: number, x1: number, y1: number, cornerR: number): V[] {
  if (shape === 'ellipse') return ellipsePoly((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2);
  if (shape === 'shield') return shieldPoly(x0, y0, x1, y1, 2, Math.max(2, Math.round(cornerR / 2)));
  return roundedRect(x0, y0, x1, y1, cornerR);
}

export function pointInPoly(p: V, poly: V[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function regionContains(r: Region, p: V) {
  if (!pointInPoly(p, r.outer)) return false;
  if (r.inner && pointInPoly(p, r.inner)) return false;
  return true;
}

export function makeRegion(P: Params): Region {
  const W = P.width, H = P.height;
  const m = Math.round(Math.min(W, H) * 0.04);
  const x0 = m, y0 = m, x1 = W - m, y1 = H - m;
  const bbox = { x0, y0, x1, y1 };

  if (P.mode === 'fill') {
    const shape = P.shape === 'frieze' ? 'rect' : P.shape;
    let outer = ensureClockwise(baseShape(shape, x0, y0, x1, y1, Math.min(W, H) * 0.02));
    let axisX: number | null = null;
    const frame = [outer];
    if (P.symmetry) {
      axisX = W / 2;
      // clip to left half
      const clipped: V[] = [];
      const n = outer.length;
      for (let i = 0; i < n; i++) {
        const a = outer[i], b = outer[(i + 1) % n];
        const ain = a.x <= axisX, bin = b.x <= axisX;
        if (ain) clipped.push(a);
        if (ain !== bin) {
          const t = (axisX - a.x) / (b.x - a.x);
          clipped.push(v(axisX, a.y + (b.y - a.y) * t));
        }
      }
      outer = ensureClockwise(clipped);
    }
    return { bbox, outer, inner: null, frame, center: null, bandHalf: 0, axisX, mirrorX: axisX, mirrorY: null };
  }

  // ---- border modes ----
  const band = Math.max(40, Math.min(P.band, Math.min(W, H) * 0.42));
  const half = band / 2;
  if (P.shape === 'frieze') {
    // straight band across the middle of the canvas
    const bh = Math.min(band, H - 2 * m);
    const cy = H / 2;
    const outer = roundedRect(x0, cy - bh / 2, x1, cy + bh / 2, 0);
    const centerPts = resample([v(x0, cy), v(x1, cy)], 2);
    const fbox = { x0, y0: cy - bh / 2, x1, y1: cy + bh / 2 };
    if (P.symmetry) {
      const cx = W / 2;
      const half2 = ensureClockwise(clipHalf(outer, 'x', cx, true));
      return {
        bbox: { ...fbox, x0: cx }, outer: half2, inner: null, frame: [outer],
        center: { pts: resample([v(cx, cy), v(x1, cy)], 2), closed: false }, bandHalf: bh / 2, axisX: null, mirrorX: cx, mirrorY: null,
      };
    }
    // classical running scroll: grow one module (one wave period) and repeat it exactly
    const lam = waveLength(P, bh / 2);
    const mx1 = Math.min(x1, x0 + lam);
    const mod = roundedRect(x0, cy - bh / 2, mx1, cy + bh / 2, 0);
    const mpts = resample([v(x0, cy), v(mx1, cy)], 2);
    return {
      bbox: { ...fbox, x1: mx1 }, outer: ensureClockwise(mod), inner: null,
      frame: [outer], center: { pts: P.reverse ? mpts.reverse() : mpts, closed: false }, bandHalf: bh / 2, axisX: null, mirrorX: null, mirrorY: null,
      repeatX: mx1 - x0,
    };
  }
  const rc = band * (0.3 + P.corner * 1.1);
  let center = ensureClockwise(baseShape(P.shape, x0 + half, y0 + half, x1 - half, y1 - half, rc));
  if (P.shape !== 'rect') center = resample(smoothPoly(center, 4, true), 2, true);
  let outer: V[], inner: V[];
  if (P.shape === 'rect') {
    outer = roundedRect(x0, y0, x1, y1, rc + half);
    inner = roundedRect(x0 + band, y0 + band, x1 - band, y1 - band, Math.max(0, rc - half));
  } else {
    outer = offsetClosed(center, half);
    inner = resample(smoothPoly(offsetClosed(center, -half), 3, true), 2, true);
  }
  outer = ensureClockwise(outer); inner = ensureClockwise(inner);
  if (P.symmetry) {
    // grow one sector and mirror it: a quadrant for rect / oval, a half for the shield
    const cx = W / 2, cy = H / 2;
    const quad = P.shape !== 'shield';
    let o2 = clipHalf(outer, 'x', cx, true), i2 = clipHalf(inner, 'x', cx, true);
    if (quad) { o2 = clipHalf(o2, 'y', cy, false); i2 = clipHalf(i2, 'y', cy, false); }
    // centre path: from the top centre, clockwise, to the next mirror line
    const n = center.length;
    let start = 0, best = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(center[i].x - cx) + (center[i].y < cy ? 0 : 1e6);
      if (d < best) { best = d; start = i; }
    }
    const path: V[] = [];
    for (let k = 0; k < n; k++) {
      const p = center[(start + k) % n];
      if (k > 4 && (quad ? p.y > cy : p.x < cx)) break;
      if (p.x >= cx - 0.5) path.push(p);
    }
    path[0] = v(cx, path[0].y);
    if (quad) path[path.length - 1] = v(path[path.length - 1].x, cy);
    return {
      bbox: { x0: cx, y0, x1, y1: quad ? cy : y1 }, outer: ensureClockwise(o2), inner: i2.length > 2 ? ensureClockwise(i2) : null,
      frame: [outer, inner], center: { pts: resample(path, 2), closed: false }, bandHalf: half, axisX: null,
      mirrorX: cx, mirrorY: quad ? cy : null,
    };
  }
  const pts = P.reverse ? center.slice().reverse() : center;
  return { bbox, outer, inner, frame: [outer, inner], center: { pts, closed: true }, bandHalf: half, axisX: null, mirrorX: null, mirrorY: null };
}

/** Distance from p to a polyline (brute force; used sparingly). */
export function distToPoly(p: V, poly: V[]) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ab = sub(b, a);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y || 1)));
    const d = dist(p, add(a, mul(ab, t)));
    if (d < best) best = d;
  }
  return best;
}
export { perp };
