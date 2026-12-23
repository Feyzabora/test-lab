// Settings → Coordinator, for a session started outside Test Lab: why what it asks for keeps waiting, the way to a session
// that has the proof, and handover notes for that one.
const OTHER_SESSION = 'use another session…'; const OWN_SESSION = 'let Test Lab start its own session';
const handover = { text: null, typed: false, said: null, note: null, timer: null }; // text: what is in the field, null: not read yet; said: what was taken out of it
function coordProofHtml(h) {
  if (!h.attached) return '';
  const up = ownOf(h)?.status !== 'down';
  return `<div class="dim" id="coord-proof">What it asks for in Jira always waits for your click: only a session Test Lab started has the proof that a request is the coordinator's own. To get one, ${up ? 'press <b>Stop</b> in its console, then' : 'press'} <b>${esc(OTHER_SESSION)}</b> here and <b>${esc(OWN_SESSION)}</b>.${up ? ' Before you stop it, it can write handover notes for the new session.' : ''}</div>
    ${up ? `<div class="frow2"><button type="button" class="btn" data-chat="handover-ask" ${handover.timer ? 'disabled' : ''}>${handover.timer ? 'waiting for its notes…' : 'ask it for handover notes'}</button></div>` : ''}${handover.note ? `<div class="dim" role="status" id="handover-note">${esc(handover.note)}</div>` : ''}`;
}
const handoverSize = () => (handover.text ? `${handover.text.length.toLocaleString('en-US')} characters. ${handover.said ?? ''}`.trim() : '');
const ownSessionHtml = (h) => (h.attached ? `<div><label class="dim" for="handover-text">Handover notes for the new session (optional; it reads them as background)</label><textarea id="handover-text" class="handover" data-handover rows="6" spellcheck="false" placeholder="What is in hand, what was agreed, what is open">${esc(handover.text ?? '')}</textarea>
      <div class="dim" id="handover-size">${esc(handoverSize())}</div>
      <div class="frow2"><button type="button" class="btn" data-chat="own-session">${esc(OWN_SESSION)}</button></div></div>` : '');
// the notes the old session wrote; what the person typed is never written over
async function readHandover() { const r = await window.lab.coordinatorHandover(); if (r?.text && !handover.typed) { handover.text = r.text; handover.said = r.note ?? null; } if (r?.why) handover.note = r.why; return r; }
const handoverDone = (note) => { clearInterval(handover.timer); handover.timer = null; handover.note = note; if (sheet.mode === 'settings') renderSheet(); };
async function askHandover() {
  if (handover.timer) return; const r = await window.lab.coordinatorHandoverAsk();
  if (!r.ok) { handoverDone(`Not asked: ${r.error}`); return; }
  const until = Date.now() + 10 * 60e3; handover.note = 'Asked. Its notes appear here when it has written them.';
  handover.timer = setInterval(async () => {
    const r = await readHandover(); if (r?.why) handoverDone(r.why);
    else if (r) handoverDone(`Its notes are here: press "${OTHER_SESSION}" to read them.`);
    else if (Date.now() > until) handoverDone('No notes yet. Look in its console, or write them yourself.');
  }, 2000);
  renderSheet();
}
const forgetHandover = () => { clearInterval(handover.timer); Object.assign(handover, { text: null, said: null, typed: false, note: null, timer: null }); };
document.addEventListener('input', (e) => { if (e.target.matches?.('[data-handover]')) { handover.text = e.target.value; handover.typed = !!e.target.value.trim(); const n = document.getElementById('handover-size'); if (n) n.textContent = handoverSize(); } });
