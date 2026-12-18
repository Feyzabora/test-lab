// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await js(`closeStudio()`); await js(`openSettings()`); await until(`!!document.querySelector('[data-sheet=edit-queries]')`);
      // 3 every select in Settings: the chevron 12px in, clear of the text, the buttons' height
      const sels = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#sheet select')].filter((x) => x.getClientRects().length).map((x) => { const svg = x.closest('.sel')?.querySelector(':scope > svg'); const a = x.getBoundingClientRect(); const b = svg?.getBoundingClientRect(); const cs = getComputedStyle(x); const c = document.createElement('canvas').getContext('2d'); c.font = cs.font; const text = c.measureText(x.selectedOptions[0]?.text ?? '').width; return { chevron: !!svg, inset: b ? Math.round(a.right - b.right) : null, gap: b ? Math.round(b.left - (a.left + parseFloat(cs.paddingLeft) + text)) : null, h: Math.round(a.height) }; }))`));
      log('3 selects in Settings:', JSON.stringify(sels));
      if (!sels.length || sels.some((x) => !x.chevron || x.inset < 10 || x.gap < 4 || x.h < 26 || x.h > 32)) throw new Error(`a select in Settings crowds its chevron: ${JSON.stringify(sels)}`);
      log('1 settings shows:', await js(`document.querySelector('.s-q').innerText.replace(/\\n/g, ' ').slice(0, 260)`));
      const leak = await js(`document.documentElement.outerHTML.includes('hunter2-fixture') || document.documentElement.outerHTML.includes('stub-token')`); log('  secrets in page:', leak);
      // inline: edit here, warning for a project-less query, test, save
      await js(`document.querySelector('[data-sheet=q-edit]').click()`); await until(`!!document.querySelector('textarea.qjql')`);
      const setQ = (v) => js(`(() => { const t = document.querySelector('textarea.qjql'); t.value = ${JSON.stringify(v)}; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-sheet=q-test][data-k=jql]').click(); })()`);
      await setQ('status = "Ready for QA"'); await until(`document.querySelector('.s-q .g.pass, .s-q .g.fail')`); await wait(150);
      log('3 inline, no project:', await js(`document.querySelector('.s-q').innerText.replace(/\\n/g, ' ').match(/This query does not name a project[^.]*\./)?.[0] + ' | test: ' + document.querySelector('.s-q .g.pass')?.textContent`));
      await setQ('project = "SHOP" AND issuetype = "Story" AND status = "Ready for QA"'); await until(`!document.querySelector('[data-sheet=q-test][data-k=jql]').parentElement.innerText.includes('asking')`); await wait(200);
      log('  project query test:', await js(`document.querySelector('[data-sheet=q-test][data-k=jql]').parentElement.innerText.replace(/\\n/g, ' ')`), '| warning gone:', await js(`!document.querySelector('.s-q').innerText.includes('does not name a project')`));
      fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, 'studio-14-settings-inline.png'), (await win.webContents.capturePage()).toPNG());
      await js(`document.querySelector('[data-sheet=q-save]').click()`); await until(`!document.querySelector('textarea.qjql')`);
      log('4 saved; settings shows:', await js(`document.querySelector('.s-q pre').textContent`));
      await js(`closeSheet()`); await js(`openStudio()`); await until(`!!studio.status`); await js(`document.querySelector('[data-s=poll]').click()`); await wait(1000);
      log('5 board after a Jira check, queued:', await js(`JSON.stringify(studio.status.tickets.filter(t => t.state === 'queued').map(t => t.key))`));
      await js(`closeStudio()`); await js(`openSettings()`); await until(`!!document.querySelector('[data-sheet=edit-queries]')`);
      await js(`document.querySelector('[data-sheet=edit-queries]').click()`); await until(`studio.open && studio.builder?.disc`); await wait(300);
      log('2 opens at:', await js(`document.querySelector('.s-steps .on').textContent + ' | own query box: ' + document.querySelector('textarea.s-jql')?.value + ' | sheet closed: ' + (document.querySelector('#sheet').hidden || !document.querySelector('#sheet').innerHTML.trim())`));
      fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, 'studio-13-from-settings.png'), (await win.webContents.capturePage()).toPNG());
      // 6 Settings → App: the version, and Achilles auto-update switched off and on again
      await js(`closeStudio()`); await js(`openSettings()`); await until(`!!document.querySelector('#sheet [data-group=app] [aria-pressed]')`);
      const flip = async () => { const was = await js(`document.querySelector('#sheet [data-group=app] [aria-pressed]').getAttribute('aria-pressed')`); await js(`document.querySelector('#sheet [data-group=app] [aria-pressed]').click()`); await until(`document.querySelector('#sheet [data-group=app] [aria-pressed]')?.getAttribute('aria-pressed') === '${was === 'true' ? 'false' : 'true'}'`); return js(`window.lab.studio.state().then((s) => String(s.achilles?.auto))`); };
      const first = await flip(); const second = await flip();
      log('6 auto-update round trip:', first, '->', second);
      if (first === second || !['true', 'false'].includes(first)) throw new Error(`auto-update does not round-trip: ${first} ${second}`);
    } catch (err) { log('FAILED', err.stack ?? err); }
    app.quit();
  });
};
