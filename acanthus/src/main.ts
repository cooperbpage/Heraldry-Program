import { DEFAULTS, Params, encodeParams, decodeParams } from './params';
import { newSeed, Rng } from './rng';
import { generate } from './generate';

type Ctl =
  | { key: keyof Params; label: string; kind: 'range'; min: number; max: number; step: number; hint?: string }
  | { key: keyof Params; label: string; kind: 'select'; options: [string, string][]; hint?: string }
  | { key: keyof Params; label: string; kind: 'check'; hint?: string };

interface Group { title: string; ctls: Ctl[]; show?: (p: Params) => boolean }

const GROUPS: Group[] = [
  {
    title: 'Layout',
    ctls: [
      { key: 'mode', label: 'Mode', kind: 'select', options: [['fill', 'Fill an area'], ['border', 'Follow a path (border)']] },
      { key: 'shape', label: 'Shape', kind: 'select', options: [['rect', 'Rectangle'], ['ellipse', 'Oval'], ['shield', 'Shield'], ['frieze', 'Straight band (border only)']] },
      { key: 'width', label: 'Width', kind: 'range', min: 300, max: 1800, step: 10 },
      { key: 'height', label: 'Height', kind: 'range', min: 200, max: 1800, step: 10 },
      { key: 'frame', label: 'Draw frame', kind: 'check' },
    ],
  },
  {
    title: 'Fill area',
    show: (p) => p.mode === 'fill',
    ctls: [
      { key: 'origin', label: 'Stem springs from', kind: 'select', options: [['bottom-left', 'Bottom left'], ['bottom', 'Bottom centre'], ['left', 'Left side'], ['top-left', 'Top left'], ['center', 'Centre (S-scroll)']] },
      { key: 'symmetry', label: 'Mirror symmetry', kind: 'check', hint: 'Grow the left half and mirror it, from a central calyx' },
      { key: 'scrollSize', label: 'Main scroll size', kind: 'range', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    title: 'Border path',
    show: (p) => p.mode === 'border',
    ctls: [
      { key: 'band', label: 'Band width', kind: 'range', min: 60, max: 400, step: 5 },
      { key: 'corner', label: 'Corner roundness', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'waves', label: 'Wave length', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'amplitude', label: 'Wave height', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'reverse', label: 'Reverse flow', kind: 'check' },
      { key: 'symmetry', label: 'Mirror symmetry', kind: 'check', hint: 'Grow one quarter (or half) and mirror it, with motifs where the stems meet' },
    ],
  },
  {
    title: 'Scrolls',
    ctls: [
      { key: 'tightness', label: 'Spiral tightness', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'branching', label: 'Branching', kind: 'range', min: 0, max: 1, step: 0.01, hint: 'How finely scrolls subdivide the space' },
      { key: 'leafiness', label: 'Free leaves', kind: 'range', min: 0, max: 1, step: 0.01, hint: 'Leaves that peel off to fill the gaps' },
      { key: 'stemWidth', label: 'Stem thickness', kind: 'range', min: 2, max: 30, step: 0.5 },
      { key: 'terminal', label: 'Scroll ends in', kind: 'select', options: [['rosette', 'Rosette'], ['eye', 'Round eye'], ['leaf', 'Curled leaf']] },
      { key: 'sheaths', label: 'Sheaths at branches', kind: 'check' },
    ],
  },
  {
    title: 'Leaves',
    ctls: [
      { key: 'lobeSize', label: 'Lobe size', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'lobeDensity', label: 'Lobe density', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'fingers', label: 'Fingers per lobe', kind: 'range', min: 1, max: 6, step: 1 },
      { key: 'pointed', label: 'Pointedness', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'sweep', label: 'Forward sweep', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'curl', label: 'Curl', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'asymmetry', label: 'Outer-side bias', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'eyes', label: 'Eye size', kind: 'range', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    title: 'Drawing',
    ctls: [
      { key: 'veins', label: 'Veins & pipes', kind: 'range', min: 0, max: 1, step: 0.01 },
      { key: 'flutes', label: 'Fluted stems', kind: 'check' },
      { key: 'beads', label: 'Beaded stems', kind: 'check' },
      { key: 'line', label: 'Line weight', kind: 'range', min: 0.4, max: 4, step: 0.05 },
      { key: 'jitter', label: 'Irregularity', kind: 'range', min: 0, max: 1, step: 0.01 },
    ],
  },
];

let P: Params = { ...DEFAULTS, seed: newSeed() };
const $ = (id: string) => document.getElementById(id)!;
let lastSVG = '';
let pending = 0;

function fmt(c: Ctl, val: unknown) {
  if (c.kind !== 'range') return '';
  const n = val as number;
  return c.step >= 1 ? String(Math.round(n)) : n.toFixed(2);
}

function buildControls() {
  const host = $('controls');
  host.innerHTML = '';
  for (const g of GROUPS) {
    const sec = document.createElement('section');
    sec.className = 'group';
    sec.dataset.title = g.title;
    sec.innerHTML = `<h3>${g.title}</h3>`;
    for (const c of g.ctls) {
      const row = document.createElement('label');
      row.className = 'row ' + c.kind;
      if (c.hint) row.title = c.hint;
      const val = P[c.key];
      if (c.kind === 'range') {
        row.innerHTML = `<span class="lbl">${c.label}</span><input type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${val}"><output>${fmt(c, val)}</output>`;
        const inp = row.querySelector('input')!, out = row.querySelector('output')!;
        inp.addEventListener('input', () => {
          (P as any)[c.key] = parseFloat(inp.value);
          out.textContent = fmt(c, P[c.key]);
          schedule();
        });
      } else if (c.kind === 'select') {
        row.innerHTML = `<span class="lbl">${c.label}</span><select>${c.options.map(([v, t]) => `<option value="${v}"${v === val ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
        const sel = row.querySelector('select')!;
        sel.addEventListener('change', () => { (P as any)[c.key] = sel.value; refreshVisibility(); schedule(); });
      } else {
        row.innerHTML = `<input type="checkbox"${val ? ' checked' : ''}><span class="lbl">${c.label}</span>`;
        const cb = row.querySelector('input')!;
        cb.addEventListener('change', () => { (P as any)[c.key] = cb.checked; schedule(); });
      }
      sec.appendChild(row);
    }
    host.appendChild(sec);
  }
  refreshVisibility();
}

function refreshVisibility() {
  document.querySelectorAll<HTMLElement>('section.group').forEach((sec) => {
    const g = GROUPS.find((x) => x.title === sec.dataset.title);
    sec.style.display = g?.show && !g.show(P) ? 'none' : '';
  });
}

function schedule() {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(() => setTimeout(run, 0));
  ($('code') as HTMLInputElement).value = encodeParams(P);
  $('status').textContent = 'Generating…';
}

function run() {
  try {
    const res = generate(P);
    lastSVG = res.svg;
    $('stage').innerHTML = res.svg;
    $('status').textContent = `${res.ribs} stems · ${res.shapes} shapes · ${Math.round(res.ms)} ms`;
  } catch (e) {
    console.error(e);
    $('status').textContent = 'Error: ' + (e as Error).message;
  }
  ($('code') as HTMLInputElement).value = encodeParams(P);
  ($('seed') as HTMLInputElement).value = P.seed;
  try { history.replaceState(null, '', '#' + encodeParams(P)); } catch { /* file:// may refuse */ }
}

function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function exportPNG() {
  const img = new Image();
  const scale = 3;
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = P.width * scale; c.height = P.height * scale;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, c.width, c.height);
    c.toBlob((b) => b && download(`acanthus-${P.seed}.png`, b), 'image/png');
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(lastSVG);
}

function randomizeSettings() {
  const r = new Rng(newSeed());
  const keep = { mode: P.mode, shape: P.shape, width: P.width, height: P.height, band: P.band, frame: P.frame, line: P.line };
  P = {
    ...P,
    seed: newSeed(),
    tightness: r.range(0.2, 0.85), scrollSize: r.range(0.4, 1), branching: r.range(0.3, 0.9), leafiness: r.range(0.3, 0.9),
    stemWidth: r.range(5, 14), lobeSize: r.range(0.3, 0.85), lobeDensity: r.range(0.3, 0.8), fingers: r.int(2, 5),
    pointed: r.range(0.2, 0.95), sweep: r.range(0.3, 0.9), curl: r.range(0.2, 0.9), asymmetry: r.range(0.2, 0.9),
    eyes: r.range(0, 0.8), veins: r.range(0.3, 1), origin: r.pick(['bottom-left', 'bottom', 'left', 'top-left', 'center'] as const),
    terminal: r.pick(['rosette', 'eye', 'leaf'] as const), corner: r.range(0.2, 1), waves: r.range(0.2, 0.8), amplitude: r.range(0.3, 0.8),
    ...keep,
  };
  buildControls();
  schedule();
}

function applyCode(code: string) {
  const p = decodeParams(code);
  if (!p) { $('status').textContent = 'That design code could not be read.'; return false; }
  P = p;
  buildControls();
  schedule();
  return true;
}

function init() {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash && decodeParams(hash)) P = decodeParams(hash)!;
  buildControls();
  $('newSeed').addEventListener('click', () => { P.seed = newSeed(); schedule(); });
  $('seed').addEventListener('change', () => { P.seed = ($('seed') as HTMLInputElement).value.trim() || newSeed(); schedule(); });
  $('randomize').addEventListener('click', randomizeSettings);
  $('reset').addEventListener('click', () => { P = { ...DEFAULTS, seed: P.seed }; buildControls(); schedule(); });
  $('copy').addEventListener('click', async () => {
    const code = encodeParams(P);
    try { await navigator.clipboard.writeText(code); $('status').textContent = 'Design code copied.'; }
    catch { ($('code') as HTMLInputElement).select(); document.execCommand('copy'); $('status').textContent = 'Design code copied.'; }
  });
  $('load').addEventListener('click', () => applyCode(($('code') as HTMLInputElement).value));
  ($('code') as HTMLInputElement).addEventListener('keydown', (e) => { if (e.key === 'Enter') applyCode(($('code') as HTMLInputElement).value); });
  $('svg').addEventListener('click', () => download(`acanthus-${P.seed}.svg`, new Blob([lastSVG], { type: 'image/svg+xml' })));
  $('png').addEventListener('click', exportPNG);
  run();
}

// test hook for automated rendering
(window as any).__acanthus = { generate, decodeParams, encodeParams, DEFAULTS, applyCode, get params() { return P; } };

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
