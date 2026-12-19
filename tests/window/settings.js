// Driven by tests/window.js; fictional data only.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const text = (sel) => js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await until(`!!studio.data`); await js(`document.querySelector('#gear').click()`); await until(`sheet.mode === 'settings' && !!document.querySelector('#sheet [data-group=jira]')`);
      const pid = await js(`studio.pid`);
      // 1 Settings is a page under the header (the prototype's), not a modal: Jira, Project, Posting, Coordinator, App
      const page = JSON.parse(await js(`(() => { const s = document.querySelector('#sheet'); const r = s.getBoundingClientRect(); const top = document.querySelector('#top').getBoundingClientRect();
        return JSON.stringify({ left: Math.round(r.left), width: Math.round(r.width), under: Math.round(r.top - top.bottom), title: s.querySelector('h2')?.textContent, groups: [...s.querySelectorAll('section.sgroup > h3')].filter((h) => h.checkVisibility()).map((h) => h.textContent.trim()), text: s.innerText.replace(/\\s+/g, ' '), setupEntries: [...s.querySelectorAll('button, a')].filter((b) => b.offsetParent && /run setup|onboarding/i.test(b.textContent)).length,
          wraps: [...s.querySelectorAll('.kvrow > :first-child')].filter((l) => l.offsetParent && l.getBoundingClientRect().height > parseFloat(getComputedStyle(l).lineHeight) * 1.5).map((l) => l.textContent) }); })()`));
      log('1 Settings page:', JSON.stringify({ ...page, text: undefined })); await shot('1-settings');
      check(page.left === 0 && page.width >= 1000 && page.under >= -1 && page.title === 'Settings', `Settings is not a page under the header: ${JSON.stringify({ ...page, text: undefined })}`);
      check(JSON.stringify(page.groups) === JSON.stringify(['Jira', 'Project', 'Posting', 'Coordinator', 'App']), `Settings sections: ${page.groups}`);
      check(!/run onboarding|tabs on (its|the) board|This machine/.test(page.text) && page.setupEntries === 1, `old Settings text, or more than one setup entry: ${page.setupEntries} ${page.text.match(/run onboarding|tabs on (its|the) board|This machine/)?.[0]}`);
      check(!page.wraps.length, `labels wrap: ${page.wraps}`);
      // 2 Jira: the site and account, the pickup query in place (no "edit" first), saved filters and "+ filter"
      const jira = JSON.parse(await js(`JSON.stringify({ text: document.querySelector('#sheet [data-group=jira]').innerText.replace(/\\s+/g, ' '), query: !!document.querySelector('#sheet [data-group=jira] textarea.qjql'), add: !!document.querySelector('#sheet [data-group=jira] [data-sheet=q-add]'), signin: !!document.querySelector('#sheet [data-group=jira] [data-sheet=jira-connect]') })`));
      log('2 Jira:', JSON.stringify(jira));
      check(/shop\.atlassian\.net/.test(jira.text) && jira.query && jira.add && jira.signin, `the Jira section does not hold the site, query and filters: ${JSON.stringify(jira)}`);
      // 3 every select in Settings: the chevron 12px in, clear of the text, the buttons' height
      const sels = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#sheet select')].filter((x) => x.getClientRects().length).map((x) => { const svg = x.closest('.sel')?.querySelector(':scope > svg'); const a = x.getBoundingClientRect(); const b = svg?.getBoundingClientRect(); const cs = getComputedStyle(x); const c = document.createElement('canvas').getContext('2d'); c.font = cs.font; const text = c.measureText(x.selectedOptions[0]?.text ?? '').width; return { chevron: !!svg, inset: b ? Math.round(a.right - b.right) : null, gap: b ? Math.round(b.left - (a.left + parseFloat(cs.paddingLeft) + text)) : null, h: Math.round(a.height) }; }))`));
      log('3 selects in Settings:', JSON.stringify(sels));
      if (!sels.length || sels.some((x) => !x.chevron || x.inset < 10 || x.gap < 4 || x.h < 26 || x.h > 32)) throw new Error(`a select in Settings crowds its chevron: ${JSON.stringify(sels)}`);
      const tiny = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('#sheet button, #sheet select, #sheet input[type=radio]')].filter((b) => b.offsetParent && !b.classList.contains('link-btn') && b.getBoundingClientRect().height < 28 && b.type !== 'radio').map((b) => b.textContent.trim() + ' ' + Math.round(b.getBoundingClientRect().height)))`));
      log('3b controls under 28px:', tiny.length ? tiny.join(', ') : 'none'); check(!tiny.length, `controls under 28px in Settings: ${tiny}`);
      const leak = await js(`document.documentElement.outerHTML.includes('hunter2-fixture') || document.documentElement.outerHTML.includes('stub-token')`); log('  secrets in page:', leak); check(!leak, 'a secret is in the page');
      // 4 the query: a project-less query warns, tests, saves
      const setQ = (v) => js(`(() => { const t = document.querySelector('textarea.qjql'); t.value = ${JSON.stringify(v)}; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-sheet=q-test][data-k=jql]').click(); })()`);
      await setQ('status = "Ready for QA"'); await until(`document.querySelector('.s-q .g.pass, .s-q .g.fail')`); await wait(150);
      const warn = await js(`/This query does not name a project/.test(document.querySelector('.s-q').innerText)`); log('4 no project in the query → warning:', warn); check(warn, 'no warning for a query without a project');
      await setQ('project = "SHOP" AND issuetype = "Story" AND status = "Ready for QA"'); await until(`!document.querySelector('[data-sheet=q-test][data-k=jql]').parentElement.innerText.includes('asking')`); await wait(200);
      log('  project query test:', await js(`document.querySelector('[data-sheet=q-test][data-k=jql]').parentElement.innerText.replace(/\\n/g, ' ')`));
      await shot('14-settings-inline');
      await js(`document.querySelector('[data-sheet=q-save]').click()`); await until(`/saved/i.test(document.querySelector('#sheet [data-group=jira]').innerText)`);
      const saved = await js(`(sheet.projects.find((p) => p.id === studio.pid) ?? {}).pickupJql ?? ''`); log('4 saved; the pickup query is:', saved); check(/issuetype = "Story"/.test(saved), `the query was not saved: ${saved}`);
      // 5 Project: the folder, the test environment name, and the move after posting (saved)
      const proj = JSON.parse(await js(`JSON.stringify({ text: document.querySelector('#sheet [data-group=project]').innerText.replace(/\\s+/g, ' '), env: !!document.querySelector('#sheet [data-sheet-env]'), move: [...(document.querySelector('#sheet [data-sheet-move]')?.options ?? [])].map((o) => o.value) })`));
      log('5 Project:', JSON.stringify(proj));
      check(/Project folder/.test(proj.text) && /repo/.test(proj.text) && proj.env && proj.move.includes(''), `the Project section: ${JSON.stringify(proj)}`);
      await until(`(document.querySelector('#sheet [data-sheet-move]')?.options.length ?? 0) > 2`);
      const to = await js(`[...document.querySelector('#sheet [data-sheet-move]').options].map((o) => o.value).find((v) => v && v !== 'Done' && v !== document.querySelector('#sheet [data-sheet-move]').value)`);
      await js(`(() => { const s = document.querySelector('#sheet [data-sheet-move]'); s.value = ${JSON.stringify(to)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await until(`(sheet.projects.find((p) => p.id === studio.pid)?.workflow.onPass ?? '') === ${JSON.stringify(to)}`);
      const never = JSON.parse(await js(`JSON.stringify([...document.querySelector('#sheet [data-sheet-move]').options].map((o) => o.value))`)); log('5b move after posting saved:', to, '| offered:', never.join(', '));
      check(!never.includes('Done'), 'a never-touch status is offered as the move after posting');
      const back = await js(`studio.status?.project?.workflow?.onPass ?? 'Tested'`);
      await js(`(() => { const s = document.querySelector('#sheet [data-sheet-move]'); s.value = 'Tested'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await until(`(sheet.projects.find((p) => p.id === studio.pid)?.workflow.onPass ?? '') === 'Tested'`); void back;
      // 6 Posting: ask every time / post automatically, with the warning, saved either way
      await js(`document.querySelector('#sheet [data-sheet-posting=auto]').click()`); await until(`(sheet.projects.find((p) => p.id === studio.pid)?.workflow.posting) === 'auto'`);
      const autoWarn = await text('#sheet [data-group=posting]'); log('6 posting automatic:', autoWarn);
      check(/Automatic posting is on/.test(autoWarn), 'no warning for automatic posting');
      await js(`document.querySelector('#sheet [data-sheet-posting=confirm]').click()`); await until(`(sheet.projects.find((p) => p.id === studio.pid)?.workflow.posting) === 'confirm'`);
      // 7 App: the version, and Achilles auto-update switched off and on again; Privacy: what leaves, run setup again
      const flip = async () => { const was = await js(`document.querySelector('#sheet [data-group=app] [aria-pressed]').getAttribute('aria-pressed')`); await js(`document.querySelector('#sheet [data-group=app] [aria-pressed]').click()`); await until(`document.querySelector('#sheet [data-group=app] [aria-pressed]')?.getAttribute('aria-pressed') !== ${JSON.stringify(was)}`); return js(`document.querySelector('#sheet [data-group=app] [aria-pressed]').getAttribute('aria-pressed')`); };
      const first = await flip(); const second = await flip();
      log('7 auto-update round trip:', first, '->', second);
      check(first !== second && ['true', 'false'].includes(first), `auto-update does not round-trip: ${first} ${second}`);
      await js(`document.querySelector('#sheet [data-sheet=leaves]').click()`); await wait(150);
      const leaves = await text('#sheet [data-group=app]'); log('7b privacy:', leaves.slice(0, 160)); check(/To Claude/.test(leaves) && /To Jira/.test(leaves) && /Stays here/.test(leaves), 'Settings → Privacy does not say what leaves this computer');
      // 7c the statuses arrive from Jira while someone types a token: the field keeps the text, the caret and the focus
      const typing = JSON.parse(await js(`(async () => { const f = document.querySelector('#sheet [data-sheet-jira-token]'); f.focus(); f.value = 'abc-typed'; f.setSelectionRange(3, 3);
        delete sheet.statuses; await loadStatuses(); const g = document.querySelector('#sheet [data-sheet-jira-token]');
        return JSON.stringify({ value: g.value, focused: document.activeElement === g, caret: g.selectionStart }); })()`));
      log('7c a redraw while typing the token:', JSON.stringify(typing));
      check(typing.value === 'abc-typed' && typing.focused && typing.caret === 3, `a redraw loses what is being typed: ${JSON.stringify(typing)}`);
      await js(`document.querySelector('#sheet [data-sheet-jira-token]').value = ''`);
      // 7d at 1100px: no label wraps, nothing is cut or wider than the page, the advanced fold opened too
      const [w0, h0] = win.getContentSize(); win.setContentSize(1100, 900);
      await until(`window.innerWidth === 1100`); await js(`window.dispatchEvent(new Event('resize'))`); await wait(200);
      await js(`document.querySelectorAll('#sheet details').forEach((d) => { d.open = true; })`); await wait(100);
      const narrow = JSON.parse(await js(`JSON.stringify((() => { const s = document.querySelector('#sheet'); const W = s.clientWidth;
        const wide = [...s.querySelectorAll('*')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > W + 1).map((e) => e.tagName + '.' + e.className + ' ' + (e.textContent || '').trim().slice(0, 30));
        const cut = [...s.querySelectorAll('button, .kvrow > :first-child, h3')].filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 30));
        const wraps = [...s.querySelectorAll('.kvrow > :first-child, button')].filter((l) => l.checkVisibility() && !l.closest('.sgroup-adv') && l.getBoundingClientRect().height > parseFloat(getComputedStyle(l).lineHeight) * 1.5 + 12).map((l) => l.textContent.trim());
        return { wide: wide.slice(0, 5), cut, wraps, hscroll: s.scrollWidth > s.clientWidth + 1 }; })())`));
      log('7d Settings at 1100:', JSON.stringify(narrow)); await shot('7d-settings-1100');
      check(!narrow.wide.length && !narrow.cut.length && !narrow.wraps.length && !narrow.hscroll, `Settings at 1100 is cut or wraps: ${JSON.stringify(narrow)}`);
      await js(`document.querySelectorAll('#sheet details').forEach((d) => { d.open = false; })`);
      // 7e the page, then the advanced fold: no retired board or onboarding words anywhere in it (textContent, folds included)
      const retired = await js(`(document.querySelector('#sheet').textContent.match(/run onboarding|tabs on (its|the) board|Onboarding/) ?? [''])[0]`);
      log('7e retired words in Settings (folds included):', retired || 'none'); check(!retired, `Settings still says "${retired}"`);
      win.setContentSize(w0, h0); await until(`window.innerWidth === ${w0}`); await js(`window.dispatchEvent(new Event('resize'))`);
      // 8 the gear (and Esc) leave Settings
      await js(`document.querySelector('#gear').click()`); await wait(200); check(!(await js(`sheet.mode`)), 'the gear does not close Settings');
    } catch (err) { log('FAILED', err.stack ?? err); }
    app.quit();
  });
  const shot = async (name) => { try { fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `settings-${name}.png`), (await win.webContents.capturePage()).toPNG()); } catch { /* none */ } };
};
