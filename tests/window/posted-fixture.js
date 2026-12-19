// A stand-in for a ticket the owner had posted with an earlier build (fictional data in the shape of the real record):
// SHOP-3357, posted 19 hours ago. The record is what that build wrote: no PR on the ticket and no target or build on
// the run (the comment's own header names them); the run's draft kept, with 6 bugs reported in the comment (their run
// defect ids in the comment's lines, "(D3, medium)"); 4 bugs filed afterwards by the ticket assistant (title only, two
// reworded from the comment's, one not in the comment at all), with 25 files attached to the ticket and 4 of them again
// to those bugs (29 attachments); the run's defect records D1–D8, titled by their long notes, D4 not a bug; a run of
// about 250 phases that keeps going back between running the tests and reviewing; 137 files of evidence on disk.
const fs = require('node:fs'); const path = require('node:path');
const KEY = 'SHOP-3357'; const RUN = 'SHOP-3357-m0posted';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
// the run's defects: [id, verdict, severity, the long note the record is titled by]
const DEFECTS = [
  ['D1', 'bug', 'low', 'AC1 residue confirmed: the old return-URL scheme customer-details-shop.oldpay stays exported and still opens Checkout'],
  ['D2', 'bug', 'medium', 'Bug against AC2, pre-existing (main shows it too). Leaving the wallet by Android back or the tab\'s X shows "Payment Pending"'],
  ['D3', 'bug', 'medium', 'New wallet with "Remember me" on (billing-with-purchase) fails at the wallet with "Something went wrong"'],
  ['D4', 'not-a-bug', 'low', 'The app says "You cancelled your payment" because the wallet\'s error page returns via the cancel URL; as designed'],
  ['D5', 'bug', 'low', 'Confirmed live on both builds: the saved-card remove buttons on Select payment method have no accessible name'],
  ['D6', 'bug', 'low', 'Items 1-6 are dead legacy card code still at head and fall under "all related code is removed"'],
  ['D7', 'bug', 'high', 'Fresh reproduction on video did not trigger the D7 crash in 12 X closes on PR build 1610011667; the code path is still there'],
  ['D8', 'bug', 'low', 'The legacy return handler in Payments is unused at head'],
];
// the comment's bugs, as the run listed them (no ids of their own: the comment's lines name them)
const COMMENT = [
  ['D1', '[Android] Old return link customer-details-shop.oldpay still opens Checkout', 'low'],
  ['D2', '[Android] "Payment Pending" shown after leaving the wallet without approving', 'medium'],
  ['D3', '[Android] New wallet with "Remember me" on is refused after "Agree and Pay"', 'medium'],
  ['D5', '[Android] Remove icons for saved cards have no accessible name', 'low'],
  ['D6', '[Android] Unused legacy card code left in Checkout', 'low'],
  ['D8', '[Android] Unused legacy return handler left in Payments', 'low'],
];
// filed afterwards by the ticket assistant: title only (no defect id, no severity), as the earlier build kept them
const FILED = [
  ['SHOP-4868', '[Android] "Payment Pending" shown after leaving the wallet without approving'],
  ['SHOP-4869', '[Android] New wallet with "Remember me" on is refused by the wallet after "Agree and Pay"'],
  ['SHOP-4870', '[Android] Remove (trash) icons for saved cards have no accessible name'],
  ['SHOP-4871', '[Android] Intermittent crash when the wallet tab is closed with X'],
];
function seed(userdata, repo) {
  const now = Date.now(); const iso = (msAgo) => new Date(now - msAgo).toISOString(); const H = 3600e3;
  const ev = path.join(repo, 'tests', 'e2e', 'evidence', KEY); fs.mkdirSync(ev, { recursive: true });
  const files = [];
  for (let i = 1; i <= 100; i++) files.push(`step-${String(i).padStart(3, '0')}.png`);
  for (let i = 1; i <= 12; i++) files.push(`flow-${String(i).padStart(2, '0')}.webm`);
  for (let i = 1; i <= 25; i++) files.push(`log-${String(i).padStart(2, '0')}.txt`);
  for (const f of files) fs.writeFileSync(path.join(ev, f), f.endsWith('.png') ? PNG : `${f}\n`);
  // the run folder the indexer reads names the build in free text, with a cache path
  const qa = path.join(repo, '.achilles', 'runs', 'qa-posted1'); fs.mkdirSync(qa, { recursive: true });
  fs.writeFileSync(path.join(qa, 'resume.json'), JSON.stringify({ run: 'qa-posted1', workflow: 'verify-change', ticket: KEY, build: 'PR head CI build consumer-11.43.0.1610011667-appUk-debug.apk (~/Library/Caches/shop-app/apks/e45ef2a3.../Uk/app/build/outputs/apk/appUk/debug/)', next: 'done', open_questions: [] }));
  const dc = path.join(repo, '.achilles', 'defect-confirmations', KEY); fs.mkdirSync(dc, { recursive: true });
  DEFECTS.forEach(([id, verdict, sev, note], i) => fs.writeFileSync(path.join(dc, `${id}.json`), JSON.stringify({ 'defect-id': id, ticket: KEY, verdict, severity: sev, question: note, steps: ['Open checkout', 'Pay with the wallet'], actual: note, evidence: [path.join(ev, `step-${String(i + 1).padStart(3, '0')}.png`)], ...(id === 'D7' ? { handover: { 'next-action': 'Filed as SHOP-4871 by the ticket assistant.' } } : {}), recordedAt: iso(20 * H) })));
  // 25 files on the ticket; 4 of them again on the filed bugs: 29 attachments
  const attached = [...files.slice(0, 15), ...files.slice(100, 105), ...files.slice(112, 116)].map((name) => ({ path: path.join(ev, name), name, size: 70 }));
  attached.push({ path: path.join(ev, 'removed-later.png'), name: 'removed-later.png', size: 70 });
  const writes = [{ kind: 'comment', ok: true, url: `https://jira.example.test/browse/${KEY}?focusedCommentId=1` }, ...attached.map((a) => ({ kind: 'attachment', ok: true, name: a.name }))];
  FILED.forEach(([key, title], i) => writes.push({ kind: 'defect', ok: true, key, url: `https://jira.example.test/browse/${key}`, title, by: 'assistant' }, { kind: 'attachment', ok: true, key, name: attached[i].name }));
  const text = ['✓ Passed: On PR #31176 (build 1610011667, Pixel 7, UK staging) the old card flow is gone and the new wallet works as on main.', '', `## QA: ${KEY}`, '',
    'PR: shop/app #31176, head e45ef2a3 | Build: consumer-11.43.0.1610011667-appUk-debug', '', '### Bugs', '', ...COMMENT.map(([id, t, s]) => `- ${t} (${id}, ${s})`)].join('\n');
  const ticket = {
    key: KEY, summary: '[Android] Clean up the legacy card flow after the wallet rollout', status: 'Testing', type: 'Task', assignee: 'Dev Example', stage: 'main', stageName: 'Testing',
    state: 'posted', queuedAt: iso(26 * H), history: [], prs: [],
    runs: [{ id: RUN, startedAt: iso(25 * H), endedAt: iso(20 * H), stage: 'main', cost: 160.11, verdict: 'pass', sessionId: '00000000-0000-4000-8000-00000000a357' }],
    draft: { text, verdict: 'pass', summary: 'The old card flow is gone and the new wallet works.', sha: 'a3570000', stage: 'main', warnings: [],
      bugs: COMMENT.map(([, title, severity]) => ({ title, severity, body: `Steps: open checkout, pay with the wallet.\nWhat happened: ${title}.` })), defects: [], attachments: attached },
    posted: { url: `https://jira.example.test/browse/${KEY}?focusedCommentId=1`, at: iso(19 * H), sha: 'a3570000', movedTo: null, auto: false, status: 'Testing', writes },
    error: null,
  };
  // about 250 phases: the run goes back and forth between running the tests and reviewing, with builds, reports and bug checks between
  const evs = []; let t = 25 * H; const at = () => iso((t -= 20e3));
  evs.push({ kind: 'you', system: true, text: 'brief', at: at() });
  evs.push({ kind: 'task', agent: 'inspector', state: 'started', text: 'read the change', at: at() });
  evs.push({ kind: 'task', agent: 'author', state: 'started', text: 'plan the scenarios', at: at() });
  for (let i = 1; i <= 110; i++) {
    evs.push({ kind: 'tool', tool: 'Bash', text: `running scenario ${(i % 15) + 1}/15`, at: at() });
    evs.push({ kind: 'task', agent: 'reviewer', state: 'started', text: 'review', at: at() });
    if (i % 9 === 0) evs.push({ kind: 'task', agent: 'author', state: 'started', text: 'install the build 1610011667 apk', at: at() });
    if (i % 13 === 0) evs.push({ kind: 'task', agent: 'doc-writer', state: 'started', text: 'write the report', at: at() });
    if (i % 17 === 0) evs.push({ kind: 'task', agent: 'reproducer', state: 'started', text: `confirm a suspected bug (${i})`, at: at() });
  }
  evs.push({ kind: 'task', agent: 'doc-writer', state: 'started', text: 'write the report', at: at() });
  evs.push({ kind: 'turn', ok: true, cost: 160.11, at: at() });
  const projects = path.join(userdata, 'projects');
  for (const pid of fs.readdirSync(projects)) {
    const f = path.join(projects, pid, 'state.json'); let st = {}; try { st = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* none yet */ }
    st.tickets = { ...(st.tickets ?? {}), [KEY]: ticket }; st.on = false;
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(st));
    fs.mkdirSync(path.join(projects, pid, 'runs'), { recursive: true });
    fs.writeFileSync(path.join(projects, pid, 'runs', `${RUN}.jsonl`), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
  return { key: KEY };
}
module.exports = { seed, KEY, DEFECTS, COMMENT, FILED };
