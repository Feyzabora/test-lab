/* Settings and onboarding. Secret values are never sent to this window: a secret field only knows
   whether something is saved, and what you type goes straight to the main process on Save. */
'use strict';

const sheet = { mode: null, data: null, step: 0, values: {}, target: null, note: null, busy: false, jiraTest: null };
let ONBOARD_STEPS = ['welcome', 'machine', 'atlassian', 'accounts', 'services', 'finish'];

async function openSettings() { Object.assign(sheet, { mode: 'settings', values: {}, note: null, jiraTest: null }); loadNotify(); sheet.projects = (await window.lab.studio.state()).projects ?? []; await reloadSheet(); }
async function openOnboarding() { Object.assign(sheet, { mode: 'onboarding', step: 0, values: {}, note: null, jiraTest: null }); await reloadSheet(); }
function closeSheet() { sheet.mode = null; renderSheet(); }
async function reloadSheet() { sheet.data = await window.lab.settings(sheet.target); sheet.target = sheet.data.target; ONBOARD_STEPS = ['welcome', ...sheet.data.groups.map((g) => g.id), 'finish']; renderSheet(); }

function fieldHtml(f) {
  const typed = sheet.values[f.id];
  const dot = `<span class="g ${f.set ? 'pass' : f.optional ? 'idle' : 'warn'}" title="${f.set ? 'saved' : 'not set'}">${f.set ? '●' : '○'}</span>`;
  let input;
  if (f.options) {
    const cur = typed ?? f.value;
    input = `<select data-field="${esc(f.id)}"><option value="">choose…</option>${f.options.map((o) => `<option ${cur === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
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
// Notifications: which events Test Lab tells you about, a test notification and what macOS did with it
function notificationsHtml() {
  const n = sheet.notify;
  if (!n) return '<section class="sgroup" id="notify-settings"><h3>Notifications</h3><p class="dim">reading…</p></section>';
  const t = n.test;
  const off = t && t.state !== 'shown';
  return `<section class="sgroup" id="notify-settings"><h3>Notifications</h3>
    <p class="dim">Test Lab tells you when something needs you, once per event; clicking one opens it.</p>
    ${n.kinds.map((k) => `<label class="n-kind"><input type="checkbox" data-notify-kind="${esc(k.id)}" ${k.on ? 'checked' : ''}><span>${esc(k.label)}${k.hint ? ` <span class="faint">· ${esc(k.hint)}</span>` : ''}</span></label>`).join('')}
    <div class="frow2"><button class="btn" data-sheet="notify-test" ${n.busy ? 'disabled' : ''}>${n.busy ? 'sending…' : 'send a test notification'}</button>${n.mac ? `<button class="btn ${off ? 'primary' : ''}" data-sheet="notify-system">open System Settings → Notifications → Test Lab</button>` : ''}</div>
    <p class="n-status ${t ? (t.state === 'shown' ? 'ok' : 'bad') : 'dim'}">${t ? esc(t.text) : 'Not tested yet. If notifications never appear, macOS has them off for Test Lab.'}${off && n.mac ? ' Turn on "Allow notifications" for Test Lab in System Settings → Notifications.' : ''}</p></section>`;
}
async function loadNotify() { sheet.notify = { ...(await window.lab.notifyPrefs()), test: sheet.notify?.test ?? null }; if (sheet.mode === 'settings') renderSheet(); }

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
  if (acc.length) lines.push('', 'Trunk test account:', ...acc.map((l) => `- ${l}`));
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
      <p class="dim">The next four steps collect what the loop needs on this machine: which checkout it works in, your Atlassian sign-in, the trunk test accounts, and a few service tokens. Each step says where to get the values. Skip anything you do not have yet; you can come back through Settings.</p>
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
  if (!sheet.mode || !sheet.data) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const keep = $('.s-body', el)?.scrollTop ?? 0;
  const targetPick = sheet.data.targets.length > 1
    ? `<label class="dim">test accounts and tokens go into <select data-sheet-target>${sheet.data.targets.map((t) => `<option value="${esc(t)}" ${t === sheet.target ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>` : '';
  let head; let body; let foot;
  if (sheet.mode === 'settings') {
    head = '<b>SETTINGS</b>';
    body = queriesHtml() + notificationsHtml() + (sheet.data.legacy ? sheet.data.groups.map((g) => groupHtml(g, { withAsk: true })).join('') + titlesHtml() : '');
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
  else if (act === 'onboarding') openOnboarding();
  else if (act === 'notify-test') { sheet.notify.busy = true; renderSheet(); const r = await window.lab.notifyTest(); sheet.notify.busy = false; sheet.notify.test = r; renderSheet(); }
  else if (act === 'notify-system') await window.lab.notifyOpenSystem();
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

document.addEventListener('change', async (e) => {
  const k = e.target.closest?.('[data-notify-kind]');
  if (!k) return;
  await window.lab.notifySet(k.dataset.notifyKind, k.checked);
  await loadNotify();
});
// a notification was clicked: open what it is about
// A notification's click brings what it is about to the front: whatever else is open (Settings, the console, the
// studio, the coordinator's question unless the click is about the coordinator) is closed first.
window.lab.onNotificationOpen(async (t) => {
  const keep = t?.screen === 'ticket' || t?.screen === 'studio' ? 'studio' : t?.screen === 'settings' ? 'sheet' : 'chat';
  if (keep !== 'sheet' && sheet.mode) closeSheet();
  if (keep !== 'chat' && typeof chat !== 'undefined' && chat.open) closeChat();
  if (keep !== 'studio' && typeof studio !== 'undefined' && studio.open) closeStudio();
  if (keep !== 'chat' && typeof chat !== 'undefined' && chat.allow && !chat.allow.busy) { chat.allow = null; renderAllow(); }
  if (t?.screen === 'ticket' && typeof openProjectTicket === 'function') openProjectTicket(t.pid, t.key);
  else if (t?.screen === 'settings') openSettings();
  else if (t?.screen === 'studio' && typeof openStudio === 'function') openStudio();
  else if ((t?.screen === 'console' || t?.screen === 'coordinator') && typeof openChat === 'function') { await refreshHealth(); openChat(); }
});
