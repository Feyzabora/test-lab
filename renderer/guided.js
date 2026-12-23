/* The guided setup's page: one list to approve (what is ready, what Test Lab would do, what only the person can do, the
   trial), the steps while they run, and the result. It is opened by the person only: from the setup's Review, Settings →
   Coordinator, or the reminder of one that was not finished. src/guided does the work; this page sends names of steps. */
'use strict';

const guide = { pid: null, view: null, busy: null, error: null, off: new Set(), open: new Set(), info: {}, from: null, copied: null, health: null };
const guidedApi = () => window.lab.guided;

/* ---------- where it is offered ---------- */
async function refreshGuided() {
  const pid = studio.pid ?? studio.data?.projects?.[0]?.id ?? ''; const was = JSON.stringify(guide.info); guide.info = await guidedApi().info(pid);
  if (was === JSON.stringify(guide.info)) return; if (studio.open) renderStudio(); if (sheet.mode === 'settings') renderSheet();
}
// the setup's Review: a switch, off unless the person turns it on here
function guidedChoice(b) {
  if (!guide.info.used) return '';
  return `<div class="s-note" id="guided-choice"><div class="perm"><button type="button" class="toggle ${b.guided ? 'on' : ''}" data-guided="choose" aria-pressed="${b.guided ? 'true' : 'false'}" aria-label="Let the coordinator set this up" aria-describedby="guided-choice-d"><span class="sw" aria-hidden="true"></span><span class="pw-on">${b.guided ? 'on' : 'off'}</span></button>
    <div><b>Let the coordinator set this up</b><div class="dim" id="guided-choice-d">Test Lab checks what this computer needs and shows you one list. Nothing is installed or changed until you approve it.</div></div></div></div>`;
}
const guidedRow = () => (guide.info.used && studio.data?.projects?.length ? `<div class="kvrow"><span class="dim">Set up</span><span><button type="button" class="btn" data-guided="open">${guide.info.unfinished ? 'go on with the setup' : 'let the coordinator set this up'}</button> <span class="dim">Checks this computer and shows you a list first.</span></span></div>` : '');
// on Projects, only when one was started and not finished
function guidedNote() {
  const u = guide.info.used && !studio.builder ? guide.info.unfinished : null; if (!u) return '';
  return `<div class="s-note coord-ask" id="guided-note" role="status"><div class="ca-text"><b>The setup is not finished.</b> ${esc(u.title ? `It stopped at step ${u.at} of ${u.of}: ${u.title}.` : 'The trial is left.')}</div><span class="frow2"><button class="btn primary" data-guided="open">go on</button></span></div>`;
}

/* ---------- the page ---------- */
async function openGuided(pid) {
  if (!pid) return; Object.assign(guide, { pid, view: null, busy: 'check', error: null, off: new Set(), open: new Set(), copied: null, health: null, from: document.activeElement?.closest?.('#studio') ? document.activeElement.id || null : null });
  if (sheet.mode) closeSheet(); renderGuided(); $('#guided .x')?.focus(); guide.health = await healthKey(); await guidedDo('check', () => guidedApi().open(pid));
}
function closeGuided() { guide.pid = null; guide.view = null; renderGuided(); refreshGuided(); ($(guide.from ? `#${CSS.escape(guide.from)}` : '#guided-note button') ?? $('#gear'))?.focus({ preventScroll: true }); }
async function guidedDo(name, fn) {
  const pid = guide.pid; guide.busy = name; guide.error = null; renderGuided(); const r = await fn(); if (guide.pid !== pid) return;
  guide.busy = null; if (r?.ok === false) guide.error = r.error ?? 'That did not work.'; await loadGuided();
}
async function loadGuided() { const pid = guide.pid; if (!pid) return; const v = await guidedApi().view(pid); if (guide.pid !== pid) return; guide.view = v; if (v.note && v.note === guide.error) guide.error = null; renderGuided(); }

const guidedCmds = (l) => (l?.length ? `<div class="g-cmds">${l.map((c) => `<code>${esc(c)}</code>`).join('')}</div>` : '');
const guidedTick = (x) => `<input type="checkbox" id="g-${esc(x.id)}" data-guided-item="${esc(x.id)}" ${guide.off.has(x.id) ? '' : 'checked'} aria-describedby="g-${esc(x.id)}-d">`;
function guidedTodo(x) {
  const lacks = (x.needs ?? []).some((n) => guide.off.has(n));
  return `<div class="g-item">${guidedTick(x)}<div id="g-${esc(x.id)}-d"><label for="g-${esc(x.id)}"><b>${esc(x.title)}</b></label>${x.from ? ' <span class="faint">suggested by the coordinator</span>' : ''}${x.detail ? `<div class="dim">${esc(x.detail)}</div>` : ''}${guidedCmds(x.shown)}
    ${x.where ? `<div class="faint">In ${esc(x.where)}</div>` : ''}${(x.changes ?? []).length ? `<div class="dim">Changes: ${x.changes.map(esc).join('; ')}</div>` : ''}${lacks ? '<div class="g warn">Needs the dependencies, which you left out.</div>' : ''}</div></div>`;
}
// what only the person can do, each with its button
function guidedPerson(x) {
  const go = x.action === 'trust' ? '<button class="btn" data-chat="allow-ask">let it use the folder…</button>' : x.action === 'start' ? '<button class="btn" data-chat="start">start the coordinator</button>' : x.action === 'restart' ? '<button class="btn" data-chat="restart">restart the coordinator</button>'
    : x.action === 'again' ? '<button class="btn" data-guided="go">try again</button>' : x.action === 'list' ? '<button class="btn" data-guided="recheck">back to the list</button>' : '';
  const copy = x.command || x.names ? `<button class="btn" data-guided="copy" data-id="${esc(x.id)}">${guide.copied === x.id ? 'copied' : x.names ? `copy the name${x.names.length === 1 ? '' : 's'}` : 'copy'}</button>` : '';
  return `<div class="g-item me" data-guided-person="${esc(x.id)}"><span class="g warn" aria-hidden="true">•</span><div><b>${esc(x.title)}</b>${x.from ? ' <span class="faint">suggested by the coordinator · do this yourself</span>' : ''}${x.detail ? `<div class="dim">${esc(x.detail)}</div>` : ''}${guidedCmds(x.command ? [x.command] : x.names)}</div>
    <span class="g-act">${go}${copy}${x.link ? `<button class="btn" data-guided="link" data-href="${esc(x.link)}">open the page</button>` : ''}${x.from ? `<button class="btn" data-guided="did" data-id="${esc(x.id)}">done</button>` : ''}</span></div>`;
}
const guidedReady = (l) => (l.length ? `<section class="sgroup"><h3>Ready</h3>${l.map((x) => `<div class="g-item"><span class="g pass" aria-hidden="true">✓</span><div><b>${esc(x.title)}</b> <span class="dim">${esc(x.detail)}</span></div></div>`).join('')}</section>` : '');
const guidedMine = (l, title = 'Only you can do') => (l.length ? `<section class="sgroup"><h3>${title}</h3>${l.map(guidedPerson).join('')}</section>` : '');
const guidedSaid = (v) => (v.reading ? '<p class="dim" role="status">The coordinator is reading the project\'s setup notes. You do not have to wait for it.</p>' : v.said ? `<p class="dim">The coordinator, on the project's setup notes: ${esc(v.said)}</p>` : '');
function guidedPlan(v) {
  const { ready, todo, person, trial } = v.plan;
  return `${v.note ? `<div class="s-warn">${esc(v.note)}</div>` : ''}${guidedSaid(v)}
    ${todo.length ? `<section class="sgroup"><h3>Test Lab will do</h3>${todo.map(guidedTodo).join('')}</section>` : ''}${guidedMine(person)}
    <section class="sgroup"><h3>Then a small trial</h3><p class="dim">It writes nothing to Jira, places no order and opens no environment.</p>${trial.map(guidedTodo).join('')}</section>${guidedReady(ready)}`;
}
const GUIDED_MARK = { waiting: ['idle', '·', 'waiting'], running: ['run', '…', 'running'], done: ['pass', '✓', 'done'], failed: ['fail', '✕', 'failed'], skipped: ['warn', '–', 'skipped'], 'left out': ['idle', '–', 'left out'] };
function guidedStep(x, v) {
  const [cls, sign, word] = GUIDED_MARK[x.state] ?? GUIDED_MARK.waiting; const out = x.out ?? [];
  return `<div class="g-item" data-guided-step="${esc(x.id)}" data-state="${esc(x.state)}"><span class="g ${cls}" aria-hidden="true">${sign}</span><div><b>${esc(x.title)}</b> <span class="faint">${word}</span>${x.reason ? `<div class="${x.state === 'failed' ? 'g fail' : 'dim'}">${esc(x.reason)}</div>` : ''}
    ${x.asking ? '<div class="dim" role="status">Asking the coordinator…</div>' : x.said ? `<div class="g-said"><span class="faint">The coordinator:</span> ${esc(x.said)}</div>` : ''}
    ${out.length ? `<details data-guided-out="${esc(x.id)}" ${guide.open.has(x.id) || x.state === 'running' ? 'open' : ''}><summary class="dim">what it printed</summary><pre>${esc(out.slice(x.state === 'running' ? -8 : -60).join('\n'))}</pre></details>` : ''}</div>
    ${x.state === 'failed' && v.phase !== 'running' && !x.asking && !x.said && v.canAsk && x.action !== 'try' ? `<span class="g-act"><button class="btn" data-guided="explain" data-id="${esc(x.id)}">ask the coordinator why</button></span>` : ''}</div>`;
}
const guidedSteps = (v) => `<section class="sgroup"><h3>${v.phase === 'running' ? 'Setting up' : 'Steps'}</h3>${v.steps.map((x) => guidedStep(x, v)).join('')}</section>`;
function guidedBody(v) {
  if (!v || (!v.plan && v.phase !== 'running') || (guide.busy === 'check' && !v.plan)) return `<p class="dim" role="status">${guide.error ? '' : 'Checking this computer. Nothing is changed.'}</p>`;
  if (v.phase === 'running') return `<p class="dim" role="status">${v.more ? 'The coordinator is reading the project\'s setup notes.' : 'You can leave this page; it goes on.'}</p>${guidedSteps(v)}`;
  if (v.phase === 'stopped') return `<p class="dim">It stopped at the step below. What is done stays done.</p>${guidedSteps(v)}${guidedMine((v.plan?.person ?? []).filter((x) => x.from), 'Suggested by the coordinator')}`;
  if (v.phase === 'done') return `<div class="g-result" data-guided-done="${v.result.ready ? 'ready' : 'left'}" role="status"><b class="${v.result.ready ? 'g pass' : ''}">${v.result.ready ? 'Ready.' : `${v.result.left.length} thing${v.result.left.length === 1 ? ' is' : 's are'} left.`}</b> ${v.result.ready ? (v.result.untried.length ? `Not tried: ${esc(v.result.untried.join('; '))}.` : 'Everything on the list is there and the trial worked.') : 'The rest is done.'}</div>${guidedMine(v.result.left, 'Left')}${guidedSteps(v)}`;
  return guidedPlan(v);
}
function guidedFoot(v) {
  const b = (act, label, cls = '') => `<button class="btn ${cls}" data-guided="${act}" ${guide.busy ? 'disabled' : ''}>${label}</button>`; if (!v) return ''; const items = v.plan ? guidedItems(v) : [];
  if (v.phase === 'running') return `<span class="grow"></span>${b('stop', 'stop', 'danger')}`;
  if (v.phase === 'stopped') return `<span class="note">What you approved still counts.</span><span class="grow"></span>${b('recheck', 'back to the list')}${b('go', 'try again', 'primary')}`;
  if (v.phase === 'done') return `<span class="grow"></span>${b('recheck', 'check again')}${b('close', 'close', v.result.ready ? 'primary' : '')}`;
  const n = v.plan ? items.filter((id) => v.plan.todo.some((x) => x.id === id)).length : 0;
  return v.plan ? `<span class="note">Nothing changes before you approve.</span><span class="grow"></span>${b('recheck', guide.busy === 'check' ? 'checking…' : 'check again')}<button class="btn primary" data-guided="approve" ${guide.busy || !items.length ? 'disabled' : ''}>${n ? `approve and do ${n === 1 ? 'this step' : `these ${n} steps`}` : 'run the trial'}</button>` : '';
}
const guidedItems = (v) => [...v.plan.todo, ...v.plan.trial].map((x) => x.id).filter((id) => !guide.off.has(id));
function renderGuided() {
  const el = $('#guided'); const on = !!guide.pid; el.hidden = !on; $('#studio').inert = on; if (!on) { el.innerHTML = ''; return; }
  const v = guide.view; const name = studio.data?.projects?.find((p) => p.id === guide.pid)?.name ?? '';
  // a redraw keeps the focus and what was unfolded
  const a = el.contains(document.activeElement) ? document.activeElement : null; const k = a && (a.id ? `#${CSS.escape(a.id)}` : a.closest('details') ? `[data-guided-out="${CSS.escape(a.closest('details').dataset.guidedOut)}"] summary` : [...a.attributes].filter((x) => x.name.startsWith('data-')).map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join('')); const top = el.scrollTop;
  el.innerHTML = `<div class="s-card"><div class="s-head"><h2>Set up ${esc(name)}</h2><button class="x" data-guided="close" aria-label="Close the setup">esc ✕</button></div>${guide.error ? `<div class="g fail g-err" role="alert">${esc(guide.error)}</div>` : ''}<div class="s-body">${guidedBody(v)}</div><div class="s-foot">${guidedFoot(v)}</div></div>`;
  el.scrollTop = top; if (a) (k && el.querySelector(k) || el.querySelector('.s-foot .btn.primary:not([disabled])') || el.querySelector('.x'))?.focus({ preventScroll: true });
}

/* ---------- events ---------- */
document.addEventListener('click', (e) => { const d = e.target.closest?.('#guided summary')?.parentElement; if (d) guide.open[d.open ? 'delete' : 'add'](d.dataset.guidedOut); }); // before the browser unfolds it
document.addEventListener('change', (e) => { const id = e.target?.dataset?.guidedItem; if (!id) return; guide.off[e.target.checked ? 'delete' : 'add'](id); renderGuided(); });
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-guided]'); if (!b || b.disabled) return; const a = b.dataset.guided; const { pid } = guide; const { id } = b.dataset;
  if (a === 'choose') { studio.builder.guided = !studio.builder.guided; renderStudio(); $('#guided-choice button')?.focus({ preventScroll: true }); }
  else if (a === 'open') openGuided((sheet.mode && typeof sheetProject === 'function' ? sheetProject()?.id : null) ?? studio.pid ?? studio.data?.projects?.[0]?.id);
  else if (a === 'close') closeGuided();
  else if (a === 'approve') guidedDo('approve', () => guidedApi().approve(pid, { fingerprint: guide.view.plan.fingerprint, items: guidedItems(guide.view) }));
  else if (a === 'recheck') guidedDo('check', () => guidedApi().recheck(pid));
  else if (['go', 'stop'].includes(a)) guidedDo(a, () => guidedApi()[a](pid));
  else if (['explain', 'did'].includes(a)) guidedDo(a, () => guidedApi()[a](pid, id));
  else if (a === 'copy') { const r = await guidedApi().copy(pid, id); guide.copied = r.ok ? id : null; renderGuided(); }
  else if (a === 'link') window.lab.openExternal(b.dataset.href);
});
// while it is open the keyboard is its own: Esc closes it, no shortcut of the page under it runs
window.addEventListener('keydown', (e) => {
  if (!guide.pid || document.querySelector('#overlay .dialog, #coord-dialog') || e.target?.closest?.('#chat, #chat-console, #top')) return;
  e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); closeGuided(); }
}, true);
window.lab.onGuided(({ pid }) => { if (pid === guide.pid) loadGuided(); else refreshGuided(); });
// the coordinator started, stopped or was allowed its folder: what is offered and the list on screen follow (called when
// the coordinator's health is read, studio.js; more often while the page is open)
// list: what the list depends on; down: what the result and the steps say besides
const healthKey = async () => { const h = await window.lab.loopStatus(); return { list: JSON.stringify([h?.coordinator?.job ?? null, !!h?.workspaceTrusted]), down: h?.status === 'down' }; };
async function followHealth() {
  await refreshGuided(); if (!['plan', 'stopped', 'done'].includes(guide.view?.phase)) return; const now = await healthKey(); if (!guide.pid || guide.busy) return; const was = guide.health; guide.health = now; if (!was) return; const list = was.list !== now.list;
  if (guide.view?.phase === 'plan') { if (list) guidedDo('check', () => guidedApi().recheck(guide.pid)); } else if (list || was.down !== now.down) guidedApi().refresh(guide.pid); // the page is drawn again when it has been read (onGuided)
}
setInterval(() => { if (guide.pid) followHealth(); }, 3000);
