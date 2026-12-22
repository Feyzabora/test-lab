/* What Test Lab may do on its own, in words: the switches of Settings → Permissions and of the setup, and the two lists
   (without asking, after you approve) of the setup's Review. The setting itself lives in src/product/projects.js. */
'use strict';

const PERMS = [
  ['defects', 'Create bug tickets', 'create bug tickets', 'Confirmed bugs, found by a run or proposed by the assistant or the coordinator, are filed in Jira at once. One without an independent confirmation waits for you.'],
  ['comment', 'Post comments on tickets', 'post comments on tickets', "The run's comment and its evidence go on the ticket, once none of its bugs waits for you."],
  ['move', 'Move tickets', 'move tickets', 'The ticket moves when the run ends, after the comment; while the comment waits, the move waits too.'],
  ['pr', 'Comment on pull requests', 'comment on pull requests', "The run's note goes on the ticket's pull request, once none of its bugs waits for you."],
];
// Not something that leaves the computer, so not in the lists of what is sent: a run's question answered by itself
const ROUTINE = ['routine', 'Answer routine questions with the safe default while auto-run is on', 'Only a question that marks one option as its default. Questions about a live environment, credentials or sign-in, orders or spending, posting to Jira or GitHub, deleting, or permissions wait for you, and so does anything unclear. Each answer is shown on the ticket.'];
// what a ticket's run waits on: of the run in progress, or of one set aside so other tickets could go on
const requestsOf = (t, active) => active?.requests?.length ? active.requests : (t?.parked?.requests ?? []).filter((q) => !q.answer);
const permWords = (on, want) => PERMS.filter(([a]) => !!on?.[a] === want).map(([, , w]) => w);
// "a, b and c"
const andList = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '');
// what the project's stages send at all: a switch never adds to it
function permSends({ workflow, stages = [], practices }) {
  const all = [{ posts: workflow.posts, onPass: workflow.onPass, onFail: workflow.onFail }, ...stages];
  return { defects: all.some((s) => s.posts?.defects), comment: all.some((s) => s.posts?.comment), move: all.some((s) => s.posts?.move && (s.onPass || s.onFail)), pr: !!practices?.github?.prComments && all.some((s) => s.posts?.pr) };
}
// attr: how the switch says which one it is to the page it is on
function permRows(on, sends, attr) {
  return [...PERMS, [ROUTINE[0], ROUTINE[1], null, ROUTINE[2]]].map(([a, label, , line]) => `<div class="perm" data-perm-row="${a}"><button type="button" class="toggle ${on?.[a] ? 'on' : ''}" id="perm-${attr}-${a}" data-${attr}="${a}" aria-pressed="${on?.[a] ? 'true' : 'false'}" aria-label="${esc(label)}" aria-describedby="perm-${attr}-${a}-d"><span class="sw" aria-hidden="true"></span><span class="pw-on">${on?.[a] ? 'on' : 'off'}</span></button>
      <div><b>${esc(label)}</b><div class="dim" id="perm-${attr}-${a}-d">${esc(line)}${sends[a] || a === 'routine' ? '' : ` <span class="faint">This project's setup sends none, so the switch changes nothing yet.</span>`}</div></div></div>`).join('');
}
// What happens to the draft of a run that is about to start
const thenWhat = (may) => { const on = permWords(may, true); return on.length ? `As you allowed, Test Lab will then ${andList(on)} without asking, where the checks find nothing; the rest waits for your approval.` : 'Nothing reaches Jira until you approve that draft.'; };
