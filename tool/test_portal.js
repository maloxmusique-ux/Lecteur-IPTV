const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => { console.log('dialogue:', d.message().slice(0,80)); d.accept(); });
  await p.goto('file://' + require('path').resolve(__dirname, '../docs/admin/index.html'));
  await p.click('#b-demo'); await p.waitForTimeout(300);
  const btns = await p.$$('[data-hist]');
  for (const h of btns) { await h.click(); await p.waitForTimeout(150); if (await p.$('[data-transfer]')) break; }
  console.log('bouton transfert:', !!(await p.$('[data-transfer]')));
  await p.fill('#h-to', '02:12:34:56:78:9A'); await p.click('[data-transfer]'); await p.waitForTimeout(300);
  console.log('erreurs:', errs);
  await b.close();
})();
