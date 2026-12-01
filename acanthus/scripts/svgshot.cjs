// node scripts/svgshot.cjs in.svg out.png
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 1400 } });
  await p.setContent('<body style="margin:0;background:#fff"><div id="x" style="display:inline-block">' + fs.readFileSync(process.argv[2], 'utf8') + '</div></body>');
  await p.locator('#x svg').screenshot({ path: process.argv[3] });
  await b.close();
})();
