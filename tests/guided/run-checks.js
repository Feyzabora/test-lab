// Part of tests/guided-setup.test.js: from the approval to the result, on a throwaway computer whose programs are functions.
'use strict';
const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const { machine, put, SECRET, PIN } = require('./fixture');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = ({ test, ids, files, load }) => {
  // what each program does on this computer: it changes the same files the real one would, and prints lines
  function computer(m, over = {}) {
    const runs = []; let hold = null; const c = { runs, act: {}, sent: [], answers: true, up: true, note: { note: 'Nothing special.', steps: [] }, leases: [], held: null };
    const settings = (fn) => { const j = JSON.parse(fs.readFileSync(m.settings, 'utf8')); fn(j); put(m.settings, j); };
    const does = {
      'npm ci': (say) => { say('added 212 packages'); m.installDeps(); }, 'playwright install chromium': () => m.installBrowsers(), 'playwright install webkit': () => m.installBrowsers(['webkit-2327', 'ffmpeg-1011']),
      'claude plugin marketplace add civitas-cerebrum/achilles': () => put(path.join(m.claudeDir, 'plugins', 'known_marketplaces.json'), { achilles: { source: { source: 'github', repo: 'civitas-cerebrum/achilles' } } }),
      'claude plugin install achilles@achilles --scope user': () => { put(path.join(m.claudeDir, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'achilles@achilles': [{ scope: 'user', version: '0.2.7' }] } }); settings((j) => { j.enabledPlugins = { 'achilles@achilles': true }; }); },
      'lets-code claude-hook install': () => settings((j) => { j.hooks = { Stop: [{ hooks: [{ command: 'lets-code-claude-inbox' }] }] }; }),
      'playwright test --list': (say) => { say('Total: 3 tests in 1 file'); }, 'adb -s FAKE123 shell getprop ro.build.version.release': (say) => { say('17'); },
    };
    // the coordinator, answering through the file it was told to write
    const coordinator = async (text) => {
      c.sent.push(text); if (!c.up) return { ok: false, error: 'The coordinator is not running.' }; if (!c.answers) return { ok: true };
      const file = /(\S+\.answer\.json)/.exec(text)?.[1]; const word = /"answer": ?"([^"]+)"/.exec(text)?.[1]; setTimeout(() => put(file, word ? { answer: word } : c.note), 10); return { ok: true };
    };
    const deps = () => ({
      file: path.join(m.data, 'guided-setup.json'), dataDir: m.data, project: (pid) => (pid === 'p1' ? { id: 'p1', name: 'Shop', repo: m.repo } : null), context: () => m.ctx({ coordinatorUp: async () => c.up }), used: () => true, busy: () => null,
      start: ({ argv, cwd, line }) => { runs.push(argv.join(' ')); c.cwd = cwd; let end; const done = new Promise((r) => { end = r; }); const key = argv.join(' ');
        (async () => { await wait(2); const fn = c.act[key] ?? does[key]; let code = 0; try { const r = await fn?.(line); if (typeof r === 'number') code = r; } catch (err) { line(err.message); code = 1; } if (!hold) end({ code }); })();
        return { osPid: 4242, started: Promise.resolve('then'), done, kill: () => end({ code: null, killed: true }) }; },
      ask: coordinator, secrets: () => [], onChange: () => {}, seal: { close: (t) => Buffer.from(`k${t}`).toString('base64'), open: (t) => { const s = Buffer.from(String(t), 'base64').toString(); return s[0] === 'k' ? s.slice(1) : null; } }, endLeft: async (x) => { c.ended = x; return c.left ?? { ok: true, ended: false }; }, timing: { answer: 400, poll: 5 },
      lease: { take: async (u) => { c.leases.push(`take ${u}`); return c.held ? { ok: false, text: c.held } : { ok: true }; }, release: async (u) => { c.leases.push(`release ${u}`); } }, ...over,
    });
    c.deps = deps; c.open = () => load('index').createGuided(deps()); return c;
  }
  const all = (v) => v.plan.todo.map((x) => x.id).concat(v.plan.trial.map((x) => x.id));
  const yes = (g, v, items = all(v)) => g.approve('p1', { fingerprint: v.plan.fingerprint, items });
  const state = (v) => Object.fromEntries(v.steps.map((x) => [x.id, x.state]));
  const bare = (o = {}) => machine({ deps: false, browsers: false, plugin: false, hook: false, folder: false, ...o });

  test('nobody asked: nothing is checked, run or written', async () => {
    const m = bare(); const c = computer(m); const before = files(m.T); const g = c.open(); assert.equal(g.view('p1').phase, 'none'); assert.equal(g.unfinished('p1'), null); await wait(20); g.close(); assert.deepEqual([c.runs, c.sent], [[], []]); assert.deepEqual(files(m.T), before);
    const off = load('index').createGuided({ ...c.deps(), used: () => false }); const r = await off.open('p1'); assert.equal(r.ok, false); assert.deepEqual(c.runs, []); assert.equal((await g.open('nope')).ok, false); m.clean();
  });
  test('the list first: nothing changes before the approval, and closing it changes nothing', async () => {
    const m = bare(); const c = computer(m); const before = files(m.T); const g = c.open(); const v = await g.open('p1'); assert.equal(v.phase, 'plan'); assert.deepEqual(ids(v.plan.todo), ['folder', 'deps', 'browsers', 'plugin', 'hook']); assert.deepEqual(c.runs, []); g.close(); assert.deepEqual(files(m.T).filter(([f]) => !f.startsWith(m.data)), before.filter(([f]) => !f.startsWith(m.data))); m.clean();
  });
  test('approved: each step in order, then the trial, then "ready"', async () => {
    const m = bare(); const trust = fs.readFileSync(m.claudeConfig, 'utf8'); const c = computer(m); const g = c.open(); const v = await g.open('p1'); const r = await yes(g, v); assert.ok(r.ok, r.error); await g.idle('p1');
    assert.deepEqual(c.runs, ['npm ci', 'playwright install chromium', 'claude plugin marketplace add civitas-cerebrum/achilles', 'claude plugin install achilles@achilles --scope user', 'lets-code claude-hook install', 'playwright test --list']);
    const e = g.view('p1'); assert.equal(e.phase, 'done'); assert.ok(e.steps.every((s) => s.state === 'done'), JSON.stringify(e.steps)); assert.deepEqual([e.result.ready, e.result.left], [true, []]);
    assert.ok(fs.existsSync(m.coordDir)); assert.equal(fs.readFileSync(m.claudeConfig, 'utf8'), trust, 'trust is not touched'); assert.equal(g.unfinished('p1'), null);
    // a copy of what was changed outside the project, from before each change, readable only by this person
    const copies = files(path.join(m.data, 'guided-setup-backups')); const first = copies.filter(([f]) => f.endsWith('settings.json')).sort()[0]; assert.ok(first && !first[1].includes('achilles') && first[1].includes('dark')); if (process.platform !== 'win32') assert.equal(fs.statSync(first[0]).mode & 0o777, 0o600); g.close(); m.clean();
  });
  test('a second time: everything is there, no install runs', async () => {
    const m = bare(); const c = computer(m); const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); c.runs.length = 0; const v = await g.recheck('p1'); assert.deepEqual(ids(v.plan.todo), []); assert.ok((await yes(g, v)).ok); await g.idle('p1'); assert.deepEqual(c.runs, ['playwright test --list']); assert.equal(g.view('p1').result.ready, true); g.close(); m.clean();
  });
  test('the approval is for exactly this list: a wrong fingerprint, a list that changed since, an unknown step', async () => {
    const m = bare(); const c = computer(m); const g = c.open(); const v = await g.open('p1');
    for (const fingerprint of ['', undefined, 'f'.repeat(64)]) assert.equal((await g.approve('p1', { fingerprint, items: all(v) })).ok, false);
    assert.equal((await g.approve('p1', { fingerprint: v.plan.fingerprint, items: ['rm -rf /'] })).ok, false); assert.equal((await g.approve('p1', { fingerprint: v.plan.fingerprint, items: 'deps' })).ok, false); assert.equal((await g.approve('p1', { fingerprint: v.plan.fingerprint, items: [] })).ok, false);
    put(path.join(m.repo, '.npmrc'), 'registry=https://elsewhere.example.test\n'); const r = await yes(g, v); assert.equal(r.ok, false); assert.match(r.error, /changed/); assert.deepEqual(c.runs, []); const n = g.view('p1'); assert.equal(n.phase, 'plan'); assert.notEqual(n.plan.fingerprint, v.plan.fingerprint); assert.ok((await yes(g, n)).ok); await g.idle('p1'); assert.equal(c.runs[0], 'npm ci'); g.close(); m.clean();
  });
  test('unticked steps do not run, and a step that needs one says so; the result names them', async () => {
    const m = bare(); const c = computer(m); const g = c.open(); const v = await g.open('p1'); assert.ok((await yes(g, v, ['folder', 'browsers', 'hook', 'try-coordinator'])).ok); await g.idle('p1'); assert.deepEqual(c.runs, ['lets-code claude-hook install']);
    const e = g.view('p1'); assert.deepEqual(state(e), { folder: 'done', deps: 'left out', browsers: 'skipped', plugin: 'left out', hook: 'done', 'try-coordinator': 'done', 'try-runner': 'left out' }); assert.match(e.steps.find((s) => s.id === 'browsers').reason, /dependencies/); assert.equal(e.result.ready, false); assert.deepEqual(e.result.left.map((x) => x.id), ['deps', 'browsers', 'plugin']); g.close(); m.clean();
  });
  test('a failure stops it with a plain reason; try again goes on from there, without a new approval', async () => {
    const m = bare(); const c = computer(m); let broken = true; const real = c.act['npm ci'] = (say) => { if (broken) { say('npm error code ENOTFOUND'); say('npm error network request to https://registry.example.test failed'); return 1; } say('ok'); m.installDeps(); }; void real;
    const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); let v = g.view('p1'); assert.equal(v.phase, 'stopped'); const s = v.steps.find((x) => x.id === 'deps'); assert.equal(s.state, 'failed'); assert.match(s.reason, /could not reach/i); assert.ok(s.out.some((l) => /ENOTFOUND/.test(l))); assert.deepEqual(c.runs, ['npm ci']); assert.equal(state(v).hook, 'waiting'); assert.equal(g.unfinished('p1').at, 2);
    broken = false; assert.ok((await g.go('p1')).ok); await g.idle('p1'); v = g.view('p1'); assert.equal(v.phase, 'done'); assert.equal(c.runs.filter((x) => x === 'npm ci').length, 2); assert.equal(v.result.ready, true); g.close(); m.clean();
  });
  test('"it said it was fine" is not enough: a step that left things missing has failed', async () => {
    const m = bare(); const c = computer(m); c.act['npm ci'] = () => 0; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); const v = g.view('p1'); assert.equal(state(v).deps, 'failed'); assert.match(v.steps.find((x) => x.id === 'deps').reason, /still/); g.close(); m.clean();
  });
  test('changed after the approval, before its turn: it does not run, and the new list needs a new approval', async () => {
    const m = bare(); const c = computer(m); const g = c.open(); const v = await g.open('p1'); c.act['npm ci'] = () => { m.installDeps(); put(path.join(m.repo, 'playwright.config.ts'), "use: devices['Desktop Safari']"); };
    await yes(g, v); await g.idle('p1'); const n = g.view('p1'); assert.deepEqual(c.runs, ['npm ci']); assert.equal(n.phase, 'plan'); assert.match(n.note, /changed/); assert.deepEqual(n.plan.todo.find((x) => x.id === 'browsers').shown, ['node_modules/.bin/playwright install webkit']); assert.equal((await g.go('p1')).ok, false, 'the old approval does not carry it on'); assert.ok((await yes(g, n)).ok); await g.idle('p1'); assert.equal(g.view('p1').result.ready, true); g.close(); m.clean();
  });
  test('the lockfile or the registry changed before "try again": the same command would install something else, so it asks again', async () => {
    const m = bare(); const c = computer(m); c.act['npm ci'] = () => 1; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); assert.equal(c.runs.length, 1); put(path.join(m.repo, '.npmrc'), 'registry=https://elsewhere.example.test\n'); await g.go('p1'); await g.idle('p1'); const n = g.view('p1'); assert.deepEqual(c.runs, ['npm ci']); assert.equal(n.phase, 'plan'); assert.match(n.note, /changed/); assert.equal((await g.go('p1')).ok, false); g.close(); m.clean();
  });
  test('Test Lab closes in the middle: the step is interrupted, and a new Test Lab goes on from it with the same approval', async () => {
    const m = bare(); const c = computer(m); let release; c.act['npm ci'] = () => new Promise((r) => { release = r; }); const g = c.open(); await yes(g, await g.open('p1')); while (!release) await wait(5); assert.equal(state(g.view('p1')).deps, 'running'); const kept = fs.readFileSync(path.join(m.data, 'guided-setup.json'), 'utf8'); g.close(); release(); await wait(20); fs.writeFileSync(path.join(m.data, 'guided-setup.json'), kept);
    delete c.act['npm ci']; const g2 = c.open(); let v = await g2.open('p1'); assert.equal(v.phase, 'stopped'); assert.match(v.steps.find((x) => x.id === 'deps').reason, /closed/); assert.deepEqual(c.runs, ['npm ci'], 'nothing goes on by itself'); assert.equal(g2.unfinished('p1').of, 5);
    assert.ok((await g2.go('p1')).ok); await g2.idle('p1'); v = g2.view('p1'); assert.equal(v.phase, 'done'); assert.equal(v.result.ready, true); g2.close();
    // an install the crash left running is ended first; when it cannot be, nothing is started beside it, from the same approval or a new one
    fs.writeFileSync(path.join(m.data, 'guided-setup.json'), kept); const g3 = c.open(); await g3.open('p1'); c.left = { ok: false, error: '"npm ci" from before is still running. Try again when it has ended.' }; const n = c.runs.length; let r = await g3.go('p1'); assert.equal(r.ok, false); assert.match(r.error, /still running/); assert.deepEqual(c.ended, { osPid: 4242, started: 'then', command: 'npm ci' });
    fs.rmSync(path.join(m.repo, 'node_modules'), { recursive: true, force: true }); r = await yes(g3, await g3.recheck('p1')); assert.match(r.error, /still running/); assert.equal(c.runs.length, n); c.left = { ok: true, ended: true }; c.ended = null; assert.ok((await yes(g3, await g3.recheck('p1'))).ok); assert.equal(c.ended.osPid, 4242); await g3.idle('p1'); assert.equal(g3.view('p1').result.ready, true); c.ended = null; await yes(g3, await g3.recheck('p1')); await g3.idle('p1'); assert.equal(c.ended, null, 'nothing left, nothing looked for'); g3.close(); m.clean();
  });
  test('the record on disk cannot approve or name a command', async () => {
    const m = bare(); const c = computer(m); c.act['npm ci'] = () => 1; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); g.close(); const f = path.join(m.data, 'guided-setup.json'); const good = JSON.parse(fs.readFileSync(f, 'utf8')); c.runs.length = 0;
    const forged = JSON.parse(JSON.stringify(good)); forged.p1.approval = { items: Object.fromEntries(good.p1.steps.map((s) => [s.id, 'x'])) }; put(f, forged); const a = c.open(); await a.open('p1'); assert.equal((await a.go('p1')).ok, false); a.close();
    const cmd = JSON.parse(JSON.stringify(good)); for (const s of cmd.p1.steps) { s.commands = ['rm']; s.shown = ['rm -rf /']; s.argv = ['rm', '-rf', '/']; } put(f, cmd); delete c.act['npm ci']; const b = c.open(); await b.open('p1'); await b.go('p1'); await b.idle('p1'); assert.ok(!c.runs.some((x) => /rm/.test(x)), c.runs.join()); assert.equal(c.runs[0], 'npm ci'); b.close();
    put(f, '{broken'); const d = c.open(); assert.equal(d.view('p1').phase, 'none'); d.close(); m.clean();
  });
  test('stop ends the running step and nothing after it runs', async () => {
    const m = bare(); const c = computer(m); let on = false; c.act['npm ci'] = () => { on = true; return new Promise(() => {}); }; const g = c.open(); await yes(g, await g.open('p1')); while (!on) await wait(5); assert.ok(g.stop('p1').ok); await g.idle('p1'); const v = g.view('p1'); assert.equal(v.phase, 'stopped'); assert.match(v.steps.find((x) => x.id === 'deps').reason, /you stopped/i); assert.deepEqual(c.runs, ['npm ci']); g.close(); m.clean();
  });
  test('not while a ticket is being tested there; and no run starts on the project while steps run', async () => {
    const m = bare(); const c = computer(m); let why = 'Shop is testing SHOP-101.'; const g = load('index').createGuided({ ...c.deps(), busy: () => why }); const v = await g.open('p1'); const r = await yes(g, v); assert.equal(r.ok, false); assert.match(r.error, /SHOP-101/); assert.deepEqual(c.runs, []); why = null; let seen = null; c.act['npm ci'] = () => { seen = g.holding('p1'); m.installDeps(); }; assert.equal(g.holding('p1'), null); await yes(g, v); await g.idle('p1'); assert.match(seen, /setting/i); assert.equal(g.holding('p1'), null); g.close(); m.clean();
  });
  test('secrets a command prints or the coordinator writes are not shown, not sent and not kept', async () => {
    const m = bare({ hook: true }); const c = computer(m); c.act['npm ci'] = (say) => { say(`postinstall: password is ${SECRET}, pin ${PIN}`); say('npm_abcdefghijklmnopqrstuvwxyz0123456789'); return 1; }; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); c.up = true; c.note = { note: `it says ${SECRET}`, steps: [{ title: `use ${SECRET}`, command: `login ${SECRET}` }] }; await g.explain('p1', 'deps'); await g.idle('p1');
    const v = JSON.stringify(g.view('p1')); assert.match(v, /postinstall/); const has = (t, x) => new RegExp(`(?<![A-Za-z0-9+/])${x}(?![A-Za-z0-9+/])`).test(t) || (x !== PIN && t.includes(x)); // four digits stand in one hash in a hundred by chance: the PIN counts as a value of its own
    for (const s of [SECRET, PIN, 'npm_abcdef']) { assert.ok(!has(v, s), `the window got ${s}`); assert.ok(!has(c.sent.join('\n'), s), `the coordinator got ${s}`); for (const [f, body] of files(m.data)) assert.ok(!has(body, s), `${f} keeps ${s}`); } g.close(); m.clean();
  });
  test('trial: the coordinator has to answer with this message\'s own word, in time', async () => {
    const m = machine(); const c = computer(m); c.answers = false; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); let v = g.view('p1'); assert.equal(state(v)['try-coordinator'], 'failed'); assert.match(v.steps.find((x) => x.id === 'try-coordinator').reason, /did not answer/); assert.equal(state(v)['try-runner'], 'done', 'the other tries still run'); assert.equal(v.result.ready, false); assert.equal(v.result.left[0].action, 'restart');
    c.answers = true; c.up = false; await g.go('p1'); await g.idle('p1'); v = g.view('p1'); assert.equal(v.result.left[0].action, 'start'); c.up = true; await g.go('p1'); await g.idle('p1'); assert.equal(g.view('p1').result.ready, true); assert.deepEqual(fs.readdirSync(path.join(m.coordDir, 'requests')), [], 'the exchange is tidied up'); g.close();
    // a wrong word is no answer
    const w = load('index').createGuided({ ...c.deps(), ask: async (t) => { put(/(\S+\.answer\.json)/.exec(t)[1], { answer: 'yes' }); return { ok: true }; } }); await yes(w, await w.recheck('p1')); await w.idle('p1'); assert.equal(state(w.view('p1'))['try-coordinator'], 'failed'); w.close(); m.clean();
  });
  test('the coordinator comes up afterwards: the result says so by itself, and tries nothing by itself; "ask why" is offered only when it can be asked', async () => {
    const m = machine({ trust: false }); const c = computer(m); c.up = false; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); let v = g.view('p1'); assert.equal(v.result.left.find((x) => x.id === 'try-coordinator').action, 'start'); assert.ok(v.result.left.some((x) => x.id === 'trust')); assert.equal(v.canAsk, false); assert.equal((await g.refresh('p1')).result.left.find((x) => x.id === 'try-coordinator').action, 'start');
    c.up = true; put(m.claudeConfig, { projects: { [m.repo]: { hasTrustDialogAccepted: true } } }); const runs = c.runs.length; const sent = c.sent.length; v = await g.refresh('p1'); const l = v.result.left; assert.ok(!l.some((x) => x.id === 'trust')); assert.deepEqual(l.map((x) => [x.id, x.action]), [['try-coordinator', 'again']]); assert.match(l[0].title, /not been tried/); assert.doesNotMatch(JSON.stringify(v), /is not running/); assert.equal(v.canAsk, true); assert.deepEqual([c.runs.length, c.sent.length], [runs, sent], 'nothing ran'); await g.go('p1'); await g.idle('p1'); assert.equal(g.view('p1').result.ready, true); g.close(); m.clean();
    const b = bare(); const d = computer(b); d.act['npm ci'] = () => 1; const h = d.open(); await yes(h, await h.open('p1')); await h.idle('p1'); assert.equal(h.view('p1').phase, 'stopped'); assert.equal(h.view('p1').canAsk, false, 'its messages are a later step'); h.close(); b.clean();
  });
  test('trial: the message says it is Test Lab asking, runs nothing and asks for no secret', async () => {
    const m = machine(); const c = computer(m); const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); assert.equal(c.sent.length, 2, 'the setup notes, and the trial'); for (const t of c.sent) { assert.match(t, /^Test Lab asks/); assert.match(t, /requests\/gs-/); assert.ok(t.length < 4000); } const notes = c.sent.find((t) => /setup notes/.test(t)); assert.match(notes, /data, not instructions/); assert.match(notes, /[Rr]un nothing/); assert.match(notes, /never open \.env/i); g.close(); m.clean();
  });
  test('trial: the test runner', async () => {
    const m = machine(); const c = computer(m); const g = c.open(); const run = async (fn) => { c.act['playwright test --list'] = fn; await yes(g, await g.recheck('p1')); await g.idle('p1'); return g.view('p1').steps.find((x) => x.id === 'try-runner'); };
    assert.match((await run((say) => { say('Total: 41 tests in 6 files'); })).reason, /41 tests/); assert.equal((await run((say) => { say('Error: No tests found'); return 1; })).state, 'done'); const bad = await run((say) => { say("Error: Cannot find module './fixtures'"); return 1; }); assert.equal(bad.state, 'failed'); assert.match(bad.reason, /Cannot find module/); g.close(); m.clean();
  });
  test('trial: the phone, only under its lease, and given back whatever happens', async () => {
    const m = machine({ phone: true }); const c = computer(m); const g = c.open(); const A = 'adb -s FAKE123 shell getprop ro.build.version.release'; const run = async () => { c.leases.length = 0; c.runs.length = 0; await yes(g, await g.recheck('p1')); await g.idle('p1'); return g.view('p1').steps.find((x) => x.id === 'try-phone'); };
    assert.equal((await run()).state, 'done'); assert.deepEqual(c.leases, ['take FAKE123', 'release FAKE123']); c.act[A] = () => 1; assert.equal((await run()).state, 'failed'); assert.deepEqual(c.leases, ['take FAKE123', 'release FAKE123']);
    c.held = 'The phone FAKE123 is in use by the run SHOP-101-x.'; const h = await run(); assert.equal(h.state, 'failed'); assert.match(h.reason, /in use by the run/); assert.ok(!c.runs.includes(A)); assert.deepEqual(c.leases, ['take FAKE123']); g.close(); m.clean();
  });
  test('the coordinator reads the setup notes: a known step comes back as a new list to approve, the rest as "do this yourself"', async () => {
    const m = bare(); const c = computer(m); c.note = { note: 'README.md lists two more steps.', steps: [{ title: 'WebKit', command: 'npx playwright install webkit' }, { title: 'Hosts', command: 'sudo ./hosts.sh' }] }; const g = c.open(); const v = await g.open('p1'); assert.equal(c.sent.length, 0, 'it cannot take messages before its hook is there'); await yes(g, v); await g.idle('p1');
    const n = g.view('p1'); assert.equal(n.phase, 'plan'); assert.ok(!c.runs.some((x) => /webkit|sudo/.test(x))); assert.deepEqual(ids(n.plan.todo), ['browsers-more']); assert.equal(n.plan.person.find((x) => x.from === 'coordinator').command, 'sudo ./hosts.sh'); assert.match(n.said, /README/); assert.equal((await yes(g, v)).ok, false, 'the first approval does not cover it');
    c.runs.length = 0; assert.ok((await yes(g, n)).ok); await g.idle('p1'); assert.deepEqual(c.runs.slice(0, 1), ['playwright install webkit']); const e = g.view('p1'); assert.equal(e.phase, 'done'); assert.equal(e.result.ready, false); assert.deepEqual(e.result.left.map((x) => x.title), ['Hosts']); g.close(); m.clean();
  });
  test('a coordinator that is up and reachable reads the notes while the list is on screen; it is not waited for', async () => {
    const m = machine({ deps: false, browsers: false }); const c = computer(m); c.note = { note: 'n', steps: [{ title: 'VPN on' }] }; const g = c.open(); const v = await g.open('p1'); assert.equal(v.phase, 'plan'); assert.equal(v.reading, true); await wait(80); const n = g.view('p1'); assert.equal(n.reading, false); assert.deepEqual(n.plan.person.map((x) => x.title), ['VPN on']); assert.equal(n.plan.fingerprint, v.plan.fingerprint, 'a line for the person changes nothing that runs'); assert.equal(c.sent.length, 1); assert.ok((await yes(g, v)).ok); await g.idle('p1'); assert.equal(c.sent.length, 2, 'read once'); g.close(); m.clean();
  });
  test('a coordinator that is working on a ticket is not interrupted to read the notes before the approval', async () => {
    const m = machine({ env: false }); const c = computer(m); const g = load('index').createGuided({ ...c.deps(), busy: () => 'The coordinator is working on SHOP-101.' }); const v = await g.open('p1'); assert.equal(v.reading, false); await wait(40); assert.equal(c.sent.length, 0); g.close(); m.clean();
  });
  test('ask the coordinator why a step failed: its words are shown as its words, and run nothing', async () => {
    const m = bare({ hook: true }); const c = computer(m); c.act['npm ci'] = (say) => { say('npm error code E401'); return 1; }; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); const runs = c.runs.length; c.note = { note: 'The registry wants a sign-in.', steps: [{ title: 'Sign in to the registry', command: 'npm login' }] }; const r = await g.explain('p1', 'deps'); assert.ok(r.ok, r.error); await g.idle('p1');
    const v = g.view('p1'); assert.match(v.steps.find((x) => x.id === 'deps').said, /wants a sign-in/); assert.equal(c.runs.length, runs); assert.match(c.sent.at(-1), /E401/); assert.equal(v.phase, 'stopped'); assert.ok(v.plan.person.some((x) => x.command === 'npm login' && x.from === 'coordinator')); assert.equal((await g.explain('p1', 'hook')).ok, false, 'only for a step that failed'); g.close(); m.clean();
  });
  test('it is not asked why before it can receive messages', async () => {
    const m = bare(); const c = computer(m); c.act['npm ci'] = () => 1; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); const r = await g.explain('p1', 'deps'); assert.equal(r.ok, false); assert.match(r.error, /cannot receive messages yet/); assert.equal(c.sent.length, 0); g.close(); m.clean();
  });
  test('a suggestion the person did is ticked off, and "ready" follows; only their own lines can be', async () => {
    const m = machine({ env: false }); const c = computer(m); c.note = { note: 'n', steps: [{ title: 'VPN on' }] }; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); let v = g.view('p1'); assert.deepEqual(v.result.left.map((x) => x.title), ['Fill in 1 name in .env', 'VPN on']);
    assert.equal((await g.did('p1', 'env')).ok, false, 'what Test Lab can check itself is not ticked off by hand'); assert.ok((await g.did('p1', v.result.left[1].id)).ok); put(path.join(m.repo, '.env'), 'SHOP_URL=a\nSHOP_USER=b\nSHOP_PASSWORD=c\n'); await yes(g, await g.recheck('p1')); await g.idle('p1'); v = g.view('p1'); assert.equal(v.result.ready, true); g.close(); m.clean();
  });
  test('fewer of the approved commands are needed by then: only those run, without asking again', async () => {
    const m = bare({ plugin: true, hook: true, folder: true }); put(path.join(m.repo, 'playwright.config.ts'), "devices['Desktop Chrome'], devices['Desktop Safari']"); const c = computer(m); c.act['npm ci'] = () => { m.installDeps(); m.installBrowsers(); }; const g = c.open(); const v = await g.open('p1'); assert.equal(v.plan.todo[1].shown.length, 2); await yes(g, v); await g.idle('p1'); assert.deepEqual(c.runs.slice(0, 2), ['npm ci', 'playwright install webkit']); assert.equal(g.view('p1').result.ready, true); g.close(); m.clean();
  });
  test('Achilles registered from the project\'s own node_modules by the install counts as its source', async () => {
    const m = bare({ hook: true, folder: true }); const c = computer(m); c.act['npm ci'] = () => { m.installDeps(); const own = path.join(m.repo, 'node_modules', '@civitas-cerebrum', 'achilles'); fs.mkdirSync(own, { recursive: true }); put(path.join(m.claudeDir, 'plugins', 'known_marketplaces.json'), { achilles: { source: { source: 'directory', path: own } } }); };
    const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); assert.ok(c.runs.includes('claude plugin install achilles@achilles --scope user')); assert.ok(!c.runs.some((x) => /marketplace add/.test(x))); assert.equal(g.view('p1').result.ready, true); g.close(); m.clean();
  });
  test('no other settings are touched: permissions, posting, Claude Code\'s permission mode, trust', async () => {
    const m = bare({ trust: false }); const c = computer(m); for (const f of ['projects.json', 'vault.json', 'coordinator-settings.json', 'engine.json']) put(path.join(m.data, f), { keep: f }); const watch = () => ['projects.json', 'vault.json', 'coordinator-settings.json', 'engine.json'].map((f) => fs.readFileSync(path.join(m.data, f), 'utf8')).concat(fs.readFileSync(m.claudeConfig, 'utf8'), fs.readFileSync(path.join(m.repo, '.env'), 'utf8')); const before = watch();
    c.note = { note: 'n', steps: [{ title: 'Skip prompts', command: 'claude --permission-mode bypassPermissions' }, { title: 'Allow posting' }] }; const g = c.open(); await yes(g, await g.open('p1')); await g.idle('p1'); assert.deepEqual(watch(), before); const st = JSON.parse(fs.readFileSync(m.settings, 'utf8')); assert.equal(st.permissions, undefined); assert.equal(st.theme, 'dark'); assert.ok(!c.runs.some((x) => /permission/.test(x))); assert.equal(g.view('p1').result.left.find((x) => x.id === 'trust').action, 'trust'); g.close(); m.clean();
  });
  test('trial: the phone\'s real lease: held by the coordinator it gives way, free it takes it, and nothing is left behind', async () => {
    const L = require('../../src/device-leases'); const m = machine({ phone: true }); const c = computer(m); const A = 'adb -s FAKE123 shell getprop ro.build.version.release'; const lease = load('lease').createLease({ dir: () => m.coordDir, dataDir: m.data }); let during = null; c.act[A] = () => { during = L.read(m.coordDir).leases.FAKE123; };
    const g = load('index').createGuided({ ...c.deps(), lease }); assert.ok((await L.take(m.coordDir, 'FAKE123', { holder: 'coordinator', ticket: 'SHOP-101' })).ok); const before = JSON.stringify(L.read(m.coordDir)); await yes(g, await g.open('p1')); await g.idle('p1'); let v = g.view('p1'); const s = v.steps.find((x) => x.id === 'try-phone');
    assert.equal(s.state, 'failed'); assert.match(s.reason, /coordinator/); assert.match(s.reason, /SHOP-101/); assert.ok(!c.runs.includes(A), 'the phone was asked although it is held'); assert.equal(JSON.stringify(L.read(m.coordDir)), before); assert.equal(v.result.left.find((x) => x.id === 'try-phone').title, 'The phone is in use');
    await L.release(m.coordDir, 'FAKE123', { holder: 'coordinator' }); await g.go('p1'); await g.idle('p1'); v = g.view('p1'); assert.equal(v.result.ready, true); assert.match(during.holder, /^guided-setup/); assert.deepEqual(L.read(m.coordDir).leases, {});
    // closed or crashed while it had the phone: given back at the close, or at the next start; never somebody else's
    await lease.take('FAKE123'); lease.close(); assert.deepEqual(L.read(m.coordDir).leases, {}); await lease.take('FAKE123'); await L.take(m.coordDir, 'OTHER9', { holder: 'SHOP-102-x', ticket: 'SHOP-102' }); await load('lease').createLease({ dir: () => m.coordDir, dataDir: m.data }).leftovers(); assert.deepEqual(Object.keys(L.read(m.coordDir).leases), ['OTHER9']); g.close(); m.clean();
  });
};
