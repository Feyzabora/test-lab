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
// The project's own rules and safety checks: a switch with a look before it goes on, since it runs the project's code.
// o: { on, look, busy, note, state: { changed, held } }: changed: runs go on with what was approved; held: they wait; at: 'sheet' (Settings) or 'setup'
const HERE = /Mac/.test(typeof navigator === 'undefined' ? '' : navigator.platform) ? 'this Mac' : 'this computer';
const RULES_TEXT = `Runs then get the project's CLAUDE.md as rules, below Test Lab's own, and Test Lab runs the project's own check scripts on ${HERE} before what a run does. A check can only refuse; it can never allow or change anything. The scripts are the project's code and can do what you can do on ${HERE}, so turn this on only for a project you trust. Test Lab hands them no password or token, but like any program you start they can read your files, this project's .env too. Runs use a private copy of the checks as you approved them; when the project's own change, runs go on with that copy and you are asked once.`;
const CHANGED_WORDS = { changed: 'changed', added: 'new', gone: 'removed' };
const TRYING = '<div class="dim" data-rules-trying role="status">Trying the checks, about 15 seconds</div>';
function rulesRow(o, at) {
  const found = o.look?.found ?? []; const fileOf = (f) => `<code>${esc(f)}</code>${found.includes(f) ? ' <b data-rules-found>new: found by trying the checks</b>' : ''}`; const unlisted = found.filter((f) => !o.look.files.includes(f) && !o.look.loose.includes(f));
  const bad = o.on && o.state?.held; const news = o.on && !bad && o.state?.changed?.length ? o.state.changed : null; const on = !!o.on && !bad; const l = o.look; const btn = (act, text, cls = '') => `<button type="button" class="btn ${cls}" data-rules="${act}" data-rules-at="${at}" ${o.busy ? 'disabled' : ''}>${text}</button>`;
  const list = (items) => `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`; const some = l && (l.checks.length || (l.rules && !l.rules.problem));
  const pad = { '+': 'added', '-': 'removed', ' ': '', '…': '' }; const files = (x) => x.map((y) => `${y.file} (${CHANGED_WORDS[y.how] ?? y.how})`).join(', ');
  const diff = !l?.diff?.length ? '' : `<div data-rules-diff><b>What changed since you approved them:</b>${l.diff.map((d) => `<div class="prules-file"><div><code>${esc(d.file)}</code> <span class="faint">${esc(CHANGED_WORDS[d.how] ?? d.how)}</span></div>${d.note ? `<div class="dim">${esc(d.note)}</div>` : ''}${d.lines.length ? `<pre tabindex="0" role="group" aria-label="Changes in ${esc(d.file)}">${d.lines.map((x) => `<span class="${pad[x.t]}">${esc(`${x.t} ${x.text}`)}</span>`).join('\n')}</pre>` : ''}${d.more ? `<div class="dim">and ${d.more} more lines</div>` : ''}</div>`).join('')}</div>`;
  const panel = !l ? '' : `<div class="prules-look" data-rules-look role="region" aria-label="What would be used">${diff}
      <div><b>Rules:</b> ${l.rules ? (l.rules.problem ? `<span class="g fail" style="width:auto">${esc(l.rules.problem)}, so it is not used</span>` : `${esc(l.rules.file)}, ${l.rules.chars.toLocaleString('en')} characters${l.rules.cut ? ' (a run gets the first part)' : ''}`) : 'this folder has no CLAUDE.md'}</div>
      <div><b>Scripts that would run here:</b> ${l.checks.length ? '' : 'none'}</div>${l.checks.length ? list(l.checks.map((c) => `<code>${esc(c.command)}</code> <span class="faint">before: ${esc(c.on)}</span>`)) : ''}
      ${l.unused.length ? `<div class="dim">Not used:</div>${list(l.unused.map((u) => `${u.command ? `<code>${esc(u.command)}</code>: ` : ''}${esc(u.why)}`))}` : ''}
      ${unlisted.length ? `<div><b>Also used by the checks:</b> ${unlisted.map(fileOf).join(', ')}</div>` : ''}
      ${l.files.length ? `<details ${found.length ? 'open' : ''}><summary>${l.files.length} file${l.files.length === 1 ? '' : 's'} kept as they are now: when one changes in the project, runs go on with these and Test Lab asks you once</summary>${list([...l.files].sort((a, b) => found.includes(b) - found.includes(a)).map(fileOf))}${l.loose.length ? `<div class="dim">Read by the checks as they are in the project at that moment, because runs write them: ${l.loose.map(fileOf).join(', ')}</div>` : ''}</details>` : ''}
      ${l.tools?.length ? `<div class="dim">Programs kept with them: ${l.tools.map((t) => `<code title="${esc(t.at)}">${esc(t.name)}</code>`).join(', ')}</div>` : ''}
      ${l.problems.map((x) => `<div class="g fail" style="width:auto">${esc(x)}</div>`).join('')}
      <div class="frow2">${some && !l.problems.length ? btn('on', bad || news ? 'use them as they are now' : 'turn it on', 'primary') : `<span class="dim">${l.problems.length ? 'It cannot be turned on like this.' : 'There is nothing to use in this folder.'}</span>`}${btn('cancel', 'close')}</div>${o.trying ? TRYING : ''}</div>`;
  return `<h4 id="rules-h-${at}">The project's own rules and checks</h4><p class="dim" data-rules-off>When it is off, runs don't see this project's CLAUDE.md or its checks.</p><div class="prules" role="group" aria-labelledby="rules-h-${at}" data-rules-row="${at}"><button type="button" class="toggle ${on ? 'on' : ''}" id="rules-${at}" data-rules="${on ? 'off' : 'look'}" data-rules-at="${at}" aria-pressed="${on}" aria-label="Use this project's own rules and safety checks" aria-describedby="rules-${at}-d" ${o.busy ? 'disabled' : ''}><span class="sw" aria-hidden="true"></span><span class="pw-on">${on ? 'on' : 'off'}</span></button>
      <div><b>Use this project's own rules and safety checks</b><div class="dim" id="rules-${at}-d">${esc(RULES_TEXT)}</div>
      ${bad ? `<div class="s-warn" data-rules-held role="alert">These checks cannot be used: ${esc(o.state.held)}. This project's runs wait for you. ${l ? '' : btn('look', 'look at them now')} ${btn('off', 'go on without them')}</div>` : news ? `<div class="s-warn" data-rules-changed role="status">The project's checks changed: ${esc(files(news))}. Runs go on with the checks as you approved them; the new ones count only after you say so. ${l ? '' : btn('look', 'look at what changed')}</div>` : ''}${panel}${o.note ? `<div class="g fail" style="width:auto" role="alert">${esc(o.note)}</div>` : ''}</div></div>`;
}
// What happens to the draft of a run that is about to start
const thenWhat = (may, practices) => { const on = permWords(inComment(practices) ? { ...may, defects: false } : may, true); return on.length ? `As you allowed, Test Lab will then ${andList(on)} without asking, where the checks find nothing; the rest waits for your approval.` : 'Nothing reaches Jira until you approve that draft.'; };
