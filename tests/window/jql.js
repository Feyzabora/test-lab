// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const shot = async (name) => { await win.webContents.capturePage(); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `studio-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);
  const fill = (sel, v, ev = 'input') => js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false; i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); return true; })()`);
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await js(`openStudio()`); await until(`!!studio.status`);
      await js(`(() => { const s = document.querySelector('#top [data-s-change=project]'); s.value = '__edit'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await until(`!!studio.builder?.disc`);
      log('1 built query:', await js(`document.querySelector('pre.s-jql').textContent`));
      await click('[data-s=jql-test][data-which=pickup]'); await until(`studio.builder.tests.pickup && !studio.builder.tests.pickup.busy`);
      log('  test:', await js(`JSON.stringify(studio.builder.tests.pickup).slice(0, 200)`));
      await click('[data-s=jql-custom]'); await wait(200);
      log('2 own query starts from the built one:', await js(`document.querySelector('textarea.s-jql').value`));
      await fill('textarea.s-jql', 'project = "SHOP" AND status in ("Ready for QA") AND issuetype in ("Bug")'); await click('[data-s=jql-test][data-which=pickup]'); await until(`studio.builder.tests.pickup && !studio.builder.tests.pickup.busy`);
      log('  own query test:', await js(`document.querySelector('[data-s=jql-test][data-which=pickup]').parentElement.innerText.replace(/\\n/g, ' ')`));
      await click('[data-s=add-filter]'); await wait(150); await fill('[data-b="filters.0.name"]', 'Epics'); await fill('[data-b="filters.0.jql"]', 'project = "SHOP" AND issuetype in ("Epic")');
      await click('[data-s=jql-test][data-which="0"]'); await until(`studio.builder.tests[0] && !studio.builder.tests[0].busy`); await wait(200);
      log('3 saved filter test:', await js(`JSON.stringify(studio.builder.tests[0])`)); await shot('11-query');
      await click('[data-s=next]'); await wait(300); await click('[data-s=next]'); await wait(300); await click('[data-s=next]'); await wait(300);
      log('4 review mentions the query:', await js(`document.querySelector('.s-note code')?.textContent`));
      await click('[data-s=create]'); await until(`!studio.builder && !!studio.status`); await wait(500);
      log('5 after saving, pickup uses the own query; queue:', await js(`JSON.stringify(studio.status.tickets.filter(t => t.state === 'queued').map(t => t.key))`), '| left the query:', await js(`JSON.stringify(studio.status.tickets.filter(t => t.state === 'skipped').map(t => t.key))`));
      await click('[data-s=filter][data-i="0"]'); await until(`studio.filterResult?.ok`); await wait(200);
      log('6 filter on the board:', await js(`[...document.querySelectorAll('.s-list .jrow, .s-list .jknown')].map(d => d.innerText.replace(/\\s+/g, ' ').trim()).join(' | ')`)); await shot('12-filter');
      await click('[data-s=enqueue]'); await until(`studio.status.tickets.some(t => t.key === 'SHOP-107' && t.state === 'queued')`);
      await click('[data-s=filter][data-i=""]'); await wait(200); await click('[data-s=poll]'); await wait(900);
      log('7 hand-queued ticket stays queued after a Jira check:', await js(`studio.status.tickets.find(t => t.key === 'SHOP-107').state`));
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
