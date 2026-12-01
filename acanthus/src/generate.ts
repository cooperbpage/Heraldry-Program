import type { Params } from './params';
import { buildStructure, Structure } from './compose';
import { buildFoliage, Shape } from './foliage';
import { renderSVG } from './render';
import { makeRegion } from './region';
import { v } from './vec';

export interface Result { svg: string; ms: number; ribs: number; shapes: number }

export function generate(P: Params, opts: { paper?: string; ink?: string; debug?: boolean } = {}): Result {
  const t0 = performance.now();
  const S: Structure = buildStructure(P);
  let shapes: Shape[] = buildFoliage(S, P);
  let region = S.region;
  const mx = S.region.mirrorX, my = S.region.mirrorY;
  if (P.symmetry && (mx != null || my != null)) {
    const flip = (fx: boolean, fy: boolean) => shapes.map((s) => ({
      ...s, paths: s.paths.map((p) => p.map((q) => v(fx ? 2 * mx! - q.x : q.x, fy ? 2 * my! - q.y : q.y))),
    }));
    const all: Shape[] = [];
    if (mx != null && my != null) all.push(...flip(true, true), ...flip(false, true), ...flip(true, false));
    else if (mx != null) all.push(...flip(true, false));
    else all.push(...flip(false, true));
    shapes = [...all, ...shapes];
    region = makeRegion({ ...P, symmetry: false });
  }
  if (S.region.repeatX) {
    const lam = S.region.repeatX;
    const n = Math.ceil(P.width / lam) + 1;
    const all: Shape[] = [];
    for (let k = -1; k <= n; k++) {
      if (k === 0) continue;
      all.push(...shapes.map((s) => ({ ...s, paths: s.paths.map((p) => p.map((q) => v(q.x + k * lam, q.y))) })));
    }
    shapes = [...all, ...shapes];
    region = { ...S.region, outer: S.region.frame[0] };
  }
  let debug = '';
  if (opts.debug) {
    debug = S.ribs.map((r) => `<path d="M${r.pts.map((p) => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('L')}" fill="none" stroke="red" stroke-width="0.6"/>`).join('');
  }
  const svg = renderSVG(P, region, shapes, { paper: opts.paper ?? '#fbf8f1', ink: opts.ink ?? '#1d1a16' }, debug);
  return { svg, ms: performance.now() - t0, ribs: S.ribs.length, shapes: shapes.length };
}
