// Dev tool: render a single flat leaf large. node out.cjs out.svg '{"fingers":3}'
import { writeFileSync } from 'node:fs';
import { DEFAULTS } from '../src/params';
import { devLeaf } from '../src/foliage';
import { renderSVG } from '../src/render';
import { makeRegion } from '../src/region';
const P = { ...DEFAULTS, width: 1000, height: 500, frame: false, line: 2, ...(JSON.parse(process.argv[3] || '{}')) };
const region = makeRegion({ ...P, mode: 'fill', shape: 'rect' });
writeFileSync(process.argv[2], renderSVG(P, region, devLeaf(P, 820, 330), { paper: '#fbf8f1', ink: '#1d1a16' }));
