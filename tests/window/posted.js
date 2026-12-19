// Driven by tests/window.js; fictional data only. A ticket posted by an earlier build (tests/window/posted-fixture.js):
// 29 attachments, 4 bugs filed and 5 in the comment, about 40 phases, 137 evidence files; and a coordinator that is
// waiting for an answer. The owner's review of the redesign on real data, items 1–8.
const fs = require('node:fs'); const path = require('node:path');
const { KEY, BUGS } = require('./posted-fixture.js');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const shot = async (name) => { await win.webContents.capturePage(); await wait(300); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `posted-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const tab = async (id) => { await click(`#studio [data-tab=${id}]`); await until(`studio.pane === '${id}' && !!document.querySelector('#s-panel')`); if (id !== 'overview' && id !== 'activity') await until(`studio.det?.key === '${KEY}' && !document.querySelector('#s-panel .loading')`, 10000); await wait(150); };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500); await js(`openStudio()`); await until(`!!studio.status?.tickets?.some((t) => t.key === '${KEY}')`, 10000);
      await js(`(async () => { studio.sel = '${KEY}'; studio.pane = 'overview'; await loadStatus(); renderStudio(); })()`);
      await until(`!!document.querySelector('#pin[data-pin=posted]')`);
      await until(`studio.det?.key === '${KEY}' && !!studio.det.d`, 10000); await js(`renderStudio()`);
      for (const [w, h] of [[1480, 920], [1100, 800]]) {
        win.setContentSize(w, h); await wait(300); await js(`studio.pane = 'overview'; renderStudio()`); await wait(200);
        // 2 the posted record is one line until opened: when, how many attachments and bugs, open in Jira
        const fold = JSON.parse(await js(`JSON.stringify((() => { const d = document.querySelector('#pin[data-pin=posted] details.posted-fold'); return d && { open: d.open, line: d.querySelector('summary').innerText.replace(/\\s+/g, ' ').trim(), jira: !!d.querySelector('summary a.jira[data-href]') }; })())`));
        log(`2 (${w}) the posted block is collapsed to one line:`, JSON.stringify(fold));
        check(fold && !fold.open && /^Posted \d+h ago · 29 attachments · 4 bugs · open in Jira$/.test(fold.line) && fold.jira, `the posted block is not one closed line: ${JSON.stringify(fold)}`);
        // 3 a posted ticket says what was tested, from its run, never "Will test" or "latest build"
        const row = await text('#s-panel [data-runrow]');
        log(`3 (${w}) the run line:`, row);
        check(!/Will test|latest build/.test(row) && /^Tested: PR #31176 · build 1610011667 \(e45ef2a3\) · Android · /.test(row), `the run line does not say what was tested: ${row}`);
        // 4 Outcome: always shown, not folded, the verdict line first
        const out = JSON.parse(await js(`JSON.stringify((() => { const s = document.querySelector('#s-outcome'); return s && { folded: !!s.closest('details') || !!document.querySelector('#s-panel details.s-old'), head: s.querySelector('h3')?.innerText.trim(), first: s.querySelector('.md')?.innerText.trim().split('\\n')[0] ?? '' }; })())`));
        log(`4 (${w}) Outcome:`, JSON.stringify(out));
        check(out && !out.folded && out.head === 'Outcome' && /^✗ Failed: The basket is lost after a declined payment\.$/.test(out.first), `Outcome is not shown with its verdict line first: ${JSON.stringify(out)}`);
        const vocab = await js(`document.querySelector('#s-panel').innerText`);
        check(!/\bthe comment\b/i.test(vocab.split('\n').find((l) => /^the comment$/i.test(l.trim())) ?? ''), 'a "the comment" fold is still on the overview');
        await shot(`overview-${w}`);
      }
      // 1 opened: every attached file opens in the viewer (a video plays), the one gone from disk is a plain line, and the bugs link to Jira
      await click('#pin details.posted-fold > summary'); await until(`document.querySelector('#pin details.posted-fold')?.open`);
      const lines = JSON.parse(await js(`JSON.stringify((() => { const p = document.querySelector('#pin details.posted-fold'); const att = [...p.querySelectorAll('.pw.att')]; return { att: att.length, links: att.filter((a) => a.querySelector('[data-list]')).length, gone: att.filter((a) => !a.querySelector('[data-list]') && /no longer on disk/.test(a.innerText)).length, bugs: [...p.querySelectorAll('.pw.bug')].map((b) => b.querySelector('a.jira[data-href]')?.dataset.href ?? null) }; })())`));
      log('1 opened: attached lines, links, gone, bug links:', lines.att, lines.links, lines.gone, JSON.stringify(lines.bugs));
      check(lines.att === 29 && lines.links === 28 && lines.gone === 1 && lines.bugs.length === 4 && lines.bugs.every((u) => /\/browse\/SHOP-48\d\d$/.test(u ?? '')), `the posted lines do not all open: ${JSON.stringify(lines)}`);
      await js(`[...document.querySelectorAll('#pin details.posted-fold .pw.att [data-list]')].find((a) => /\\.webm/.test(a.innerText)).click()`);
      await until(`!!state.viewer`); await wait(200);
      const vid = await js(`!!document.querySelector('#preview:not([hidden]) video, #viewer:not([hidden]) video') && /\\.webm$/.test(state.viewer.list[state.viewer.i].path)`);
      log('1b an attached video plays in the viewer:', vid); check(vid, 'the attached video did not open in the viewer');
      await js(`state.viewer = null; showViewer()`);
      await js(`renderStudio()`); const kept = await js(`!!document.querySelector('#pin details.posted-fold')?.open`);
      log('2b opened stays open through a redraw:', kept); check(kept, 'the posted block closed on a redraw');
      await shot('posted-open');
      // 5 Activity: a vertical timeline, oldest first, one row per phase, repeats merged with a count
      await tab('activity'); await until(`!!document.querySelector('#s-panel ol.s-timeline li')`);
      const tl = JSON.parse(await js(`JSON.stringify((() => { const ol = document.querySelector('#s-panel ol.s-timeline'); const li = [...ol.children]; const r = li.map((x) => x.getBoundingClientRect()); return { display: getComputedStyle(ol).display, rows: li.length, labels: li.map((x) => x.querySelector('.sl').innerText.trim()), xs: [...new Set(r.map((b) => Math.round(b.left)))].length, down: r.every((b, i) => !i || b.top >= r[i - 1].bottom - 1), counts: li.map((x) => x.querySelector('.x')?.innerText.trim() ?? '').filter(Boolean), wide: r.every((b) => b.width > ol.getBoundingClientRect().width * 0.9) }; })())`));
      const twice = tl.labels.some((l, i) => i && l.replace(/,.*/, '') === tl.labels[i - 1].replace(/,.*/, ''));
      log('5 timeline: display', tl.display, '| rows', tl.rows, '| one column', tl.xs === 1, '| top to bottom', tl.down, '| full width', tl.wide, '| merged', JSON.stringify(tl.counts.slice(0, 3)), '| same phase twice in a row', twice, '| first/last', tl.labels[0], '/', tl.labels.at(-1));
      check(tl.display !== 'flex' && tl.display !== 'grid' && tl.xs === 1 && tl.down && tl.wide && tl.rows >= 30 && tl.rows <= 45 && !twice && tl.counts.length >= 6 && tl.counts.every((c) => /^×\d+$/.test(c)) && tl.labels[0] === 'Started the run' && /^Finished/.test(tl.labels.at(-1)), `the activity is not a timeline: ${JSON.stringify(tl)}`);
      await shot('activity');
      await click('#studio [data-s=tools]'); await until(`studio.showTools`); await wait(200);
      const det = JSON.parse(await js(`JSON.stringify((() => { const li = [...document.querySelectorAll('#s-panel ol.s-timeline > li')]; return { rows: li.length, withRaw: li.filter((x) => x.querySelector('.step-raw .ev')).length, under: li.every((x) => { const r = x.querySelector('.step-raw'); return !r || r.getBoundingClientRect().top >= x.querySelector('.sl').getBoundingClientRect().bottom - 1; }) }; })())`));
      log('5b details under each phase:', JSON.stringify(det)); check(det.rows === tl.rows && det.withRaw >= tl.rows - 2 && det.under, `the details are not under their phase: ${JSON.stringify(det)}`);
      await shot('activity-details'); await click('#studio [data-s=tools]'); await until(`!studio.showTools`);
      // 6 Evidence: the 29 that went out, the same count on the tab, and all 137 a click away
      await tab('evidence');
      const evd = JSON.parse(await js(`JSON.stringify((() => { const p = document.querySelector('#s-panel'); return { shown: p.querySelectorAll('.egrid .tile, .flist .erow, .flist .frow').length, gone: [...p.querySelectorAll('.frow')].filter((r) => /no longer on disk/.test(r.innerText)).length, count: document.querySelector('#s-tab-evidence .n')?.innerText.trim(), all: p.querySelector('[data-s=all-files]')?.innerText.trim() ?? null }; })())`));
      log('6 evidence shows what went out:', JSON.stringify(evd));
      check(evd.shown === 29 && evd.gone === 1 && evd.count === '29' && evd.all === 'all run files (137)', `the evidence tab is not the attached set: ${JSON.stringify(evd)}`);
      await shot('evidence');
      await click('#s-panel [data-s=all-files]'); await wait(250);
      const all = await js(`document.querySelectorAll('#s-panel .egrid .tile, #s-panel .flist .erow').length`);
      log('6b all run files:', all); check(all === 137, `all run files shows ${all}, not 137`);
      await click('#s-panel [data-s=all-files]'); await wait(150);
      // 7 Bugs: one list, one row per bug, the runs' D-ids joined to their filed keys
      await tab('bugs');
      const bugs = JSON.parse(await js(`JSON.stringify((() => { const p = document.querySelector('#s-panel'); const rows = [...p.querySelectorAll('.s-bugs > .s-bug')]; return { rows: rows.length, old: /FOUND BY THE RUNS/i.test(p.innerText), count: document.querySelector('#s-tab-bugs .n')?.innerText.trim(), sev: rows.filter((r) => r.querySelector('summary .chip.sev')).length, filed: rows.map((r) => r.querySelector('summary a.jira[data-href]')?.innerText.trim()).filter(Boolean), comment: rows.filter((r) => /in the comment/.test(r.querySelector('summary').innerText)).length, titles: rows.map((r) => r.querySelector('summary .bt')?.innerText.trim()) }; })())`));
      log('7 bugs:', JSON.stringify({ ...bugs, titles: bugs.titles.length }));
      check(bugs.rows === 9 && !bugs.old && bugs.count === '9' && bugs.sev === 9 && JSON.stringify(bugs.filed) === JSON.stringify(['filed SHOP-4868', 'filed SHOP-4869', 'filed SHOP-4870', 'filed SHOP-4871']) && bugs.comment === 5 && new Set(bugs.titles).size === 9 && BUGS.every(([t]) => bugs.titles.includes(t)), `the bugs are not one list of 9: ${JSON.stringify(bugs)}`);
      await click('#s-panel .s-bugs > .s-bug:nth-child(1) > summary'); await wait(250);
      const open = await js(`(() => { const r = document.querySelector('#s-panel .s-bugs > .s-bug'); return JSON.stringify({ open: r.open, body: /Steps: open checkout/.test(r.querySelector(".s-bug-body")?.innerText ?? ""), thumbs: r.querySelectorAll('.tile').length, origin: /D1\\b/.test(r.innerText) }); })()`);
      log('7b a bug opens to its description, evidence and origin:', open); check(Object.values(JSON.parse(open)).every((v) => v === true || v > 0), `the bug row does not open to its details: ${open}`);
      await js(`renderStudio()`); const still = await js(`document.querySelector('#s-panel .s-bugs > .s-bug').open`); log('7c an opened bug stays open through a redraw:', still); check(still, 'the opened bug closed on a redraw');
      const fin = await js(`(() => { const s = plainSteps(studio.events, { state: 'posted', bugs: bugsOf(ticket(), studio.det?.d).length }); return s.at(-1).label; })()`);
      log('7d the timeline\'s last line counts the same bugs:', fin); check(fin === 'Finished: 9 bugs found', `the finished line counts other bugs: ${fin}`);
      await shot('bugs');
      // 8 the coordinator pill says what for, and the console says it on one line at the top
      await until(`!document.querySelector('#health')?.hidden && /question/.test(document.querySelector('#health').innerText)`, 10000);
      const pill = JSON.parse(await js(`JSON.stringify((() => { const p = document.querySelector('#health'); return { text: p.innerText.trim(), title: p.title }; })())`));
      log('8 pill:', JSON.stringify(pill));
      check(pill.text === '● coordinator: 1 question' && /reply to a Zephyr access check\?/.test(pill.title), `the pill does not say what for: ${JSON.stringify(pill)}`);
      for (const w of [1480, 1100]) {
        win.setContentSize(w, 800); await wait(300);
        const lap = await js(`(() => { const els = [...document.querySelectorAll('#top > *, #top .pill')].filter((e) => e.offsetParent && e.getBoundingClientRect().width); const p = document.querySelector('#health').getBoundingClientRect(); return els.filter((e) => !e.contains(document.querySelector('#health')) && !document.querySelector('#health').contains(e)).some((e) => { const r = e.getBoundingClientRect(); return r.left < p.right - 1 && p.left < r.right - 1 && r.top < p.bottom - 1 && p.top < r.bottom - 1; }) || p.right > innerWidth; })()`);
        log(`8b (${w}) the pill overlaps nothing in the header:`, !lap); check(!lap, `the pill overlaps the header at ${w}`);
      }
      await js(`openChat()`); await until(`chat.open && !!document.querySelector('#chat .c-needs')`);
      const ban = JSON.parse(await js(`JSON.stringify((() => { const b = document.querySelector('#chat .c-needs'); const r = b.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(b).lineHeight) || 18; return { text: b.innerText.trim(), bold: !!b.querySelector('b b, b:not(.k)') && /not bold/.test(b.querySelector('b:not(.k)')?.innerText ?? ''), oneLine: r.height <= lh * 1.6 + 12, top: !!(b.compareDocumentPosition(document.querySelector('#chat .c-log')) & Node.DOCUMENT_POSITION_FOLLOWING) && r.top - document.querySelector('#chat .c-head').getBoundingClientRect().bottom < 40 }; })())`));
      log('8c console banner:', JSON.stringify(ban));
      check(/reply to a Zephyr access check\? <b>not bold<\/b>/.test(ban.text) && !ban.bold && ban.oneLine && ban.top, `the console does not say what the coordinator needs: ${JSON.stringify(ban)}`);
      await shot('console-needs');
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
