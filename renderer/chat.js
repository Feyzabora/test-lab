/* Chat with the QA loop. Top: what is in flight (read from disk, no model involved). Below: a conversation
   with the Test Lab assistant, and a separate, explicit button that hands a message to the live coordinator. */
'use strict';

const chat = { mode: 'assistant', health: null, activity: null, agent: null, showTools: false, wide: false, act: null, acting: false, startInfo: null, flightOpen: null, open: false, co: null, msgs: [], busy: false, draft: '', confirm: false, sending: false, expanded: new Set() };

const STAGE_GLYPH = { done: ['pass', '✓'], concerns: ['warn', '✓'], skipped: ['idle', '⊘'], blocked: ['fail', '✗'], active: ['run', '●'], pending: ['idle', '○'], unknown: ['idle', '•'] };
const stepTag = (p) => p.steps.map((s) => `<span class="stepid ${s.inferred ? 'inf' : ''}" title="${esc(`${s.inferred ? 'Closest verify-change step, read from the stage name' : 'verify-change step'} ${s.id}: ${s.name}`)}">${s.inferred ? '≈' : ''}${esc(s.id)}</span>`).join('');

function flightCard(t) {
  const r = t.run;
  const key = t.subtask ?? t.ticket;
  const head = `<div class="fl-head">${laneChip(t.lane)}${keyLink(key)}${t.subtask ? `<span class="faint">‹ ${keyLink(t.ticket, 'span')}</span>` : ''}<span class="grow"></span><a class="dim" data-chat="open-ticket" data-key="${esc(t.ticket)}" data-item="${esc(t.item)}">details →</a></div>${t.title ? `<div class="fl-title">${esc(t.title)}</div>` : ''}`;
  if (!r) return `<div class="flight">${head}<div class="dim">Claimed ${esc(ago(t.claimedAt))}; no run has started for it yet.</div></div>`;
  const cur = r.current;
  const open = chat.expanded.has(r.run);
  const dots = r.plan.map((p) => { const [c, g] = STAGE_GLYPH[p.state]; return `<span class="g ${c}" title="${esc(`${p.name}${p.status ? ` · ${p.status}` : ''}`)}">${g}</span>`; }).join('');
  const experts = r.experts.length
    ? r.experts.map((e) => `<div class="fl-exp"><span class="chip expert">${esc(e.role ?? 'expert')}</span><span>${esc(e.task ?? 'working')}</span><span class="faint">${esc(e.type ?? '')}${e.since ? ` · since ${esc(ago(e.since))}` : ''}</span>${e.brief ? `<a data-view-path="${esc(e.brief)}">brief</a>` : ''}</div>`).join('')
    : `<div class="fl-exp dim"><span class="chip">orchestrator</span>no expert is running right now${r.ended ? ` · run ended ${esc(r.ended)}` : ''}</div>`;
  return `<div class="flight">${head}
    <div class="fl-row"><span class="faint">workflow</span><span>${esc(r.workflow ?? 'not named')}</span><span class="faint">${esc(r.run)}</span></div>
    <div class="fl-row"><span class="faint">stage</span><span>${cur ? `${stepTag(cur)} <b>${esc(cur.name)}</b>${cur.steps.length ? ` <span class="dim">· ${esc(cur.steps.map((s) => s.name).join(' + '))}</span>` : ''}` : (r.plan.length ? '<span class="dim">every stage of the plan is finished</span>' : '<span class="dim">the orchestrator has not written a plan yet</span>')}</span></div>
    ${r.plan.length ? `<div class="fl-row"><span class="faint">plan</span><span class="dots2" data-chat="toggle-plan" data-run="${esc(r.run)}">${dots} <span class="dim">${r.counts.done}/${r.counts.total} ${open ? '▾' : '▸'}</span></span></div>` : ''}
    ${open ? `<div class="fl-plan">${r.plan.map((p) => { const [c, g] = STAGE_GLYPH[p.state]; return `<div class="${p === cur ? 'cur' : ''}"><span class="g ${c}">${g}</span>${stepTag(p)}<span>${esc(p.name)}</span>${p.status && !/^(done|pending|in_progress)$/i.test(p.status) ? `<span class="faint">${esc(p.status)}</span>` : ''}</div>`; }).join('')}</div>` : ''}
    <div class="fl-row"><span class="faint">with</span><div>${experts}</div></div>
    ${r.next ? `<div class="fl-row"><span class="faint">next</span><span class="dim">${esc(r.next)}</span></div>` : ''}
    <div class="fl-row"><span class="faint">so far</span><span class="dim">${Object.entries(r.dispatched).map(([k, n]) => `${n} ${esc(k)}`).join(' · ') || 'nothing dispatched'}${r.finished.length ? ` · last: ${esc(r.finished.at(-1).role)} ${esc(String(r.finished.at(-1).status ?? '').toLowerCase().replace(/_/g, ' '))}` : ''} · updated ${esc(ago(r.updatedAt))}</span></div>
  </div>`;
}

// One line per ticket: lane, key, the stage in hand and who has it. Used while a conversation is on screen.
function flightLine(t) {
  const r = t.run;
  const cur = r?.current;
  const who = r?.experts.length ? r.experts.map((e) => `<span class="chip expert">${esc(e.role ?? 'expert')}</span>`).join('') : '<span class="chip">orchestrator</span>';
  return `<div class="fl-line">${laneChip(t.lane)}${keyLink(t.subtask ?? t.ticket)}<span class="fl-stage">${cur ? `${stepTag(cur)}${esc(cur.name)}` : '<span class="dim">no stage in hand</span>'}</span>${who}${r?.plan.length ? `<span class="dim">${r.counts.done}/${r.counts.total}</span>` : ''}</div>`;
}
const flightExpanded = () => chat.flightOpen ?? (chat.mode === 'assistant' && chat.msgs.length === 0);
function flightBlock() {
  const open = flightExpanded();
  return `<div class="sec fl-toggle" style="margin-top:0" data-chat="toggle-flight">IN FLIGHT <span class="faint">${open ? '▾ less' : '▸ more'}</span></div>${flightHtml(open)}`;
}
function flightHtml(full = true) {
  const co = chat.co;
  if (!co) return '<div class="dim">reading…</div>';
  const c = co.coordinator;
  const line = c
    ? `<span class="g ${c.state === 'working' ? 'run' : c.state === 'blocked' ? 'warn' : 'idle'}">●</span><b>${esc(c.name ?? 'coordinator')}</b> <span class="dim">${esc(c.state ?? '')}${c.detail ? ` · ${esc(c.detail)}` : ''}${c.needs ? ` · needs: ${esc(c.needs)}` : ''}</span>`
    : chat.health?.product?.key ? `<span class="g ${chat.health.status === 'needs-you' ? 'warn' : 'run'}">●</span><b>${esc(chat.health.product.project)}</b> <span class="dim">is testing ${esc(chat.health.product.key)} (a project run; no coordinator session)${chat.health.status === 'needs-you' ? ' · waiting for you' : ''}</span>`
    : '<span class="g idle">○</span><span class="dim">No coordinator session is running on this machine.</span>';
  return `<div class="co-line">${line}</div>${co.tickets.length ? co.tickets.map(full ? flightCard : flightLine).join('') : '<div class="dim" style="padding:6px 0">No ticket is in flight.</div>'}`;
}

// The "thinking" indicator: pi's braille spinner frames (as lets-code copies them). One global timer moves
// every .c-think .spin on screen, and the frame comes from the clock, so a re-render never restarts or leaks it.
const THINK_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const THINK_MS = 80;
const thinkStill = window.matchMedia('(prefers-reduced-motion: reduce)');
const thinkFrame = () => (thinkStill.matches ? '…' : THINK_FRAMES[Math.floor(Date.now() / THINK_MS) % THINK_FRAMES.length]);
setInterval(() => { if (thinkStill.matches) return; const f = thinkFrame(); for (const el of document.querySelectorAll('.c-think .spin')) if (el.textContent !== f) el.textContent = f; }, THINK_MS);
const thinkHtml = (label) => `<div class="c-think${label ? '' : ' tail'}" aria-label="${label ? 'thinking' : 'working'}" role="status"><span class="spin" aria-hidden="true">${thinkFrame()}</span>${label ? '<span class="lbl">thinking</span>' : ''}</div>`;

// Assistant text: markdown, with [[open:…]] markers turned into buttons.
function msgHtml(m) {
  if (m.role === 'user') return `<div class="msg user">${esc(m.text)}</div>`;
  if (m.role === 'note') return `<div class="msg note ${m.bad ? 'bad' : ''}">${esc(m.text)}</div>`;
  if (m.role === 'sent') return `<div class="msg sent"><span class="faint">sent to the coordinator</span>${esc(m.text)}</div>`;
  const acts = [];
  const body = (m.text || '').replace(/\[\[(?:open:([a-z]+)|(run))(?::([A-Za-z0-9-]+))?\]\]/g, (_x, what, run, arg) => { acts.push([what ?? run, arg ?? '']); return ''; });
  const html = body.trim() ? window.DOMPurify.sanitize(window.marked.parse(body), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'iframe'] }) : '';
  const label = ([what, arg]) => (what === 'run' ? `test ${arg}` : what === 'settings' ? `open settings${arg ? `: ${arg}` : ''}` : what === 'onboarding' ? 'open getting started' : `open ${arg}`);
  const think = m.streaming ? thinkHtml(!html) : '';
  return `<div class="msg bot">${html ? `<div class="md">${html}</div>` : ''}${think}${acts.map((a) => `<button class="btn" data-chat="act" data-what="${esc(a[0])}" data-arg="${esc(a[1])}">${esc(label(a))} →</button>`).join(' ')}${!m.streaming && m.text ? `<div class="msg-foot"><a data-chat="to-coordinator" data-i="${m.i}">use as a message to the coordinator</a></div>` : ''}</div>`;
}

// What the coordinator, or one of its experts, has been saying and doing: the tail of its transcript.
const ACT = { you: ['you', 'you'], say: ['say', 'loop'], peer: ['peer', 'session'], plugin: ['peer', 'achilles'], task: ['task', 'task'], tool: ['tool', 'ran'] };
// With no coordinator session the loop is a project's own runs (the Projects view): the activity tab shows the run
// going now, or the latest one, instead of a coordinator chip with nothing behind it.
const runAct = { ref: null, events: [], timer: null };
async function latestProjectRun() {
  const st = await window.lab.studio.state(); let best = null;
  for (const p of st?.projects ?? []) {
    const s = await window.lab.studio.status(p.id); if (!s) continue;
    if (s.active?.runId) return { pid: p.id, project: p.name, key: s.active.key, runId: s.active.runId, live: true };
    for (const t of s.tickets ?? []) { const r = t.runs?.at(-1); if (r && (!best || r.startedAt > best.at)) best = { pid: p.id, project: p.name, key: t.key, runId: r.id, state: t.state, at: r.startedAt }; }
  }
  return best;
}
async function refreshRunActivity() {
  clearTimeout(runAct.timer);
  if (!chat.open || chat.mode !== 'activity' || chat.co?.coordinator) return;
  const ref = await latestProjectRun();
  const r = ref ? await window.lab.studio.events(ref.pid, ref.runId) : null;
  const log = $('#chat .c-log.act'); const stick = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  runAct.ref = ref ?? false; runAct.events = r?.ok ? r.events : [];
  if (log) { log.innerHTML = runActivityHtml(); if (stick) log.scrollTop = log.scrollHeight; }
  if (ref?.live) runAct.timer = setTimeout(refreshRunActivity, 2000);
}
const RUN_ACT = { say: ['say', (e) => e.agent ?? 'agent'], tool: ['tool', (e) => (e.tool === 'mcp__achilles__delegate_qa' ? 'delegated' : String(e.tool ?? 'ran').replace(/^mcp__.*__/, ''))], task: ['task', (e) => `${e.agent ?? 'expert'} ${e.state ?? ''}`.trim()], permission: ['peer', () => 'waiting for you'], question: ['peer', () => 'waiting for you'], error: ['task', () => 'error'] };
function runActivityHtml() {
  const ref = runAct.ref;
  if (ref === null) return '<div class="dim">reading the project run…</div>';
  if (!ref) return '<div class="dim">No coordinator session is running, and no project has run a ticket yet. Start one from the Projects view: open a ticket and press ▶.</div>';
  const head = `<div class="filters"><button class="on" data-chat="open-project" data-pid="${esc(ref.pid)}" data-key="${esc(ref.key)}" title="Open this ticket in the Projects view">${esc(ref.project)} · ${esc(ref.key)}</button><span class="faint">${ref.live ? 'running now' : `last run · ${esc(ref.state ?? '')}`}</span></div>`;
  const events = runAct.events.filter((e) => RUN_ACT[e.kind] && (chat.showTools || e.kind !== 'tool' || e.tool === 'mcp__achilles__delegate_qa') && !(e.kind === 'task' && e.state === 'progress' && !chat.showTools));
  if (!events.length) return `${head}<div class="dim">The run has not said anything yet.</div>`;
  return head + events.slice(-300).map((e) => {
    const [cls, who] = RUN_ACT[e.kind];
    const text = e.kind === 'question' ? (e.questions ?? []).map((q) => q.question).join(' / ') : e.kind === 'permission' ? `may it run ${e.tool ?? 'a tool'}: ${e.text ?? ''}` : e.text ?? '';
    const h = `<span class="who">${esc(who(e))}</span><span class="faint">${esc(e.at ? ago(e.at) : '')}</span>`;
    return e.kind === 'say' ? `<div class="ev ${cls}">${h}<div class="md">${window.DOMPurify.sanitize(window.marked.parse(text), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'iframe'] })}</div></div>` : `<div class="ev ${cls}">${h}<div class="tx">${lk(text)}</div></div>`;
  }).join('');
}
function activityHtml() {
  if (chat.co && !chat.co.coordinator) return runActivityHtml();
  const a = chat.activity;
  if (!a) return '<div class="dim">reading the transcript…</div>';
  const picks = `<div class="filters"><button class="${chat.agent ? '' : 'on'}" data-chat="agent" data-agent="">coordinator</button>${(a.experts ?? []).map((x) => `<button class="${chat.agent === x.agentId ? 'on' : ''}" data-chat="agent" data-agent="${esc(x.agentId)}" title="${esc(x.task ?? '')}">${esc(x.role ?? 'expert')} <span class="faint">${esc(x.ticket ?? '')}</span></button>`).join('')}<span class="grow"></span><button class="${chat.showTools ? 'on' : ''}" data-chat="tools">${chat.showTools ? 'hide' : 'show'} commands</button></div>`;
  if (a.missing) return `${picks}<div class="dim">No transcript was found for this session.</div>`;
  const events = a.events.filter((e) => chat.showTools || e.kind !== 'tool' || e.tool === 'AskUserQuestion' || e.tool === 'mcp__achilles__delegate_qa');
  if (!events.length) return `${picks}<div class="dim">Nothing said yet in the part of the transcript that was read.</div>`;
  return `${picks}${a.partial ? '<div class="faint" style="text-align:center">earlier activity is not shown</div>' : ''}${events.map((e) => {
    const [cls, who] = ACT[e.kind] ?? ['task', e.kind];
    const head = `<span class="who">${esc(e.kind === 'peer' && e.from ? e.from : e.kind === 'tool' ? (e.tool === 'mcp__achilles__delegate_qa' ? 'delegated' : e.tool === 'AskUserQuestion' ? 'asked you' : e.tool.replace(/^mcp__.*__/, '')) : who)}</span><span class="faint">${esc(e.at ? ago(e.at) : '')}</span>`;
    if (e.kind === 'say') return `<div class="ev ${cls}">${head}<div class="md">${window.DOMPurify.sanitize(window.marked.parse(e.text), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'iframe'] })}</div></div>`;
    if (e.kind === 'tool') return `<div class="ev ${cls} ${e.error ? 'bad' : ''}">${head}<div class="tx">${lk(e.text)}${e.done ? '' : ' <span class="g run">●</span>'}</div>${chat.showTools && e.result ? `<pre class="res">${esc(e.result)}</pre>` : ''}</div>`;
    return `<div class="ev ${cls}">${head}<div class="tx">${lk(e.text)}</div></div>`;
  }).join('')}`;
}
async function refreshActivity() {
  if (!chat.open || chat.mode !== 'activity') return;
  if (chat.co && !chat.co.coordinator) return refreshRunActivity();
  const log = $('#chat .c-log.act');
  const stick = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  const next = await window.lab.loopTranscript(chat.agent);
  const same = chat.activity && JSON.stringify(next.events.at(-1)) === JSON.stringify(chat.activity.events.at(-1)) && next.events.length === chat.activity.events.length && (next.experts ?? []).length === (chat.activity.experts ?? []).length;
  chat.activity = next;
  const el = $('#chat .c-log.act');
  if (el && !same) { el.innerHTML = activityHtml(); if (stick) el.scrollTop = el.scrollHeight; }
}

// The loop's own terminal. Everything typed here goes to the coordinator as you; nothing is sent on open or close.
const con = { term: null, fit: null, attached: false, note: null, sizeTimer: null, sent: null };
// Tell the session the terminal's size once the size has settled (a drag would otherwise send dozens), then nudge
// it by a column and back: Claude Code repaints the whole screen on a size change, which clears anything drawn at
// another width. Nothing is typed into the session.
function sendSize({ repaint = false } = {}) {
  clearTimeout(con.sizeTimer);
  con.sizeTimer = setTimeout(() => {
    if (!con.attached || !con.term) return;
    const cols = con.term.cols; const rows = con.term.rows;
    const same = con.sent && con.sent.cols === cols && con.sent.rows === rows;
    if (same && !repaint) return;
    con.sent = { cols, rows };
    if (repaint || !same) {
      window.lab.consoleResize({ cols: Math.max(40, cols - 1), rows });
      setTimeout(() => { if (con.attached) window.lab.consoleResize({ cols, rows }); }, 120);
    }
  }, repaint ? 0 : 180);
}
function redrawConsole() { if (!con.term) return; try { con.fit.fit(); } catch { /* not laid out */ } con.term.clear(); sendSize({ repaint: true }); con.term.focus(); }
function placeConsole() {
  const host = $('#chat-console');
  const slot = $('#chat .c-log.con');
  const show = chat.open && chat.mode === 'console' && !!slot;
  host.hidden = !show;
  if (!show) return;
  const r = slot.getBoundingClientRect();
  Object.assign(host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  if (!con.term) {
    con.term = new window.Terminal({ fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', fontSize: 12.5, cursorBlink: true, scrollback: 5000, allowProposedApi: false, theme: { background: '#0b0d10', foreground: '#cdd5de' } });
    con.fit = new window.FitAddon.FitAddon();
    con.term.loadAddon(con.fit);
    con.term.open($('#chat-console .term-in'));
    con.term.onData((d) => { if (con.attached) window.lab.consoleInput(d); });
    con.term.onResize(() => sendSize());
    window.lab.onConsoleData((d) => con.term.write(d));
    window.lab.onConsoleExit(() => { con.attached = false; con.note = 'Detached. The session keeps running.'; consoleBar(); });
    new ResizeObserver(() => { if (!host.hidden) { try { con.fit.fit(); } catch { /* not laid out yet */ } } }).observe(host);
  }
  try { con.fit.fit(); } catch { /* not laid out yet */ }
  consoleBar();
  if (con.attached) con.term.focus();
}
function consoleBar() {
  const bar = $('#chat-console .bar');
  if (!bar) return;
  const up = !!chat.co?.coordinator && chat.health?.status !== 'down';
  bar.innerHTML = con.attached
    ? `<span class="g run">●</span><span>attached to <b>${esc(chat.co?.coordinator?.name ?? 'the coordinator')}</b> · what you type here goes to the loop as you</span><span class="grow"></span><button class="btn" data-chat="redraw" title="Repaint the console at its current size, if it looks garbled">redraw</button><button class="btn" data-chat="detach">detach</button>`
    : `<span class="dim">${esc(con.note ?? (up ? 'This opens the coordinator session itself. Opening it sends nothing; whatever you type and enter is acted on by the loop.' : 'No coordinator session is running.'))}</span><span class="grow"></span><button class="btn primary" data-chat="attach" ${up ? '' : 'disabled'}>open the console</button>`;
}
async function attachConsole() {
  con.note = 'opening…'; consoleBar();
  con.term.reset();
  const r = await window.lab.consoleOpen({ cols: con.term.cols, rows: con.term.rows });
  con.attached = !!r.ok; con.note = r.ok ? null : r.error;
  consoleBar();
  if (r.ok) { con.sent = null; try { con.fit.fit(); } catch { /* not laid out */ } setTimeout(() => sendSize({ repaint: true }), 400); con.term.focus(); }
}
async function detachConsole() { if (con.attached) { con.attached = false; await window.lab.consoleClose(); con.note = 'Detached. The session keeps running.'; consoleBar(); } }

// Start, stop and restart, each behind a confirmation that says what will happen.
function actionBox() {
  const a = chat.act;
  const name = chat.co?.coordinator?.name ?? 'the coordinator';
  const text = a === 'stop' ? `<b>Stop ${esc(name)}?</b><div class="dim">The session stops where it is and its conversation is kept, so it can be continued later. A ticket stage in flight stays claimed, and work the session was waiting on may be left unfinished. No ticket is picked up until the loop runs again.</div>`
    : a === 'restart' ? `<b>Restart ${esc(name)}?</b><div class="dim">Claude Code restarts the session on the installed version, with its conversation. The restarted session does nothing by itself: commands it had started keep running, but it may no longer be listening for them. Afterwards, open the console and type “resume the QA pipeline”.</div>`
      : chat.startInfo?.resume ? `<b>Continue ${esc(chat.startInfo.resume)}?</b><div class="dim">This wakes the stopped session in the background, with its conversation and its saved options, and tells it to resume the pipeline.</div><pre>${esc(`cd ${chat.startInfo.workspace}\n${chat.startInfo.command}`)}</pre>` : `<b>Start the QA loop?</b><div class="dim">This starts a new background Claude Code session in the checkout, in auto permission mode, and tells it to start the pipeline. It will poll Jira, claim tickets, run tests and draft comments; anything it posts still waits for your yes while posting mode is "confirm".</div>${chat.startInfo ? `<pre>${esc(`cd ${chat.startInfo.workspace ?? '(no checkout chosen)'}\n${chat.startInfo.command}`)}</pre>${chat.startInfo.sessions.length ? `<div class="dim">Sessions already in this folder: ${chat.startInfo.sessions.map((x) => `${esc(x.name ?? x.id)} (${esc(x.state ?? '?')})`).join(', ')}. If one of them is the loop, open it instead: two loops would claim and post twice.</div>` : ''}` : ''}`;
  return `<div class="c-confirm">${text}${chat.actError ? `<div class="g fail" style="width:auto">${esc(chat.actError)}</div>` : ''}<div class="frow2"><button class="btn primary" data-chat="control-yes" ${chat.acting ? 'disabled' : ''}>${chat.acting ? 'working…' : a === 'start' ? (chat.startInfo?.resume ? 'continue it' : 'start it') : `${a} it`}</button><button class="btn" data-chat="control-no">cancel</button></div></div>`;
}

// Which in-progress rows a waiting loop is waiting on: those whose ticket its question or reason names, or every
// in-progress row when it names none (the loop works one ticket at a time, so that is almost always one row).
function waitingRows(h) {
  if (h?.status !== 'needs-you') return [];
  // a project run waiting in the Projects view is not one of the loop's rows: it gets no badge here
  if (h.product) return [];
  const active = (state.model?.items ?? []).filter((i) => i.status === 'active');
  const said = JSON.stringify([h.reason, h.detail, h.text, h.questions]);
  const named = active.filter((i) => [i.ticket, i.subtask].some((k) => k && new RegExp(`\\b${k}\\b`).test(said)));
  return (named.length ? named : active).map((i) => i.id);
}

async function refreshHealth() {
  chat.health = await window.lab.loopStatus();
  const waiting = waitingRows(chat.health);
  if (waiting.join() !== (state.waiting ?? []).join()) { state.waiting = waiting; if (typeof renderList === 'function') renderList(); }
  const pill = $('#health');
  if (pill) {
    const h = chat.health;
    const cls = { working: 'ok', idle: 'ok', 'needs-you': 'need', down: 'down', stale: 'stale' }[h.status] ?? '';
    pill.className = `pill ${cls}`; pill.hidden = false;
    pill.textContent = h.status === 'needs-you' ? '● waiting for you' : h.status === 'down' ? '○ loop not running' : h.status === 'stale' ? `△ ${h.label}` : `● loop ${h.label}`;
    pill.title = h.reason ?? '';
  }
}

const HINTS = ['What is the loop working on right now?', 'Which step of verify-change is it in?', 'What is queued next?', 'Help me set up this machine'];

function renderChat() {
  const el = $('#chat');
  document.body.classList.toggle('has-chat', chat.open);
  if (!chat.open) { el.hidden = true; placeConsole(); return; }
  el.hidden = false;
  const log = $('.c-log', el);
  const stick = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  chat.msgs.forEach((m, i) => { m.i = i; });
  const h = chat.health;
  const tab = (id, label) => `<button class="${chat.mode === id ? 'on' : ''}" data-chat="mode" data-mode="${id}">${label}</button>`;
  const up = !!chat.co?.coordinator && chat.health?.status !== 'down';
  const banner = !h ? '' : h.status === 'needs-you'
    ? h.product ? `<div class="c-banner need"><b>${esc(h.product.key)} is waiting for you.</b> ${esc(h.reason ?? '')}${(h.questions ?? []).map((q) => `<div class="q">${esc(q.question)}</div>`).join('')}<div class="frow2"><button class="btn primary" data-chat="open-project" data-pid="${esc(h.product.pid)}" data-key="${esc(h.product.key)}">open ${esc(h.product.key)}</button></div></div>`
    : `<div class="c-banner need"><b>The loop is waiting for you.</b> ${esc(h.questions?.length ? '' : h.reason ?? '')}${(h.questions ?? []).map((q) => `<div class="q">${esc(q.question)}${q.options?.length ? `<span class="faint"> · ${q.options.map(esc).join(' / ')}</span>` : ''}</div>`).join('')}${h.text ? `<div class="dim q">${esc(h.text)}</div>` : ''}<div class="frow2"><button class="btn primary" data-chat="mode" data-mode="console">answer in the console →</button></div></div>`
    : h.status === 'down'
      ? `<div class="c-banner down"><b>The loop is not running.</b> ${esc(h.reason ?? '')}<div class="frow2"><button class="btn primary" data-chat="control" data-action="start">${h.stopped ? 'continue the loop…' : 'start the loop…'}</button></div></div>`
      : h.status === 'stale' ? `<div class="c-banner stale"><b>The loop may be stuck: ${esc(h.label)}.</b> ${esc(h.reason ?? '')}<div class="frow2"><button class="btn" data-chat="mode" data-mode="activity">see what it last did</button><button class="btn" data-chat="mode" data-mode="console">open the console</button></div></div>` : '';
  const actBox = chat.act ? actionBox() : '';
  let body;
  if (chat.mode === 'activity') body = `<div class="c-log act">${activityHtml()}</div>`;
  else if (chat.mode === 'console' && !up && chat.health?.product?.key) body = runConsoleHtml();
  else if (chat.mode === 'console') body = '<div class="c-log con"></div>';
  else {
    body = `<div class="c-log">${chat.msgs.length ? chat.msgs.map(msgHtml).join('') : `<div class="c-empty"><p class="dim">Ask about the loop, or get help setting up. The assistant answers from what Test Lab reads on this machine; it cannot change anything. To tell the loop something it must act on, use the console.</p>${HINTS.map((x) => `<button class="btn" data-chat="hint">${esc(x)}</button>`).join('')}</div>`}</div>
    ${chat.confirm ? `<div class="c-confirm"><b>Send this to the live coordinator session as a note?</b><div class="dim">${esc(chat.co?.coordinator?.name ?? '')} receives it between steps as information, not as an instruction. To instruct or answer it, type in the console.</div><pre>${esc(chat.draft.trim())}</pre><div class="frow2"><button class="btn primary" data-chat="send-yes" ${chat.sending ? 'disabled' : ''}>${chat.sending ? 'sending…' : 'send it'}</button><button class="btn" data-chat="send-no">cancel</button></div></div>` : ''}
    <div class="c-input"><textarea id="chat-in" rows="2" placeholder="Ask the assistant…  (Enter to send, Shift+Enter for a new line)" spellcheck="false">${esc(chat.draft)}</textarea>
      <div class="c-btns"><button class="btn primary" data-chat="${chat.busy ? 'stop' : 'ask'}">${chat.busy ? 'stop' : 'ask'}</button><button class="btn" data-chat="send" ${up ? '' : 'disabled'} title="${up ? 'Leave a note for the running coordinator session' : 'No coordinator session is running'}">send as a note</button></div></div>`;
  }
  el.classList.toggle('wide', chat.wide || chat.mode === 'console');
  applyPanelWidth(el);
  el.innerHTML = `<div class="c-head"><b>QA LOOP</b><span class="seg">${tab('assistant', 'assistant')}${tab('activity', 'activity')}${tab('console', 'console')}</span><span class="grow"></span>
      ${!up && chat.health?.product ? `<button class="btn" data-chat="open-project" data-pid="${esc(chat.health.product.pid)}" data-key="${esc(chat.health.product.key ?? '')}" title="This loop is a project's runs: open them in the Projects view">open ${esc(chat.health.product.key ?? chat.health.product.project)}</button>` : up ? '<button class="btn" data-chat="control" data-action="restart" title="Restart the coordinator session">restart</button><button class="btn" data-chat="control" data-action="stop" title="Stop the coordinator session">stop</button>' : `<button class="btn" data-chat="control" data-action="start">${chat.health?.stopped ? 'continue the loop…' : 'start the loop…'}</button>`}
      ${chat.mode === 'assistant' ? '<button class="btn" data-chat="reset" title="Forget this conversation">new chat</button>' : ''}<button class="x" data-chat="close">esc ✕</button></div>
    <div class="c-edge" data-resize="width" title="Drag to resize the panel · double-click to reset"></div>
    <div class="c-flight ${flightExpanded() ? '' : 'compact'}" ${sizeStyle('flight')}>${flightBlock()}</div><div class="c-split" data-resize="flight" title="Drag to resize · double-click to reset"></div>${banner ? banner.replace(/^<div class="c-banner/, `<div ${sizeStyle('banner')} class="c-banner`) + '<div class="c-split" data-resize="banner" title="Drag to resize · double-click to reset"></div>' : ''}${actBox}${body}`;
  placeConsole();
  if (stick && chat.mode !== 'console') { const l = $('.c-log', el); if (l) l.scrollTop = l.scrollHeight; }
}

/* Resizing: the panel's width (dragging its left edge) and the heights of the in-flight area and the banner (dragging
   the line under each). The log or console below takes what is left. Sizes are remembered; a double-click resets one. */
const SIZE_KEY = 'testlab.chat.sizes';
const sizes = (() => { try { return JSON.parse(localStorage.getItem(SIZE_KEY)) ?? {}; } catch { return {}; } })();
const saveSizes = () => { try { localStorage.setItem(SIZE_KEY, JSON.stringify(sizes)); } catch { /* storage full or off */ } };
const widthKey = () => (chat.wide || chat.mode === 'console' ? 'widthWide' : 'width');
function sizeStyle(part) { const h = sizes[part]; return h ? `style="height:${h}px;max-height:none;overflow-y:auto;flex-shrink:0"` : ''; }
function applyPanelWidth(el) { const w = sizes[widthKey()]; el.style.width = w ? `${Math.min(w, window.innerWidth - 40)}px` : ''; }
document.addEventListener('mousedown', (e) => {
  const handle = e.target.closest?.('#chat [data-resize]'); if (!handle || e.button !== 0) return;
  e.preventDefault();
  const panel = $('#chat'); const part = handle.dataset.resize;
  const box = part === 'width' ? panel : handle.previousElementSibling;
  if (!box) return;
  const start = { x: e.clientX, y: e.clientY, w: panel.getBoundingClientRect().width, h: box.getBoundingClientRect().height };
  document.body.classList.add(part === 'width' ? 'resizing-x' : 'resizing-y');
  const move = (ev) => {
    if (part === 'width') { const w = Math.max(380, Math.min(window.innerWidth - 40, start.w + (start.x - ev.clientX))); panel.style.width = `${w}px`; sizes[widthKey()] = Math.round(w); }
    else {
      // leave the log or console at least 120px
      const room = panel.getBoundingClientRect().height - 160;
      const h = Math.max(36, Math.min(room, start.h + (ev.clientY - start.y)));
      Object.assign(box.style, { height: `${h}px`, maxHeight: 'none', overflowY: 'auto', flexShrink: '0' }); sizes[part] = Math.round(h);
    }
    placeConsole();
  };
  const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); document.body.classList.remove('resizing-x', 'resizing-y'); saveSizes(); placeConsole(); };
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
});
document.addEventListener('dblclick', (e) => {
  const handle = e.target.closest?.('#chat [data-resize]'); if (!handle) return;
  const part = handle.dataset.resize; delete sizes[part === 'width' ? widthKey() : part]; saveSizes(); renderChat();
});

async function refreshFlight() { if (!chat.open) return; chat.co = await window.lab.coordination(); const el = $('#chat .c-flight'); if (el) el.innerHTML = flightBlock(); }
async function openChat(mode) { chat.open = true; if (mode) chat.mode = mode; renderChat(); await Promise.all([refreshFlight(), refreshHealth()]); renderChat(); if (chat.mode === 'activity') { chat.activity = null; await refreshActivity(); renderChat(); } $('#chat-in')?.focus();  if (chat.mode === 'console') refreshRunConsole(); }
function closeChat() { chat.open = false; chat.act = null; renderChat(); }
async function setMode(mode) { chat.mode = mode; chat.act = null; renderChat(); if (mode === 'activity') { await refreshActivity(); renderChat(); } if (mode === 'console') refreshRunConsole(); }

// The console for a project's own run (the Projects view), when no coordinator session exists: the run's live log,
// and a box whose text goes to that run's agent as the person (the same as the ticket's "Tell the agent" box).
const runCon = { pid: null, runId: null, events: [], draft: '', note: null, timer: null };
const RUN_LINE = {
  you: (e) => ['you', e.system ? 'Test Lab gave the run its brief.' : e.text],
  say: (e) => [e.agent ?? 'agent', e.text],
  tool: (e) => [`${e.agent ?? 'agent'} $`, e.text],
  task: (e) => [`${e.agent ?? 'expert'} ${e.state ?? ''}`.trim(), e.text],
  permission: (e) => ['waiting for you', `may it run ${e.tool ?? 'a tool'}: ${e.text ?? ''}? Answer on the ticket.`],
  question: (e) => ['waiting for you', `${(e.questions ?? []).map((q) => q.question).join(' / ')} Answer on the ticket.`],
  status: (e) => ['status', e.text], error: (e) => ['error', e.text], turn: (e) => ['turn', e.ok ? 'ended' : 'failed'],
};
function runConsoleHtml() {
  const p = chat.health.product;
  const lines = runCon.events.slice(-400).map((e) => { const f = RUN_LINE[e.kind]; if (!f) return ''; const [who, text] = f(e); return text ? `<div class="rl k-${esc(e.kind)}"><span class="who">${esc(who)}</span> ${esc(String(text).slice(0, 2000))}</div>` : ''; }).join('');
  return `<div class="c-log run-con" id="run-con-log">${lines || '<div class="dim">reading the run…</div>'}</div>
    <div class="c-input"><div class="dim">${esc(runCon.note ?? `${p.project} · ${p.key}. What you send goes to this run's agent as you, between its steps.`)}</div>
      <textarea id="run-con-in" rows="2" placeholder="Tell the agent something…  (Enter to send)" spellcheck="false">${esc(runCon.draft)}</textarea>
      <div class="c-btns"><button class="btn primary" data-chat="run-send">send to the run</button><button class="btn" data-chat="open-project" data-pid="${esc(p.pid)}" data-key="${esc(p.key)}">open ${esc(p.key)}</button></div></div>`;
}
async function refreshRunConsole() {
  clearTimeout(runCon.timer);
  const p = chat.health?.product;
  if (!chat.open || chat.mode !== 'console' || !p?.key) return;
  const st = await window.lab.studio.status(p.pid);
  const runId = st?.active?.runId ?? null;
  if (runId) {
    const r = await window.lab.studio.events(p.pid, runId);
    if (r?.ok) { const log = document.querySelector('#run-con-log'); const stick = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60; runCon.pid = p.pid; runCon.runId = runId; runCon.events = r.events; const keep = document.querySelector('#run-con-in'); if (keep) runCon.draft = keep.value; renderChat(); const l2 = document.querySelector('#run-con-log'); if (l2 && stick) l2.scrollTop = l2.scrollHeight; }
  }
  runCon.timer = setTimeout(refreshRunConsole, 2000);
}
async function sendToRun() {
  const box = document.querySelector('#run-con-in'); const text = (box?.value ?? '').trim();
  const p = chat.health?.product; if (!text || !p) return;
  const r = await window.lab.studio.send(p.pid, text);
  runCon.draft = r?.ok ? '' : text; runCon.note = r?.ok ? 'Sent. The agent reads it between its steps.' : `Not sent: ${r?.error ?? 'the run has ended'}`;
  renderChat(); refreshRunConsole();
}

async function ask(text) {
  const body = (text ?? chat.draft).trim();
  if (!body || chat.busy) return;
  chat.draft = ''; chat.busy = true;
  chat.msgs.push({ role: 'user', text: body }, { role: 'bot', text: '', streaming: true });
  renderChat();
  const r = await window.lab.chatAsk(body);
  const bot = chat.msgs.findLast((m) => m.role === 'bot');
  bot.streaming = false; chat.busy = false;
  if (r.ok && r.stopped) { if (!bot.text) chat.msgs.splice(chat.msgs.indexOf(bot), 1); chat.msgs.push({ role: 'note', text: 'Stopped.' }); }
  else if (r.ok) { if (!bot.text) bot.text = r.text; }
  else { if (!bot.text) chat.msgs.splice(chat.msgs.indexOf(bot), 1); chat.msgs.push({ role: 'note', bad: true, text: r.error }); }
  renderChat(); $('#chat-in')?.focus();
}

window.lab.onChat((ev) => {
  if (ev.type !== 'delta') return;
  const bot = chat.msgs.findLast((m) => m.role === 'bot' && m.streaming);
  if (!bot) return;
  bot.text += ev.text;
  const last = document.querySelector('#chat .c-log .msg.bot:last-of-type');
  const log = $('#chat .c-log');
  if (last && log) { const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60; last.outerHTML = msgHtml(bot); if (stick) log.scrollTop = log.scrollHeight; } else renderChat();
});

document.addEventListener('input', (e) => { if (e.target.id === 'chat-in') chat.draft = e.target.value; });
document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('#chat-console')) return; // the terminal gets every key
  if (e.key === 'Escape' && chat.open && !sheet.mode && !state.viewer && e.target.id !== 'chat-in') { e.preventDefault(); e.stopPropagation(); closeChat(); return; }
  if (e.target.id !== 'chat-in') return;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (chat.confirm) { chat.confirm = false; renderChat(); } else closeChat(); }
}, true);
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-chat]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const act = b.dataset.chat;
  if (act === 'close') closeChat();
  else if (act === 'ask') ask();
  else if (act === 'hint') ask(b.textContent);
  else if (act === 'stop') window.lab.chatStop();
  else if (act === 'reset') { await window.lab.chatReset(); chat.msgs = []; chat.busy = false; chat.confirm = false; chat.flightOpen = null; renderChat(); }
  else if (act === 'mode') setMode(b.dataset.mode);
  else if (act === 'agent') { chat.agent = b.dataset.agent || null; chat.activity = null; renderChat(); await refreshActivity(); renderChat(); }
  else if (act === 'tools') { chat.showTools = !chat.showTools; renderChat(); }
  else if (act === 'attach') attachConsole();
  else if (act === 'run-send') sendToRun();
  else if (act === 'detach') detachConsole();
  else if (act === 'redraw') redrawConsole();
  else if (act === 'open-project') { if (typeof openProjectTicket === 'function') openProjectTicket(b.dataset.pid, b.dataset.key || null); }
  else if (act === 'control') { chat.act = b.dataset.action; chat.actError = null; chat.startInfo = null; renderChat(); if (chat.act === 'start') { chat.startInfo = await window.lab.loopStartInfo(); renderChat(); } }
  else if (act === 'control-no') { chat.act = null; renderChat(); }
  else if (act === 'control-yes') {
    chat.acting = true; chat.actError = null; renderChat();
    const r = await window.lab.loopControl(chat.act);
    chat.acting = false;
    if (r.ok) { con.attached = false; con.note = null; chat.act = null; setTimeout(async () => { await Promise.all([refreshFlight(), refreshHealth()]); renderChat(); }, 3000); } else chat.actError = r.error;
    renderChat();
  }
  else if (act === 'toggle-flight') { chat.flightOpen = !flightExpanded(); renderChat(); }
  else if (act === 'toggle-plan') { const id = b.dataset.run; if (chat.expanded.has(id)) chat.expanded.delete(id); else chat.expanded.add(id); renderChat(); }
  else if (act === 'open-ticket') openTicket(b.dataset.key, b.dataset.item);
  else if (act === 'to-coordinator') { chat.draft = chat.msgs[Number(b.dataset.i)]?.text.replace(/\[\[open:[^\]]+\]\]/g, '').trim() ?? ''; renderChat(); $('#chat-in')?.focus(); }
  else if (act === 'send') { if (chat.draft.trim()) { chat.confirm = true; renderChat(); } else $('#chat-in')?.focus(); }
  else if (act === 'send-no') { chat.confirm = false; renderChat(); }
  else if (act === 'send-yes') {
    chat.sending = true; renderChat();
    const text = chat.draft.trim();
    const r = await window.lab.sendToCoordinator(text);
    chat.sending = false; chat.confirm = false;
    if (r.ok) { chat.msgs.push({ role: 'sent', text }, { role: 'note', text: `${r.note || 'Delivered.'} It reads it at its next step; watch IN FLIGHT above for what it does.` }); chat.draft = ''; }
    else chat.msgs.push({ role: 'note', bad: true, text: `Not sent: ${r.error}` });
    renderChat();
  } else if (act === 'act') {
    const { what, arg } = b.dataset;
    if (what === 'onboarding') openOnboarding();
    else if (what === 'settings') { await openSettings(); if (arg) document.querySelector(`#sheet [data-group="${CSS.escape(arg)}"]`)?.scrollIntoView({ block: 'start' }); }
    else if (what === 'ticket' && state.model.tickets[arg]) openTicket(arg);
    else if (what === 'run') await runInProject(arg);
  }
});

// A "test KEY" button from the assistant: the project whose Jira key matches queues the ticket and, when nothing
// else runs there, starts it; the Projects view opens on the ticket. The person's click is the only trigger.
async function runInProject(key) {
  const note = (text, bad = false) => { chat.msgs.push({ role: 'note', text, bad }); renderChat(); };
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key)) return note(`${key} is not a ticket key.`, true);
  const st = await window.lab.studio.state();
  const p = (st?.projects ?? []).find((x) => x.jira?.projectKey === key.split('-')[0]);
  if (!p) return note(`No project covers ${key.split('-')[0]}. Add one in the Projects view.`, true);
  const q = await window.lab.studio.enqueue(p.id, key);
  if (!q?.ok) return note(`${key} could not be queued: ${q?.error ?? 'unknown error'}`, true);
  const s = await window.lab.studio.status(p.id);
  if (s?.active?.key === key) note(`Testing ${key} in ${p.name}.`);
  else if (s?.active) note(`${key} is queued in ${p.name}; ${s.active.key} is running, one ticket runs at a time.`);
  else { const r = await window.lab.studio.run(p.id, key); note(r?.ok ? `Testing ${key} in ${p.name}.` : `${key} is queued in ${p.name} but did not start: ${r?.error ?? 'unknown error'}`, !r?.ok); }
  if (typeof openProjectTicket === 'function') openProjectTicket(p.id, key);
}
document.addEventListener('keydown', (e) => { if (e.target?.id === 'run-con-in' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendToRun(); } });

// the terminal's own buttons sit outside #chat
window.lab.onLoopHealth(async () => { await refreshHealth(); if (chat.open) renderChat(); });
window.lab.onOpenLoop(async () => { await refreshHealth(); openChat(chat.health?.status === 'needs-you' ? 'console' : 'activity'); });
setInterval(() => { refreshHealth().then(() => { if (chat.open && chat.mode !== 'console' && !$('#chat-in:focus') && !chat.busy && !chat.act && !chat.confirm) { const b = $('#chat .c-banner'); const want = chat.health?.status; if ((!!b) !== ['needs-you', 'down', 'stale'].includes(want)) renderChat(); } }); refreshActivity(); }, 8000);
refreshHealth();
window.addEventListener('resize', () => placeConsole());
