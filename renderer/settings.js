/* Settings and onboarding. Secret values are never sent to this window: a secret field only knows
   whether something is saved, and what you type goes straight to the main process on Save. */
'use strict';

const sheet = { mode: null, data: null, step: 0, values: {}, target: null, note: null, busy: false, jiraTest: null };
let ONBOARD_STEPS = ['welcome', 'machine', 'atlassian', 'accounts', 'services', 'finish'];

async function openSettings() { Object.assign(sheet, { mode: 'settings', values: {}, note: null, jiraTest: null, envEdit: null, envNote: null, jira: null }); await loadAppInfo(); await reloadSheet(); }
async function loadAppInfo() { const st = await window.lab.studio.state(); sheet.projects = st.projects ?? []; sheet.studio = st; sheet.app = await window.lab.appInfo(); }
async function openOnboarding() { Object.assign(sheet, { mode: 'onboarding', step: 0, values: {}, note: null, jiraTest: null }); await reloadSheet(); }
function closeSheet() { sheet.mode = null; renderSheet(); }
// Settings → App: the version, what runs use, and Achilles with its auto-update switch
function appHtml() {
  const a = sheet.studio?.achilles; const e = sheet.studio?.engine; const v = sheet.app?.version ?? '?';
  return `<section class="sgroup" data-group="app"><h3>App</h3>
    <div class="kvrow"><span class="dim">Version</span><span>Test Lab ${esc(v)}</span></div>
    <div class="kvrow"><span class="dim">Runs use</span><span>${sheet.studio?.demo ? 'the demo engine' : e?.mode === 'api-key' ? 'an API key' : `Claude Code${e?.claude?.plan ? ` · ${esc(e.claude.plan)} plan` : ''}`}${sheet.studio?.canRun === false ? ' <span class="g warn">not ready</span>' : ''}</span></div>
    ${a ? `<div class="kvrow"><span class="dim">Achilles</span><span>${esc(a.version)}${a.needsApp ? ' <span class="g warn">a newer one needs a Test Lab update</span>' : ''}</span><button type="button" class="toggle ${a.auto ? 'on' : ''}" data-sheet="achilles-auto" aria-pressed="${a.auto ? 'true' : 'false'}" title="Achilles is checked for a newer release each time Test Lab starts"><span class="sw" aria-hidden="true"></span>auto-update</button></div>` : ''}</section>`;
}
async function reloadSheet() { sheet.data = await window.lab.settings(sheet.target); sheet.target = sheet.data.target; ONBOARD_STEPS = ['welcome', ...sheet.data.groups.map((g) => g.id), 'finish']; renderSheet(); }

function fieldHtml(f) {
  const typed = sheet.values[f.id];
  const dot = `<span class="g ${f.set ? 'pass' : f.optional ? 'idle' : 'warn'}" title="${f.set ? 'saved' : 'not set'}">${f.set ? '●' : '○'}</span>`;
  let input;
  if (f.options) {
    const cur = typed ?? f.value;
    input = `<span class="sel"><select data-field="${esc(f.id)}"><option value="">choose…</option>${f.options.map((o) => `<option ${cur === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>${icon('chevron')}</span>`;
  } else if (f.secret) {
    input = `<input type="password" data-field="${esc(f.id)}" value="${esc(typed ?? '')}" placeholder="${f.set ? 'saved · leave empty to keep it' : 'not set'}" autocomplete="off" spellcheck="false">`;
  } else {
    input = `<input type="text" data-field="${esc(f.id)}" value="${esc(typed ?? f.value)}" placeholder="${f.optional ? 'optional' : 'not set'}" autocomplete="off" spellcheck="false">${f.folder ? `<button class="btn" data-sheet="browse" data-for="${esc(f.id)}">browse…</button>` : ''}`;
  }
  return `<label class="field"><span class="fl">${dot}${esc(f.label)}${f.optional ? ' <span class="faint">optional</span>' : ''}</span><span class="fi">${input}</span>${f.hint ? `<span class="fh">${esc(f.hint)}</span>` : ''}</label>`;
}

function groupHtml(g, { withAsk = false } = {}) {
  const jira = g.id === 'atlassian';
  const t = sheet.jiraTest;
  return `<section class="sgroup" data-group="${esc(g.id)}">
    <h3>${esc(g.title)}</h3>
    <p class="dim">${esc(g.intro)}</p>
    ${withAsk && g.ask ? `<div class="ask"><b>Where to get this.</b> ${esc(g.ask)}${g.link ? ` <a data-ext="${esc(g.link)}">open the page ↗</a>` : ''}</div>` : ''}
    ${g.fields.map(fieldHtml).join('')}
    ${jira ? `<div class="frow2"><button class="btn" data-sheet="test-jira">test sign-in</button>${t ? `<span class="${t.ok ? 'g pass' : 'g fail'}" style="width:auto">${t.ok ? `✓ signed in as ${esc(t.name)}` : `✗ ${esc(t.error)}`}</span>` : ''}</div>` : ''}
    <p class="faint saved-in">Saved in ${esc(g.file ?? 'the checkout you choose under “This machine”')}${jira && sheet.data.tokenFile ? `; the token in ${esc(sheet.data.tokenFile)}` : ''}</p>
  </section>`;
}

function checksHtml() {
  return `<div class="checks">${sheet.data.checks.map((c) => `<div><span class="g ${c.ok ? 'pass' : 'warn'}">${c.ok ? '✓' : '○'}</span>${esc(c.label)} <span class="faint">${esc(c.detail)}</span></div>`).join('')}</div>`;
}

// The Jira queries each project picks tickets up with, and its saved filters; edited in the project's workflow step.
// Settings → Coordinator: the QA Loop session, the ticket watcher and whether Test Lab keeps one running
function coordinatorHtml() {
  const h = typeof chat !== 'undefined' ? chat.health : null; if (!h) return '';
  const co = h.coordinator; const w = typeof coordWord === 'function' ? coordWord(h) : null;
  const tog = (act, on, label, tip) => `<button type="button" class="toggle ${on ? 'on' : ''}" data-chat="${act}" data-on="${on ? '0' : '1'}" aria-pressed="${on ? 'true' : 'false'}" aria-label="${esc(label)}" title="${esc(tip)}"><span class="sw"></span>${on ? 'on' : 'off'}</button>`;
  return `<section class="sgroup" data-group="coordinator"><h3>Coordinator</h3>
    <div class="kvrow"><span class="dim">Session</span><span>${co ? `${esc(co.name ?? 'QA Loop')} · Claude Code session ${esc(co.job ?? '')} · ${esc(w?.[1].replace(/^\S+ coordinator /, '') ?? '')} <button type="button" class="link-btn" data-chat="open-console">open console</button>` : 'None yet <button type="button" class="btn" data-chat="start">start a QA Loop</button>'}</span></div>
    <div class="kvrow"><span class="dim">Ticket watcher</span>${tog('watcher', !!h.watcher, 'Ticket watcher', h.watcher ? 'The coordinator watches Jira and claims tickets. Off: it waits for you in the console (ready mode).' : 'Ready mode: the coordinator picks up nothing by itself. On: it watches Jira and claims tickets.')}</div>
    <div class="kvrow"><span class="dim">Keep running</span>${tog('keep', h.keepRunning !== false, 'Keep a coordinator running', 'Test Lab starts the coordinator when it opens and keeps it running')}</div>
    ${typeof chat !== 'undefined' && chat.togNote ? `<div class="dim">${esc(chat.togNote)}</div>` : ''}
    <p class="dim">The console is that session's own terminal (<code>claude attach</code>). Start, stop and restart are in its header.</p></section>`;
}
// Settings → Project: what the active project calls its test environment; the Loop's lanes and messages use it
function projectHtml() {
  const p = (sheet.projects ?? []).find((x) => x.id === sheet.studio?.active) ?? sheet.projects?.[0];
  if (!p) return '';
  const first = (p.environments ?? []).find((e) => e?.name)?.name || 'test env';
  const v = sheet.envEdit ?? p.testEnv ?? '';
  const j = sheet.jira;
  const jira = `<div class="frow2"><span class="dim">Jira</span><span>${esc(p.jira.site)} · ${esc(p.jira.email)}</span>
      <input type="password" data-sheet-jira-token aria-label="Jira API token" placeholder="new API token" autocomplete="off" style="width:200px"><button class="btn" data-sheet="jira-connect" data-pid="${esc(p.id)}" ${j?.busy ? 'disabled' : ''}>${j?.busy ? 'connecting…' : 'sign in again'}</button>
      ${j?.error ? `<span class="g fail" style="width:auto">${esc(j.error)}</span>` : j?.me ? `<span class="g pass" style="width:auto">Signed in as ${esc(j.me.name)}.</span>` : ''}</div>`;
  return `<section class="sgroup" data-group="project"><h3>Project · ${esc(p.name)}</h3>${jira}
    <div class="frow2"><button class="btn" data-sheet="run-setup" data-pid="${esc(p.id)}">run setup again</button><span class="dim">Workflow, application, how you work and the review, with what is set now.</span></div>
    <div class="frow2"><label for="sheet-env">Test environment name</label><input id="sheet-env" type="text" data-sheet-env="${esc(p.id)}" value="${esc(v)}" placeholder="${esc(first)}" maxlength="40" spellcheck="false" style="width:220px">
    <button class="btn" data-sheet="save-env" data-pid="${esc(p.id)}">save</button>${sheet.envNote ? `<span class="dim">${esc(sheet.envNote)}</span>` : ''}</div>
    <p class="dim">What the Loop's lanes and messages call the environment tickets are confirmed on, e.g. "Rework on ${esc(v.trim() || first)}". Empty: the first environment's name.</p></section>`;
}
function queriesHtml() {
  const ps = sheet.projects ?? [];
  return `<section class="sgroup"><h3>Jira queries</h3>
    <p class="dim">Each project picks up tickets with a Jira query (JQL), built from its workflow or written by you, and can keep saved filters that show as tabs on its board. Edit them here; "test the query" shows what matches before you save.</p>
    ${ps.length ? ps.map((p) => { const e = sheet.qedit?.[p.id]; const test = (k) => { const t = e?.tests?.[k]; return !t ? '' : t.busy ? '<span class="dim">asking Jira…</span>' : t.ok ? `<span class="g pass" style="width:auto">${t.count}${t.capped ? '+' : ''} ticket${t.count === 1 ? ' matches' : 's match'}</span> <span class="dim">${t.sample.map((i) => esc(i.key)).join(', ')}</span>` : `<span class="g fail" style="width:auto">${esc(t.error)}</span>`; };
      if (!e) return `<div class="s-q"><b>${esc(p.name)}</b> <span class="faint">${esc(p.jira.projectKey)} · ${p.workflow.jql ? 'own query' : 'built from the workflow'}${p.filters?.length ? ` · ${p.filters.length} saved filter${p.filters.length === 1 ? '' : 's'}` : ''}</span>
      <pre class="req">${esc(p.pickupJql ?? '')}</pre>${(p.filters ?? []).map((f) => `<div class="dim">${esc(f.name)}: <code>${esc(f.jql)}</code></div>`).join('')}
      <div class="frow2"><button class="btn" data-sheet="q-edit" data-pid="${esc(p.id)}">edit here</button><button class="btn" data-sheet="edit-queries" data-pid="${esc(p.id)}">open the workflow</button></div></div>`;
      return `<div class="s-q"><b>${esc(p.name)}</b> <span class="faint">${esc(p.jira.projectKey)}</span>
      <div class="dim">Pickup query. Leave it empty to use the one built from the workflow:</div><pre class="req faint">${esc(p.builtJql ?? '')}</pre>
      <textarea class="qjql" data-q="${esc(p.id)}:jql" rows="3" spellcheck="false" placeholder="empty: built from the workflow">${esc(e.jql)}</textarea>
      ${e.jql.trim() && !/\bproject\s*(=|in\b)/i.test(e.jql) ? '<div class="g warn" style="width:auto">This query does not name a project. Every ticket it matches can be tested, commented on and moved.</div>' : ''}
      <div class="frow2"><button class="btn" data-sheet="q-test" data-pid="${esc(p.id)}" data-k="jql">test</button>${test('jql')}</div>
      <div class="dim" style="margin-top:8px">Saved filters, shown as tabs on the board:</div>
      ${e.filters.map((f, i) => `<div class="frow2"><input type="text" data-q="${esc(p.id)}:f${i}:name" value="${esc(f.name)}" placeholder="name" style="width:160px"><input type="text" data-q="${esc(p.id)}:f${i}:jql" value="${esc(f.jql)}" placeholder="JQL" spellcheck="false" style="flex:1"><button class="btn" data-sheet="q-test" data-pid="${esc(p.id)}" data-k="${i}">test</button><button class="btn" data-sheet="q-del" data-pid="${esc(p.id)}" data-i="${i}">remove</button>${test(i)}</div>`).join('')}
      <div class="frow2"><button class="btn" data-sheet="q-add" data-pid="${esc(p.id)}">+ filter</button><span style="flex:1"></span>${e.error ? `<span class="g fail" style="width:auto">${esc(e.error)}</span>` : ''}<button class="btn" data-sheet="q-cancel" data-pid="${esc(p.id)}">cancel</button><button class="btn primary" data-sheet="q-save" data-pid="${esc(p.id)}">save</button></div></div>`; }).join('') : '<div class="frow2"><span class="dim">No project yet.</span><button class="btn" data-sheet="edit-queries">set one up</button></div>'}</section>`;
}

function titlesHtml() {
  const j = sheet.data.jira;
  const line = j.state === 'ok' ? `Jira answered ${esc(ago(j.lastOk))}.`
    : j.state === 'unreachable' ? `${esc(j.lastError)}. Test Lab carries on with the titles it finds on disk.`
      : j.state === 'not set up' ? 'No Atlassian email and token yet, so titles come from files on disk only.' : 'Not asked yet.';
  return `<section class="sgroup"><h3>Ticket titles</h3>
    <p class="dim">When Jira answers, Test Lab reads each ticket's title, status and parent from ${esc(j.site ?? 'your Jira site')} with your token (read-only) and remembers them. When it does not answer, nothing changes.</p>
    <div class="frow2"><span>${j.cached} titles remembered. ${line}</span><button class="btn" data-sheet="fetch-titles">fetch now</button></div></section>`;
}

// A message a newcomer can send to ask for what only someone else can give them.
function requestText() {
  const missing = (id) => (sheet.data.groups.find((g) => g.id === id)?.fields ?? []).filter((f) => !f.set && !f.optional).map((f) => f.label);
  const acc = missing('accounts');
  const svc = missing('services');
  const lines = ['Hi! I am setting up the QA pipeline on my machine and still need a few things:'];
  if (acc.length) lines.push('', `${state.model?.testEnv ?? 'Test env'} test account:`, ...acc.map((l) => `- ${l}`));
  if (svc.length) lines.push('', 'Service tokens and addresses:', ...svc.map((l) => `- ${l}`));
  if (!acc.length && !svc.length) lines.push('', '(nothing: everything is filled in)');
  lines.push('', 'Please send secrets through the password manager, not in chat. Thanks!');
  return lines.join('\n');
}

function onboardingBody() {
  const id = ONBOARD_STEPS[sheet.step];
  const group = (gid) => sheet.data.groups.find((g) => g.id === gid);
  if (id === 'welcome') {
    return `<section class="sgroup"><h3>Welcome to Test Lab</h3>
      <p>Test Lab shows what the QA loop is doing: what is in progress, what is queued and what is done, with the scenarios, evidence and bugs behind each ticket.</p>
      <p class="dim">The next four steps collect what the loop needs on this machine: which checkout it works in, your Atlassian sign-in, the test environment's accounts, and a few service tokens. Each step says where to get the values. Skip anything you do not have yet; you can come back through Settings.</p>
      <p class="dim">Everything is saved in the files the workflow already reads, readable only by you. Nothing is sent anywhere except to Jira when you press “test sign-in”.</p>
      <h3 style="margin-top:18px">Where this machine stands</h3>${checksHtml()}</section>`;
  }
  if (id === 'finish') {
    const ws = (group('machine').fields.find((f) => f.workspace)?.value ?? '');
    return `<section class="sgroup"><h3>Where this machine stands</h3>${checksHtml()}
      <h3 style="margin-top:18px">Still missing something?</h3>
      <p class="dim">This is a ready message for the QA lead, listing only what is not filled in yet.</p>
      <pre class="req">${esc(requestText())}</pre>
      <div class="frow2"><button class="btn" data-sheet="copy-request">copy the message</button>${sheet.note ? `<span class="dim">${esc(sheet.note)}</span>` : ''}</div>
      <h3 style="margin-top:18px">Then</h3>
      <ol class="dim"><li>Install the QA plugins: in the ${esc(sheet.data.pipelineName ?? 'QA pipeline')} repository run <code>node scripts/onboard.mjs</code>. It finds the settings saved here and checks the rest.</li>
      <li>In the checkout, run <code>npm ci</code> once.</li>
      <li>Open Claude Code in <code>${esc(ws || 'your test-automation checkout')}</code> and say “start the QA pipeline”.</li></ol></section>`;
  }
  return groupHtml(group(id), { withAsk: true });
}

function renderSheet() {
  const el = $('#sheet');
  $('#gear')?.setAttribute('aria-expanded', String(!!sheet.mode && sheet.mode === 'settings'));
  if (!sheet.mode || !sheet.data) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const keep = $('.s-body', el)?.scrollTop ?? 0;
  const targetPick = sheet.data.targets.length > 1
    ? `<label class="dim">test accounts and tokens go into <span class="sel"><select data-sheet-target>${sheet.data.targets.map((t) => `<option value="${esc(t)}" ${t === sheet.target ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${icon('chevron')}</span></label>` : '';
  let head; let body; let foot;
  if (sheet.mode === 'settings') {
    head = '<b>SETTINGS</b>';
    body = appHtml() + coordinatorHtml() + projectHtml() + queriesHtml() + (sheet.data.legacy ? sheet.data.groups.map((g) => groupHtml(g, { withAsk: true })).join('') + titlesHtml() : '');
    foot = !sheet.data.legacy ? '<span class="grow"></span><span class="dim">Everything else is set up per project under ◆ projects.</span>' : `${targetPick}<span class="grow"></span><span class="note">${esc(sheet.note ?? '')}</span><button class="btn" data-sheet="onboarding">run onboarding</button><button class="btn primary" data-sheet="save" ${sheet.busy ? 'disabled' : ''}>save</button>`;
  } else {
    const last = sheet.step === ONBOARD_STEPS.length - 1;
    head = `<b>GETTING STARTED</b><span class="dots">${ONBOARD_STEPS.map((s, i) => `<span class="${i === sheet.step ? 'on' : i < sheet.step ? 'done' : ''}">${i + 1} ${esc(s)}</span>`).join('')}</span>`;
    body = onboardingBody();
    foot = `${['accounts', 'services'].includes(ONBOARD_STEPS[sheet.step]) ? targetPick : ''}<span class="grow"></span><span class="note">${esc(last ? '' : sheet.note ?? '')}</span>
      ${sheet.step ? '<button class="btn" data-sheet="back">← back</button>' : ''}
      ${last ? '<button class="btn primary" data-sheet="close">done</button>' : `<button class="btn primary" data-sheet="next" ${sheet.busy ? 'disabled' : ''}>${sheet.step === 0 ? 'start' : 'save and continue'} →</button>`}`;
  }
  el.innerHTML = `<div class="s-card"><div class="s-head">${head}<button class="x" data-sheet="close">esc ✕</button></div><div class="s-body">${body}</div><div class="s-foot">${foot}</div></div>`;
  $('.s-body', el).scrollTop = keep;
}

// Only what was typed in the fields on screen is sent; empty means "leave as it is".
async function saveSheet(groupIds) {
  const ids = new Set(sheet.data.groups.filter((g) => !groupIds || groupIds.includes(g.id)).flatMap((g) => g.fields.map((f) => f.id)));
  const current = new Map(sheet.data.groups.flatMap((g) => g.fields.map((f) => [f.id, f])));
  const values = Object.fromEntries(Object.entries(sheet.values).filter(([id, v]) => ids.has(id) && v.trim() && v.trim() !== current.get(id)?.value));
  if (!Object.keys(values).length) { sheet.note = 'Nothing to save.'; return true; }
  sheet.busy = true; renderSheet();
  const r = await window.lab.saveSettings({ values, target: sheet.target });
  sheet.busy = false;
  if (!r.ok) { sheet.note = r.error; renderSheet(); return false; }
  for (const id of Object.keys(values)) delete sheet.values[id];
  sheet.note = `Saved ${Object.keys(values).length} value${Object.keys(values).length > 1 ? 's' : ''} in ${r.written.length} file${r.written.length > 1 ? 's' : ''}.`;
  await reloadSheet();
  return true;
}

document.addEventListener('input', (e) => {
  const id = e.target.dataset?.field;
  if (id) sheet.values[id] = e.target.value;
});
document.addEventListener('change', async (e) => {
  if (e.target.matches?.('[data-sheet-target]')) { sheet.target = e.target.value; await reloadSheet(); }
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-sheet]');
  if (!b) return;
  e.preventDefault();
  const act = b.dataset.sheet;
  if (act === 'close') closeSheet();
  else if (act === 'jira-connect') {
    const p = (sheet.projects ?? []).find((x) => x.id === b.dataset.pid); if (!p) return;
    const token = $('#sheet [data-sheet-jira-token]')?.value ?? '';
    sheet.jira = { busy: true }; renderSheet();
    const r = await window.lab.studio.jiraConnect({ site: p.jira.site, email: p.jira.email, token });
    sheet.jira = r.ok ? { me: r.me } : { error: r.error }; renderSheet();
  }
  else if (act === 'run-setup') {
    const p = (sheet.projects ?? []).find((x) => x.id === b.dataset.pid); if (!p) return;
    closeSheet(); if (!studio.open) openStudio(); studio.builder = newBuilder(p); renderStudio(); if (typeof enterStep === 'function') await enterStep();
  }
  else if (act === 'save-env') {
    const name = $('#sheet [data-sheet-env]')?.value ?? '';
    const r = await window.lab.studio.saveTestEnv({ pid: b.dataset.pid, name });
    sheet.envEdit = null; sheet.envNote = r.ok ? 'saved' : r.error;
    if (r.ok) sheet.projects = (await window.lab.studio.state()).projects ?? [];
    renderSheet();
  }
  else if (act === 'achilles-auto') { const on = !sheet.studio?.achilles?.auto; await window.lab.studio.achillesAuto(on); if (on) await window.lab.studio.achillesCheck(); await loadAppInfo(); renderSheet(); }
  else if (act === 'onboarding') openOnboarding();
  else if (act === 'save') { await saveSheet(); renderSheet(); }
  else if (act === 'back') { sheet.step -= 1; sheet.note = null; renderSheet(); }
  else if (act === 'next') {
    const id = ONBOARD_STEPS[sheet.step];
    if (id === 'welcome' || await saveSheet([id])) { sheet.step += 1; if (sheet.note === 'Nothing to save.') sheet.note = null; renderSheet(); }
  } else if (act === 'browse') {
    const dir = await window.lab.pickFolder();
    if (dir) { sheet.values[b.dataset.for] = dir; renderSheet(); }
  } else if (act === 'test-jira') {
    sheet.jiraTest = { ok: false, error: 'asking Jira…' }; renderSheet();
    sheet.jiraTest = await window.lab.testJira({ email: sheet.values['qa:JIRA_EMAIL']?.trim() || undefined, token: sheet.values['qa:JIRA_API_TOKEN']?.trim() || undefined });
    renderSheet();
  } else if (/^q-/.test(act)) {
    const pid = b.dataset.pid; const p = sheet.projects.find((x) => x.id === pid); sheet.qedit ??= {};
    const e = sheet.qedit[pid];
    if (act === 'q-edit') sheet.qedit[pid] = { jql: p.workflow.jql ?? '', filters: (p.filters ?? []).map((f) => ({ ...f })), tests: {} };
    else if (act === 'q-cancel') delete sheet.qedit[pid];
    else if (act === 'q-add') e.filters.push({ name: '', jql: '' });
    else if (act === 'q-del') { e.filters.splice(Number(b.dataset.i), 1); e.tests = {}; }
    else if (act === 'q-test') {
      const k = b.dataset.k; const jql = k === 'jql' ? (e.jql.trim() || p.builtJql) : e.filters[Number(k)]?.jql;
      e.tests[k] = { busy: true }; renderSheet();
      e.tests[k] = await window.lab.studio.jqlTest({ site: p.jira.site, email: p.jira.email, jql });
    } else if (act === 'q-save') {
      const r = await window.lab.studio.saveQueries({ pid, jql: e.jql.trim(), filters: e.filters.filter((f) => f.name.trim() && f.jql.trim()) });
      if (r.ok) { delete sheet.qedit[pid]; sheet.projects = (await window.lab.studio.state()).projects ?? []; } else e.error = r.error;
    }
    renderSheet();
  } else if (act === 'edit-queries') {
    closeSheet();
    await openQueries(b.dataset.pid || null);
  } else if (act === 'fetch-titles') {
    b.textContent = 'asking Jira…';
    await window.lab.refreshJira();
    await reloadSheet();
  } else if (act === 'copy-request') {
    try { await navigator.clipboard.writeText(requestText()); sheet.note = 'Copied.'; } catch { sheet.note = 'Could not copy; select the text instead.'; }
    renderSheet();
  }
});

document.addEventListener('input', (ev) => {
  const k = ev.target.dataset?.q; if (!k || !sheet.qedit) return;
  const [pid, a, b] = k.split(':'); const e = sheet.qedit[pid]; if (!e) return;
  if (a === 'jql') e.jql = ev.target.value; else e.filters[Number(a.slice(1))][b] = ev.target.value;
});
