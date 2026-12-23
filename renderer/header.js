/* The header: the wordmark, the project switcher, Projects / Loop, one status line for the whole window, the auto-run
   switch (the only global switch), the coordinator pill, the shortcuts popover (?) and Settings (⚙, a toggle). */
'use strict';

document.getElementById('help').innerHTML = icon('help');
document.getElementById('gear').innerHTML = icon('gear');

const SHORTCUTS = [['/', 'find a ticket'], ['j k  ↓ ↑', 'next / previous ticket'], ['1–7', 'ticket tabs'], ['← →  Home End', 'move in the tab row'], ['r', 'run · pause · resume'], ['c', 'console'], [',', 'Settings'], ['Esc', 'close or clear'], ['?', 'these shortcuts']];
function toggleHelp(open = document.getElementById('help-pop').hidden) {
  const pop = document.getElementById('help-pop');
  if (open) pop.innerHTML = `<b>Shortcuts</b>${SHORTCUTS.map(([k, what]) => `<div class="kr"><span>${esc(what)}</span><span>${k.split('  ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' ')}</span></div>`).join('')}`;
  pop.hidden = !open;
  document.getElementById('help').setAttribute('aria-expanded', String(open));
}
// first in line for the keyboard (registered before the views' own handlers): ? and Esc for the popover
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '') || e.target?.closest?.('#chat-console');
  if (e.key === '?' && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); e.stopImmediatePropagation(); toggleHelp(); return; }
  if (e.key === 'Escape' && !document.getElementById('help-pop').hidden) { e.preventDefault(); e.stopImmediatePropagation(); toggleHelp(false); }
}, true);
document.addEventListener('click', (e) => { const pop = document.getElementById('help-pop'); if (!pop.hidden && !e.target.closest?.('#help-pop, #help')) toggleHelp(false); });

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// The status line: what needs you, what is ready, running and paused, and when Jira was last asked (a click there asks
// now). "needs you" and "ready" lead to those tickets.
// The coordinator's problem (Claude Code wants an OK for the coordinator's folder, or it could not start): never only
// inside the closed console. Health is read at startup whether or not the console was ever opened.
function coordProblem() { const h = typeof chat !== 'undefined' ? chat.health : null; return h?.problem ?? null; }
function coordStatusHtml() {
  const pr = coordProblem(); if (!pr) return '';
  return `<button type="button" class="link-btn need" data-act="coord-ok" title="${esc(pr.why ?? '')}">${pr.kind === 'trust' ? 'Coordinator needs your OK — let it use the folder…' : 'Coordinator could not start — see why'}</button>`;
}
// This computer's own check (src/health.js): one line, only while something is wrong; the rest is in Settings
let fitness = null;
async function loadFitness() { try { fitness = await window.lab.setupHealth(); } catch { return; } renderStatus(); if (typeof sheet !== 'undefined' && sheet.mode === 'settings') renderFitness(); }
window.lab.onSetupHealth(loadFitness);
function fitnessLine(full) {
  const x = fitness?.line; if (!x) return '';
  return `<button type="button" class="link-btn ${x.level === 'red' ? 'need' : 'warn'}" data-act="setup" title="${esc(x.line)}">${esc(full ? x.line : x.short)}${fitness.more ? ` +${fitness.more}` : ''}</button>`;
}
// The status line's coordinator link: Test Lab's own trust dialog for a trust ask it can answer, else the console with the reason
async function openCoordinatorAsk() {
  if (typeof canAllow === 'function' && canAllow(chat.health)) { chat.allow = { busy: false, error: null }; renderAllow(); return; }
  await openChat();
}
// Who auto-run is, in one sentence: the coordinator session, or Test Lab's own runner
function autoLine(st) {
  const a = st?.auto; if (!a) return 'Test Lab tests the tickets of the pickup query itself, one at a time.';
  if (a.note) return a.note;
  return st.on ? `${a.name} watches Jira and tests the tickets, in its own session.` : `${a.name} picks up no ticket. Switch auto-run on to have it watch Jira.`;
}
function renderStatus() {
  const el = document.getElementById('status'); if (!el || typeof studio === 'undefined') return;
  const st = studio.status; const p = typeof project === 'function' ? project() : null;
  const sw = document.getElementById('autorun');
  const co = coordStatusHtml(); const own = fitnessLine(false);
  if (!p || !st) { const html = [co, own, studio.data && !studio.data.projects?.length ? '<span class="dim">No project yet</span>' : ''].filter(Boolean).join('<span class="sep" aria-hidden="true"> · </span>'); sw.hidden = true; fitStatus(el, html, html.replace(/>[^<]*<\/button>/, '>Coordinator needs your OK…</button>')); renderSwitcher(); return; }
  sw.hidden = false; sw.setAttribute('aria-pressed', String(!!st.on)); sw.classList.toggle('on', !!st.on); sw.title = `Auto-run: ${autoLine(st)}`;
  const n = (...s) => st.tickets.filter((t) => s.includes(t.state)).length;
  const need = n('needs-you'); const ready = n('awaiting-approval'); const asks = askingFirst(st.tickets).length; const running = n('running', 'posting'); const paused = n('paused');
  const jira = (short) => (studio.busy === 'poll' ? `<span class="faint">${short ? 'Jira…' : 'checking Jira…'}</span>` : `<button type="button" class="link-btn${st.lastError ? ' warn' : ''}" data-s="poll" title="${esc(st.lastError ? `Jira: ${st.lastError}. Click to try again.` : `${st.lastPoll ? `Jira checked ${ago(st.lastPoll)}. ` : ''}Click to check Jira now`)}">${short ? `Jira${st.lastError ? ' !' : ''}` : st.lastError ? 'Jira not reachable' : st.lastPoll ? `Jira ${esc(ago(st.lastPoll))}` : 'Jira not checked yet'}</button>`);
  // what waits for the person first; whether auto-run is on is on its switch, just beside. cut: what goes when it does not
  // fit, one after the other: Jira's age, then the words, then who does auto-run. What waits for the person stays.
  const line = (cut, full = false) => {
    const parts = []; const short = cut > 1;
    if (need) parts.push(`<button type="button" class="link-btn need" data-act="needs" title="The oldest question; again for the next">${need === 1 ? '1 needs you' : `${need} need you`}</button>`);
    if (ready) parts.push(`<button type="button" class="link-btn need" data-act="ready" title="The oldest draft to post; again for the next">${ready} ${short ? 'ready' : 'ready to post'}</button>`);
    if (asks) parts.push(`<button type="button" class="link-btn need" data-act="requests" title="What the coordinator asks for in Jira, the oldest first; again for the next">${asks} ${asks === 1 ? 'request' : 'requests'}</button>`);
    if (co) parts.push(short ? co.replace(/>[^<]*<\/button>$/, `>${coordProblem()?.kind === 'trust' ? 'Coordinator needs your OK…' : 'Coordinator could not start…'}</button>`) : co);
    if (own) parts.push(fitnessLine(full));
    if (running) parts.push(`<span>${running} running</span>`);
    if (paused) parts.push(`<span class="paused">${paused} paused</span>`);
    if (st.auto && cut < 3) parts.push(`<span class="dim" id="auto-by" title="${esc(autoLine(st))}">${esc(st.auto.pending ? `asking ${st.auto.name}…` : `auto-run by ${st.auto.name}`)}</span>`);
    parts.push(jira(cut > 0));
    return parts.join('<span class="sep" aria-hidden="true"> · </span>');
  };
  fitStatus(el, ...(own ? [line(0, true)] : []), line(0), line(1), line(2), line(3));
  renderSwitcher();
}
// The status line fits the header: the first of the forms that does, the fullest first; if none fits beside the controls,
// it takes its own row under them (never clipped, never under the auto-run switch).
function fitStatus(el, ...forms) {
  const top = document.getElementById('top'); const set = (html) => { if (el.dataset.html !== html) { const at = el.contains(document.activeElement) ? document.activeElement.dataset.act : null; el.innerHTML = html; el.dataset.html = html; if (at) el.querySelector(`[data-act="${at}"]`)?.focus(); } };
  const fits = (l) => l.some((html) => { set(html); return el.scrollWidth <= el.clientWidth + 1; });
  top.classList.remove('two-row'); if (!fits(forms)) { top.classList.add('two-row'); fits(forms); }
  document.documentElement.style.setProperty('--top-h', `${top.offsetHeight}px`); // the pages below follow its height
}
// refit when the window's width changes (a ResizeObserver also sees it in a window that is never shown)
{ let w = 0; const refit = () => { if (innerWidth === w) return; w = innerWidth; if (typeof studio !== 'undefined') { const el = document.getElementById('status'); if (el) el.dataset.html = ''; renderStatus(); } };
  window.addEventListener('resize', refit); new ResizeObserver(refit).observe(document.documentElement); }
// the project's name once, and the select only as wide as that name
function sizeSwitcher(sel) {
  const t = sel.selectedOptions[0]?.textContent ?? ''; const c = (sizeSwitcher.c ??= document.createElement('canvas').getContext('2d'));
  c.font = getComputedStyle(sel).font; sel.style.width = `${Math.ceil(c.measureText(t).width) + 46}px`;
}
function renderSwitcher() {
  const el = document.getElementById('switcher'); const d = studio.data;
  for (const b of document.querySelectorAll('#top .navtab')) b.classList.toggle('on', (b.dataset.act === 'loop') === (studio.view === 'loop' || !studio.open));
  if (!d?.projects?.length || studio.builder) { el.innerHTML = ''; el.dataset.html = ''; return; } // cleared: the next draw puts it back
  const html = `<span class="sel"><select data-s-change="project" aria-label="Project">${d.projects.map((p) => `<option value="${esc(p.id)}" ${p.id === studio.pid ? 'selected' : ''}>${esc(p.name || p.jira.projectKey)}</option>`).join('')}<option disabled>──────</option><option value="__edit">Edit this project's setup…</option><option value="__new">+ New project…</option></select>${icon('chevron')}</span>`;
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  const sel = el.querySelector('select'); if (sel) { sel.value = studio.pid ?? sel.value; sizeSwitcher(sel); }
}
// "needs you" and "ready" in the status line: the ticket that has waited longest, its card in view and with the keyboard;
// pressed again there, the next one. From wherever the window is: the Loop page, Settings, another tab.
async function openOldest(state) { // state 'request': a ticket the coordinator asks something for
  if (typeof studio === 'undefined' || !studio.status || studio.builder) return;
  const asks = state === 'request'; const list = asks ? askingFirst(studio.status.tickets) : groupsOf(studio.status.tickets.filter((t) => t.state === state), studio.status.active)[0]?.tickets ?? [];
  const here = studio.open && studio.view === 'tickets' && !studio.foreign && studio.pane === 'overview' && !(typeof sheet !== 'undefined' && sheet.mode);
  const t = nextOf(list, here ? studio.sel : null); if (t) return openTicketCard(t.key, asks ? '[data-request]' : '#pin');
}
// a ticket's page on its state card, with the keyboard on the card
async function openTicketCard(key, card = '#pin') {
  if (typeof sheet !== 'undefined' && sheet.mode) closeSheet();
  if (leaveViewer()) showViewer();
  if (!studio.open) await openStudio();
  readNote(); if (studio.sel !== key) studio.det = null;
  Object.assign(studio, { sel: key, view: 'tickets', pane: 'overview', foreign: null, next: null, eventsRun: undefined }); await loadStatus(); renderStudio();
  document.querySelector('#studio .s-pane')?.scrollTo({ top: 0 }); if (!typing()) document.querySelector(`#studio ${card}`)?.focus({ preventScroll: true });
  document.querySelector('#studio .s-ticket.on')?.scrollIntoView({ block: 'nearest' });
}
// a file open in the viewer is closed first
function leaveViewer() { if (typeof state === 'undefined' || !state.viewer) return false; state.viewer = null; return true; }
setInterval(() => { if (typeof studio !== 'undefined' && studio.status) { renderStatus(); refreshAges(); } }, 30_000);
loadFitness();
