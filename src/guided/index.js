// The guided setup ("let the coordinator set this up"): check, one list, one approval, the steps one by one, a small
// trial, the result. Test Lab runs the steps itself, from its fixed list of commands; the coordinator only reads the
// setup notes and explains, and what it suggests is one more line on the list.
// deps: file, dataDir            where the record and the copies of changed settings are kept
//       project(pid), context(project)  the project, and what checks.js needs to read its computer
//       used(), busy(pid)        whether the coordinator is used; why not now, or null
//       start({ argv, repo, cwd, line })  → { osPid, started, done → { code, killed, timedOut, missing }, kill() }  (exec.js)
//       ask(text)                hands the coordinator a message → { ok, error }
//       seal { close(text), open(text) }  the approval is sealed on disk, so no other program can write one
//       lease { take(udid), release(udid) } or null; secrets(pid); endLeft({ osPid, started, command }) → { ok, ended } or { ok: false, error }; onChange(pid); timing
'use strict';
const fs = require('node:fs'); const path = require('node:path');
const { readFacts } = require('./checks'); const { buildPlan } = require('./plan'); const { argvOf, shownOf } = require('./commands'); const { createScrub, deep } = require('./scrub'); const { reasonOf } = require('./reasons'); const talk = require('./talk'); const { prepareCoordDir } = require('../coordinator');
const OUT = 200; const KEPT = 40; const SETTLED = ['done', 'left out']; const DAY = 24 * 3600e3;

function createGuided(deps) {
  const T = { answer: 180e3, notes: deps.timing?.answer ?? 300e3, poll: 500, install: 20 * 60e3, trial: 180e3, phone: 30e3, ...(deps.timing ?? {}) };
  const live = new Map(); // pid → { rec, plan, scrub, reading, work, child, stop }
  let closed = false; const quiet = Symbol('closed');
  const load = () => { try { const j = JSON.parse(fs.readFileSync(deps.file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
  const blank = () => ({ phase: 'none', steps: [], approval: null, note: null, said: null, suggested: [], did: [], readAt: null, result: null, current: null });
  const list = (v) => (Array.isArray(v) ? v : []);
  function slot(pid) {
    if (live.has(pid)) return live.get(pid);
    const had = load()[pid]; const rec = { ...blank(), ...(had && typeof had === 'object' ? had : {}) }; for (const k of ['steps', 'suggested', 'did']) rec[k] = list(rec[k]).filter((x) => x);
    // closed (or crashed) in the middle: the step did not finish
    if (rec.phase === 'running') { rec.phase = 'stopped'; for (const s of rec.steps) if (s.state === 'running') Object.assign(s, { state: 'failed', reason: 'Test Lab was closed while this ran.' }); }
    const s = { rec, plan: null, reading: null, work: null, child: null, stop: false, scrub: null }; live.set(pid, s); return s;
  }
  const scrubOf = (s, project) => (s.scrub ??= createScrub({ repo: project.repo, secrets: () => deps.secrets(project.id) }));
  function save(pid) {
    if (closed) return; const { rec } = live.get(pid); const body = { ...rec, steps: rec.steps.map((x) => ({ ...x, out: list(x.out).slice(-KEPT) })) };
    try { fs.mkdirSync(path.dirname(deps.file), { recursive: true }); const tmp = `${deps.file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ ...load(), [pid]: body }, null, 1), { mode: 0o600 }); fs.renameSync(tmp, deps.file); } catch { /* it goes on; only the restart would not find it */ }
    deps.onChange(pid);
  }
  const running = () => [...live].find(([, s]) => s.rec.phase === 'running')?.[0] ?? null;
  const open_ = (sealed, pid) => { try { const a = JSON.parse(deps.seal.open(sealed)); return a?.pid === pid && a.items && typeof a.items === 'object' ? a : null; } catch { return null; } };

  async function look(pid) { // the facts and the list, fresh
    const s = slot(pid); const project = deps.project(pid); if (!project?.repo) throw new Error('No such project'); const ctx = { ...deps.context(project), repo: project.repo };
    const facts = await readFacts(ctx); if (closed) throw quiet; const wanted = s.rec.suggested.filter((x) => !s.rec.did.includes(`${x.title}|${x.command ?? ''}`));
    s.plan = buildPlan(facts, { pid, repo: project.repo, claudeDir: ctx.claudeDir, coordDir: ctx.coordDir, dataDir: deps.dataDir, suggested: wanted }); s.canAsk = !!canTalk(facts); return { s, project, ctx, facts, plan: s.plan };
  }
  function view(pid) {
    const s = live.get(pid) ?? (load()[pid] ? slot(pid) : null); if (!s) return { ok: true, phase: 'none', plan: null, steps: [], result: null, reading: false, note: null, said: null };
    const { rec } = s; return { ok: true, phase: rec.phase, plan: s.plan, steps: rec.steps.map((x) => ({ ...x, asking: s.asking === x.id })), result: rec.result, reading: !!s.reading, note: rec.note, said: rec.said, more: !!s.more, canAsk: !!s.canAsk };
  }

  /* ---------- the coordinator's part ---------- */
  const talkTo = async (pid, kind, detail, timeoutMs, over) => { const project = deps.project(pid); const s = slot(pid); const scrub = scrubOf(s, project); const { coordDir } = deps.context(project); const r = await talk.ask({ dir: coordDir, send: (t) => deps.ask(t), kind, detail: deep(scrub, detail), timeoutMs, pollMs: T.poll, over: () => closed || !!over?.() }); if (closed) throw quiet; return r.ok ? { ...r, answer: { ...deep(scrub, r.answer), answer: null } } : { ...r, error: scrub(r.error) }; };
  function suggest(rec, steps) { for (const x of steps) if (!rec.suggested.some((y) => y.title === x.title && y.command === x.command)) rec.suggested.push(x); rec.suggested = rec.suggested.slice(-20); }
  function readNotes(pid) { // once a day at most; whoever waits for it waits for the same answer
    const s = slot(pid); if (s.reading) return s.reading; if (s.rec.readAt && Date.now() - Date.parse(s.rec.readAt) < DAY) return Promise.resolve();
    s.reading = (async () => {
      try { const r = await talkTo(pid, 'notes', { repo: deps.project(pid).repo }, T.notes, () => s.rec.phase === 'running' && s.stop); if (r.ok) { s.rec.readAt = new Date().toISOString(); s.rec.said = r.answer.note; suggest(s.rec, r.answer.steps); } } finally { s.reading = null; }
      if (s.rec.phase !== 'running') await look(pid); save(pid);
    })().catch(() => { /* the setup does without */ }); return s.reading;
  }
  const canTalk = (f) => f.coordinator.up && f.hook.installed && f.hook.letsCode && f.folder.exists;

  /* ---------- check, list, approval ---------- */
  async function recheck(pid) {
    if (!deps.used()) return { ok: false, error: 'The coordinator is switched off (Settings → Coordinator), so this is not offered.' }; if (!deps.project(pid)) return { ok: false, error: 'No such project' };
    if (slot(pid).rec.phase === 'running') return view(pid); const { s, facts } = await look(pid); if (s.rec.phase === 'running') return view(pid);
    Object.assign(s.rec, { phase: 'plan', steps: [], approval: null, note: null, result: null }); save(pid); if (canTalk(facts) && !deps.busy(pid)) readNotes(pid); return view(pid);
  }
  async function open(pid) {
    if (!deps.used() || !deps.project(pid)) return recheck(pid); const s = slot(pid);
    if (s.rec.phase === 'stopped') { await look(pid); return view(pid); } return recheck(pid);
  }
  // something the page stands on changed outside it (the coordinator came up, its folder was allowed): the facts are read
  // again and the page says what is so now. Nothing is tried or done for it.
  async function refresh(pid) {
    const s = slot(pid); if (!['stopped', 'done'].includes(s.rec.phase) || !deps.used() || !deps.project(pid)) return view(pid); const { plan, facts } = await look(pid); if (!['stopped', 'done'].includes(s.rec.phase) || s.starting) return view(pid);
    const x = s.rec.steps.find((y) => y.id === 'try-coordinator' && y.state === 'failed' && y.action === 'start'); if (x && facts.coordinator.up) Object.assign(x, { action: 'try', reason: 'It was not there yet when this was tried. It runs now.' }); if (s.rec.phase === 'done') s.rec.result = resultOf(s.rec, plan); save(pid); return view(pid);
  }
  // what a closed or crashed Test Lab left running, before anything is started again; an error, or null
  async function clearLeft(s) { const { rec } = s; if (!rec.current?.osPid) return null; const { osPid, started = null, command: c } = rec.current; const r = await deps.endLeft({ osPid, started, command: c }); if (!r.ok) return r.error; rec.current = null; return null; }
  async function approve(pid, { fingerprint, items } = {}) {
    const project = deps.project(pid); if (!project || !deps.used()) return { ok: false, error: 'No such project' }; const s = slot(pid);
    if (running() || s.starting) return { ok: false, error: 'A setup is already running.' }; const why = deps.busy(pid); if (why) return { ok: false, error: `${why} Start the setup when that is done.` };
    if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) return { ok: false, error: 'Nothing was approved.' };
    s.starting = true; try {
      const { plan } = await look(pid); if (plan.fingerprint !== fingerprint) { Object.assign(s.rec, { phase: 'plan', steps: [], approval: null, note: 'The list changed since you saw it. This is the new one.' }); save(pid); return { ok: false, error: s.rec.note }; }
      const all = [...plan.todo, ...plan.trial]; if (!Array.isArray(items) || !items.length || items.some((id) => !all.some((x) => x.id === id))) return { ok: false, error: 'Choose what to do from the list.' };
      s.rec.approval = deps.seal.close(JSON.stringify({ pid, fingerprint, at: new Date().toISOString(), items: Object.fromEntries(all.filter((x) => items.includes(x.id)).map((x) => [x.id, { sha: x.sha, commands: x.commands, udid: x.udid ?? null }])) }));
      s.rec.steps = all.map((x) => ({ id: x.id, title: x.title, shown: x.shown, trial: plan.trial.includes(x), needs: x.needs ?? [], state: items.includes(x.id) ? 'waiting' : 'left out', reason: null, out: [] })); Object.assign(s.rec, { note: null, result: null });
      const left = await clearLeft(s); if (left) { Object.assign(s.rec, { phase: 'plan', steps: [], approval: null }); return { ok: false, error: left }; } work(pid); return { ok: true };
    } finally { s.starting = false; }
  }
  async function go(pid) { // try again, or go on after a restart: the same approval, compared step by step
    const s = slot(pid); const { rec } = s; if (!deps.used() || !deps.project(pid)) return { ok: false, error: 'No such project' }; if (running() || s.starting) return { ok: false, error: 'A setup is already running.' };
    if (!['stopped', 'done'].includes(rec.phase)) return { ok: false, error: 'Approve the list first.' }; const why = deps.busy(pid); if (why) return { ok: false, error: `${why} Go on when that is done.` };
    if (!open_(rec.approval, pid)) { await recheck(pid); rec.note = 'Your approval was not found. Look at the list and approve it again.'; save(pid); return { ok: false, error: rec.note }; }
    s.starting = true; try { const left = await clearLeft(s); if (left) return { ok: false, error: left }; } finally { s.starting = false; }
    for (const x of rec.steps) if (!SETTLED.includes(x.state)) Object.assign(x, { state: 'waiting', reason: null, out: [] }); rec.result = null; work(pid); return { ok: true };
  }
  function stop(pid) { const s = live.get(pid); if (s?.rec.phase !== 'running') return { ok: false, error: 'Nothing is running.' }; s.stop = true; s.child?.kill(); return { ok: true }; }

  /* ---------- the work ---------- */
  function work(pid) { const s = slot(pid); s.stop = false; s.rec.phase = 'running'; save(pid); s.work = carryOut(pid).catch((err) => { if (err === quiet || closed) return; const at = s.rec.steps.find((x) => x.state === 'running'); if (at) Object.assign(at, { state: 'failed', reason: String(err.message ?? err).slice(0, 300) }); else s.rec.note = String(err.message ?? err).slice(0, 300); s.rec.phase = 'stopped'; }).finally(() => { s.work = null; s.child = null; s.rec.current = null; save(pid); }); }
  async function command(pid, step, id, o, timeoutMs) {
    const s = slot(pid); const project = deps.project(pid); const scrub = scrubOf(s, project); const argv = argvOf(id, o); const shown = shownOf(id, o); step.out.push(`$ ${shown}`); let late = null;
    const line = (t) => { for (const l of scrub(String(t)).split(/\r?\n|\r/)) if (l.trim()) step.out.push(l.slice(0, 400)); if (step.out.length > OUT) step.out.splice(0, step.out.length - OUT); late ??= setTimeout(() => { late = null; if (!closed) deps.onChange(pid); }, 150); };
    const child = deps.start({ argv, repo: project.repo, cwd: project.repo, line, timeoutMs }); s.child = child; const now = { osPid: child.osPid ?? null, started: null, command: shown }; s.rec.current = now; save(pid); Promise.resolve(child.started).then((t) => { now.started = t ?? null; if (s.rec.current === now) save(pid); }).catch(() => {});
    const r = await child.done; clearTimeout(late); s.child = null; s.rec.current = null; if (closed) throw quiet; return { ...r, lines: step.out.slice(1) };
  }
  const fail = (step, reason) => { Object.assign(step, { state: 'failed', reason }); return false; };
  function keepCopies(step, list) { // of every settings file a step may change, before it does
    const dir = path.join(deps.dataDir, 'guided-setup-backups', `${new Date().toISOString().replace(/[:.]/g, '-')}-${step.id}`);
    for (const f of list) if (fs.existsSync(f)) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const to = path.join(dir, path.basename(f)); fs.copyFileSync(f, to); fs.chmodSync(to, 0o600); }
  }
  async function install(pid, step, approved) { // true: go on; false: stop here; null: the list has to be approved again
    const s = slot(pid); const { plan, ctx } = await look(pid); const item = plan.todo.find((x) => x.id === step.id);
    if (!item) { const p = plan.person.find((x) => x.id === step.id); if (p) return fail(step, `Test Lab can no longer do this: ${p.title}. ${p.detail}`); Object.assign(step, { state: 'done', reason: 'Was there already.' }); return true; }
    const need = item.needs.find((n) => plan.todo.some((x) => x.id === n)); if (need) { Object.assign(step, { state: 'skipped', reason: 'It needs the project\'s dependencies first.' }); return true; }
    if (item.sha !== approved.sha || !item.commands.every((c) => approved.commands.includes(c))) return null;
    try { keepCopies(step, item.backup); } catch (err) { return fail(step, `No copy of the settings could be kept, so nothing was changed: ${err.message}`); }
    if (step.id === 'folder') { try { prepareCoordDir(ctx.cwd, { legacy: ctx.legacyDir ?? null }); } catch (err) { return fail(step, `The folder could not be made: ${err.message}`); } }
    for (const id of item.commands) { const r = await command(pid, step, id, {}, T.install); if (s.stop || r.killed) return fail(step, r.timedOut ? reasonOf(r) : 'You stopped it.'); if (r.code !== 0) return fail(step, reasonOf(r)); }
    const now = (await look(pid)).plan; const left = [...now.todo, ...now.person].find((x) => x.id === step.id); if (left) return fail(step, `It finished, but this is still open: ${left.detail || left.title}`);
    Object.assign(step, { state: 'done', reason: null }); return true;
  }
  async function trial(pid, step, approved) {
    const s = slot(pid); const { plan, facts } = await look(pid); const item = plan.trial.find((x) => x.id === step.id); if (!item) return fail(step, 'Nothing here to try any more.');
    if (step.id === 'try-coordinator') {
      step.action = null; if (!facts.hook.installed || !facts.hook.letsCode) return fail(step, 'It cannot receive messages yet (see the list).');
      const r = await talkTo(pid, 'hello', {}, T.answer, () => s.stop); if (s.stop) return fail(step, 'You stopped it.'); if (r.ok) { Object.assign(step, { state: 'done', reason: 'It answered.' }); return true; }
      step.action = r.why === 'not-sent' ? 'start' : 'restart'; return fail(step, r.why === 'silent' ? 'It did not answer in time. It may be busy; if it started before its messages were switched on, restart it.' : r.error);
    }
    if (!item.commands.length) return fail(step, item.detail || 'There is nothing to try it with yet.');
    if (!item.commands.every((c) => approved.commands.includes(c))) return fail(step, 'This changed since you approved it. Check again.');
    if (step.id === 'try-phone') {
      if (approved.udid !== item.udid) return fail(step, 'Another phone is connected than the one you approved. Check again.');
      const got = deps.lease ? await deps.lease.take(item.udid) : { ok: true }; step.held = !got.ok; if (!got.ok) return fail(step, got.text ?? 'The phone is in use.');
      try { const r = await command(pid, step, 'phone-answers', { udid: item.udid }, T.phone); if (s.stop) return fail(step, 'You stopped it.'); if (r.code !== 0) return fail(step, reasonOf(r)); Object.assign(step, { state: 'done', reason: `${item.udid} answered.` }); return true; } finally { if (deps.lease) await deps.lease.release(item.udid); }
    }
    const r = await command(pid, step, item.commands[0], {}, T.trial); if (s.stop) return fail(step, 'You stopped it.'); const all = r.lines.join('\n'); const none = /no tests? (files? )?(were )?found/i.test(all);
    if (r.code !== 0 && !none) return fail(step, reasonOf(r)); const n = /Total: (\d+ tests? in \d+ files?)/.exec(all)?.[1]; Object.assign(step, { state: 'done', reason: none ? 'It starts; the project has no tests yet.' : n ? `It starts and finds ${n}.` : 'It starts.' }); return true;
  }
  async function carryOut(pid) {
    const s = slot(pid); const { rec } = s; const approval = open_(rec.approval, pid); if (!approval) throw new Error('Your approval was not found. Check again and approve the list.');
    for (const step of rec.steps) {
      if (step.state !== 'waiting') continue; const approved = approval.items[step.id]; if (!approved) { Object.assign(step, { state: 'left out', reason: null }); continue; } if (s.stop) { fail(step, 'You stopped it.'); if (!step.trial) { rec.phase = 'stopped'; return; } continue; }
      Object.assign(step, { state: 'running', reason: null }); save(pid); const r = step.trial ? await trial(pid, step, approved) : await install(pid, step, approved); save(pid);
      if (r === null) { await look(pid); Object.assign(rec, { phase: 'plan', steps: [], approval: null, note: `"${step.title}" changed since you approved it, so it did not run. This is the new list.` }); return; }
      if (r === false && !step.trial) { rec.phase = 'stopped'; return; }
    }
    // the notes: read now when the coordinator could not be asked before; what it adds is a new list
    if (!s.stop && (s.reading || rec.steps.some((x) => x.id === 'try-coordinator' && x.state === 'done'))) { s.more = true; save(pid); const waiting = readNotes(pid); await waiting; s.more = false; }
    const { plan } = await look(pid); const over = new Set(rec.steps.map((x) => x.id));
    if (plan.todo.some((x) => x.from === 'coordinator' && !over.has(x.id))) { Object.assign(rec, { phase: 'plan', steps: [], approval: null, note: 'The coordinator found one more thing in the project\'s setup notes.' }); return; }
    rec.result = resultOf(rec, plan); rec.phase = 'done';
  }
  function resultOf(rec, plan) {
    const left = plan.todo.map((x) => ({ id: x.id, title: x.title, detail: rec.steps.find((y) => y.id === x.id)?.state === 'left out' ? 'You left this out.' : x.detail, action: 'list' }));
    left.push(...plan.person); for (const x of rec.steps) if (x.trial && x.state === 'failed') { if (x.id === 'try-phone' && plan.person.some((p) => p.id === 'phone')) continue; left.push({ id: x.id, title: { 'try-coordinator': x.action === 'try' ? 'The coordinator has not been tried' : 'The coordinator did not answer', 'try-runner': 'The test runner did not start', 'try-phone': x.held ? 'The phone is in use' : 'The phone did not answer' }[x.id] ?? x.title, detail: x.reason, action: x.action === 'try' ? 'again' : x.action ?? 'again' }); }
    return { ready: !left.length, left, untried: rec.steps.filter((x) => x.trial && x.state === 'left out').map((x) => x.title), at: new Date().toISOString() };
  }

  /* ---------- smaller things the person can ask for ---------- */
  async function explain(pid, id) {
    const s = live.get(pid); const step = s?.rec.steps.find((x) => x.id === id); if (step?.state !== 'failed') return { ok: false, error: 'That step did not fail.' }; if (s.asking) return { ok: false, error: 'The coordinator is already asked.' };
    s.asking = id; deps.onChange(pid); let f; try { f = (await look(pid)).facts; } catch { f = null; }
    if (!f?.hook.installed || !f.hook.letsCode || !f.coordinator.up) { s.asking = null; deps.onChange(pid); return { ok: false, error: `The coordinator ${f?.coordinator.up ? 'cannot receive messages yet (that is one of the steps)' : 'is not running'}, so it cannot be asked.` }; }
    s.why = (async () => { try { const r = await talkTo(pid, 'why', { title: step.title, command: step.shown.join('; '), output: [step.reason, ...step.out.slice(-40)].join('\n') }, T.answer); if (r.ok) { step.said = r.answer.note ?? 'It gave no reason.'; suggest(s.rec, r.answer.steps); } else step.said = `No answer: ${r.error}`; if (s.rec.phase !== 'running') { const { plan } = await look(pid); if (s.rec.phase === 'done') s.rec.result = resultOf(s.rec, plan); } } finally { s.asking = null; } save(pid); })().catch(() => {}); return { ok: true };
  }
  async function did(pid, id) { // the person did one of the coordinator's suggestions
    const s = live.get(pid); const x = s?.plan?.person.find((y) => y.id === id && y.from === 'coordinator'); if (!x) return { ok: false, error: 'That is not on the list.' }; s.rec.did.push(`${x.title}|${x.command ?? ''}`); const { plan } = await look(pid); if (s.rec.phase === 'done') s.rec.result = resultOf(s.rec, plan); save(pid); return { ok: true };
  }
  return {
    open, recheck, refresh, view, approve, go, stop, explain, did,
    // a setup that stopped before its end, for the reminder on Projects
    unfinished(pid) { const v = view(pid); if (v.phase !== 'stopped') return null; const l = v.steps.filter((x) => !x.trial); const at = l.findIndex((x) => !SETTLED.includes(x.state)); return { at: at < 0 ? l.length : at + 1, of: l.length, title: l[at]?.title ?? null }; },
    holding: (pid) => (live.get(pid)?.rec.phase === 'running' ? 'Test Lab is setting this project up. It starts when that is done.' : null), running,
    async idle(pid) { for (;;) { const s = live.get(pid); const l = [s?.work, s?.why, s?.reading].filter(Boolean); if (!s?.work && !s?.asking && !s?.reading) return; await Promise.all(l); await new Promise((r) => setImmediate(r)); } },
    close() { if (closed) return; for (const [pid, s] of live) if (s.rec.phase === 'running') { for (const x of s.rec.steps) if (x.state === 'running') Object.assign(x, { state: 'failed', reason: 'Test Lab was closed while this ran.' }); s.rec.phase = 'stopped'; save(pid); } closed = true; for (const s of live.values()) s.child?.kill(); },
  };
}
module.exports = { createGuided };
