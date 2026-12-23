/* What Test Lab may do on its own, in words: the switches of Settings → Permissions and of the setup, and the two lists
   (without asking, after you approve) of the setup's Review. The setting itself lives in src/product/projects.js. */
'use strict';

const PERMS = [
  ['defects', 'Create bug tickets', 'create bug tickets', 'Confirmed bugs, found by a run or proposed by the assistant or the coordinator, are filed in Jira at once. One without an independent confirmation waits for you.'],
  ['comment', 'Post comments on tickets', 'post comments on tickets', "The run's comment and its evidence go on the ticket, once none of its bugs waits for you."],
  ['move', 'Move tickets', 'move tickets', 'The ticket moves when the run ends, after the comment; while the comment waits, the move waits too.'],
  ['pr', 'Comment on pull requests', 'comment on pull requests', "The run's note goes on the ticket's pull request, once none of its bugs waits for you."],
];
// What the coordinator may ask for that then goes out without a click. sub: only adds to the switch above it.
const COORD_PERMS = [
  ['coordComment', 'Post the comments it asks for', 'post comments the coordinator asks for', 'A comment that passes the checks (verdict line, length, secrets, evidence) is posted at once; one that does not waits for you.'],
  ['coordUnreviewed', 'Also with evidence nobody marked as reviewed', 'attach evidence to them that nobody marked as reviewed', 'Off, a comment with a file that has no review mark waits for you.', 'coordComment'],
  ['coordMove', 'Make the moves it asks for', 'make moves the coordinator asks for', 'The ticket moves at once, once the comment asked for with it is posted, and only along a move Jira offers. Never from or to a never-touch status, apart from a Done status you pick below.'],
  ['coordDone', 'May also move to Done', 'also move tickets to Done for it', 'You pick which Done statuses. Off, a move to one waits for you, and one on the never-touch list is refused.', 'coordMove'],
];
// what the person reads above these switches, in the setup and in Settings
const COORD_SAYS = `<p class="dim">The coordinator never writes to Jira; it asks Test Lab with a file. Off, each request waits for one click on its ticket. On, one that passes the checks goes out, at most 20 in an hour, if it carries the proof only the coordinator's session was given; any other waits for you. It may name any ticket of this Jira project.</p><p class="dim" data-coord-limit>Project runs are kept away from that folder and never get the proof. Still, a run or another program has your rights on this computer: one that searches for the proof could pass as the coordinator. Off is the only setting where nothing goes out without you.</p>`;
const coordWords = (on) => COORD_PERMS.filter(([a]) => on?.[a] && (a !== 'coordDone' || on.coordDoneTo?.length)).map(([a, , w]) => (a === 'coordDone' ? `also move tickets to ${andList(on.coordDoneTo)} for it` : w));
// Not something that leaves the computer, so not in the lists of what is sent: a run's question answered by itself
const ROUTINE = ['routine', 'Answer routine questions with the safe default while auto-run is on', 'Three fixed questions only: wait ten more minutes, go on with the other scenarios while one is blocked, leave out an extra check nobody asked for. What was left open is in the comment, and a pass with a scenario left open waits for you. Every other question waits for you, whatever it says (a live site, a sign-in, orders, posting, deleting), and so does every permission. Each answer is shown on the ticket.'];
// what a ticket's run waits on: of the run in progress, or of one set aside so other tickets could go on
const requestsOf = (t, active) => active?.requests?.length ? active.requests : (t?.parked?.requests ?? []).filter((q) => !q.answer);
// A project that reports bugs in the comment: runs file none, whatever the switch says; only proposed bugs become tickets
const inComment = (practices) => practices?.defects?.mode === 'comment';
const PROPOSED_ONLY = 'create tickets for bugs the assistant or the coordinator proposes';
const permWords = (on, want, practices) => PERMS.filter(([a]) => !!on?.[a] === want).map(([a, , w]) => (a === 'defects' && inComment(practices) ? PROPOSED_ONLY : w));
const bugLine = 'This project reports bugs in the ticket comment, so the bugs a run finds are not filed as tickets. Only a confirmed bug the assistant or the coordinator proposes is filed at once; one without an independent confirmation waits for you.';
// "a, b and c"
const andList = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '');
// what the project's stages send at all: a switch never adds to it
function permSends({ workflow, stages = [], practices }) {
  const all = [{ posts: workflow.posts, onPass: workflow.onPass, onFail: workflow.onFail }, ...stages];
  return { defects: all.some((s) => s.posts?.defects), comment: all.some((s) => s.posts?.comment), move: all.some((s) => s.posts?.move && (s.onPass || s.onFail)), pr: !!practices?.github?.prComments && all.some((s) => s.posts?.pr) };
}
// attr: how the switch says which one it is to the page it is on
// ticketsAttr: the attribute of the button that makes the project file its bugs as tickets
function permRows(on, sends, attr, practices, ticketsAttr = '') {
  const offer = `<div class="s-warn" data-perm-tickets>With this on, the bugs a run finds still go in the comment only. As tickets, each run's confirmed bugs are filed and the comment names their keys. <button type="button" class="btn" id="perm-${attr}-tickets" ${ticketsAttr}>file them as tickets</button></div>`;
  return [...PERMS, [ROUTINE[0], ROUTINE[1], null, ROUTINE[2]]].map(([a, label, , line]) => `<div class="perm" data-perm-row="${a}"><button type="button" class="toggle ${on?.[a] ? 'on' : ''}" id="perm-${attr}-${a}" data-${attr}="${a}" aria-pressed="${on?.[a] ? 'true' : 'false'}" aria-label="${esc(label)}" aria-describedby="perm-${attr}-${a}-d"><span class="sw" aria-hidden="true"></span><span class="pw-on">${on?.[a] ? 'on' : 'off'}</span></button>
      <div><b>${esc(label)}</b><div class="dim" id="perm-${attr}-${a}-d">${esc(a === 'defects' && inComment(practices) ? bugLine : line)}${sends[a] || a === 'routine' ? '' : ` <span class="faint">This project's setup sends none, so the switch changes nothing yet.</span>`}</div>${a === 'defects' && on?.[a] && inComment(practices) ? offer : ''}</div></div>`).join('');
}
// done: the statuses Jira counts as done, or null while they are read. Picking one lifts never-touch for it, for the
// coordinator's requests alone.
const DONE_FIRST = /^done$/i; // the one picked when the switch is turned on; never "Won't Do", "Cancelled" and the like
function donePick(on, attr, done) {
  const picked = on?.coordDoneTo ?? []; const all = [...new Set([...(done ?? []), ...picked])];
  return `<div data-done-pick role="group" aria-label="Done statuses the coordinator may ask for"><div class="s-flow">${all.map((n) => `<button type="button" class="s-status done ${picked.includes(n) ? 'on' : ''}" data-${attr}-done="${esc(n)}" aria-pressed="${picked.includes(n) ? 'true' : 'false'}">${esc(n)}</button>`).join('') || `<span class="faint">${done ? 'Jira lists no Done status in this project.' : 'reading the statuses…'}</span>`}</div>
    <div class="${picked.length ? 'dim' : 's-warn'}" data-done-says>${picked.length ? `The coordinator may ask to move a ticket to ${esc(andList(picked))}, even where that is a never-touch status. Project runs still never touch it. The comment that explains it is always posted first.` : 'None picked, so nothing is moved to Done without you. Pick the statuses it may use.'}</div></div>`;
}
function coordRows(on, attr, done = null) {
  return COORD_PERMS.map(([a, label, , line, needs]) => `<div class="perm${needs ? ' sub' : ''}" data-perm-row="${a}"><button type="button" class="toggle ${on?.[a] ? 'on' : ''}" id="perm-${attr}-${a}" data-${attr}="${a}" aria-pressed="${on?.[a] ? 'true' : 'false'}" aria-label="${esc(label)}" aria-describedby="perm-${attr}-${a}-d"${needs && !on?.[needs] ? ' disabled' : ''}><span class="sw" aria-hidden="true"></span><span class="pw-on">${on?.[a] ? 'on' : 'off'}</span></button>
      <div><b>${esc(label)}</b><div class="dim" id="perm-${attr}-${a}-d">${esc(line)}</div>${a === 'coordDone' && on?.[a] ? donePick(on, attr, done) : ''}</div></div>`).join('');
}
// What happens to the draft of a run that is about to start
const thenWhat = (may, practices) => { const on = permWords(inComment(practices) ? { ...may, defects: false } : may, true); return on.length ? `As you allowed, Test Lab will then ${andList(on)} without asking, where the checks find nothing; the rest waits for your approval.` : 'Nothing reaches Jira until you approve that draft.'; };
