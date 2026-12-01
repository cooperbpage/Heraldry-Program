// Bundles src/main.ts and inlines it into a single self-contained HTML file
// (Acanthus.html) that opens directly from disk - no server needed.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const res = await build({
  entryPoints: [join(root, 'src/main.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  lineLimit: 180,
  write: false,
  legalComments: 'none',
});
// minified with short lines; the readable source is in src/
const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').trim();
const tpl = readFileSync(join(root, 'src/template.html'), 'utf8');
const html = tpl.replace('<script>/*APP*/</script>', () => `<script>\n${js}\n</script>`);
writeFileSync(join(root, 'Acanthus.html'), html);
console.log(`Acanthus.html written (${(html.length / 1024).toFixed(1)} KB)`);
