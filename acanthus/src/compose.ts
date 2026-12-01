import { V, v, add, sub, mul, norm, dist, rot, fromAngle, mix, clamp, resample, cross, dot } from './vec';
import { Rng } from './rng';
import type { Params } from './params';
import { Region, makeRegion, waveLength } from './region';
import { Field } from './field';
import { Rib, DS, finalize, logSpiral, spiralDir, tangencies, leadIn, wavePath, RibKind } from './rib';

/**
 * STRUCTURE (the "skeleton" of the ornament)
 *
 * Construction rules used here, distilled from classical practice:
 *  1. One continuous growth: every stem springs from another stem (or the root);
 *     nothing floats.
 *  2. Branches leave their parent tangentially (no corners), as logarithmic
 *     spirals whose curvature increases steadily toward the eye.
 *  3. Scroll direction alternates: a branch preferably curls against the bend of
 *     its parent, giving S-curves rather than nested Cs.
 *  4. Hierarchy: each generation is thinner and smaller than its parent.
 *  5. Space is filled from the largest void downwards (largest empty circle),
 *     so masses are balanced and gaps are evenly sized.
 *  6. Each stem reserves an envelope around itself for its foliage, so stems
 *     never crowd and leaves have room to spread.
 */

export interface Structure {
  region: Region;
  ribs: Rib[];
  field: Field;
  boundary: Field;
  scale: number;   // characteristic size (px)
  b: number;
  rho: number;
  hw0: number;
  envCap0: number;
  rng: Rng;
}

export function buildStructure(P: Params): Structure {
  const rng = new Rng(P.seed + '|structure');
  const region = makeRegion(P);
  const bb = region.bbox;
  const scale = P.mode === 'border' ? region.bandHalf * 2 : Math.min(bb.x1 - bb.x0, bb.y1 - bb.y0);
  const cell = clamp(Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) / 260, 2, 6);
  const field = new Field(bb.x0, bb.y0, bb.x1, bb.y1, cell);
  field.markOutside(region);
  const boundary = field;

  const b = mix(0.3, 0.13, P.tightness);
  const q = Math.exp(-2 * Math.PI * b);
  const rho = (0.92 * (1 - q)) / (1 + q);
  const hw0 = P.stemWidth / 2;
  const envCap0 = P.mode === 'border'
    ? region.bandHalf * mix(0.32, 0.6, P.lobeSize)
    : scale * mix(0.05, 0.11, P.lobeSize);

  const S: Structure = { region, ribs: [], field, boundary, scale, b, rho, hw0, envCap0, rng };

  if (P.mode === 'border') buildBorderRoot(S, P);
  else buildFillRoots(S, P);

  // branch scrolls fill the big voids, then free leaves fill what is left
  const minScroll = P.mode === 'border'
    ? region.bandHalf * mix(0.7, 0.35, P.branching)
    : scale * mix(0.2, 0.07, P.branching);
  grow(S, P, 'scroll', minScroll, 80);
  const minLeaf = P.mode === 'border'
    ? region.bandHalf * mix(0.62, 0.32, P.leafiness)
    : scale * mix(0.12, 0.045, P.leafiness);
  grow(S, P, 'leaf', minLeaf, 160);
  return S;
}

function markRib(S: Structure, r: Rib) {
  for (let i = 0; i < r.pts.length; i += 2) S.field.markDisk(r.pts[i], r.env[i]);
  // the eye of a volute (rosette / button) is occupied too
  if (r.end === 'eye' && r.pole) S.field.markDisk(r.pole, r.endR * 1.25);
}

function addRib(S: Structure, r: Rib) {
  S.ribs.push(r);
  markRib(S, r);
}

// ---------------------------------------------------------------- roots

function buildBorderRoot(S: Structure, P: Params) {
  const c = S.region.center!;
  const half = S.region.bandHalf;
  const amp = half * mix(0.2, 0.75, P.amplitude);
  const lambda = S.region.repeatX ? S.region.repeatX : waveLength(P, half);
  const sym = S.region.mirrorX != null;
  const pts = wavePath(c.pts, c.closed, amp, lambda, sym ? (S.rng.chance(0.5) ? 0 : Math.PI) : S.region.repeatX ? 0 : S.rng.range(0, Math.PI * 2));
  const env = Math.max(S.hw0 * 1.8, Math.min(S.envCap0 * 0.6, (half - amp) * 0.4));
  const n = pts.length;
  const rib = finalize({
    id: 0, gen: 0, kind: 'main', pts, hw: new Array(n).fill(S.hw0), env: new Array(n).fill(env),
    closed: c.closed, parent: -1, parentIdx: 0, pole: null, b: S.b, endR: 0, end: sym && S.region.mirrorY != null ? 'seam' : 'open',
    start: sym ? 'root' : 'open', children: [], sense: 0,
  });
  addRib(S, rib);
  // the seams where mirrored stems meet carry a motif: reserve room for it
  if (sym) {
    S.field.markDisk(pts[0], half * 0.55);
    if (rib.end === 'seam') S.field.markDisk(pts[pts.length - 1], half * 0.6);
  }
}

function originFor(P: Params, S: Structure): { o: V; h: V }[] {
  const bb = S.region.bbox;
  const W = bb.x1 - bb.x0, H = bb.y1 - bb.y0;
  const cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
  const up = v(0, -1);
  if (S.region.axisX != null) {
    return [{ o: v(S.region.axisX, bb.y1 - H * 0.02), h: norm(rot(up, -0.32)) }];
  }
  switch (P.origin) {
    case 'bottom': return [{ o: v(cx, bb.y1 - H * 0.01), h: norm(rot(up, S.rng.range(-0.3, 0.3))) }];
    case 'left': return [{ o: v(bb.x0 + W * 0.01, cy + H * 0.15), h: norm(rot(v(1, 0), -0.35)) }];
    case 'top-left': return [{ o: v(bb.x0 + W * 0.12, bb.y0 + H * 0.01), h: norm(rot(v(0, 1), -0.4)) }];
    case 'center': {
      const a = S.rng.range(0, Math.PI * 2);
      return [{ o: v(cx, cy), h: fromAngle(a) }, { o: v(cx, cy), h: fromAngle(a + Math.PI) }];
    }
    case 'bottom-left':
    default: return [{ o: v(bb.x0 + W * 0.18, bb.y1 - H * 0.01), h: norm(rot(up, 0.3)) }];
  }
}

function buildFillRoots(S: Structure, P: Params) {
  const origins = originFor(P, S);
  let id = 0;
  if (S.region.axisX != null) {
    // central axial motif: an upright stem on the axis ending in a rosette
    const bb = S.region.bbox, H = bb.y1 - bb.y0;
    const x = S.region.axisX;
    const top = bb.y1 - H * mix(0.45, 0.62, P.scrollSize);
    const pts = resample([v(x, bb.y1 - H * 0.02), v(x, top)], DS);
    const n = pts.length;
    const endR = S.scale * 0.075;
    const axis = finalize({
      id: id++, gen: 0, kind: 'main', pts, hw: pts.map((_, i) => S.hw0 * (1 - 0.3 * i / n)), env: pts.map(() => S.envCap0 * 0.75),
      closed: false, parent: -1, parentIdx: 0, pole: null, b: S.b, endR, end: 'seam', start: 'open', children: [], sense: 0, axis: true,
    });
    addRib(S, axis);
    S.field.markDisk(pts[n - 1], endR * 1.5);
  }
  for (const { o, h } of origins) {
    S.field.compute();
    const r = bestRoot(S, P, o, h, id);
    if (r) { r.id = id++; addRib(S, r); }
  }
}

function envAlong(S: Structure, P: Params, rs: number[], cap: number) {
  return rs.map((r) => Math.max(S.hw0 * 1.2, Math.min(cap, S.rho * r)));
}

function bestRoot(S: Structure, P: Params, o: V, h: V, id: number): Rib | null {
  for (let relax = 0; relax < 3; relax++) {
    const r = bestRootTry(S, P, o, h, id, relax);
    if (r) return r;
  }
  return null;
}

function bestRootTry(S: Structure, P: Params, o: V, h: V, id: number, relax: number): Rib | null {
  const { field, rng } = S;
  const bb = S.region.bbox;
  let best: Rib | null = null, bestScore = -Infinity;
  const cap = S.envCap0 * 1.1;
  const sizeBias = mix(0.55, 1.0, P.scrollSize);
  for (let trial = 0; trial < 500; trial++) {
    const c = v(rng.range(bb.x0, bb.x1), rng.range(bb.y0, bb.y1));
    const Dc = field.tdist(c);
    if (Dc < S.scale * (0.12 - relax * 0.04)) continue;
    const r0 = Dc * rng.range(0.65, 1.1) * sizeBias * (1 - relax * 0.15);
    const oc = sub(o, c);
    const dOC = Math.hypot(oc.x, oc.y);
    if (dOC < r0 * 1.15) continue;
    // approach the circle (c, r0) roughly along a tangent from the origin,
    // then run on around it: the classic sweep into a volute
    const sigma = rng.chance(0.5) ? 1 : -1;
    const beta = Math.acos(clamp(r0 / dOC, -1, 1));
    const th0 = Math.atan2(oc.y, oc.x) + sigma * beta + sigma * rng.range(0.05, 1.3);
    const p0 = add(c, fromAngle(th0, r0));
    if (!field.inRegion(p0)) continue;
    const t0 = spiralDir(p0, c, sigma, S.b);
    if (dist(o, p0) < r0 * 0.5) continue;
    const lead = leadIn(o, h, p0, t0, rng.range(0.3, 0.55), rng.range(0.3, 0.6));
    const endR = Math.min(r0 * endRatio(P), eyeCap(S, P));
    const sp = logSpiral(p0, c, sigma, S.b, endR);
    const pts = [...lead, ...sp.pts.slice(1)];
    if (pts.length < 20) continue;
    // envelopes: ramp up from origin, constant on lead-in, rho*r on spiral
    const spEnv = envAlong(S, P, sp.r, cap);
    const env: number[] = [];
    const ramp = cap * 2.2;
    for (let i = 0; i < lead.length; i++) env.push(Math.min(spEnv[0], cap) * clamp((i * DS) / ramp, 0.15, 1));
    for (let i = 1; i < sp.pts.length; i++) env.push(spEnv[i]);
    // validate
    let ok = true;
    for (let i = 0; i < pts.length; i += 2) {
      const need = i * DS < ramp ? env[i] * 0.4 : env[i] * 0.8;
      if (field.dist(pts[i]) < need) { ok = false; break; }
    }
    if (!ok) continue;
    // lead-in must not be too kinked
    let maxK = 0, turn = 0;
    for (let i = 2; i < lead.length - 2; i++) {
      const a = norm(sub(lead[i], lead[i - 2])), b2 = norm(sub(lead[i + 2], lead[i]));
      const k = Math.abs(a.x * b2.y - a.y * b2.x) / (4 * DS);
      maxK = Math.max(maxK, k); turn += Math.abs(Math.asin(clamp(a.x * b2.y - a.y * b2.x, -1, 1))) / 2;
    }
    if (maxK > 1 / (cap * (1.0 - relax * 0.3)) || turn > Math.PI * (1.1 + relax * 0.3)) continue;
    // lead-in vs spiral self clearance
    for (let i = 0; i < sp.pts.length && ok; i += 4) {
      for (let j = 0; j < lead.length; j += 4) {
        const need = (spEnv[i] + env[j]) * 0.9;
        const arcSep = (lead.length - j + i) * DS;
        if (arcSep < need * 2.5) continue;
        if (dist(sp.pts[i], lead[j]) < need) { ok = false; break; }
      }
    }
    if (!ok) continue;
    const leadLen = lead.length * DS;
    const score = r0 * r0 * 6 + leadLen * cap * 0.4 - Math.max(0, leadLen - S.scale * 0.9) * cap * 1.5 + rng.range(0, r0 * r0 * 0.6);
    if (score > bestScore) {
      const n = pts.length;
      const hw: number[] = [];
      for (let i = 0; i < n; i++) {
        const rr = i < lead.length ? Infinity : sp.r[i - lead.length + 1];
        hw.push(Math.max(1, Math.min(S.hw0, rr * 0.1)));
      }
      bestScore = score;
      best = finalize({
        id, gen: 0, kind: 'main', pts, hw, env, closed: false, parent: -1, parentIdx: 0, pole: c, b: S.b,
        endR, end: 'eye', start: 'root', children: [], sense: sigma,
      });
    }
  }
  return best;
}

function eyeCap(S: Structure, P: Params) {
  return S.scale * (P.terminal === 'rosette' ? mix(0.075, 0.05, P.tightness) : mix(0.045, 0.03, P.tightness));
}

function endRatio(P: Params) {
  if (P.terminal === 'rosette') return mix(0.3, 0.2, P.tightness);
  return mix(0.16, 0.08, P.tightness);
}

// ---------------------------------------------------------------- branches

function grow(S: Structure, P: Params, kind: RibKind, minR: number, maxCount: number) {
  const { field, rng } = S;
  field.tabu.fill(0);
  let count = 0;
  for (let iter = 0; iter < maxCount * 3 && count < maxCount; iter++) {
    field.compute();
    const { p: c0, r: D0 } = field.argmax();
    if (D0 < minR) break;
    let rib = search(S, P, kind, c0, D0, minR);
    if (!rib) {
      // try a smaller scroll nearer the stems bordering the void
      const e = 4;
      const gx = field.tdist(v(c0.x + e, c0.y)) - field.tdist(v(c0.x - e, c0.y));
      const gy = field.tdist(v(c0.x, c0.y + e)) - field.tdist(v(c0.x, c0.y - e));
      const g = norm(v(gx, gy));
      for (const f of [0.35, 0.55]) {
        const c1 = sub(c0, mul(g, D0 * f));
        const D1 = field.tdist(c1);
        if (D1 < minR * 0.7) continue;
        rib = search(S, P, kind, c1, D1, minR);
        if (rib) break;
      }
    }
    if (!rib) {
      field.markDisk(c0, Math.max(D0 * 0.5, field.cell * 2), field.tabu);
      continue;
    }
    rib.id = S.ribs.length;
    S.ribs[rib.parent].children.push(rib.parentIdx);
    addRib(S, rib);
    count++;
    void rng;
  }
}

function search(S: Structure, P: Params, kind: RibKind, c0: V, D0: number, minR: number): Rib | null {
  const { field, rng } = S;
  let best: Rib | null = null, bestScore = -Infinity;
  const consider = (cand: Rib | null, parent: Rib, idx: number, sigma: number, r0: number, c: V, bonus: number) => {
    if (!cand) return;
    const opp = parent.kap[idx] * sigma < -1 / (S.scale * 3) ? 1 : 0;
    const size = kind === 'scroll' ? r0 : Math.sqrt(cand.length * r0);
    const score = size * bonus * (1 + 0.25 * opp) * (1 - 0.3 * dist(c, c0) / D0) * rng.range(0.93, 1.07);
    if (score > bestScore) { bestScore = score; best = cand; }
  };
  const eligible = (parent: Rib) => parent.kind !== 'leaf' && !(kind === 'scroll' && parent.gen >= maxGen(P));
  const range = (parent: Rib) => {
    const n = parent.pts.length;
    const i0 = parent.closed ? 0 : Math.ceil((parent.env[0] * 2.5) / DS);
    const i1 = parent.closed ? n - 1 : Math.floor(n * (kind === 'leaf' ? 0.92 : 0.82));
    return [i0, i1];
  };

  // (1) pure log-spiral branches leaving a stem tangentially
  for (let t = 0; t < 10; t++) {
    const c = t === 0 ? c0 : add(c0, fromAngle(rng.range(0, Math.PI * 2), D0 * Math.sqrt(rng.next()) * 0.6));
    const Dc = field.tdist(c);
    if (Dc < D0 * 0.45) continue;
    const b = kind === 'leaf' ? S.b * rng.range(1.3, 2.4) : rng.jit(S.b, 0.12);
    for (const parent of S.ribs) {
      if (!eligible(parent)) continue;
      const [i0, i1] = range(parent);
      for (const tg of tangencies(parent, c, b, i0, i1, 2)) {
        const pe = parent.env[tg.idx];
        if (kind === 'scroll' && pe < minR * 0.15) continue;
        if (parent.hw[tg.idx] < 1.2) continue;
        if (!branchSpacingOk(parent, tg.idx, kind, pe)) continue;
        const r0 = dist(tg.p, c);
        if (r0 > Dc * 1.35 || r0 < minR * 0.4) continue;
        consider(makeBranch(S, P, kind, parent, tg.idx, tg.p, c, tg.sigma, b, r0), parent, tg.idx, tg.sigma, r0, c, 1.15);
      }
    }
  }

  // (2) a calm lead-in from a nearby stem into a spiral around a point of the void
  const cands: { parent: Rib; idx: number; d: number }[] = [];
  for (const parent of S.ribs) {
    if (!eligible(parent)) continue;
    const [i0, i1] = range(parent);
    for (let i = i0; i <= i1; i += 3) {
      const d = dist(parent.pts[i], c0) - parent.env[i];
      if (d < D0 * 2.2) cands.push({ parent, idx: i, d });
    }
  }
  cands.sort((x, y) => x.d - y.d);
  const pool = Math.min(cands.length, 200);
  for (let k = 0; k < Math.min(48, pool); k++) {
    const { parent, idx } = cands[Math.floor(Math.pow(rng.next(), 1.3) * pool)];
    if (parent.hw[idx] < 1.2) continue;
    if (!branchSpacingOk(parent, idx, kind, parent.env[idx])) continue;
    const p = parent.pts[idx], tt = parent.tan[idx];
    for (let q = 0; q < 4; q++) {
      const c = add(c0, fromAngle(rng.range(0, Math.PI * 2), D0 * Math.sqrt(rng.next()) * 0.5));
      const Dc = field.tdist(c);
      if (Dc < D0 * 0.5) continue;
      const sigma = Math.sign(cross(tt, sub(c, p))) || 1;
      const b = kind === 'leaf' ? S.b * rng.range(1.2, 2.4) : rng.jit(S.b, 0.15);
      const r0 = Dc * (kind === 'leaf' ? rng.range(0.45, 1.0) : rng.range(0.6, 1.05));
      if (r0 < minR * 0.4) continue;
      const pc = sub(p, c);
      const dPC = Math.hypot(pc.x, pc.y);
      if (dPC < r0 * 1.05) continue;
      const beta = Math.acos(clamp(r0 / dPC, -1, 1));
      const th0 = Math.atan2(pc.y, pc.x) + sigma * beta + sigma * rng.range(0.03, 1.0);
      const p0 = add(c, fromAngle(th0, r0));
      const u0 = spiralDir(p0, c, sigma, b);
      const ch = norm(sub(p0, p));
      if (dot(u0, ch) < 0.0 || dot(tt, ch) < 0.15) continue;
      if (dist(p, p0) > r0 * 2.2 + 40) continue;
      const lead = leadIn(p, tt, p0, u0, 0.38, 0.38);
      if (!leadOk(lead, r0)) continue;
      consider(makeBranch(S, P, kind, parent, idx, p, c, sigma, b, r0, lead), parent, idx, sigma, r0, c, 1);
    }
  }
  return best;
}

function maxGen(P: Params) { return P.mode === 'border' ? 1 : 2; }

function branchSpacingOk(parent: Rib, idx: number, kind: RibKind, pe: number) {
  const sHere = parent.s[idx];
  for (const ci of parent.children) {
    let ds = Math.abs(parent.s[ci] - sHere);
    if (parent.closed) ds = Math.min(ds, parent.length - ds);
    if (ds < pe * (kind === 'leaf' ? 1.6 : 2.5)) return false;
  }
  return true;
}

/** Lead-in must be a calm curve: limited curvature, at most one inflection. */
function leadOk(lead: V[], r0: number) {
  let maxK = 0, turn = 0, flips = 0, prev = 0;
  for (let i = 3; i < lead.length - 3; i++) {
    const a = norm(sub(lead[i], lead[i - 3])), b2 = norm(sub(lead[i + 3], lead[i]));
    const cr = a.x * b2.y - a.y * b2.x;
    const k = cr / (3 * DS);
    if (Math.abs(k) > maxK) maxK = Math.abs(k);
    turn += Math.abs(cr) / 3;
    const sg = Math.abs(k) > 1e-3 ? Math.sign(k) : 0;
    if (sg && prev && sg !== prev) flips++;
    if (sg) prev = sg;
  }
  return maxK < 1 / (r0 * 0.55) && turn < Math.PI * 0.9 && flips <= 1;
}

function makeBranch(S: Structure, P: Params, kind: RibKind, parent: Rib, idx: number, p: V, c: V, sigma: number, b: number, r0: number, lead: V[] | null = null): Rib | null {
  const { field } = S;
  const gen = parent.gen + 1;
  let sp: { pts: V[]; r: number[] };
  let endR = 0;
  const p0 = lead ? lead[lead.length - 1] : p;
  if (kind === 'scroll') {
    endR = Math.max(S.hw0 * 1.6, Math.min(r0 * endRatio(P), eyeCap(S, P) * Math.pow(0.8, gen)));
    sp = logSpiral(p0, c, sigma, b, endR);
  } else {
    const turn = mix(1.6, 3.4, P.curl);
    sp = logSpiral(p0, c, sigma, b, r0 * 0.12, turn);
  }
  if (lead) sp = { pts: [...lead, ...sp.pts.slice(1)], r: [...lead.map(() => r0), ...sp.r.slice(1)] };
  const n = sp.pts.length;
  if (n < 8) return null;
  const capGen = S.envCap0 * Math.pow(0.82, gen);
  const env: number[] = [];
  const hw: number[] = [];
  const hwStart = parent.hw[idx] * (kind === 'leaf' ? 0.65 : 0.8);
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    if (kind === 'scroll') {
      env.push(Math.max(1.5, Math.min(capGen, S.rho * sp.r[i])));
      hw.push(Math.max(0.9, Math.min(hwStart, sp.r[i] * 0.1)));
    } else {
      env.push(Math.max(1.5, Math.min(capGen * 1.3, r0 * 0.62) * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, 0.25 + 0.85 * u)))));
      hw.push(Math.max(0.6, hwStart * (1 - 0.85 * u)));
    }
  }
  // Peel zone: the branch is born inside its parent's foliage envelope. While
  // it is still inside, only make sure it does not fall back onto the parent.
  // Once out, its own envelope ramps up and must not touch anything else.
  let exitS = -1;
  const pn = parent.pts.length;
  const pEnv = parent.env[idx];
  const maxPeel = Math.max(r0 * 1.6, 60, pEnv * 2.6);
  const rampLen = Math.max(r0 * 0.5, 16);
  let cut = n;
  let maxDp = 0;
  for (let i = 1; i < n; i++) {
    const q = sp.pts[i];
    const si = i * DS;
    if (exitS < 0) {
      let dp = Infinity;
      for (let k = -80; k <= 80; k += 2) {
        let j = idx + k;
        if (parent.closed) j = ((j % pn) + pn) % pn;
        else if (j < 0 || j >= pn) continue;
        const d = dist(q, parent.pts[j]);
        if (d < dp) dp = d;
      }
      if (dp < pEnv * 0.98) {
        if (si > maxPeel) return null;
        // falling back onto the parent stem
        if (dp < maxDp - 3 && dp < (parent.hw[idx] + hw[i]) * 1.5) return null;
        maxDp = Math.max(maxDp, dp);
        continue;
      }
      exitS = si;
    }
    const ramp = Math.min(1, (si - exitS) / rampLen);
    if (field.dist(q) < env[i] * ramp * 0.92 - 1) { cut = i; break; }
  }
  if (exitS < 0) return null;
  if (cut < n && kind === 'scroll') {
    // a scroll that has already made most of a turn may simply end early:
    // its eye then sits where the room runs out
    const nLead = lead ? lead.length : 0;
    const rc = sp.r[cut];
    const turned = cut > nLead ? Math.log(r0 / rc) / b : 0;
    if (turned < Math.PI * 1.15 || rc < S.hw0) return null;
    const keep = Math.max(nLead + 4, cut - 6);
    sp = { pts: sp.pts.slice(0, keep), r: sp.r.slice(0, keep) };
    env.length = keep; hw.length = keep;
    endR = sp.r[keep - 1];
  } else if (cut < n) {
    // leaves may be shortened, but must keep a decent length
    if (cut < n * 0.6) return null;
    sp = { pts: sp.pts.slice(0, cut), r: sp.r.slice(0, cut) };
    env.length = cut; hw.length = cut;
    for (let i = 0; i < cut; i++) hw[i] = Math.max(0.6, hwStart * (1 - 0.85 * (i / (cut - 1))));
  }
  if (kind === 'leaf' && sp.pts.length * DS < Math.max(r0 * 1.2, S.scale * 0.06)) return null;
  return finalize({
    id: -1, gen, kind, pts: sp.pts, hw, env, closed: false, parent: parent.id, parentIdx: idx, pole: c, b,
    endR, end: kind === 'scroll' ? 'eye' : 'tip', start: 'open', children: [], sense: sigma,
  });
}

export { resample };
