// What Test Lab may do on its own: one permission per action, all off unless the person turned it on. Product mode against
// the stand-in Jira and the scripted engine, invented data only. Run: npm test (after the product checks)
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const APP = path.join(__dirname, '..'); const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-perm-')));
const { createJiraClient, adfText } = require(`${APP}/src/product/jira.js`); const { createGithub } = require(`${APP}/src/product/github.js`);
const { createProjects, mayAlone, permissionText } = require(`${APP}/src/product/projects.js`);
const { createPipeline, draftSha } = require(`${APP}/src/product/pipeline.js`);
const { createFakeEngine, createEngine } = require(`${APP}/src/product/engine.js`); const { createVault } = require(`${APP}/src/product/vault.js`);
const { createTicketAgents, bugTool } = require(`${APP}/src/product/ticket-agent.js`); const coord = require(`${APP}/src/coordinator.js`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, why = 'a condition', ms = 10_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await wait(20); } throw new Error(`timed out waiting for ${why}`); };
const ACTIONS = ['defects', 'comment', 'move', 'pr']; const ALL = Object.fromEntries(ACTIONS.map((a) => [a, true])); const NONE = Object.fromEntries(ACTIONS.map((a) => [a, false]));
const switches = (p) => Object.fromEntries(ACTIONS.map((a) => [a, p.workflow.permissions[a]]));
(async () => {
  const jira = await require('./jira-stub.js')(); let seq = 0;
  const client = createJiraClient({ site: 'x.atlassian.net', email: 'qa@example.test', token: 'stub-token', baseUrl: jira.url });
  const keychain = { on: true }; const safeStorage = { isEncryptionAvailable: () => keychain.on, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => b.toString().replace(/^enc:/, '') };
  const base = (o = {}) => ({ name: 'Web shop', repo: `${T}/repo`, jira: { site: 'x.atlassian.net', email: 'qa@example.test', projectKey: 'SHOP' }, agent: { autonomy: 'autonomous' }, environments: [{ name: 'staging', url: 'https://staging.shop.example.test' }], ...o,
    workflow: { trigger: ['Ready for QA'], types: ['Story', 'Bug'], onPass: 'Tested', onFail: 'Rework', posts: { comment: true, defects: true, move: true, pr: true }, ...o.workflow },
    practices: { defects: { mode: 'subtask', issueType: 'Rework', linkType: 'Relates', labels: [] }, moves: { never: ['Done'], skipLabel: 'no-qa' }, comments: { maxWords: 0 }, github: { prComments: true }, ...o.practices } });
  fs.mkdirSync(`${T}/repo`, { recursive: true });
  // a fresh Test Lab: its own data folder, project, pipeline and notifications
  function lab(permissions, o = {}) {
    const dir = path.join(T, `lab${++seq}`); fs.mkdirSync(dir, { recursive: true });
    const vault = createVault({ file: `${dir}/vault.json`, safeStorage }); vault.set('jira:token', 'stub-token');
    const seal = { get: (id) => vault.get(`permissions:${id}`), set: (id, x) => vault.set(`permissions:${id}`, x), delete: (id) => vault.delete(`permissions:${id}`) };
    const L = { dir, vault, seal, notes: [], projects: createProjects({ file: `${dir}/projects.json`, seal }) };
    const saved = L.projects.save(base({ notes: o.fail ? '[fake:fail]' : '', ...o.project }), permissions ? { permissions } : undefined); assert(saved.ok, JSON.stringify(saved)); L.pid = saved.project.id;
    L.open = (state = `${dir}/state`, more = {}) => createPipeline({ dir: state, projects: L.projects, vault, engine: createFakeEngine(), jiraFor: o.jiraFor ?? (() => client), githubFor: () => createGithub({ token: 'gh-stub-token', base: jira.url }), onChange: () => {}, notify: (n) => L.notes.push(n), ...more });
    L.pipe = L.open(); return L;
  }
  const KEY = 'SHOP-102'; // the stand-in ticket with a pull request
  const tk = (L, pipe = L.pipe) => pipe.status(L.pid).tickets.find((x) => x.key === KEY);
  const since = (n) => jira.writes.slice(n); const kinds = (l) => l.map((w) => w.kind);
  const settled = (L, pipe) => until(() => { for (const q of pipe.status(L.pid).active?.requests ?? []) pipe.answer(L.pid, q.id, { x: 'staging' }); return ['awaiting-approval', 'posted'].includes(tk(L, pipe)?.state) && tk(L, pipe); }, 'the run to settle');
  // one run of the ticket, until what goes by itself has gone
  async function runs(L, pipe = L.pipe) {
    jira.issues[KEY].fields.status.name = 'Ready for QA'; pipe.requeue(L.pid, KEY); await pipe.poll(L.pid); const n = L.notes.length; const r = await pipe.run(L.pid, KEY); assert(r.ok, JSON.stringify(r));
    await until(() => { for (const q of pipe.status(L.pid).active?.requests ?? []) pipe.answer(L.pid, q.id, { x: 'staging' }); return L.notes.slice(n).some((x) => ['approval', 'alone', 'post-failed'].includes(x.kind)); }, 'the run to end');
    await until(() => tk(L, pipe).state !== 'posting', 'the sends to end'); await wait(30); return tk(L, pipe);
  }
  const commentText = (l) => adfText(l.find((w) => w.kind === 'comment').body);

  // P1 the setting: its shape, who can change it, and what an upgrade makes of the old choice
  {
    const L = lab(); const get = () => L.projects.get(L.pid);
    assert.deepEqual(get().workflow.permissions, { ...NONE, since: {} }, 'a new project may do nothing on its own'); assert(!('posting' in get().workflow));
    // no save gives a permission by itself, whatever the project handed in says
    const r = L.projects.save({ ...get(), workflow: { ...get().workflow, posting: 'auto', permissions: { ...ALL, since: Object.fromEntries(ACTIONS.map((a) => [a, '2020-01-01T00:00:00Z'])) } } });
    assert(r.ok); assert.deepEqual(switches(get()), NONE, 'a save ignores permissions in the project itself');
    assert(L.projects.setPermissions(L.pid, { comment: true }).ok); assert.deepEqual(switches(get()), { ...NONE, comment: true }); const at = get().workflow.permissions.since.comment; assert(Date.now() - Date.parse(at) < 5000);
    await wait(5); L.projects.save({ ...get(), testEnv: 'UK staging' }); L.projects.setPermissions(L.pid, { move: true }); assert.equal(get().workflow.permissions.since.comment, at, 'other saves and other switches keep the date it was turned on');
    L.projects.setPermissions(L.pid, { comment: 'yes', pr: 1, other: true }); assert.deepEqual(switches(get()), { ...NONE, comment: true, move: true }, 'only true and false change a switch');
    L.projects.setPermissions(L.pid, { move: false }); assert(!get().workflow.permissions.since.move);
    // the file alone gives nothing: every way of editing it leaves the switch off
    const file = `${L.dir}/projects.json`; const edit = (fn) => { const j = JSON.parse(fs.readFileSync(file, 'utf8')); fn(j.projects[0].workflow); fs.writeFileSync(file, JSON.stringify(j)); };
    const old = '2020-01-01T00:00:00.000Z'; edit((w) => { w.permissions = { ...ALL, since: { defects: old, comment: old, move: old, pr: old } }; });
    assert.deepEqual(switches(get()), { ...NONE, comment: true }, 'an edited file gives no permission'); assert.equal(get().workflow.permissions.since.comment, at, 'nor an earlier date');
    const again = () => createProjects({ file, seal: L.seal }).get(L.pid); assert.deepEqual(switches(again()), { ...NONE, comment: true }, 'nor after a restart');
    edit((w) => { delete w.permissions; w.posting = 'auto'; }); assert.deepEqual(switches(again()), { ...NONE, comment: true }, 'nor by posing as a project from before');
    const other = L.projects.save(base({ name: 'Other' })).project.id; const v = JSON.parse(fs.readFileSync(`${L.dir}/vault.json`, 'utf8')); v[`permissions:${other}`] = v[`permissions:${L.pid}`]; fs.writeFileSync(`${L.dir}/vault.json`, JSON.stringify(v));
    { const j = JSON.parse(fs.readFileSync(file, 'utf8')); j.projects.find((p) => p.id === other).workflow.permissions = { ...ALL, since: { comment: at } }; fs.writeFileSync(file, JSON.stringify(j)); } assert.deepEqual(switches(createProjects({ file, seal: L.seal }).get(other)), NONE, "nor with another project's seal");
    L.projects.remove(L.pid); assert(!L.vault.has(`permissions:${L.pid}`)); L.pipe.close();
    // malformed settings are off
    for (const bad of [null, 'on', [], { comment: true }, { comment: 'true', since: { comment: old } }, { comment: true, since: { comment: 'soon' } }]) { const f = `${T}/bad.json`; fs.writeFileSync(f, JSON.stringify({ projects: [{ ...base(), id: 'p1', workflow: { ...base().workflow, permissions: bad } }] })); assert.deepEqual(switches(createProjects({ file: f }).get('p1')), NONE, JSON.stringify(bad)); }
    // no keychain: a switch cannot be turned on, but always off
    const K = lab({ comment: true }); keychain.on = false; const no = K.projects.setPermissions(K.pid, { move: true }); assert(!no.ok && /stays off/.test(no.error)); assert(K.projects.setPermissions(K.pid, { comment: false }).ok); keychain.on = true;
    assert.deepEqual(switches(createProjects({ file: `${K.dir}/projects.json`, seal: K.seal }).get(K.pid)), NONE); K.pipe.close();
    console.log('P1 permissions: all off for a new project; changed only by the person; an edited file, a borrowed seal or a broken setting gives nothing');
  }
  { // P1m upgrade
    const make = (posting) => { const dir = path.join(T, `up${++seq}`); fs.mkdirSync(dir); const w = base().workflow; const file = `${dir}/projects.json`; fs.writeFileSync(file, JSON.stringify({ active: 'p1', projects: [{ ...base(), id: 'p1', workflow: posting === undefined ? w : { ...w, posting } }] })); const v = createVault({ file: `${dir}/vault.json`, safeStorage }); return { file, seal: { get: (id) => v.get(`permissions:${id}`), set: (id, x) => v.set(`permissions:${id}`, x), delete: () => {} } }; };
    for (const p of ['confirm', undefined, 'AUTO', true]) assert.deepEqual(createProjects(make(p)).get('p1').workflow.permissions, { ...NONE, since: {} }, `posting ${p}: nothing is allowed`);
    const m = make('auto'); const first = createProjects(m).get('p1').workflow.permissions; assert.deepEqual(switches({ workflow: { permissions: first } }), ALL); assert.equal(first.proposed, false, 'automatic posting never filed proposed bugs: they still ask');
    await wait(5); assert.deepEqual(createProjects(m).get('p1').workflow.permissions, first, 'migrated once: the date does not move at the next start'); assert(!/"posting"/.test(fs.readFileSync(m.file, 'utf8')));
    const now = new Date().toISOString(); const p = createProjects(m).get('p1'); assert(mayAlone(p, 'defects', now) && !mayAlone(p, 'defects', now, { proposed: true }) && !mayAlone(p, 'comment', '2026-01-01T00:00:00Z'), 'what was drafted before the upgrade waits');
    const ps = createProjects(m); ps.setPermissions('p1', { proposed: true }); assert(mayAlone(ps.get('p1'), 'defects', new Date().toISOString(), { proposed: true }));
    assert.deepEqual(createProjects(make('auto')).carried, [{ id: 'p1', name: 'Web shop' }], 'a carry-over is told'); assert.deepEqual(createProjects(m).carried, []); assert.deepEqual(createProjects(make('confirm')).carried, []);
    // the known limit: with its seal removed too, a project cannot be told from one before permissions. It is carried over, and told
    { const o = createProjects(m); o.setPermissions('p1', { defects: false, comment: false, move: false, pr: false }); const j = JSON.parse(fs.readFileSync(m.file, 'utf8')); delete j.projects[0].workflow.permissions; j.projects[0].workflow.posting = 'auto'; fs.writeFileSync(m.file, JSON.stringify(j));
      assert.deepEqual(switches(createProjects(m).get('p1')), NONE, 'with the seal, posing gives nothing'); fs.writeFileSync(m.file, JSON.stringify(j)); const posed = createProjects({ file: m.file, seal: { get: () => null, set() {}, delete() {} } }); assert.equal(posed.carried.length, 1, 'without it, never in silence'); }
    keychain.on = false; const k = make('auto'); assert.deepEqual(switches(createProjects(k).get('p1')), NONE, 'no keychain: it asks'); keychain.on = true; assert.deepEqual(switches(createProjects(k).get('p1')), ALL, 'and is upgraded at the next start');
    console.log('P1m upgrade: confirm or nothing said = all off, auto = all on from that moment (proposed bugs still ask)');
  }

  // P2 every combination of switches, for a failing run with everything in its draft: what is allowed goes, in order, the
  // rest waits; then the person posts the rest. Over both, every part goes exactly once.
  for (let mask = 0; mask < 16; mask++) {
    const on = Object.fromEntries(ACTIONS.map((a, i) => [a, !!(mask & (1 << i))])); const say = ACTIONS.filter((a) => on[a]).join('+') || 'none';
    const L = lab(on, { fail: true }); const n = jira.writes.length; const t = await runs(L); const alone = since(n);
    const want = []; if (on.defects) { want.push('issue', 'issue'); if (on.comment) want.push('comment', 'attachment'); if (on.move && on.comment) want.push('move'); if (on.pr) want.push('pr-comment'); }
    assert.deepEqual(kinds(alone), want, `${say}: what goes by itself`);
    const rest = want.length < 6; assert.equal(t.state, rest ? 'awaiting-approval' : 'posted', say);
    if (rest) {
      const d = t.draft; assert.equal(d.sha, draftSha(d)); assert.equal(d.text != null, !want.includes('comment')); assert.equal(d.defects.length, on.defects ? 0 : 2); assert.equal(!!d.move, !want.includes('move')); assert.equal(!!d.pr, !want.includes('pr-comment'));
      if (on.defects && !on.comment) for (const w of alone.filter((x) => x.kind === 'issue')) assert(d.text.includes(w.key), `${say}: the waiting comment names ${w.key}`);
      if (!on.defects && on.comment) assert(t.hold.some((h) => /comment waits for your decision on 2 bugs/.test(h)), `${say}: ${t.hold}`);
      if (on.defects && on.move && !on.comment) assert(t.hold.some((h) => /move waits for the comment/.test(h)), `${say}: ${t.hold}`);
      const p = await L.pipe.post(L.pid, KEY, d.sha); assert(p.ok, JSON.stringify(p));
    }
    const all = since(n); assert.deepEqual(kinds(all).sort(), ['attachment', 'comment', 'issue', 'issue', 'move', 'pr-comment'], `${say}: each part once: ${kinds(all)} ${JSON.stringify(tk(L).posted?.writes)}`);
    const text = commentText(all); for (const w of all.filter((x) => x.kind === 'issue')) assert.equal(text.split(w.key).length, 2, `${say}: the comment names ${w.key} once`);
    assert(all.findIndex((w) => w.kind === 'comment') > all.findLastIndex((w) => w.kind === 'issue') && all.findIndex((w) => w.kind === 'move') > all.findIndex((w) => w.kind === 'comment'), say);
    const f = tk(L); assert.equal(f.state, 'posted'); assert.equal(f.posted.writes.filter((w) => w.ok).length, 6, `${say}: ${JSON.stringify(f.posted.writes)}`); assert.equal(f.posted.writes.filter((w) => w.auto).length, want.length, `${say}: each says whether it was approved`); assert.equal(f.posted.auto, !rest);
    assert.equal(f.posted.movedTo, 'Rework'); assert(f.posted.url && f.draft.text && f.draft.move === 'Rework' && f.draft.attachments.length === 1, 'the record shows the whole draft');
    if (on.defects) assert(f.posted.writes.filter((w) => w.kind === 'defect').every((w) => w.auto === 'filed without approval: bug permission is on'));
    assert.equal(L.notes.filter((x) => x.kind === 'alone').length, want.length ? 1 : 0, `${say}: told once what was done alone`); assert.equal(L.notes.filter((x) => x.kind === 'approval').length, rest ? 1 : 0);
    assert(!all.some((w) => /without approval|permission/.test(JSON.stringify(w.body ?? w.markdown ?? ''))), 'nothing about it is said in Jira');
    const m = jira.writes.length; L.pipe.close(); const again = L.open(); await again.poll(L.pid); again.tick?.(); await wait(20); assert.equal(jira.writes.length, m, `${say}: a restart sends nothing`); again.close();
  }
  console.log('P2 all 16 combinations: the allowed parts go in order, the rest waits with the bug keys in the comment; every part exactly once');
  { // P2p a passing run has no bugs: each switch covers its own part, and the move still follows the comment
    for (const [on, want] of [[{ comment: true }, ['comment', 'attachment']], [{ move: true }, []], [{ comment: true, move: true }, ['comment', 'attachment', 'move']], [{ pr: true }, ['pr-comment']], [{ defects: true }, []]]) { const L = lab(on); const n = jira.writes.length; await runs(L); assert.deepEqual(kinds(since(n)), want, JSON.stringify(on)); L.pipe.close(); }
    // a switch adds nothing to what the stage posts
    const L = lab(ALL, { fail: true, project: { workflow: { posts: { comment: true, defects: false, move: false, pr: false } } } }); const n = jira.writes.length; await runs(L); assert.deepEqual(kinds(since(n)), ['comment', 'attachment']); L.pipe.close();
    console.log('P2p a passing run, and a stage that only comments: a switch never adds a part');
  }

  // P3 turning a switch on sends nothing that waits; turning it off stops what has not gone
  {
    const L = lab(NONE, { fail: true }); await runs(L); const n = jira.writes.length; const sha = tk(L).draft.sha; await wait(5);
    for (const a of ACTIONS) L.projects.setPermissions(L.pid, { [a]: true });
    await L.pipe.poll(L.pid); L.pipe.tick(); await wait(50); L.pipe.close(); const b = L.open(); await b.poll(L.pid); b.tick(); await wait(50);
    assert.equal(jira.writes.length, n); assert.equal(tk(L, b).draft.sha, sha);
    // a bug proposed now is filed, and takes nothing of the waiting draft with it
    const r = await bugTool({ pipeline: b, pid: L.pid, key: KEY }).handler({ summary: 'Badge stale', steps: ['Open the cart'], actual: 'Old count.', evidence: [] }); assert(!r.isError && /Filed as/.test(r.text), r.text); assert.deepEqual(kinds(since(n)), ['issue']);
    assert.equal(tk(L, b).draft.defects.length, 2); assert(tk(L, b).draft.text.includes(since(n)[0].key), 'the waiting comment names it');
    const p = await b.post(L.pid, KEY, tk(L, b).draft.sha); assert(p.ok); assert.equal(kinds(since(n)).filter((k) => k === 'issue').length, 3); b.close();
    // off in the middle: the bug under way ends, nothing else goes
    for (const [at, left] of [['issue', ['issue']], ['comment', ['issue', 'issue', 'comment']]]) {
      const M = lab(ALL, { fail: true }); const m = jira.writes.length; let once = true; jira.during((k) => { if (k === at && once) { once = false; for (const a of ACTIONS) M.projects.setPermissions(M.pid, { [a]: false }); } });
      await runs(M); jira.during(null); assert.deepEqual(kinds(since(m)), left, `turned off during the ${at}`); assert.equal(tk(M).state, 'awaiting-approval'); const q = await M.pipe.post(M.pid, KEY, tk(M).draft.sha); assert(q.ok); assert.equal(since(m).length, 6); M.pipe.close();
    }
    console.log('P3 a switch turned on sends nothing that waits, also after a restart; turned off mid-post, only the write under way ends');
  }

  // P4 Test Lab closed in the middle: at every write, both alone and after an approval, the next start sends nothing, says
  // what went, and the person's Post completes it with every part once
  for (const alone of [true, false]) for (const stop of [1, 2, 3, 4, 5, 6]) {
    const L = lab(alone ? ALL : NONE, { fail: true }); const n = jira.writes.length; let i = 0; const cut = `${L.dir}/cut`; const copy = () => { if (++i === stop) fs.cpSync(`${L.dir}/state`, cut, { recursive: true }); };
    if (alone) { jira.during(copy); await runs(L); } else { await runs(L); jira.during(copy); await L.pipe.post(L.pid, KEY, tk(L).draft.sha); }
    jira.during(null); L.pipe.close(); const full = since(n); assert.equal(full.length, 6); const gone = full.slice(0, stop);
    // Jira as it was at that moment
    const later = full.slice(stop); jira.writes.splice(n + stop); for (const w of later) { if (w.kind === 'attachment') jira.attached[KEY].pop(); if (w.kind === 'move') jira.issues[KEY].fields.status.name = 'Ready for QA'; }
    L.notes.length = 0; fs.rmSync(`${L.dir}/state`, { recursive: true }); fs.renameSync(cut, `${L.dir}/state`); const b = L.open(); const what = `${alone ? 'alone' : 'approved'}, closed at write ${stop} (${gone.at(-1).kind})`; await b.poll(L.pid); b.tick(); await wait(20);
    assert.equal(jira.writes.length, n + stop, `${what}: nothing is sent at the start`); let t = tk(L, b); assert(['awaiting-approval', 'posted'].includes(t.state), `${what}: ${t.state}`);
    if (t.state === 'awaiting-approval') {
      assert(/closed while it was posting/.test(t.error), t.error); assert.equal(L.notes.filter((x) => x.kind === 'approval').length, 1);
      if (gone.at(-1).kind === 'issue') assert(t.draft.dropped?.some((x) => x.unsure) && !t.draft.defects.some((x) => x.summary === gone.at(-1).summary), `${what}: a bug that may be in Jira is set aside`);
      const p = await b.post(L.pid, KEY, t.draft.sha); assert(p.ok, `${what}: ${JSON.stringify(p)}`);
    }
    assert.deepEqual(kinds(since(n)).sort(), ['attachment', 'comment', 'issue', 'issue', 'move', 'pr-comment'], `${what}: ${kinds(since(n))}`); assert.equal(tk(L, b).state, 'posted', what); b.close();
  }
  // the same with the window going while the writes are still under way: what arrived after that moment is recorded too
  for (const auto of [true, false]) for (let stop = 0; stop < 6; stop += 1) {
    const L = lab(auto ? ALL : null, { fail: true }); const n = jira.writes.length; let i = 0; const at = () => { if (i++ === stop) L.pipe.close(); }; if (auto) { jira.during(at); await runs(L).catch(() => {}); } else { await runs(L); jira.during(at); await L.pipe.post(L.pid, KEY, tk(L).draft.sha).catch(() => {}); }
    await wait(60); jira.during(null); const b = L.open(); if (tk(L, b).state === 'awaiting-approval') await b.post(L.pid, KEY, tk(L, b).draft.sha); assert.deepEqual(kinds(since(n)).sort(), ['attachment', 'comment', 'issue', 'issue', 'move', 'pr-comment'], `closed during write ${stop + 1}, ${auto ? 'alone' : 'approved'}: ${kinds(since(n))}`); b.close();
  }
  console.log('P4 closed at each of the 6 writes, alone or approved: nothing sent at the next start, and every part exactly once in the end');

  // P5 an answer that never came, and refusals: never sent twice
  {
    for (const [what, kind] of [['issue', 'issue'], ['comment', 'comment'], ['attach', 'attachment'], ['transition', 'move'], ['pr', 'pr-comment']]) for (const alone of [true, false]) {
      const L = lab(alone ? ALL : NONE, { fail: true }); const n = jira.writes.length; if (alone) { jira.lost[what] = 1; await runs(L); } else { await runs(L); jira.lost[what] = 1; await L.pipe.post(L.pid, KEY, tk(L).draft.sha); }
      assert.equal(jira.lost[what], 0); const label = `${what} answer lost, ${alone ? 'alone' : 'approved'}`;
      for (let i = 0; i < 3; i++) { const t = tk(L); if (t.state === 'awaiting-approval') await L.pipe.post(L.pid, KEY, t.draft.sha); else if (t.posted?.writes.some((w) => !w.ok && w.retry)) await L.pipe.retryPost(L.pid, KEY); }
      const k = kinds(since(n)); assert.equal(k.filter((x) => x === kind).length, kind === 'issue' ? 2 : 1, `${label}: ${k}`); for (const x of ['comment', 'attachment', 'move', 'pr-comment']) assert.equal(k.filter((y) => y === x).length, 1, `${label}: one ${x}: ${k}`); L.pipe.close();
    }
    // refused for sure: the bug waits, and so does everything that names it; approving sends it once
    const L = lab(ALL, { fail: true }); const n = jira.writes.length; jira.fails.issue = 1; await runs(L); assert.deepEqual(kinds(since(n)), ['issue'], 'one bug was refused: the other is filed, the comment, move and pull-request note wait');
    assert.equal(tk(L).draft.defects.length, 1); assert(/Jira is busy/.test(tk(L).error)); assert.deepEqual(L.notes.map((x) => x.kind).filter((k) => !['alone', 'needs-you'].includes(k)), ['post-failed'], JSON.stringify(L.notes)); assert((await L.pipe.post(L.pid, KEY, tk(L).draft.sha)).ok); assert.equal(since(n).length, 6); L.pipe.close();
    const C = lab(ALL); const c = jira.writes.length; jira.fails.comment = 1; await runs(C); assert(!kinds(since(c)).some((k) => ['comment', 'attachment', 'move'].includes(k)), 'a refused comment holds its evidence and the move'); assert((await C.pipe.post(C.pid, KEY, tk(C).draft.sha)).ok); assert.equal(kinds(since(c)).filter((k) => k === 'comment').length, 1); C.pipe.close();
    // no token: nothing is stuck
    let token = false; const N = lab(ALL, { jiraFor: () => { if (!token) throw new Error('No Jira token is saved'); return client; } }); const s = jira.writes.length; jira.issues[KEY].fields.status.name = 'Ready for QA'; token = true; await N.pipe.poll(N.pid); N.pipe.requeue(N.pid, KEY); await N.pipe.run(N.pid, KEY); token = false; await settled(N, N.pipe); await wait(60); assert.equal(tk(N).state, 'awaiting-approval'); assert.equal(jira.writes.length, s); assert(N.notes.some((x) => x.kind === 'approval')); assert(/Not sent on its own: No Jira token is saved/.test(tk(N).error), tk(N).error); N.pipe.close();
    console.log('P5 a lost answer (each kind of write, alone or approved), a refused bug or comment, no token: the rest waits, nothing twice');
  }

  // P6 the safeguards hold with every switch on
  {
    const held = async (o, prep, what, why) => { const L = lab(ALL, o); prep?.(L); const n = jira.writes.length; await runs(L); assert.equal(jira.writes.length, n, what); assert.equal(tk(L).state, 'awaiting-approval', what); assert(why.test([tk(L).error, ...tk(L).draft.warnings, ...tk(L).hold].join(' ')), `${what}: ${tk(L).error} ${tk(L).draft.warnings} ${tk(L).hold}`); L.pipe.close(); };
    await held({ project: { notes: '[fake:path]' } }, null, 'a local path in the comment', /local file path/); await held({ project: { practices: { comments: { maxWords: 3 } } } }, null, 'over the word limit', /words/);
    const late = (fn) => (L) => { L.pipe.close(); L.pipe = L.open(`${L.dir}/state`, { engine: { start: (o) => createFakeEngine().start({ ...o, onTurnEnd: async (x) => { fn(); return o.onTurnEnd(x); } }) } }); };
    await held({}, late(() => { jira.issues[KEY].fields.status.name = 'Done'; }), 'closed meanwhile', /never touches/);
    const was = jira.issues[KEY].fields.labels; await held({}, late(() => { jira.issues[KEY].fields.labels = ['no-qa']; }), 'the skip label', /has the label "no-qa"/); jira.issues[KEY].fields.labels = was;
    // a second run of the ticket finds the same bug: it is not filed again without a person
    const L = lab(ALL, { fail: true }); await runs(L); const n = jira.writes.length; await runs(L); assert.deepEqual(kinds(since(n)), [], 'the same titles again'); assert(tk(L).draft.defects.every((x) => /already filed from this ticket as SHOP-\d+/.test(x.hold))); L.pipe.close();
    // a new run over a partly sent draft: what the first one had sent stays in the record, before and after the new post
    const R = lab({ defects: true }, { fail: true }); await runs(R); const ks = tk(R).draft.filed.map((x) => x.key); const m = jira.writes.length; await runs(R); assert.equal(jira.writes.length, m, 'its bugs are not filed again'); const has = () => ks.every((k) => tk(R).posted.writes.some((w) => w.key === k && w.auto)); assert(has());
    for (let i = tk(R).draft.defects.length; i > 0; i--) R.pipe.dropDefect(R.pid, KEY, i - 1); assert((await R.pipe.post(R.pid, KEY, tk(R).draft.sha)).ok); assert.deepEqual(kinds(since(m)), ['comment', 'attachment', 'move', 'pr-comment']); assert(has(), 'the bugs filed from the first draft left the record'); R.pipe.close();
    console.log('P6 held with every switch on: a flagged draft, a never-touch status, the skip label, a bug this ticket already had filed');
  }

  // P7 bugs the ticket assistant or the coordinator proposes follow the bug switch
  {
    const bug = (summary, o = {}) => ({ summary, steps: ['Open the cart'], actual: 'Wrong.', severity: 'low', origin: 'introduced', evidence: [], ...o }); const tool = (L) => bugTool({ pipeline: L.pipe, pid: L.pid, key: KEY });
    const L = lab({ defects: true }); await runs(L); const n = jira.writes.length; const rs = await Promise.all(['One', 'Two', 'One'].map((s) => tool(L).handler(bug(s))));
    assert.deepEqual(since(n).map((w) => w.summary), ['One', 'Two'], 'back to back, each once'); assert(rs.every((r) => !r.isError && /iled as SHOP-/.test(r.text)), JSON.stringify(rs)); assert.match(rs[0].text, /without approval, because the owner's bug permission is on/);
    assert.equal(tk(L).state, 'awaiting-approval', 'the run draft still waits'); assert(L.notes.some((x) => x.kind === 'alone' && /filed SHOP-/.test(x.title)));
    // evidence it names that cannot be attached, or the run's own bug again: a person looks
    const h = await tool(L).handler(bug('Three', { evidence: [`${T}/repo/gone.png`] })); assert(/waits|wait/.test(h.text) && /could not be attached/.test(h.text), h.text); assert.equal(since(n).length, 2);
    L.projects.setPermissions(L.pid, { defects: false }); assert(/approval queue/.test((await tool(L).handler(bug('Four'))).text)); assert.equal(since(n).length, 2, 'off: it waits'); L.pipe.close();
    // on a ticket already posted: filed, and the ticket is as it was
    const P = lab(ALL); await runs(P); assert.equal(tk(P).state, 'posted'); const w0 = tk(P).posted.writes.length; await tool(P).handler(bug('Late')); assert.equal(tk(P).state, 'posted'); assert.equal(tk(P).posted.writes.length, w0 + 1); assert(tk(P).posted.writes.at(-1).auto);
    // through the coordinator's folder: fresh ones are filed, with nothing in the file able to give a permission; ones written
    // before the switch or before this start wait
    const PD = `${P.dir}/proposals`; fs.mkdirSync(PD); const put = (name, o, at) => { fs.writeFileSync(`${PD}/${name}.json`, JSON.stringify({ ticket: KEY, ...o })); if (at) fs.utimesSync(`${PD}/${name}.json`, at, at); }; const take = (L2) => coord.takeProposals(PD, (key, b, when) => L2.pipe.propose(L2.pid, key, b, when)); const out = (name) => JSON.parse(fs.readFileSync(`${PD}/${name}.result.json`, 'utf8'));
    const c = jira.writes.length; put('a', bug('Fresh')); put('old', bug('Lying there'), new Date(Date.now() - 3600e3)); const [t1, t2] = await Promise.all([take(P), take(P)]); assert.equal(t1 + t2, 2, 'two checks at once take each file once');
    assert.deepEqual(since(c).map((w) => w.summary), ['Fresh']); assert.equal(out('a').alone, true); assert.match(out('a').filed, /^SHOP-/); assert(!out('old').filed && /waits for the owner/.test(out('old').note)); P.pipe.close();
    const Q = lab(); await runs(Q); const q = jira.writes.length; put('grab', { ...bug('Grab'), permissions: ALL, workflow: { permissions: ALL, posting: 'auto' }, posting: 'auto', auto: true, at: '2030-01-01T00:00:00Z' }); await take(Q); assert.equal(jira.writes.length, q); assert.deepEqual(switches(Q.projects.get(Q.pid)), NONE); assert(!out('grab').filed); Q.pipe.close();
    console.log('P7 proposed bugs follow the bug switch, one at a time and once each; old files wait, and a proposal gives no permission');
  }

  // P8 what the agents are told is the setting as it is
  {
    const L = lab({ comment: true }); let spied; L.pipe.close(); L.pipe = L.open(`${L.dir}/state`, { protect: [`${L.dir}/projects.json`], engine: { start: (o) => { spied = o; return createFakeEngine().start(o); } } }); await runs(L);
    assert(spied.prompt.includes(permissionText(L.projects.get(L.pid))) && /on its own, without asking the owner: post comments/.test(spied.prompt)); assert(!/Nothing reaches Jira until|after the person approves in/.test(spied.prompt)); assert.deepEqual(spied.protect, [`${L.dir}/projects.json`]);
    const sent = []; const eng = { start(o) { sent.push(o.prompt); setTimeout(() => o.onTurnEnd({ ok: true, text: 'ok', cost: 0, background: 0 }), 5); return { done: new Promise(() => {}), send: (m) => { sent.push(m); setTimeout(() => o.onTurnEnd({ ok: true, text: 'ok', cost: 0, background: 0 }), 5); return true; }, answer: () => true, pending: () => [], stop() {} }; } };
    const ag = createTicketAgents({ engine: eng, pipeline: L.pipe, projects: L.projects, authFor: () => ({}), dataDir: L.dir, home: L.dir }); await ag.ask(KEY, 'hello', { projects: [] }, () => {}); L.projects.setPermissions(L.pid, { defects: true, comment: false }); await ag.ask(KEY, 'and now', { projects: [] }, () => {});
    assert(/<permissions>\nTest Lab may do these on its own[^\n]*: post comments/.test(sent[0]) && /<permissions>\nTest Lab may do these on its own[^\n]*: create bug tickets\./.test(sent[1]), 'the assistant is told with every message');
    const cd = `${L.dir}/coordination`; const row = () => [{ name: 'Web shop', projectKey: 'SHOP', text: permissionText(L.projects.get(L.pid)), may: switches(L.projects.get(L.pid)) }]; assert(coord.writePermissions(cd, row())); assert(!coord.writePermissions(cd, row()), 'written only when it differs');
    L.projects.setPermissions(L.pid, { move: true }); coord.writePermissions(cd, row()); assert.equal(JSON.parse(fs.readFileSync(`${cd}/permissions.json`, 'utf8')).projects[0].may.move, true); fs.writeFileSync(`${cd}/permissions.json`, '{"projects":[{"may":{"comment":true}}]}'); assert.equal(L.projects.get(L.pid).workflow.permissions.comment, false); assert(coord.writePermissions(cd, row()), 'an edit is put right'); L.pipe.close();
    // no session writes Test Lab's own files
    let o; const sdk = () => ({ query: (q) => { o = q.options; return { [Symbol.asyncIterator]: async function* () {}, interrupt: async () => {} }; } }); fs.mkdirSync(`${L.dir}/projects/p1`, { recursive: true });
    createEngine({ pluginPath: '/tmp/plugin', sdk }).start({ cwd: L.dir, prompt: 'x', protect: [`${L.dir}/projects.json`, `${L.dir}/vault.json`, { under: `${L.dir}/projects`, name: 'state.json' }], onEvent: () => {}, onTurnEnd: async () => null }).stop(); await wait(50);
    const hook = o.hooks.PreToolUse.find((x) => /Write/.test(x.matcher) && /Edit/.test(x.matcher)).hooks[0]; const denied = async (f) => (await hook({ tool_input: { file_path: f } }))?.hookSpecificOutput?.permissionDecision === 'deny';
    for (const f of [`${L.dir}/projects.json`, 'projects.json', `${L.dir}/vault.json`, `${L.dir}/projects/p1/state.json`]) assert(await denied(f), f); for (const f of [`${L.dir}/projects/p1/notes.md`, `${L.dir}/other.json`]) assert(!(await denied(f)), f);
    console.log('P8 the run, the assistant (with every message) and the coordinator (its file) are told the setting as it is; no session edits Test Lab\'s files');
  }
  jira.close(); fs.rmSync(T, { recursive: true, force: true }); console.log('all permission checks passed'); process.exit(0);
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
