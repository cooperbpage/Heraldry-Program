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
  if (P.mode === 'fill' && P.symmetry && S.region.axisX != null) {
    const ax = S.region.axisX;
    const mirrored = shapes.map((s) => ({ ...s, paths: s.paths.map((p) => p.map((q) => v(2 * ax - q.x, q.y))) }));
    shapes = [...mirrored, ...shapes];
    region = makeRegion({ ...P, symmetry: false });
  }
  let debug = '';
  if (opts.debug) {
    debug = S.ribs.map((r) => `<path d="M${r.pts.map((p) => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('L')}" fill="none" stroke="red" stroke-width="0.6"/>`).join('');
  }
  const svg = renderSVG(P, region, shapes, { paper: opts.paper ?? '#fbf8f1', ink: opts.ink ?? '#1d1a16' }, debug);
  return { svg, ms: performance.now() - t0, ribs: S.ribs.length, shapes: shapes.length };
}
