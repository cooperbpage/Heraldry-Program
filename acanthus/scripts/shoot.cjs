// Headless render harness: node scripts/shoot.cjs <outdir> '<json array of {name, params}>' [debug]
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const out = process.argv[2];
  const cases = JSON.parse(process.argv[3]);
  const debug = process.argv[4] === 'debug';
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 1200 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto('file://' + path.resolve(__dirname, '../Acanthus.html'));
  for (const c of cases) {
    const r = await page.evaluate(([p, dbg]) => {
      const A = window.__acanthus;
      const P = { ...A.DEFAULTS, ...p };
      const res = A.generate(P, { debug: dbg });
      document.body.innerHTML = '<div id="x" style="display:inline-block">' + res.svg + '</div>';
      document.body.style.background = '#fff';
      return { ms: res.ms, ribs: res.ribs, shapes: res.shapes };
    }, [c.params, debug]);
    await page.locator('#x svg').screenshot({ path: path.join(out, c.name + '.png') });
    console.log(c.name, JSON.stringify(r));
  }
  await browser.close();
})();
