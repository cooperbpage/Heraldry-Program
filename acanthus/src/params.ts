/**
 * All user-facing settings. The "design code" is the full parameter set
 * (including the random seed) packed into a short copy/paste string, so a
 * code always regenerates the exact same drawing.
 */

export type Mode = 'border' | 'fill';
export type Shape = 'rect' | 'ellipse' | 'shield' | 'frieze';
export type Origin = 'bottom' | 'bottom-left' | 'left' | 'top-left' | 'center';
export type Terminal = 'rosette' | 'eye' | 'leaf';

export interface Params {
  seed: string;
  mode: Mode;
  shape: Shape;
  width: number;
  height: number;
  band: number;          // border band width (px)
  corner: number;        // 0..1 corner roundness for border paths
  origin: Origin;        // fill: where the main stem springs from
  symmetry: boolean;     // fill: mirror left/right
  waves: number;         // border: wave length factor (bigger = longer waves)
  amplitude: number;     // border: wave amplitude (0..1 of half band)
  reverse: boolean;      // border: flow direction
  tightness: number;     // 0..1 spiral tightness
  scrollSize: number;    // 0..1 main scroll size
  branching: number;     // 0..1 how far scrolls subdivide the space
  leafiness: number;     // 0..1 density of free leaves filling gaps
  stemWidth: number;     // px main stem thickness
  lobeSize: number;      // 0..1 max lobe size
  lobeDensity: number;   // 0..1 lobes per length (overlap)
  fingers: number;       // 2..5 fingers per lobe
  pointed: number;       // 0..1 finger tip sharpness
  sweep: number;         // 0..1 forward sweep of lobes along the stem
  curl: number;          // 0..1 curl of fingers / leaf tips
  asymmetry: number;     // 0..1 convex side lobes dominate
  eyes: number;          // 0..1 eye size (0 = none)
  veins: number;         // 0..1 interior detail (pipes, veins)
  beads: boolean;        // pearl beading along the main stems
  flutes: boolean;       // grooves along the stems
  terminal: Terminal;    // what ends a spiral
  sheaths: boolean;      // sheathing leaves at branch points
  jitter: number;        // 0..1 organic irregularity
  line: number;          // stroke width (px)
  frame: boolean;        // draw the frame / region outline
}

export const DEFAULTS: Params = {
  seed: 'acanthus',
  mode: 'fill',
  shape: 'rect',
  width: 700,
  height: 1000,
  band: 150,
  corner: 0.6,
  origin: 'bottom-left',
  symmetry: false,
  waves: 0.5,
  amplitude: 0.6,
  reverse: false,
  tightness: 0.65,
  scrollSize: 0.75,
  branching: 0.55,
  leafiness: 0.6,
  stemWidth: 9,
  lobeSize: 0.55,
  lobeDensity: 0.55,
  fingers: 3,
  pointed: 0.35,
  sweep: 0.6,
  curl: 0.55,
  asymmetry: 0.7,
  eyes: 0.5,
  veins: 0.6,
  beads: true,
  flutes: true,
  terminal: 'rosette',
  sheaths: true,
  jitter: 0.35,
  line: 1.3,
  frame: true,
};

/** Order matters for the code format: append only, never reorder. */
const KEYS: (keyof Params)[] = [
  'seed', 'mode', 'shape', 'width', 'height', 'band', 'corner', 'origin', 'symmetry', 'waves', 'amplitude',
  'reverse', 'tightness', 'scrollSize', 'branching', 'leafiness', 'stemWidth', 'lobeSize', 'lobeDensity',
  'fingers', 'pointed', 'sweep', 'curl', 'asymmetry', 'eyes', 'veins', 'beads', 'flutes', 'terminal',
  'sheaths', 'jitter', 'line', 'frame',
];

const PREFIX = 'ACN1-';

function b64urlEncode(s: string) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(s: string) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeParams(p: Params): string {
  const arr = KEYS.map((k) => {
    const val = p[k];
    if (typeof val === 'number') return Math.round(val * 1000) / 1000;
    if (typeof val === 'boolean') return val ? 1 : 0;
    return val;
  });
  return PREFIX + b64urlEncode(JSON.stringify(arr));
}

export function decodeParams(code: string): Params | null {
  try {
    code = code.trim();
    if (!code.startsWith(PREFIX)) return null;
    const arr = JSON.parse(b64urlDecode(code.slice(PREFIX.length)));
    if (!Array.isArray(arr)) return null;
    const p: Params = { ...DEFAULTS };
    KEYS.forEach((k, i) => {
      if (i >= arr.length) return;
      const def = DEFAULTS[k];
      const val = arr[i];
      if (typeof def === 'boolean') (p as any)[k] = !!val;
      else if (typeof def === 'number') { if (typeof val === 'number' && isFinite(val)) (p as any)[k] = val; }
      else if (typeof val === 'string') (p as any)[k] = val;
    });
    return p;
  } catch {
    return null;
  }
}
