import type { V } from './vec';
import type { Params } from './params';
import type { Shape } from './foliage';
import type { Region } from './region';

const f = (n: number) => (Math.round(n * 10) / 10).toString();

function pathD(paths: V[][], closed: boolean) {
  let d = '';
  for (const p of paths) {
    if (p.length < 2) continue;
    d += 'M' + f(p[0].x) + ' ' + f(p[0].y);
    for (let i = 1; i < p.length; i++) d += 'L' + f(p[i].x) + ' ' + f(p[i].y);
    if (closed) d += 'Z';
  }
  return d;
}

export interface RenderOpts { paper: string; ink: string; showStructure?: boolean }

export function renderSVG(P: Params, region: Region, shapes: Shape[], opts: RenderOpts, debug?: string): string {
  const { paper, ink } = opts;
  const lw = P.line;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${P.width} ${P.height}" width="${P.width}" height="${P.height}">`);
  parts.push(`<rect width="100%" height="100%" fill="${paper}"/>`);
  parts.push(`<defs><clipPath id="clip"><path clip-rule="evenodd" d="${pathD([region.outer, ...(region.inner ? [region.inner.slice().reverse()] : [])], true)}"/></clipPath></defs>`);
  parts.push(`<g clip-path="url(#clip)" stroke="${ink}" stroke-linejoin="round" stroke-linecap="round" fill="none">`);
  for (const s of shapes) {
    const fill = s.fill === 'paper' ? paper : s.fill === 'ink' ? ink : 'none';
    const rule = s.paths.length > 1 ? ' fill-rule="evenodd"' : '';
    parts.push(`<path d="${pathD(s.paths, s.closed)}" fill="${fill}"${rule} stroke-width="${Math.round(lw * s.w * 100) / 100}"/>`);
  }
  parts.push('</g>');
  if (P.frame) {
    for (const fr of region.frame) parts.push(`<path d="${pathD([fr], true)}" fill="none" stroke="${ink}" stroke-width="${Math.round(lw * 1.6 * 100) / 100}"/>`);
  }
  if (debug) parts.push(debug);
  parts.push('</svg>');
  return parts.join('\n');
}
