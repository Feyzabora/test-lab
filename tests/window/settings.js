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
      // Settings → Notifications: each kind switchable (on by default, kept), a test notification with what macOS did,
      // and the way to System Settings when it was refused
      await js('closeStudio()'); await js('openSettings()'); await until(`!!document.querySelector('#notify-settings [data-notify-kind]')`);
      const kinds = await js(`JSON.stringify([...document.querySelectorAll('[data-notify-kind]')].map((x) => [x.dataset.notifyKind, x.checked]))`);
      log('17 notification kinds:', kinds);
      if (!JSON.parse(kinds).every(([, on]) => on) || JSON.parse(kinds).length < 5) throw new Error('not every kind is on by default');
      await js(`document.querySelector('[data-notify-kind=post-failed]').click()`); await wait(400);
      const kept = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'notifications.json'), 'utf8')).kinds;
      log('17b switched off "post failed" → kept:', JSON.stringify(kept), '| still unchecked after redraw:', await js(`!document.querySelector('[data-notify-kind=post-failed]').checked`));
      if (kept['post-failed'] !== false || !(await js(`!document.querySelector('[data-notify-kind=post-failed]').checked`))) throw new Error('the switch was not kept');
      const n0 = (global.testLabNotifications ?? []).length;
      await js(`document.querySelector('[data-sheet=notify-test]').click()`); await until(`/Sent/.test(document.querySelector('#notify-settings .n-status').innerText)`);
      log('17c test notification →', await js(`document.querySelector('#notify-settings .n-status').innerText`), '| sent:', (global.testLabNotifications ?? []).length - n0);
      process.env.TEST_LAB_NOTIFY_FAIL = 'Notifications are not allowed for this application';
      await js(`document.querySelector('[data-sheet=notify-test]').click()`); await until(`/refused/.test(document.querySelector('#notify-settings .n-status').innerText)`);
      delete process.env.TEST_LAB_NOTIFY_FAIL;
      const refusedText = await js(`document.querySelector('#notify-settings').innerText.replace(/\\s+/g, ' ')`);
      log('17d refused →', refusedText.slice(refusedText.indexOf('macOS refused')).slice(0, 220));
      if (!/macOS refused/.test(refusedText) || !/System Settings → Notifications/.test(refusedText)) throw new Error('a refused notification is not explained');
      // laid out as read: each switch on its label's line, the status in full lines
      const lay = JSON.parse(await js(`JSON.stringify((() => { try {
        const rows = [...document.querySelectorAll('#notify-settings .n-kind')].map((l) => { const c = l.querySelector('input').getBoundingClientRect(); const t = l.querySelector('span').getBoundingClientRect(); return { same: c.top < t.bottom && t.top < c.bottom, gap: t.left - c.right }; });
        const st = document.querySelector('#notify-settings .n-status').getBoundingClientRect();
        return { rows, statusWidth: st.width, statusLines: Math.round(st.height / (parseFloat(getComputedStyle(document.querySelector('#notify-settings .n-status')).lineHeight) || 18)) };
      } catch (e) { return { error: String(e) }; } })())`));
      if (lay.error) throw new Error(lay.error);
      log('17f layout: switches on their label line:', lay.rows.every((r) => r.same && r.gap >= 0 && r.gap < 40), '| status', Math.round(lay.statusWidth), 'px,', lay.statusLines, 'lines');
      if (!lay.rows.every((r) => r.same && r.gap >= 0 && r.gap < 40) || lay.statusWidth < 400 || lay.statusLines > 3) throw new Error(`the notifications section is laid out badly: ${JSON.stringify(lay)}`);
      await js(`document.querySelector('[data-sheet=notify-system]').click()`); await wait(300);
      log('17e opens:', JSON.stringify(global.testLabOpened ?? []));
      if (!(global.testLabOpened ?? []).includes('x-apple.systempreferences:com.apple.Notifications-Settings.extension')) throw new Error('System Settings → Notifications was not opened');
      fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, 'settings-notifications.png'), (await win.webContents.capturePage()).toPNG());
      // a notification's click brings what it is about to the front, over whatever was open (here Settings)
      if (!(await js('!!sheet.mode'))) throw new Error('Settings is not open before the click');
      const before = (global.testLabNotifications ?? []).length;
      global.testLabNotify({ kind: 'update', id: 'achilles:9.9.9-check', target: { screen: 'studio' }, title: 'Achilles was updated', body: 'Version 9.9.9.' });
      await wait(300); const upd = (global.testLabNotifications ?? []).slice(before).find((n) => /Achilles was updated/.test(n.title));
      if (!upd) throw new Error('the update notification was not sent');
      upd.emit('click'); await wait(500);
      const front = JSON.parse(await js(`JSON.stringify({ sheet: sheet.mode ?? null, studio: !!studio.open, chat: typeof chat !== 'undefined' && !!chat.open })`));
      log('17g update notification clicked with Settings open →', JSON.stringify(front));
      fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, 'settings-update-click.png'), (await win.webContents.capturePage()).toPNG());
      if (front.sheet || !front.studio || front.chat) throw new Error(`the click left something over its target: ${JSON.stringify(front)}`);
    } catch (err) { log('FAILED', err.stack ?? err); }
    app.quit();
  });
};
