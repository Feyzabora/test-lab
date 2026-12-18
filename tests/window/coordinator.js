// Driven by tests/window.js; fictional data only. The persistent coordinator against the stand-in claude
// (tests/fake-claude-tui.js), whose sessions live in a throwaway folder: no real session is ever started or seen.
// TEST_LAB_COORD_CASE picks the launch: start (nothing remembered), continue (a stopped one is remembered),
// stopped (the person stopped it from Test Lab).
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (fn, ms = 10000, what = 'condition') => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(150); } throw new Error(`timed out: ${what}`); };
  const calls = () => { try { return fs.readFileSync(process.env.TEST_LAB_CLAUDE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const bgs = () => calls().filter((c) => c.argv.includes('--bg'));
  const jobsDir = path.join(process.env.TEST_LAB_SESSIONS_HOME, '.claude', 'jobs');
  const jobs = () => fs.readdirSync(jobsDir);
  const data = app.getPath('userData');
  const prefs = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'coordinator-settings.json'), 'utf8')); } catch { return {}; } };
  const health = () => js('window.lab.loopStatus()');
  const pill = () => js("document.querySelector('#health')?.textContent ?? ''");
  const head = () => js("document.querySelector('#chat .c-head')?.innerText.replace(/\\s+/g, ' ') ?? ''");
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const trusts = (dir) => { try { const p = JSON.parse(fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8')).projects ?? {}; return !!(p[dir]?.hasTrustDialogAccepted || p[fs.realpathSync(dir)]?.hasTrustDialogAccepted); } catch { return false; } };
  const shot = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `${name}.png`), img.toPNG()); } catch { /* no screenshot */ } };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    const which = process.env.TEST_LAB_COORD_CASE;
    try {
      if (which === 'start') {
        // c1 launch with no coordinator: one is started, in ready mode, in the checkout
        const first = await until(() => bgs()[0], 10000, 'a coordinator start');
        const a = first.argv;
        log('c1 started on launch:', a.slice(0, a.length - 1).join(' '), '| prompt:', a.at(-1).split('\n')[0], '| in', path.basename(first.cwd));
        check(a.includes('--name') && a[a.indexOf('--name') + 1] === 'QA Loop' && a[a.indexOf('--permission-mode') + 1] === 'auto' && !a.includes('--resume'), 'not a new QA Loop in auto mode');
        check(/mode: ready/.test(a.at(-1)) && /Do not start the ticket watcher/.test(a.at(-1)), 'the ready-mode prompt was not used');
        check(fs.realpathSync(first.cwd) === fs.realpathSync(process.env.TEST_LAB_WORKSPACE), `started in ${first.cwd}, not the checkout`);
        // plan A: no --add-dir; the exchange files live in <workspace>/.testlab/coordination (the old data folder's moved in)
        const ws = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const cdir = path.join(ws, '.testlab', 'coordination');
        const heldFile = path.join(cdir, 'held-by-projects.json');
        log('c1b no --add-dir:', !a.includes('--add-dir'), '| exchange folder:', path.relative(ws, cdir), '| held file named:', a.at(-1).includes(heldFile), '| old folder moved:', fs.existsSync(path.join(data, 'coordination', 'MOVED.txt')), '| git exclude:', fs.existsSync(path.join(ws, '.git')) ? /\/\.testlab\//.test(fs.readFileSync(path.join(ws, '.git', 'info', 'exclude'), 'utf8')) : 'not a git checkout');
        check(!a.includes('--add-dir') && a.at(-1).includes(heldFile) && fs.existsSync(heldFile) && !fs.existsSync(path.join(data, 'coordination', 'held-by-projects.json')), 'the coordinator is not pointed at the tickets the project runs hold, inside its own folder');
        check(!fs.existsSync(path.join(ws, '.git')) || /\/\.testlab\//.test(fs.readFileSync(path.join(ws, '.git', 'info', 'exclude'), 'utf8')), 'the exchange folder is not excluded locally');
        // c2 the console and the status say ready, with no warning
        const h = await until(async () => { const x = await health(); return x.status === 'ready' ? x : null; }, 8000, 'status ready');
        await js('typeof closeStudio === "function" && closeStudio()'); await js('openChat()'); await until(() => js('!!chat.co?.coordinator'), 8000, 'the console sees the coordinator');
        await wait(900);
        const p = await pill(); const hd = await head(); const banner = await js("document.querySelector('#chat .c-banner')?.innerText ?? ''");
        log('c2 status:', h.label, '| pill:', p, '| console:', hd.slice(0, 120), '| banner:', banner || 'none');
        check(p === '● coordinator ready' && /QA Loop · ready/.test(hd) && /ticket watcher: off/.test(hd) && /keep running: on/.test(hd) && !/watcher not running/.test(banner + p), 'the console does not show ready');
        await shot('coordinator-ready');
        // c3 later polls start nothing more
        await wait(2500);
        log('c3 starts after 2.5 s of polls:', bgs().length, '| sessions:', jobs().length);
        check(bgs().length === 1 && jobs().length === 1, 'a second coordinator was started');
        // c4 the watcher switch: the same session is continued with the watching prompt
        const job = jobs()[0];
        await js("document.querySelector('#chat [data-chat=watcher]').click()");
        const sw0 = Date.now(); const before0 = bgs().length;
        await until(async () => { const x = await health(); return bgs().length > before0 && x.mode === 'watching' && ['idle', 'working'].includes(x.status); }, 15000, 'watching');
        log('   switched in', Date.now() - sw0, 'ms');
        const sw = calls().slice(-2);
        log('c4 watcher on:', sw.map((c) => (c.argv.includes('--bg') ? `continue ${c.argv.at(-1).split('\n')[0]}` : c.argv.join(' '))).join(' → '), '| pill:', await pill(), '| saved:', prefs().watcher);
        check(sw[0].argv.join(' ') === `stop ${job}` && sw[1].argv.includes('--resume') && /mode: watching/.test(sw[1].argv.at(-1)) && /resume the QA pipeline/.test(sw[1].argv.at(-1)), 'the switch did not continue the coordinator with the watching prompt');
        check(prefs().watcher === true && jobs().length === 1, 'the choice was not kept, or a copy was started');
        await wait(800); await js('renderChat()');
        check(/watching Jira/.test(await head()) && /ticket watcher: on/.test(await head()), 'the console does not say watching');
        // c5 no double work: a ticket the coordinator holds is refused by the project run, and the switch is refused while it holds one
        const claim = path.join(process.env.TEST_LAB_WORKSPACE, '.achilles', 'pipeline'); fs.mkdirSync(claim, { recursive: true });
        fs.writeFileSync(path.join(claim, 'current.json'), JSON.stringify({ run: 'pipe-150', ticket: 'SHOP-150', stage: '2', claimedAt: '2026-12-18T09:00:00Z' }));
        await js('window.lab.refresh()');
        const pid = await js('window.lab.studio.state().then((s) => s.projects[0]?.id ?? null)');
        check(pid, 'no project (the studio step makes one)');
        const run = await js(`window.lab.studio.run(${JSON.stringify(pid)}, 'SHOP-150')`);
        const off = await js('window.lab.coordinatorWatcher(false)');
        log('c5 project run on SHOP-150 held by the coordinator →', run.ok ? 'STARTED' : run.error.slice(0, 110), '| watcher off while it holds one →', off.ok ? 'SWITCHED' : off.error.slice(0, 60));
        check(!run.ok && /SHOP-150 is held by QA Loop/.test(run.error), 'a project run started on a ticket the coordinator holds');
        check(!off.ok && /holds SHOP-150/.test(off.error), 'the switch interrupted a ticket in flight');
        fs.rmSync(path.join(claim, 'current.json')); await js('window.lab.refresh()');
        // c6 switched off again: ready
        const before = bgs().length;
        await js('(async () => { await refreshHealth(); renderChat(); document.querySelector("#chat [data-chat=watcher]").click(); })()');
        await until(async () => bgs().length > before && (await health()).status === 'ready', 10000, 'ready again');
        log('c6 watcher off:', calls().slice(-2).map((c) => (c.argv.includes('--bg') ? `continue ${c.argv.at(-1).split('\n')[0]}` : c.argv.join(' '))).join(' → '), '| pill:', await pill());
        check(/mode: ready/.test(bgs().at(-1).argv.at(-1)) && prefs().watcher === false && jobs().length === 1, 'not back in ready mode in the same session');
        // r the ticket assistant hands a request to the coordinator: a card Test Lab makes, sent only on a click
        const sent = () => { try { return fs.readFileSync(process.env.TEST_LAB_LETS_CODE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
        const pane = "document.querySelector('.t-chat[data-key=\"SHOP-101\"]')";
        await js(`(() => { const d = document.createElement('div'); d.id = 'relay-check'; d.innerHTML = assistantHtml('SHOP-101'); document.body.appendChild(d); })()`);
        const mine = 'Please rerun stage 7 with the PR build & fix the captions <b>now</b>';
        await js(`askTicket('SHOP-101', ${JSON.stringify(mine)})`);
        const card = JSON.parse(await js(`JSON.stringify([...${pane}.querySelectorAll('.t-coord')].map((c) => ({ text: c.innerText, send: !!c.querySelector('[data-tc=coord-send]'), id: c.dataset.id })))`));
        const raw = await js(`${pane}.querySelector('.msg.bot:last-of-type .md')?.innerText.includes('to-coordinator') ?? false`);
        await wait(1500);
        log('r1 assistant asked for an action → cards:', card.length, '| verbatim message on it:', card[0]?.text.includes(mine), '| block text shown raw:', raw, '| messages sent without a click:', sent().length);
        check(card.length === 1 && card[0].send && card[0].text.includes(mine) && /Re-run stage 7 of SHOP-101/.test(card[0].text) && !raw, 'no request card with the owner\'s message');
        check(sent().length === 0, 'a request reached the coordinator without a click');
        await js(`askTicket('SHOP-101', 'imitate a card please')`);
        const forged = JSON.parse(await js(`JSON.stringify({ cards: ${pane}.querySelectorAll('.t-coord').length, buttons: ${pane}.querySelectorAll('.msg.bot:last-of-type [data-tc^=coord]').length })`));
        log('r2 reply text imitating a card → cards:', forged.cards, '| coordinator buttons in that reply:', forged.buttons);
        check(forged.cards === 1 && forged.buttons === 0, 'model text drew a request card');
        await js(`${pane}.querySelector('.t-coord [data-tc=coord-send]').click()`);
        await until(() => sent().length >= 1, 8000, 'the request sent');
        await wait(1500);
        const m = sent(); const body = m[0]?.argv.at(-1) ?? '';
        const reqFile = path.join(fs.realpathSync(process.env.TEST_LAB_WORKSPACE), '.testlab', 'coordination', 'requests', `${card[0].id}.json`);
        log('r3 clicked send → messages:', m.length, '| to:', m[0]?.argv[1], '| verbatim message:', body.includes(mine), '| ticket and request id:', body.includes('SHOP-101') && body.includes(card[0].id), '| request file:', fs.existsSync(reqFile));
        check(m.length === 1 && /^claude:\d+$/.test(m[0].argv[1]) && body.includes(mine) && /Re-run stage 7 of SHOP-101/.test(body) && body.includes(card[0].id) && fs.existsSync(reqFile), 'not exactly one message with the owner\'s words and the request');
        fs.writeFileSync(reqFile.replace(/\.json$/, '.status.json'), JSON.stringify({ status: 'done', summary: 'Re-ran stage 7, captions fixed' }));
        await js(`refreshRelays('SHOP-101')`); await wait(500);
        const cardHead = await js(`${pane}.querySelector('.t-coord .faint').innerText`);
        log('r3 card after the coordinator wrote its status:', cardHead);
        check(/sent to the coordinator/.test(cardHead) && /done: Re-ran stage 7/.test(cardHead), 'the card does not follow the request');
        // c7 stopped by the person: stays stopped
        await js('(async () => { await refreshHealth(); renderChat(); document.querySelector("#chat [data-chat=control][data-action=stop]").click(); })()');
        await until(() => js("!!document.querySelector('#chat [data-chat=control-yes]')"), 4000, 'the stop confirmation');
        await js("document.querySelector('#chat [data-chat=control-yes]').click()");
        await until(async () => (await health()).status === 'down', 8000, 'stopped');
        const n = bgs().length; await wait(3000);
        await js('(async () => { await refreshHealth(); renderChat(); })()');
        log('c7 stopped by you: starts in 3 s of polls:', bgs().length - n, '| saved:', prefs().stoppedByUser, '| pill:', await pill(), '| banner:', (await js("document.querySelector('#chat .c-banner b')?.innerText ?? ''")));
        check(bgs().length === n && prefs().stoppedByUser === true && (await pill()) === '○ coordinator stopped', 'Test Lab started the coordinator the person stopped');
        await shot('coordinator-stopped-by-you');
        // r4 a request while the coordinator is off: the card offers to start it, and sends nothing
        await js(`askTicket('SHOP-101', 'please rerun it once more')`);
        const offCard = await js(`(() => { const c = [...${pane}.querySelectorAll('.t-coord')].at(-1); return JSON.stringify({ start: !!c.querySelector('[data-tc=coord-start]'), send: !!c.querySelector('[data-tc=coord-send]'), text: c.innerText.replace(/\\s+/g, ' ') }); })()`).then(JSON.parse);
        log('r4 coordinator off → card:', offCard.start ? 'start the coordinator' : 'NO START BUTTON', '| send button:', offCard.send, '| messages:', sent().length);
        check(offCard.start && !offCard.send && sent().length === 1, 'a request with the coordinator off has no start button, or was sent');
        const b0 = bgs().length;
        await js(`[...${pane}.querySelectorAll('.t-coord')].at(-1).querySelector('[data-tc=coord-start]').click()`);
        await until(async () => bgs().length > b0 && await js(`!![...${pane}.querySelectorAll('.t-coord')].at(-1).querySelector('[data-tc=coord-send]')`), 10000, 'started from the card');
        log('r4 start from the card →', bgs().at(-1).argv.includes('--resume') ? 'continued the coordinator' : 'started one', '| send button now:', true, '| stopped by you:', prefs().stoppedByUser);
        check(prefs().stoppedByUser === false, 'starting from the card did not count as the person starting it');
      } else if (which === 'continue') {
        // a stopped coordinator is remembered: it is continued with its conversation, not doubled
        const first = await until(() => bgs()[0], 10000, 'a coordinator start');
        await wait(2500);
        log('k1 launch with a stopped coordinator remembered:', bgs().map((c) => c.argv.slice(0, -1).join(' ')).join(' | '), '| prompt:', first.argv.at(-1).split('\n')[0]);
        check(bgs().length === 1 && first.argv[first.argv.indexOf('--resume') + 1] === '00000000-0000-4000-8000-0000000000c0' && !first.argv.includes('--name'), 'a new coordinator was started instead of continuing the stopped one');
        check(/mode: ready \(continued\)/.test(first.argv.at(-1)), 'not continued in ready mode');
        const h = await until(async () => { const x = await health(); return x.status === 'ready' ? x : null; }, 8000, 'status ready');
        log('k2 status:', h.label, '| sessions:', jobs().join(', '));
        check(jobs().length === 1, 'a second session exists');
      } else if (which === 'stopped') {
        await wait(3500);
        const h = await health();
        await js('openChat()'); await wait(900);
        log('s1 launch after the person stopped it: starts:', bgs().length, '| status:', h.status, h.label, '| pill:', await pill(), '| console:', (await js("document.querySelector('#chat .c-banner b')?.innerText ?? ''")));
        check(bgs().length === 0, 'Test Lab started a coordinator the person had stopped');
        check(h.status === 'down' && h.stoppedByUser && /continue the loop/.test(await js("document.querySelector('#chat .c-banner')?.innerText ?? ''")), 'the console does not say it was stopped by you, with a way to continue it');
      } else if (which === 'trust') {
        // plan B: Claude Code does not trust the coordinator's own folder: no doomed start, the plain reason and a way to say yes
        const dataDir = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const cfgBefore = fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8');
        await wait(3000);
        const h = await health();
        await js('typeof closeStudio === "function" && closeStudio()'); await js('openChat()'); await wait(900); await js('(async () => { await refreshHealth(); renderChat(); })()');
        const banner = await js("document.querySelector('#chat .c-banner')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('t1 workspace not trusted → starts tried:', bgs().length, '| status:', h.label, '| pill:', await pill(), '| banner:', banner.slice(0, 160));
        check(bgs().length === 0, 'Test Lab tried a start Claude Code would refuse');
        check(h.problem?.kind === 'trust' && fs.realpathSync(h.problem.folder) === fs.realpathSync(dataDir) && /needs your OK/.test(await pill()) && /let it use the folder/.test(banner) && /try again/.test(banner) && banner.includes(dataDir), 'the console does not say why and what to do');
        // the setup's Review step offers the same, and its button opens Claude Code in that folder in the console
        await js('closeChat()'); await js('openStudio()'); await wait(800);
        await js('(() => { studio.builder ??= newBuilder(); studio.builder.step = BUILD_STEPS.indexOf("review"); renderStudio(); })()'); await wait(300);
        const setup = await js("document.querySelector('#studio #coord-setup')?.innerText.replace(/\\s+/g, ' ') ?? document.querySelector('#coord-setup')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('t2 setup Review step:', setup.slice(0, 150), '| on the Review screen:', await js("/Review/.test(document.querySelector('.s-build h2')?.innerText ?? '')"));
        check(setup.includes(dataDir) && /has not been told you trust/.test(setup) && await js("/Review/.test(document.querySelector('.s-build h2')?.innerText ?? '')"), 'the setup step does not ask for the folder');
        // its button opens Test Lab's own question: the folder, what trusting means, Allow and Not now; no terminal
        await js("document.querySelector('#coord-setup [data-chat=allow-ask]').click()"); await wait(300);
        const dlg = await js("document.querySelector('#coord-dialog')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('t2b the question:', dlg.slice(0, 260));
        check(/Let the QA coordinator work in this folder\?/.test(dlg) && dlg.includes(dataDir) && /read and act on files/.test(dlg) && /for this folder only/.test(dlg) && /Allow/.test(dlg) && /Not now/.test(dlg), 'the question is not Test Lab\'s own dialog');
        check(!(await js('con.attached')), 'a terminal was shown');
        await js("document.querySelector('#coord-dialog [data-chat=not-now]').click()"); await wait(2500);
        const kept = await js("document.querySelector('#coord-ask')?.innerText ?? ''");
        log('t2c Not now → nothing answered, starts:', bgs().length, '| the ask stays:', /needs your OK/.test(kept), '| recorded:', JSON.stringify(JSON.parse(fs.readFileSync(path.join(data, 'coordinator-settings.json'), 'utf8')).trustNotNow ?? null).slice(0, 80));
        check(!(await js("!!document.querySelector('#coord-dialog')")) && /needs your OK/.test(kept) && bgs().length === 0 && !trusts(dataDir), 'Not now did more than wait');
        check(fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8') === cfgBefore, 'Claude Code\'s settings changed before Allow');
        await js("document.querySelector('#coord-ask [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()"); // Test Lab records the OK for that folder
        await until(() => bgs().length >= 1, 15000, 'a start after Allow');
        const decided = JSON.parse(fs.readFileSync(path.join(data, 'coordinator-settings.json'), 'utf8')).trustAllowed;
        const was = JSON.parse(cfgBefore); const now = JSON.parse(fs.readFileSync(process.env.TEST_LAB_CLAUDE_CONFIG, 'utf8'));
        const backups = fs.readdirSync(path.join(data, 'claude-config-backups'));
        log('t2d Allow → trusted:', trusts(dataDir), '| only that key:', JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [dataDir]: { hasTrustDialogAccepted: true } } }), '| backup:', backups.length, '| decision kept:', JSON.stringify(decided).slice(0, 140));
        check(trusts(dataDir) && JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [dataDir]: { hasTrustDialogAccepted: true } } }), 'more than that folder\'s trust changed');
        check(backups.length === 1 && fs.readFileSync(path.join(data, 'claude-config-backups', backups[0]), 'utf8') === cfgBefore, 'no backup of Claude Code\'s settings as they were');
        check(decided?.folder === dataDir && !Number.isNaN(Date.parse(decided.at)), 'the decision was not recorded');
        await until(async () => (await health()).problem?.kind === 'failed', 6000, 'the failure shown');
        const h2 = await health(); await js('(async () => { await refreshHealth(); renderChat(); })()');
        log('t3 allowed → terminal never shown:', !(await js('con.attached')), '| start tried at once:', bgs().length, '| it failed:', h2.label, '·', h2.problem.why.slice(0, 110));
        check(bgs().length === 1, `one answer started it ${bgs().length} times`);
        check(!(await js('con.attached')) && /too old for background sessions/.test(h2.problem.why) && /try again/.test(await js("document.querySelector('#chat .c-banner')?.innerText ?? ''")), 'the real reason is not shown with try again');
        fs.rmSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, 'fail-start'));
        const t0 = Date.now(); await js("document.querySelector('#chat [data-chat=retry]').click()");
        await until(async () => (await health()).status === 'ready', 8000, 'ready after try again');
        log('t4 try again → ready in', Date.now() - t0, 'ms | sessions:', jobs().length, '| no --add-dir:', !bgs().at(-1).argv.includes('--add-dir'));
        check(jobs().length === 1 && Date.now() - t0 < 8000, 'try again did not start it at once');
      } else if (which === 'refused') {
        // Claude Code's record says trusted, Claude Code refuses anyway: it decides. One attempt, then nothing until the
        // person presses try again; each press is exactly one attempt
        await until(() => bgs().length >= 1, 10000, 'the first start');
        await until(async () => (await health()).problem?.kind === 'trust', 6000, 'the refusal shown');
        await wait(3500); // five checks
        const h = await health(); log('r1 refused despite the record → attempts:', bgs().length, '|', h.label, '·', h.problem.why.slice(0, 90));
        check(bgs().length === 1, `a refused start is retried by itself: ${bgs().length} attempts`);
        await js('openChat()'); await wait(600); await js('(async () => { await refreshHealth(); renderChat(); })()');
        // Claude Code refused as not trusted: the same question, Allow, for the folder it named (no Terminal)
        const bannerR = await js("document.querySelector('#chat .c-banner')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('r2 refused → Allow offered:', await js("!!document.querySelector('#chat [data-chat=allow-ask]')"), '| Terminal suggested:', /Open Terminal/.test(bannerR));
        check(await js("!!document.querySelector('#chat [data-chat=allow-ask]')") && !/Open Terminal/.test(bannerR), 'a refusal sends the person to Terminal instead of asking');
        await js("document.querySelector('#chat [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()"); await wait(2500);
        log('r3 Allow (Claude Code still refuses) → attempts:', bgs().length);
        check(bgs().length === 2, `Allow is not exactly one attempt: ${bgs().length}`);
        await js("document.querySelector('#coord-dialog [data-chat=not-now]')?.click()");
        fs.rmSync(path.join(process.env.TEST_LAB_SESSIONS_HOME, 'refuse-trust'));
        await js('(async () => { await refreshHealth(); renderChat(); })()');
        await js("document.querySelector('#chat [data-chat=retry]').click()");
        await until(async () => (await health()).status === 'ready', 8000, 'ready after try again');
        log('r4 accepted → ready | attempts:', bgs().length, '| sessions:', jobs().length);
        check(bgs().length === 3 && jobs().length === 1, 'not one coordinator after try again');
      } else if (which === 'project') {
        // a project is configured and the coordinator cannot start yet: the ask is not hidden behind the project's own
        // status. It shows in the header line and on Projects without opening the console, and in the console banner
        const dataDir = fs.realpathSync(process.env.TEST_LAB_WORKSPACE);
        await wait(3500);
        const h = await health();
        const head = await js("document.querySelector('#coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('p1 project configured, workspace untrusted → status:', h.status, '| problem:', h.problem?.kind, '| console open:', await js('chat.open'), '| header:', head.slice(0, 120));
        check(bgs().length === 0, 'Test Lab tried a start Claude Code would refuse');
        check(h.product && h.problem?.kind === 'trust', "the project's status replaced the coordinator's problem");
        check(!(await js('chat.open')) && /needs your OK/.test(head) && /let it use the folder/.test(head), 'the header line does not ask');
        await js('openStudio()'); await wait(1200);
        const onProjects = await js("document.querySelector('#studio .coord-ask')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('p2 on Projects:', onProjects.slice(0, 160));
        check(/needs your OK/.test(onProjects) && onProjects.includes(dataDir), 'Projects does not ask');
        await shot('coord-project-ask');
        // the header with the ask, at the owner's width and a narrow one: shown once (no pill beside it), nothing drawn
        // over anything else
        await js('closeStudio()');
        for (const w of [1480, 1100]) {
          win.setSize(w, 900); await wait(500); await js('refreshHealth()'); await wait(300);
          const lay = JSON.parse(await js(`JSON.stringify((() => {
            const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
            const box = (e) => { const r = e.getBoundingClientRect(); return { n: e.id || e.className || e.tagName, l: r.left, r: r.right, t: r.top, b: r.bottom }; };
            const top = document.querySelector('#top'); const tr = top.getBoundingClientRect();
            const items = [...top.children].filter(vis).filter((e) => !e.classList.contains('grow'));
            // #loop clips what does not fit: its parts count as drawn, inside its own box
            const lr = document.querySelector('#loop').getBoundingClientRect();
            const clip = (b) => ({ ...b, l: Math.max(b.l, lr.left), r: Math.min(b.r, lr.right) });
            const parts = [...items.filter((e) => e.id !== 'coord-ask' && e.id !== 'loop').map(box), ...[...document.querySelectorAll('#coord-ask .coord-ask > *')].filter(vis).map(box), ...[...document.querySelectorAll('#loop > *')].filter(vis).map(box).map(clip).filter((b) => b.r - b.l > 1)];
            const hit = []; for (let i = 0; i < parts.length; i += 1) for (let j = i + 1; j < parts.length; j += 1) { const a = parts[i]; const b = parts[j]; if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) hit.push(a.n + ' × ' + b.n); }
            const out = parts.filter((p) => p.r > tr.right + 1 || p.b > tr.bottom + 1).map((p) => p.n);
            return { hit, out, pill: vis(document.querySelector('#health')), ask: document.querySelectorAll('#coord-ask .coord-ask').length + (document.querySelector('#health').hidden ? 0 : (document.querySelector('#health').innerText.match(/needs your OK/g) ?? []).length), allowShown: !!document.querySelector('#coord-ask [data-chat=allow-ask]') && vis(document.querySelector('#coord-ask [data-chat=allow-ask]')) };
          })())`));
          log(`p2b header at ${w}px: overlaps ${JSON.stringify(lay.hit)} | outside ${JSON.stringify(lay.out)} | pill shown ${lay.pill} | asks ${lay.ask} | allow ${lay.allowShown}`);
          await shot(`coord-header-${w}`);
          check(!lay.hit.length && !lay.out.length && !lay.pill && lay.ask === 1 && lay.allowShown, `the header at ${w}px draws things over each other or asks twice`);
        }
        await js('openChat()'); await wait(600);
        const banner = await js("document.querySelector('#chat .c-banner')?.innerText.replace(/\\s+/g, ' ') ?? ''");
        log('p3 the console banner:', banner.slice(0, 120));
        check(/needs your OK/.test(banner) && /let it use the folder/.test(banner), 'the console does not show the ask');
        await js('closeChat()'); await js('openStudio()'); await wait(600);
        await js("document.querySelector('#studio .coord-ask [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()");
        await until(async () => (await health()).status === 'ready' || bgs().length >= 1, 10000, 'a start after the answer');
        await until(() => js("!document.querySelector('#coord-ask')?.innerText"), 6000, 'the ask gone from the header');
        log('p4 answered → starts:', bgs().length, '| header ask gone');
        // the coordinator's ask notified once (over many checks), and clicking it opens the console
        const asked = (global.testLabNotifications ?? []).filter((n) => /QA coordinator needs your OK/.test(n.title));
        log('p5 notified "needs your OK":', asked.length, 'time(s)');
        check(asked.length === 1, `the coordinator's ask notified ${asked.length} times`);
        await js('closeChat()'); await js('openStudio()'); await wait(300); asked[0].emit('click');
        await until(() => js('chat.open && !studio.open'), 6000, 'the console opened from the notification');
        check(bgs().length === 1, `one answer started it ${bgs().length} times`);
      } else if (which === 'allow') {
        // plan B when Claude Code's settings cannot be read safely: nothing is written, the reason shows with try again;
        // once they are readable, Allow records the OK and the coordinator starts once
        const ws = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const cfg = process.env.TEST_LAB_CLAUDE_CONFIG;
        await until(async () => (await health()).problem?.kind === 'trust', 8000, 'the ask');
        fs.writeFileSync(cfg, '{ "projects": { broken');
        await until(() => js("refreshHealth().then(() => !!document.querySelector('#coord-ask [data-chat=allow-ask]'))"), 8000, 'the ask in the header');
        await js("document.querySelector('#coord-ask [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()");
        await until(() => js("/not valid JSON/.test(document.querySelector('#coord-dialog')?.innerText ?? '')"), 8000, 'the reason shown');
        const box = JSON.parse(await js("JSON.stringify((() => { const e = document.querySelector('#coord-dialog .cd-err'); const r = e.getBoundingClientRect(); return { text: e.innerText, w: r.width, lines: Math.round(r.height / parseFloat(getComputedStyle(e).lineHeight || '16')) }; })())"));
        log('a1 unreadable settings →', box.text.slice(0, 160), '| width', Math.round(box.w), 'px, lines', box.lines, '| untouched:', fs.readFileSync(cfg, 'utf8') === '{ "projects": { broken', '| starts:', bgs().length);
        check(fs.readFileSync(cfg, 'utf8') === '{ "projects": { broken' && bgs().length === 0 && /try again/i.test(box.text), 'unreadable settings were touched or the reason not shown');
        check(box.w > 300 && box.lines <= 4, `the error text wraps one word per line (${Math.round(box.w)}px)`);
        fs.writeFileSync(cfg, JSON.stringify({ projects: {} }));
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()");
        await until(async () => (await health()).status === 'ready', 15000, 'ready after Allow');
        log('a2 readable again → Allow → trusted:', trusts(ws), '| starts:', bgs().length, '| dialog closed:', !(await js("!!document.querySelector('#coord-dialog')")));
        check(trusts(ws) && bgs().length === 1 && !(await js("!!document.querySelector('#coord-dialog')")), 'not one start after Allow');
      } else if (which === 'git') {
        // a git checkout inside a trusted folder: Claude Code refuses it (its trust is kept at the checkout's root), so Test
        // Lab asks instead of trying; Allow records it at the checkout root; one start
        const ws = fs.realpathSync(process.env.TEST_LAB_WORKSPACE); const cfg = process.env.TEST_LAB_CLAUDE_CONFIG; const before = fs.readFileSync(cfg, 'utf8');
        await until(async () => (await health()).problem?.kind === 'trust', 8000, 'the ask');
        await until(() => js("refreshHealth().then(() => !!document.querySelector('#coord-ask [data-chat=allow-ask]'))"), 8000, 'the ask in the header');
        log('g1 checkout under a trusted folder → starts tried:', bgs().length, '| asks for:', (await health()).problem.folder);
        check(bgs().length === 0 && (await health()).problem.folder === ws, 'Test Lab took a parent\'s trust for the checkout');
        await js("document.querySelector('#coord-ask [data-chat=allow-ask]').click()"); await wait(300);
        await js("document.querySelector('#coord-dialog [data-chat=allow]').click()");
        await until(async () => (await health()).status === 'ready', 15000, 'ready after Allow');
        const was = JSON.parse(before); const now = JSON.parse(fs.readFileSync(cfg, 'utf8'));
        log('g2 Allow → recorded at the checkout root:', now.projects[ws]?.hasTrustDialogAccepted === true, '| starts:', bgs().length);
        check(JSON.stringify(now) === JSON.stringify({ ...was, projects: { ...was.projects, [ws]: { hasTrustDialogAccepted: true } } }) && bgs().length === 1, 'not recorded at the checkout root, or not one start');
      } else throw new Error(`unknown case ${which}`);
    } catch (err) { log('FAILED', err.message); }
    app.quit();
  });
};
