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
  ['coordMove', 'Make the moves it asks for', 'make moves the coordinator asks for', 'The ticket moves at once, only along a move Jira offers, never from or to a never-touch status.'],
  ['coordDone', 'May also move to Done', 'also move tickets to Done for it', 'Off, a move to any status Jira counts as done waits for you.', 'coordMove'],
];
const coordWords = (on) => COORD_PERMS.filter(([a]) => on?.[a]).map(([, , w]) => w);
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
  return PERMS.map(([a, label, , line]) => `<div class="perm" data-perm-row="${a}"><button type="button" class="toggle ${on?.[a] ? 'on' : ''}" id="perm-${attr}-${a}" data-${attr}="${a}" aria-pressed="${on?.[a] ? 'true' : 'false'}" aria-label="${esc(label)}" aria-describedby="perm-${attr}-${a}-d"><span class="sw" aria-hidden="true"></span><span class="pw-on">${on?.[a] ? 'on' : 'off'}</span></button>
      <div><b>${esc(label)}</b><div class="dim" id="perm-${attr}-${a}-d">${esc(a === 'defects' && inComment(practices) ? bugLine : line)}${sends[a] ? '' : ` <span class="faint">This project's setup sends none, so the switch changes nothing yet.</span>`}</div>${a === 'defects' && on?.[a] && inComment(practices) ? offer : ''}</div></div>`).join('');
}
function coordRows(on, attr) {
  return COORD_PERMS.map(([a, label, , line, needs]) => `<div class="perm${needs ? ' sub' : ''}" data-perm-row="${a}"><button type="button" class="toggle ${on?.[a] ? 'on' : ''}" id="perm-${attr}-${a}" data-${attr}="${a}" aria-pressed="${on?.[a] ? 'true' : 'false'}" aria-label="${esc(label)}" aria-describedby="perm-${attr}-${a}-d"${needs && !on?.[needs] ? ' disabled' : ''}><span class="sw" aria-hidden="true"></span><span class="pw-on">${on?.[a] ? 'on' : 'off'}</span></button>
      <div><b>${esc(label)}</b><div class="dim" id="perm-${attr}-${a}-d">${esc(line)}</div></div></div>`).join('');
}
// What happens to the draft of a run that is about to start
const thenWhat = (may, practices) => { const on = permWords(inComment(practices) ? { ...may, defects: false } : may, true); return on.length ? `As you allowed, Test Lab will then ${andList(on)} without asking, where the checks find nothing; the rest waits for your approval.` : 'Nothing reaches Jira until you approve that draft.'; };
