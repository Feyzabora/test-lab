/* The QA loop's console: the coordinator session's own terminal, with start / stop / restart and the banners that say
   when the loop waits for you or is not running. Questions about a ticket go to that ticket's assistant, in its pane. */
'use strict';

const chat = { mode: 'console', health: null, act: null, acting: false, startInfo: null, open: false, co: null };

// The loop's own terminal. Everything typed here goes to the coordinator as you; nothing is sent on open or close.
const con = { term: null, fit: null, attached: false, note: null, sizeTimer: null, sent: null, moved: false, repaint: false, shown: false, drew: null, backTimer: null, nudges: [] };
// Tell the session the terminal's size once the size has settled (a drag would otherwise send dozens), then nudge
// it by a column and back: Claude Code repaints the whole screen on a size change, which clears anything drawn at
// another width. Nothing is typed into the session.
// A local resize rewraps what the terminal already shows, even when it ends at the size the session has (hidden and
// shown again, a banner coming and going): con.moved remembers it, so the session still repaints over the rewrapped text.
function sendSize({ repaint = false, wait = null, why = 'size' } = {}) {
  clearTimeout(con.sizeTimer);
  con.why = why;
  if (repaint) con.repaint = true; // a later call that reschedules the timer must not drop an asked-for repaint
  con.sizeTimer = setTimeout(() => {
    if (!con.attached || !con.term) return;
    const cols = con.term.cols; const rows = con.term.rows;
    const same = con.sent && con.sent.cols === cols && con.sent.rows === rows;
    if (same && !con.repaint && !con.moved) return;
    con.sent = { cols, rows }; con.moved = false; con.repaint = false;
    con.nudges.push({ at: Date.now(), cols, rows, why: con.why });
    if (con.nudges.length > 20) con.nudges.shift();
    // One column narrower, and back only once the session has drawn at that width (its next output, or after a
    // second): a busy session that read both sizes at once would see no change and repaint nothing.
    window.lab.consoleResize({ cols: Math.max(40, cols - 1), rows });
    clearTimeout(con.backTimer);
    const back = () => { clearTimeout(con.backTimer); con.drew = null; if (con.attached && con.sent?.cols === cols && con.sent?.rows === rows) window.lab.consoleResize({ cols, rows }); };
    con.drew = () => setTimeout(back, 30);
    con.backTimer = setTimeout(back, 1000);
  }, wait ?? (repaint ? 0 : 180));
}
function redrawConsole() { if (!con.term) return; try { con.fit.fit(); } catch { /* not laid out */ } con.term.clear(); sendSize({ repaint: true }); con.term.focus(); }
function placeConsole() {
  const host = $('#chat-console');
  const slot = $('#chat .c-log.con');
  const show = chat.open && !!slot;
  host.hidden = !show;
  const back = show && !con.shown; con.shown = show;
  if (!show) return;
  const r = slot.getBoundingClientRect();
  Object.assign(host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  if (!con.term) {
    con.term = new window.Terminal({ fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', fontSize: 12.5, cursorBlink: true, scrollback: 5000, allowProposedApi: false, theme: { background: '#0b0d10', foreground: '#cdd5de' } });
    con.fit = new window.FitAddon.FitAddon();
    con.term.loadAddon(con.fit);
    con.term.open($('#chat-console .term-in'));
    con.term.onData((d) => { if (con.attached) window.lab.consoleInput(d); });
    con.term.onResize(() => { con.moved = true; sendSize({ why: 'resized' }); });
    window.lab.onConsoleData((d) => { con.term.write(d); con.drew?.(); });
    window.lab.onConsoleExit(() => { con.attached = false; con.note = 'Detached. The session keeps running.'; consoleBar(); });
    new ResizeObserver(() => { if (!host.hidden) { try { con.fit.fit(); } catch { /* not laid out yet */ } } }).observe(host);
  }
  try { con.fit.fit(); } catch { /* not laid out yet */ }
  consoleBar();
  if (con.attached) { con.term.focus(); if (back) sendSize({ repaint: true, wait: 150, why: 'shown' }); }
}
// Back to the window after at least a second away, or to the console after it was hidden: have the session repaint
// what it shows. A quick click elsewhere and back repaints nothing.
let awaySince = 0;
const away = () => { if (!awaySince) awaySince = Date.now(); };
const repaintShown = () => {
  if (document.hidden) { away(); return; }
  const was = awaySince; awaySince = 0;
  if (was && Date.now() - was >= 1000 && con.attached && con.shown) sendSize({ repaint: true, wait: 150, why: 'back' });
};
window.addEventListener('blur', away);
window.addEventListener('focus', repaintShown);
document.addEventListener('visibilitychange', repaintShown);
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
    : a === 'restart' ? `<b>Restart ${esc(name)}?</b><div class="dim">Claude Code restarts the session on the installed version, with its conversation. The restarted session does nothing by itself: commands it had started keep running, but it may no longer be listening for them. ${chat.health?.watcher ? 'Afterwards, open the console and type “resume the QA pipeline”.' : 'In ready mode that is all it needs: it waits for you in the console.'}</div>`
      : chat.startInfo?.resume ? `<b>Continue ${esc(chat.startInfo.resume)}?</b><div class="dim">This wakes the stopped session in the background, with its conversation and its saved options, ${chat.startInfo.mode === 'watching' ? 'and tells it to resume the pipeline (ticket watcher on).' : 'in ready mode: it waits for you in the console and picks up no ticket.'}</div><pre>${esc(`cd ${chat.startInfo.workspace}\n${chat.startInfo.command}`)}</pre>` : `<b>Start the QA coordinator?</b><div class="dim">This starts a new background Claude Code session in the checkout, in auto permission mode. ${chat.startInfo?.mode === 'watching' ? 'The ticket watcher is on: it will poll Jira, claim tickets, run tests and draft comments; anything it posts still waits for your yes while posting mode is "confirm".' : 'It starts in ready mode: it waits for you in the console and picks up no Jira ticket until you switch the ticket watcher on.'}</div>${chat.startInfo ? `<pre>${esc(`cd ${chat.startInfo.workspace ?? '(no checkout chosen)'}\n${chat.startInfo.command}`)}</pre>${chat.startInfo.sessions.length ? `<div class="dim">Sessions already in this folder: ${chat.startInfo.sessions.map((x) => `${esc(x.name ?? x.id)} (${esc(x.state ?? '?')})`).join(', ')}. If one of them is the loop, open it instead: two loops would claim and post twice.</div>` : ''}` : ''}`;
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

// The coordinator's ask (a folder to trust, a failed start), wherever the person is: the header line, Projects, the console.
function coordAskHtml(where) {
  const h = chat.health; const pb = h?.problem;
  if (!pb) return '';
  const title = pb.kind === 'trust' ? 'Coordinator needs your OK' : 'Coordinator could not start';
  // the header line has room for the ask itself; the reason is its tooltip and is written out on Projects and the console
  if (where === 'top') return `<div class="coord-ask top" title="${esc(`${pb.why} ${pb.next}`)}"><b class="warn">△<span class="wide"> ${title}</span></b>${canAllow(h) ? '<button class="btn primary" data-chat="allow-ask"><span class="wide">let it use the folder…</span><span class="narrow">coordinator: allow…</span></button>' : ''}<button class="btn" data-chat="retry">try again</button></div>`;
  return `<div class="coord-ask ${where}"><b class="warn">△ ${title}.</b> <span class="dim">${esc(pb.why)} ${esc(pb.next)}</span> ${canAllow(h) ? '<button class="btn primary" data-chat="allow-ask">let it use the folder…</button>' : ''}<button class="btn" data-chat="retry">try again</button></div>`;
}
// Allow is offered for the coordinator's own folder only, and only while Claude Code's record does not trust it yet
// (Test Lab decides which: a folder this start needs, found by the check or named by Claude Code when it refused)
const canAllow = (h) => h?.problem?.kind === 'trust' && !!h.problem.allow;
// Test Lab's own question; Allow has Test Lab record the person's OK in Claude Code's settings, for that folder only
function renderAllow() {
  let el = $('#coord-dialog');
  if (!chat.allow) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'coord-dialog'; document.body.appendChild(el); }
  const a = chat.allow; const pb = chat.health?.problem;
  const dir = (pb?.allow ? pb.recordAt ?? pb.folder : null) ?? chat.health?.workspaceRecord ?? chat.health?.workspace ?? '';
  const asked = pb?.allow ? pb.folder : chat.health?.workspace;
  el.innerHTML = `<div class="cd-box" role="dialog" aria-modal="true"><h3>Let the QA coordinator work in this folder?</h3>
    <code class="cd-path">${esc(dir)}</code>${asked && dir !== asked ? `<p class="dim">The coordinator works in ${esc(asked)}, inside that git checkout; Claude Code keeps its trust at the checkout's root.</p>` : ''}
    <p class="dim">The coordinator runs here, and Claude Code has not been told yet that you trust this folder. Trusting it lets Claude Code sessions read and act on files in it. On Allow, Test Lab records your OK in Claude Code's settings for this folder only, after keeping a copy of those settings.</p>
    ${a.error ? `<div class="g fail cd-err">${esc(a.error)} Press try again, or Not now.</div>` : ''}
    <div class="frow2"><span class="grow"></span><button class="btn" data-chat="not-now" ${a.busy ? 'disabled' : ''}>Not now</button><button class="btn primary" data-chat="allow" ${a.busy ? 'disabled' : ''}>${a.busy ? 'recording…' : a.error ? 'try again' : 'Allow'}</button></div></div>`;
}
function renderCoordAsk() { const el = $('#coord-ask'); if (el) el.innerHTML = coordAskHtml('top'); }
async function refreshHealth() {
  const before = `${chat.health?.status}|${chat.health?.mode}|${!!chat.health?.coordinator}`;
  const askWas = JSON.stringify(chat.health?.problem ?? null) + (chat.health?.dataTrusted ?? '');
  chat.health = await window.lab.loopStatus();
  renderCoordAsk();
  if (askWas !== JSON.stringify(chat.health?.problem ?? null) + (chat.health?.dataTrusted ?? '') && typeof studio !== 'undefined' && studio.open && typeof renderStudio === 'function') renderStudio();
  if (before !== `${chat.health?.status}|${chat.health?.mode}|${!!chat.health?.coordinator}` && state.model && typeof renderLoop === 'function') renderLoop();
  const waiting = waitingRows(chat.health);
  if (waiting.join() !== (state.waiting ?? []).join()) { state.waiting = waiting; if (typeof renderList === 'function') renderList(); }
  const pill = $('#health');
  if (pill) {
    const h = chat.health;
    const cls = { working: 'ok', idle: 'ok', ready: 'ok', 'needs-you': 'need', down: 'down', stale: 'stale' }[h.status] ?? '';
    // the ask in the header says it once: the pill steps aside while it shows
    pill.className = `pill ${cls}`; pill.hidden = !!h.problem && h.status !== 'needs-you';
    if (h.problem && h.status !== 'needs-you') pill.className = 'pill stale';
    pill.textContent = h.status === 'needs-you' ? '● waiting for you' : h.problem ? `△ coordinator ${h.coordinatorLabel ?? h.label}` : h.status === 'down' ? (h.stoppedByUser && !h.product ? '○ coordinator stopped' : h.starting ? '○ coordinator starting' : '○ loop not running') : h.status === 'stale' ? `△ ${h.label}` : h.status === 'ready' ? '● coordinator ready' : `● loop ${h.label}`;
    pill.title = h.reason ?? '';
  }
}

function renderChat() {
  const el = $('#chat');
  document.body.classList.toggle('has-chat', chat.open);
  if (!chat.open) { el.hidden = true; placeConsole(); return; }
  el.hidden = false;
  const h = chat.health;
  const up = !!chat.co?.coordinator && chat.health?.status !== 'down';
  const banner = !h ? '' : h.status === 'needs-you'
    ? h.product ? `<div class="c-banner need"><b>${esc(h.product.key)} is waiting for you.</b> ${esc(h.reason ?? '')}${(h.questions ?? []).map((q) => `<div class="q">${esc(q.question)}</div>`).join('')}<div class="frow2"><button class="btn primary" data-chat="open-project" data-pid="${esc(h.product.pid)}" data-key="${esc(h.product.key)}">open ${esc(h.product.key)}</button></div></div>`
    : `<div class="c-banner need"><b>The loop is waiting for you.</b> ${esc(h.questions?.length ? '' : h.reason ?? '')}${(h.questions ?? []).map((q) => `<div class="q">${esc(q.question)}${q.options?.length ? `<span class="faint"> · ${q.options.map(esc).join(' / ')}</span>` : ''}</div>`).join('')}${h.text ? `<div class="dim q">${esc(h.text)}</div>` : ''}<div class="dim q">Answer it in the console below.</div></div>`
    : h.problem
      ? `<div class="c-banner down"><b>${h.problem.kind === 'trust' ? 'The coordinator needs your OK.' : 'The coordinator could not start.'}</b> ${esc(h.problem.why)}<div class="dim q">${esc(h.problem.next)}</div><div class="frow2">${canAllow(h) ? '<button class="btn primary" data-chat="allow-ask">let it use the folder…</button>' : ''}<button class="btn ${h.problem.kind === 'trust' ? '' : 'primary'}" data-chat="retry">try again</button></div></div>`
    : h.status === 'down'
      ? `<div class="c-banner down"><b>${h.stoppedByUser ? 'You stopped the coordinator.' : h.starting ? 'Starting the coordinator…' : 'The loop is not running.'}</b> ${esc(h.reason ?? '')}<div class="frow2"><button class="btn primary" data-chat="control" data-action="start">${h.stopped ? 'continue the loop…' : 'start the loop…'}</button></div></div>`
      : h.status === 'stale' ? `<div class="c-banner stale"><b>The loop may be stuck: ${esc(h.label)}.</b> ${esc(h.reason ?? '')}</div>` : '';
  const actBox = chat.act ? actionBox() : '';
  const body = !up && h?.product?.key ? runConsoleHtml() : '<div class="c-log con"></div>';
  el.classList.add('wide');
  applyPanelWidth(el);
  const modeText = !h ? '' : h.status === 'ready' ? ' · ready' : h.mode === 'watching' ? ' · watching Jira' : '';
  // the two switches: the ticket watcher (ready vs watching) and whether Test Lab keeps a coordinator running at all
  const toggles = !h ? '' : `<button class="btn tog ${h.watcher ? 'on' : ''}" data-chat="watcher" data-on="${h.watcher ? '0' : '1'}" ${chat.acting ? 'disabled' : ''} title="${h.watcher ? 'The coordinator watches Jira and claims tickets. Switch off: it waits for you in the console (ready mode).' : 'Ready mode: the coordinator picks up no ticket by itself. Switch on to have it watch Jira and work tickets.'}">ticket watcher: ${h.watcher ? 'on' : 'off'}</button><button class="btn tog ${h.keepRunning ? 'on' : ''}" data-chat="keep" data-on="${h.keepRunning ? '0' : '1'}" title="${h.keepRunning ? 'Test Lab starts or continues the coordinator whenever none runs. Switch off to start it only by hand.' : 'Test Lab does not start the coordinator by itself. Switch on to keep one running.'}">keep running: ${h.keepRunning ? 'on' : 'off'}</button>`;
  holdScroll(el, () => {
  el.innerHTML = `<div class="c-head"><b>CONSOLE</b><span class="dim c-sub">${up ? `${esc(chat.co.coordinator.name ?? 'the coordinator')}${modeText}` : h?.product?.key ? `${esc(h.product.project ?? '')} · ${esc(h.product.key)}` : 'the QA loop'}</span><span class="grow"></span>${toggles}
      ${!up && h?.product ? `<button class="btn" data-chat="open-project" data-pid="${esc(h.product.pid)}" data-key="${esc(h.product.key ?? '')}" title="This loop is a project's runs: open them in the Projects view">open ${esc(h.product.key ?? h.product.project)}</button>` : up ? '<button class="btn" data-chat="control" data-action="restart" title="Restart the coordinator session">restart</button><button class="btn" data-chat="control" data-action="stop" title="Stop the coordinator session">stop</button>' : `<button class="btn" data-chat="control" data-action="start">${h?.stopped ? 'continue the loop…' : 'start the loop…'}</button>`}
      <button class="x" data-chat="close">esc ✕</button></div>
    <div class="c-edge" data-resize="width" title="Drag to resize the panel · double-click to reset"></div>
    ${chat.togNote ? `<div class="c-note dim">${esc(chat.togNote)}</div>` : ''}${banner ? banner.replace(/^<div class="c-banner/, `<div ${sizeStyle('banner')} class="c-banner`) + '<div class="c-split" data-resize="banner" title="Drag to resize · double-click to reset"></div>' : ''}${actBox}${body}`;
  });
  placeConsole();
}

/* Resizing: the panel's width (dragging its left edge) and the banner's height (dragging the line under it). The
   console below takes what is left. Sizes are remembered; a double-click resets one. */
const SIZE_KEY = 'testlab.chat.sizes';
const sizes = (() => { try { return JSON.parse(localStorage.getItem(SIZE_KEY)) ?? {}; } catch { return {}; } })();
const saveSizes = () => { try { localStorage.setItem(SIZE_KEY, JSON.stringify(sizes)); } catch { /* storage full or off */ } };
const widthKey = () => 'widthWide';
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

async function refreshCo() { chat.co = await window.lab.coordination(); }
async function openChat() { chat.open = true; renderChat(); await Promise.all([refreshCo(), refreshHealth()]); renderChat(); refreshRunConsole(); }
function closeChat() { chat.open = false; chat.act = null; clearTimeout(runCon.timer); renderChat(); }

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
  if (!chat.open || !p?.key) return;
  const st = await window.lab.studio.status(p.pid);
  const runId = st?.active?.runId ?? null;
  if (runId) {
    const r = await window.lab.studio.events(p.pid, runId);
    if (r?.ok) { const log = document.querySelector('#run-con-log'); const stick = !log || (!log.dataset.away && log.scrollHeight - log.scrollTop - log.clientHeight < 60); runCon.pid = p.pid; runCon.runId = runId; runCon.events = r.events; const keep = document.querySelector('#run-con-in'); if (keep) runCon.draft = keep.value; renderChat(); const l2 = document.querySelector('#run-con-log'); if (l2 && stick) l2.scrollTop = l2.scrollHeight; }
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

document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('#chat-console')) return; // the terminal gets every key
  if (e.key === 'Escape' && chat.open && !sheet.mode && !state.viewer) { e.preventDefault(); e.stopPropagation(); closeChat(); }
}, true);
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-chat]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const act = b.dataset.chat;
  if (act === 'close') closeChat();
  else if (act === 'attach') attachConsole();
  else if (act === 'allow-ask') { chat.allow = { busy: false, error: null }; renderAllow(); }
  else if (act === 'not-now') { chat.allow = null; renderAllow(); await window.lab.coordinatorNotNow(); }
  else if (act === 'allow') {
    chat.allow = { busy: true, error: null }; renderAllow();
    const r = await window.lab.coordinatorAllow();
    chat.allow = r.ok ? null : { busy: false, error: r.error }; renderAllow();
    await Promise.all([refreshCo(), refreshHealth()]); if (chat.open) renderChat();
  }
  else if (act === 'retry') { b.disabled = true; await window.lab.coordinatorRetry(); await Promise.all([refreshCo(), refreshHealth()]); renderChat(); }
  else if (act === 'run-send') sendToRun();
  else if (act === 'detach') detachConsole();
  else if (act === 'redraw') redrawConsole();
  else if (act === 'open-project') { if (typeof openProjectTicket === 'function') openProjectTicket(b.dataset.pid, b.dataset.key || null); }
  else if (act === 'control') { chat.act = b.dataset.action; chat.actError = null; chat.startInfo = null; renderChat(); if (chat.act === 'start') { chat.startInfo = await window.lab.loopStartInfo(); renderChat(); } }
  else if (act === 'control-no') { chat.act = null; renderChat(); }
  else if (act === 'watcher' || act === 'keep') {
    const on = b.dataset.on === '1';
    chat.acting = true; chat.togNote = act === 'watcher' ? (on ? 'Switching the ticket watcher on…' : 'Switching the ticket watcher off…') : null; renderChat();
    const r = act === 'watcher' ? await window.lab.coordinatorWatcher(on) : await window.lab.coordinatorKeep(on);
    chat.acting = false;
    chat.togNote = r.ok ? (r.note ?? null) : `Not switched: ${r.error}`;
    if (r.ok && act === 'watcher') con.attached = false;
    await Promise.all([refreshCo(), refreshHealth()]); renderChat();
  }
  else if (act === 'control-yes') {
    chat.acting = true; chat.actError = null; renderChat();
    const r = await window.lab.loopControl(chat.act);
    chat.acting = false;
    if (r.ok) { con.attached = false; con.note = null; chat.act = null; setTimeout(async () => { await Promise.all([refreshCo(), refreshHealth()]); renderChat(); }, 3000); } else chat.actError = r.error;
    renderChat();
  }
});

document.addEventListener('keydown', (e) => { if (e.target?.id === 'run-con-in' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendToRun(); } });

// the terminal's own buttons sit outside #chat
window.lab.onLoopHealth(async () => { await refreshHealth(); if (chat.open) renderChat(); });
window.lab.onOpenLoop(async () => { await refreshHealth(); openChat(); });
setInterval(() => { refreshHealth().then(() => { if (chat.open && !chat.act && !document.querySelector('#run-con-in:focus')) { const b = $('#chat .c-banner'); const want = chat.health?.status; if ((!!b) !== ['needs-you', 'down', 'stale'].includes(want)) renderChat(); } }); }, 8000);
refreshHealth();
window.addEventListener('resize', () => placeConsole());
