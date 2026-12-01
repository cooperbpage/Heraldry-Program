// Dev tool: render the foliage on a single hand-made stem at large size.
// Usage: npx esbuild scripts/leaflab.ts --bundle --platform=node --outfile=/tmp/x.cjs && node /tmp/x.cjs out.svg '{"fingers":4}'
import { writeFileSync } from 'node:fs';
import { DEFAULTS, Params } from '../src/params';
import { makeRegion } from '../src/region';
import { Field } from '../src/field';
import { finalize, logSpiral, leadIn, DS } from '../src/rib';
import { buildFoliage } from '../src/foliage';
import { renderSVG } from '../src/render';
import { Rng } from '../src/rng';
import { v } from '../src/vec';

const P: Params = { ...DEFAULTS, width: 1000, height: 700, frame: false, ...(JSON.parse(process.argv[3] || '{}')) };
const region = makeRegion({ ...P, mode: 'fill', shape: 'rect' });
const field = new Field(region.bbox.x0, region.bbox.y0, region.bbox.x1, region.bbox.y1, 4);
field.markOutside(region);
field.compute();
const straight = process.argv[4] === 'straight';
const c = v(700, 330);
const lead = straight ? leadIn(v(40, 400), v(1, 0), v(960, 400), v(1, 0)) : leadIn(v(60, 650), v(0.6, -0.8), v(700, 80), v(1, 0.05));
const sp = straight ? { pts: [v(960, 400)], r: [1000] } : logSpiral(v(700, 80), c, 1, 0.2, 40);
const pts = [...lead, ...sp.pts.slice(1)];
const n = pts.length;
const hw = pts.map((_, i) => (i < lead.length ? 7 : Math.max(1.5, Math.min(7, sp.r[i - lead.length + 1] * 0.1))));
const env = pts.map(() => 90);
const rib = finalize({ id: 0, gen: 0, kind: 'main', pts, hw, env, closed: false, parent: -1, parentIdx: 0, pole: c, b: 0.2, endR: 40, end: straight ? 'tip' : 'eye', start: 'root', children: [], sense: 1 });
const S: any = { region, ribs: [rib], field, boundary: field, scale: 650, b: 0.2, rho: 0.5, hw0: 7, envCap0: 70, rng: new Rng('x') };
const shapes = buildFoliage(S, P);
writeFileSync(process.argv[2], renderSVG(P, region, shapes, { paper: '#fbf8f1', ink: '#1d1a16' }));
void DS; void n;
