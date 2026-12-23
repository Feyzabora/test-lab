// What a team told the workflow builder: one project per Jira project and repository. No secrets live here;
// passwords and tokens are in the vault under names this file only refers to.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v, max = 50) => (Array.isArray(v) ? v.slice(0, max) : []);
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const names = (v, n = 20) => list(v, n).map((x) => str(x, 80)).filter(Boolean);
// A preview address is one web address; {number} and {branch} are filled in per pull request.
const PREVIEW_URL = /^https?:\/\/\S+$/;
const previewUrlProblem = (url) => (!url ? 'Give the address pattern of the preview environments (How you work → Before merge → Preview address)'
  : PREVIEW_URL.test(url) ? null
  : `The preview address must be one web address starting with http:// or https://, with no spaces, such as https://pr-{number}.preview.example.com. It is now "${url}". Put notes about other environments in "Anything the agent should know" on the Application step`);

// What a stage is for. The run brief for each lives in pipeline.js.
const PURPOSES = ['prepare', 'pre-merge', 'test', 'confirm', 'signoff', 'custom'];
// What one stage may send out, each after the approval: a comment, defects, a status move, a pull-request comment.
const cleanPosts = (x, dflt) => ({ comment: x?.comment ?? dflt.comment, defects: x?.defects ?? dflt.defects, move: x?.move ?? dflt.move, pr: x?.pr ?? dflt.pr });
const POSTS_ALL = { comment: true, defects: true, move: true, pr: false };

// What Test Lab may do on its own, without asking: one switch per action, all off unless the person turned it on.
//   workflow.permissions = { defects, comment, move, pr: true | false, since: { <action>: when it was turned on } }
// "posts" says WHAT a stage sends; a permission only says whether Test Lab asks first. It never adds to "posts".
// since: a permission covers what is drafted from then on, never what was already waiting.
// The old workflow.posting ('confirm' | 'auto') becomes all off, whatever it said: an upgrade never turns a switch on. A
// project that posted automatically is named once, so the person can turn on what they want.
const ACTIONS = ['defects', 'comment', 'move', 'pr'];
// What the coordinator may ask for that is then sent without a click (requests.js), each off unless the person turned it
// on: no upgrade and no other switch turns one on. coordDone and coordUnreviewed only add to their switch and go off with it.
const COORD = ['coordComment', 'coordUnreviewed', 'coordMove', 'coordDone'];
const NEEDS = { coordUnreviewed: 'coordComment', coordDone: 'coordMove' };
// routine: answer a run's routine question with the default it marks, while auto-run is on (src/product/routine.js). A
// switch like the others, kept and sealed the same way, but nothing it covers leaves the computer: it is not an action,
// automatic posting never turned it on, and it is only there while it is on.
// rules: this project's own rules and safety checks in a run (project-rules.js). Kept and sealed like the others, with the
// pin of the files the person saw when turning it on (pins: every state they approved, the latest first); without a pin it is never on, and it too is only there while it is on.
const SWITCHES = [...ACTIONS, ...COORD, 'routine', 'rules'];
const cleanPin = (x) => { const files = x?.files && typeof x.files === 'object' && !Array.isArray(x.files) ? Object.entries(x.files) : null; return typeof x?.root === 'string' && x.root && files && files.length <= 1000 && files.every(([k, v]) => k.length <= 1000 && /^[0-9a-f]{64}$/.test(v)) && /^[0-9a-f]{64}$/.test(x.meta) ? { root: x.root, files: Object.fromEntries(files), meta: x.meta } : null; };
const cleanPins = (first, l) => { const out = [first]; for (const x of Array.isArray(l) ? l : []) { const p = cleanPin(x); if (p && !out.some((y) => y.meta === p.meta || JSON.stringify([y.root, y.files]) === JSON.stringify([p.root, p.files]))) out.push(p); } return out.slice(0, 20); };
// coordDoneTo: the Done statuses the person picked with coordDone. For the coordinator's requests they may be moved to even
// when they are never-touch; a project run is still kept from them. None picked: the switch does nothing.
const doneTo = (x) => [...new Set(names(x, 20))];
function cleanPermissions(x) {
  const out = Object.fromEntries([...ACTIONS, ...COORD].map((a) => [a, x?.[a] === true])); out.since = {};
  for (const a of [...ACTIONS, ...COORD]) if (out[a]) { const at = x.since?.[a]; if (typeof at === 'string' && !Number.isNaN(Date.parse(at))) out.since[a] = at; else out[a] = false; } // on since when is unknown: off
  for (const [a, on] of Object.entries(NEEDS)) if (out[a] && !out[on]) { out[a] = false; delete out.since[a]; }
  out.coordDoneTo = out.coordDone ? doneTo(x?.coordDoneTo) : [];
  if (x?.routine === true && typeof x.since?.routine === 'string' && !Number.isNaN(Date.parse(x.since.routine))) { out.routine = true; out.since.routine = x.since.routine; }
  if (x?.rules === true && typeof x.since?.rules === 'string' && !Number.isNaN(Date.parse(x.since.rules))) { const pin = cleanPin(x.pin); if (pin) { out.rules = true; out.pin = pin; out.pins = cleanPins(pin, x.pins); out.since.rules = x.since.rules; } }
  return out;
}
// A change the person made: only the named switches move; one that was already on keeps its date.
// pin: the project's checks as the person saw them; it comes from Test Lab beside the change, never in it.
function changePermissions(was, change, { pin = null, at = new Date().toISOString() } = {}) {
  const next = cleanPermissions(was);
  if (typeof change?.rules === 'boolean') { const had = next.pins; delete next.rules; delete next.pin; delete next.pins; delete next.since.rules; const p = change.rules ? cleanPin(pin) : null; if (p) { next.rules = true; next.pin = p; next.pins = cleanPins(p, had); next.since.rules = at; } }
  for (const a of SWITCHES) if (a !== 'rules' && typeof change?.[a] === 'boolean') { if (change[a] && !next[a]) next.since[a] = at; if (!change[a]) delete next.since[a]; next[a] = change[a]; if (a === 'routine' && !change[a]) delete next.routine; }
  // a status picked now counts for what is asked from now on
  if (Array.isArray(change?.coordDoneTo)) { const l = doneTo(change.coordDoneTo); if (next.coordDone && l.some((n) => !next.coordDoneTo.includes(n))) next.since.coordDone = at; next.coordDoneTo = l; }
  return cleanPermissions(next);
}
// Whether Test Lab may do this now, on its own, with something made at madeAt.
function mayAlone(p, action, madeAt) {
  const x = p?.workflow?.permissions;
  if (x?.[action] !== true) return false;
  return Date.parse(madeAt) >= Date.parse(x.since?.[action]);
}
// Whether the coordinator may ask for a move to this Done status without a click (picked, and the switches on).
const donePicked = (p, status) => { const x = p?.workflow?.permissions; const low = (v) => String(v ?? '').trim().toLowerCase(); return x?.coordMove === true && x.coordDone === true && (x.coordDoneTo ?? []).some((n) => low(n) === low(status)); };
// Whether a question asked at askedAt may be answered with its default.
const routineOn = (p, askedAt) => mayAlone(p, 'routine', askedAt);
// The setting in plain words, for the agents and the coordinator's file: what goes out without the person's approval.
const ACTION_WORDS = { defects: 'create bug tickets (each one independently confirmed)', comment: 'post comments on tickets (with their evidence)', move: 'move tickets', pr: 'comment on pull requests' };
function permissionText(p) {
  const x = p?.workflow?.permissions ?? {}; const on = ACTIONS.filter((a) => x[a] === true); const off = ACTIONS.filter((a) => x[a] !== true);
  const inComment = p?.practices?.defects?.mode === 'comment'; const say = (l) => l.map((a) => (a === 'defects' && inComment ? 'create tickets for bugs the ticket assistant or the coordinator proposes (each one independently confirmed)' : ACTION_WORDS[a])).join(', ');
  return `${on.length ? `Test Lab may do these on its own, without asking the owner: ${say(on)}.` : 'Test Lab does nothing in Jira or GitHub on its own.'}${off.length ? ` It waits for the owner's approval to: ${say(off)}.` : ''}${inComment ? ' The bugs a run finds go in the comment here; no tickets are made for them.' : ''} A draft or bug its checks flag always waits.`;
}

// The project with "report bugs in the comment" changed to tickets, the person's choice: of the type it already names, or
// of Jira's own bug type. types: the project's issue types, [{ type, subtask }].
function asTickets(p, types) {
  const d = p.practices.defects; const at = types.find((t) => t.type === d.issueType) ?? (d.issueType ? null : types.find((t) => !t.subtask && /^(bug|defect)s?$/i.test(t.type)));
  if (!at) return { ok: false, error: `${d.issueType ? `Jira has no issue type "${d.issueType}" in this project` : 'Jira has no "Bug" issue type in this project'}. Choose the type under "run setup again" → How you work.` };
  const some = [p.workflow, ...(p.stages ?? [])].some((s) => s.posts?.defects); // no stage sends bugs: the main one does from now on
  return { ok: true, project: { ...p, workflow: some ? p.workflow : { ...p.workflow, posts: { ...p.workflow.posts, defects: true } }, practices: { ...p.practices, defects: { ...d, mode: at.subtask ? 'subtask' : 'issue', issueType: at.type } } } };
}

function cleanStage(x, i) {
  const purpose = pick(x?.purpose, PURPOSES, 'custom');
  return {
    id: /^[a-z0-9]{2,12}$/.test(x?.id ?? '') && x.id !== 'main' ? x.id : `s${i + 1}${crypto.randomBytes(2).toString('hex')}`,
    name: str(x?.name, 60) || `Stage ${i + 2}`, purpose,
    statuses: names(x?.statuses, 10), types: names(x?.types, 20), subtasks: !!x?.subtasks,
    jql: str(x?.jql, 2000), onPass: str(x?.onPass, 80) || null, onFail: str(x?.onFail, 80) || null,
    posts: Object.fromEntries(Object.entries(cleanPosts(x?.posts, purpose === 'prepare' ? { comment: false, defects: false, move: false, pr: false } : POSTS_ALL)).map(([k, v]) => [k, !!v])),
    here: x?.here !== false, environment: str(x?.environment, 40), instructions: str(x?.instructions, 2000),
  };
}

function cleanPractices(x = {}) {
  const d = x.defects ?? {}; const m = x.moves ?? {}; const t = x.testData ?? {}; const c = x.comments ?? {}; const cr = x.credentials ?? {}; const pm = x.preMerge ?? {};
  return {
    // how the team reports a defect: inside the comment, as a sub-task of the ticket, or as its own linked issue
    defects: { mode: pick(d.mode, ['comment', 'subtask', 'issue'], 'comment'), issueType: str(d.issueType, 60), linkType: str(d.linkType, 60) || 'Relates', labels: names(d.labels, 10).map((l) => l.replace(/\s+/g, '-')), template: str(d.template, 3000), attach: d.attach !== false },
    // statuses Test Lab never picks up, comments on or moves, and a label that keeps a ticket out
    moves: { never: names(m.never, 30), skipLabel: str(m.skipLabel, 60).replace(/\s+/g, '-') },
    testData: { mode: pick(t.mode, ['existing', 'create-cleanup', 'create-keep', 'seed'], 'create-cleanup'), prefix: str(t.prefix, 30), seed: str(t.seed, 300), notes: str(t.notes, 2000) },
    credentials: { source: pick(cr.source, ['keychain', 'repo-env', 'other'], 'keychain'), note: str(cr.note, 1000) },
    comments: { maxWords: Math.max(0, Math.min(2000, Number(c.maxWords) || 0)), mention: pick(c.mention, ['none', 'assignee'], 'none'), disclose: str(c.disclose, 200), style: str(c.style, 2000) },
    preMerge: { where: pick(pm.where, ['none', 'preview', 'local'], 'none'), previewUrl: str(pm.previewUrl, 300), codeRepos: list(pm.codeRepos, 6).map((r) => str(r, 1000)).filter(Boolean), start: str(pm.start, 300) },
    github: { prComments: !!x.github?.prComments },
  };
}

// permissions come only from the store below (what the person set), never from the project that is handed in
function clean(p, old = {}, permissions = null) {
  const wf = p.workflow ?? {};
  const out = {
    id: old.id ?? crypto.randomBytes(5).toString('hex'),
    createdAt: old.createdAt ?? new Date().toISOString(),
    name: str(p.name, 80) || str(p.jira?.projectKey, 20) || 'Project',
    repo: str(p.repo, 1000),
    jira: { site: str(p.jira?.site, 200).replace(/^https?:\/\//, '').replace(/\/.*$/, ''), email: str(p.jira?.email, 200), projectKey: str(p.jira?.projectKey, 30).toUpperCase() },
    workflow: {
      trigger: list(wf.trigger, 10).map((s) => str(s, 80)).filter(Boolean),
      types: list(wf.types, 20).map((s) => str(s, 80)).filter(Boolean),
      assignedTo: ['anyone', 'me'].includes(wf.assignedTo) || /^field:customfield_\d{1,8}$/.test(wf.assignedTo ?? '') ? wf.assignedTo : 'anyone',
      onPass: str(wf.onPass, 80) || null, onFail: str(wf.onFail, 80) || null,
      permissions: cleanPermissions(permissions),
      pollMinutes: Math.max(2, Math.min(120, Number(wf.pollMinutes) || 10)),
      jql: str(wf.jql, 2000), // the person's own pickup query; empty means the generated one
      name: str(wf.name, 60) || 'Test',
      posts: Object.fromEntries(Object.entries(cleanPosts(wf.posts, POSTS_ALL)).map(([k, v]) => [k, !!v])),
      environment: str(wf.environment, 40),
    },
    // stages besides the main one, in the order the person listed them; the first whose query finds a ticket takes it
    stages: list(p.stages, 8).map(cleanStage),
    practices: cleanPractices(p.practices),
    filters: list(p.filters, 20).map((f) => ({ name: str(f?.name, 60), jql: str(f?.jql, 2000) })).filter((f) => f.name && f.jql),
    environments: list(p.environments, 10).map((e) => ({ name: str(e?.name, 40), url: str(e?.url, 300), envFile: /^\.env[\w.-]*$/.test(str(e?.envFile, 80)) ? str(e.envFile, 80) : '' })).filter((e) => e.name && /^https?:\/\/\S+$/.test(e.url)),
    accounts: list(p.accounts, 20).map((a) => ({ label: str(a?.label, 60), username: str(a?.username, 200), env: str(a?.env, 40).toUpperCase().replace(/[^A-Z0-9_]/g, '_') })).filter((a) => a.label && a.username),
    team: list(p.team, 2000).map((t) => ({ accountId: str(t?.accountId, 100), name: str(t?.name, 120), role: ['tester', 'developer', 'other'].includes(t?.role) ? t.role : 'other' })).filter((t) => t.accountId),
    agent: { model: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2'].includes(p.agent?.model) ? p.agent.model : 'claude-opus-5-5', budgetUsd: Number(p.agent?.budgetUsd) > 0 ? Math.max(1, Math.min(200, Number(p.agent.budgetUsd))) : 0, autonomy: pick(p.agent?.autonomy, ['supervised', 'auto', 'autonomous'], 'auto') },
    notes: str(p.notes, 4000),
    // the name the team uses for its test environment (Settings → Project); empty: the first environment's name
    testEnv: str(p.testEnv, 40),
    // Custom properties for integrations (platform API keys, hosts, flags). Secret values are kept in the vault, never here.
    properties: list(p.properties, 40).map((x) => { const secret = !!x?.secret; return { name: str(x?.name, 60).toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/^[^A-Z_]+/, ''), description: str(x?.description, 300), secret, value: secret ? '' : str(x?.value, 2000) }; }).filter((x) => x.name),
  };
  out.accounts.forEach((a, i) => { if (!a.env) a.env = `TEST_ACCOUNT_${i + 1}`; });
  return out;
}

// Names a run's environment needs for itself.
const RESERVED = /^(ANTHROPIC_|CLAUDE_|ACHILLES_|ELECTRON_|NODE_|NPM_CONFIG_|TEST_LAB_)|^(PATH|HOME|USER|SHELL|TMPDIR|TEMP|TMP|PWD|LANG|DEBUG)$/;

function problems(p) {
  const out = [];
  if (!p.jira.site) out.push('The Jira site is missing');
  if (!p.jira.email) out.push('The Jira e-mail is missing');
  if (!p.jira.projectKey) out.push('No Jira project is chosen');
  if (!p.workflow.trigger.length && !p.workflow.jql) out.push('Choose the status where tickets wait for testing');
  const taken = new Set(p.accounts.flatMap((a) => [`${a.env}_USERNAME`, `${a.env}_PASSWORD`]));
  const seen = new Set();
  for (const x of p.properties ?? []) {
    if (RESERVED.test(x.name)) out.push(`The property name ${x.name} is used by Test Lab or the system; choose another`);
    else if (taken.has(x.name)) out.push(`The property name ${x.name} is already used by a test account`);
    else if (seen.has(x.name)) out.push(`The property name ${x.name} appears twice`);
    seen.add(x.name);
  }
  const allNames = new Set();
  for (const st of allStages(p)) {
    if (allNames.has(st.name.toLowerCase())) out.push(`Two stages are called "${st.name}"`);
    allNames.add(st.name.toLowerCase());
    if (st.id !== 'main' && !st.statuses.length && !st.jql) out.push(`Stage "${st.name}": choose the status it picks tickets up in, or write its query`);
    for (const to of [st.onPass, st.onFail]) if (to && p.practices.moves.never.includes(to)) out.push(`Stage "${st.name}" would move tickets to "${to}", which is on the never-touch list`);
  }
  const d = p.practices.defects;
  if (d.mode !== 'comment' && !d.issueType) out.push('Choose the issue type defects are filed as');
  if (p.practices.preMerge.where === 'preview') { const bad = previewUrlProblem(p.practices.preMerge.previewUrl); if (bad) out.push(bad); }
  if (!p.repo) out.push('Choose the folder with the application or its tests');
  else { try { if (!fs.statSync(p.repo).isDirectory()) out.push('The project folder is not a folder'); } catch { out.push('The project folder does not exist'); } }
  return out;
}

// seal: where the person's permissions are kept out of reach of anything that can write a file ({ get(id), set(id, text),
// delete(id) }; the app uses the keychain-backed vault). projects.json shows them too, but a switch counts as on only
// when both say so: editing the file gives Test Lab no permission. Without a seal the file is taken.
function createProjects({ file, seal = null }) {
  const raw = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return { active: j.active ?? null, projects: Array.isArray(j.projects) ? j.projects : [] }; } catch { return { active: null, projects: [] }; } };
  const write = (all) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(all, null, 2)); fs.renameSync(tmp, file); noteRules(all); };
  const sealed = new Map(); // id -> permissions, read from the seal once
  const sealOf = (id) => {
    if (!sealed.has(id)) { let x = null; try { x = JSON.parse(seal.get(id)); } catch { x = null; } sealed.set(id, x?.project === id ? cleanPermissions(x) : null); } // another project's seal counts for nothing
    return sealed.get(id);
  };
  const setSeal = (id, perms) => { if (!seal) return; seal.set(id, JSON.stringify({ ...perms, project: id })); sealed.set(id, cleanPermissions(perms)); };
  const both = (a, b) => cleanPermissions({ ...b, ...Object.fromEntries(SWITCHES.map((k) => [k, a[k] && b[k]])), coordDoneTo: a.coordDoneTo.filter((n) => b.coordDoneTo.includes(n)) });
  function permissionsOf(p) {
    const said = cleanPermissions(p.workflow?.permissions);
    if (!seal || !SWITCHES.some((a) => said[a])) return said; // all off: nothing to confirm (and no keychain read)
    return both(said, sealOf(p.id) ?? cleanPermissions(null));
  }
  // The never-touch statuses and the skip label as they were when Test Lab started, or as the person saved them since: an
  // edit of the file while Test Lab runs changes neither.
  const moves = new Map(); const movesOf = (p) => { if (!moves.has(p.id)) moves.set(p.id, structuredClone(p.practices?.moves ?? null)); return moves.get(p.id); };
  const read = () => { const all = raw(); return { ...all, projects: all.projects.map((p) => { const { posting, ...workflow } = p.workflow ?? {}; const m = movesOf(p); return { ...p, workflow: { ...workflow, permissions: permissionsOf(p) }, ...(p.practices || m ? { practices: { ...p.practices, ...(m ? { moves: structuredClone(m) } : {}) } } : {}) }; }) }; };
  // The projects whose own rules are on, kept beside the file: an older Test Lab does not know that switch and drops it when
  // any switch is changed there. Coming back from it, the person is told once (rulesLost). It is a memory, not a permission.
  const onFile = path.join(path.dirname(file), 'rules-on.json'); const rulesLost = []; const rulesOn = (all) => all.projects.filter((p) => cleanPermissions(p.workflow?.permissions).rules).map((p) => p.id).sort(); let noted = null;
  const noteRules = (all) => { const ids = JSON.stringify(rulesOn(all)); if (ids === noted) return; try { if (ids === '[]' && !fs.existsSync(onFile)) { noted = ids; return; } const tmp = `${onFile}.${process.pid}.tmp`; fs.writeFileSync(tmp, ids); fs.renameSync(tmp, onFile); noted = ids; } catch { /* a full disk: at the next change or start */ } };
  const askAgain = []; // projects that posted automatically before there were permissions: the person is told once
  // Projects saved before there were permissions, once, when Test Lab starts: all off. A file made to look like one gains
  // nothing by it, with or without its seal.
  (function migrate() {
    const all = raw(); let changed = false;
    for (const p of all.projects) {
      if (p.workflow?.permissions && typeof p.workflow.permissions === 'object') continue;
      const { posting, ...workflow } = p.workflow ?? {}; const perms = cleanPermissions(null);
      p.workflow = { ...workflow, permissions: perms }; changed = true; if (posting === 'auto') askAgain.push({ id: p.id, name: p.name });
      try { setSeal(p.id, perms); } catch { /* no keychain now: the file alone holds them off */ }
    }
    if (changed) try { write(all); } catch (err) { if (err.code !== 'ENOSPC') throw err; } // a full disk: done at the next start; without permissions in the file nothing goes alone
  }());
  { const all = raw(); let was = []; try { was = JSON.parse(fs.readFileSync(onFile, 'utf8')); } catch { /* the first start that keeps it */ } const on = rulesOn(all); if (Array.isArray(was)) for (const p of all.projects) if (was.includes(p.id) && !on.includes(p.id)) rulesLost.push({ id: p.id, name: p.name }); noteRules(all); } // as the file says it: a keychain that is locked now is no older Test Lab
  read(); // from here on the never-touch list is this one
  return {
    askAgain, rulesLost,
    all: () => read(),
    get: (id) => read().projects.find((p) => p.id === id) ?? null,
    active() { const a = read(); return a.projects.find((p) => p.id === a.active) ?? a.projects[0] ?? null; },
    // permissions: the switches the person changed with this save ({ defects: true }); anything the project itself says
    // about permissions is ignored, so no other save can give one
    save(input, { permissions = null, pin = null } = {}) {
      const all = read();
      const old = input.id ? all.projects.find((p) => p.id === input.id) : null;
      const perms = changePermissions(old?.workflow.permissions, permissions, { pin });
      const p = clean(input, old ?? {}, perms);
      const bad = problems(p);
      if (bad.length) return { ok: false, problems: bad };
      if (!old || permissions) { try { setSeal(p.id, perms); } catch (err) { if (SWITCHES.some((a) => perms[a])) return { ok: false, problems: [`The permissions could not be kept safely, so nothing was saved: ${err.message}`] }; } }
      if (old) all.projects[all.projects.indexOf(old)] = p; else all.projects.push(p);
      all.active = p.id; moves.set(p.id, structuredClone(p.practices.moves)); write(all);
      return { ok: true, project: p };
    },
    // one switch, set by the person: nothing else of the project is read or checked again. Turning one off always works,
    // even when the seal cannot be written (the file alone holds it off).
    setPermissions(id, change, { pin = null } = {}) {
      const all = read(); const p = all.projects.find((x) => x.id === id); if (!p) return { ok: false, error: 'No such project' };
      const was = p.workflow.permissions; const perms = changePermissions(was, change, { pin });
      try { setSeal(id, perms); } catch (err) { if (SWITCHES.some((a) => perms[a] && !was[a])) return { ok: false, error: `The permission could not be kept safely, so it stays off: ${err.message}` }; }
      p.workflow.permissions = perms; write(all);
      return { ok: true, project: p };
    },
    setActive(id) { const all = read(); if (all.projects.some((p) => p.id === id)) { all.active = id; write(all); } },
    remove(id) { const all = read(); all.projects = all.projects.filter((p) => p.id !== id); if (all.active === id) all.active = all.projects[0]?.id ?? null; write(all); try { seal?.delete(id); } catch { /* no keychain */ } sealed.delete(id); moves.delete(id); },
  };
}

// The JQL the pipeline polls with, from the workflow the person confirmed.
function generatedJql(p) {
  const q = (s) => `"${String(s).replace(/["\\]/g, '')}"`;
  const parts = [`project = ${q(p.jira.projectKey)}`, `status in (${p.workflow.trigger.map(q).join(', ')})`];
  if (p.workflow.types.length) parts.push(`issuetype in (${p.workflow.types.map(q).join(', ')})`);
  if (p.workflow.assignedTo === 'me') parts.push('assignee = currentUser()');
  else if (/^field:customfield_(\d+)$/.test(p.workflow.assignedTo)) parts.push(`cf[${p.workflow.assignedTo.match(/(\d+)$/)[1]}] = currentUser()`);
  return `${parts.join(' AND ')} ORDER BY updated ASC`;
}

// The vault name of a Jira token for one site and e-mail.
const tokenName = (site, email) => `jira:${String(site).toLowerCase()}:${String(email).toLowerCase()}`.replace(/[^a-z0-9:_.-]/g, '_').slice(0, 120);

const triggerJql = (p) => p.workflow.jql || generatedJql(p);

// Every stage the project has, the main one first, in one shape.
function allStages(p) {
  const wf = p.workflow;
  return [{ id: 'main', name: wf.name || 'Test', purpose: 'test', statuses: wf.trigger, types: wf.types, subtasks: false, jql: wf.jql, onPass: wf.onPass, onFail: wf.onFail, posts: wf.posts ?? POSTS_ALL, here: true, environment: wf.environment ?? '', instructions: '' }, ...(p.stages ?? [])];
}
// The query one stage polls with. The never-touch statuses and the skip label are excluded from every query.
function stageJql(p, st) {
  const q = (s) => `"${String(s).replace(/["\\]/g, '')}"`;
  const pr = p.practices ?? cleanPractices();
  let base;
  if (st.id === 'main') base = triggerJql(p).replace(/\s+ORDER BY[\s\S]*$/i, '');
  else if (st.jql) base = st.jql.replace(/\s+ORDER BY[\s\S]*$/i, '');
  else {
    const parts = [`project = ${q(p.jira.projectKey)}`, `status in (${st.statuses.map(q).join(', ')})`];
    if (st.types.length) parts.push(`issuetype in (${st.types.map(q).join(', ')})`);
    if (p.workflow.assignedTo === 'me') parts.push('assignee = currentUser()');
    else if (/^field:customfield_(\d+)$/.test(p.workflow.assignedTo)) parts.push(`cf[${p.workflow.assignedTo.match(/(\d+)$/)[1]}] = currentUser()`);
    base = parts.join(' AND ');
  }
  const extra = [];
  if (pr.moves.never.length) extra.push(`status not in (${pr.moves.never.map(q).join(', ')})`);
  if (pr.moves.skipLabel) extra.push(`(labels is EMPTY OR labels not in (${q(pr.moves.skipLabel)}))`);
  return `${extra.length ? `(${base}) AND ${extra.join(' AND ')}` : base} ORDER BY updated ASC`;
}

// what the lanes, hints and messages call the project's test environment
const testEnvName = (p) => String(p?.testEnv ?? '').trim() || p?.environments?.find((e) => e?.name)?.name || 'test env';

module.exports = { asTickets, testEnvName, createProjects, clean, problems, previewUrlProblem, triggerJql, generatedJql, tokenName, allStages, stageJql, cleanPractices, PURPOSES, ACTIONS, SWITCHES, routineOn, cleanPermissions, changePermissions, mayAlone, donePicked, permissionText };
