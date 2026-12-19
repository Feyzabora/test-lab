// A stand-in for a ticket the owner had posted with an earlier build (fictional data, the shape of a real record):
// SHOP-3357, posted 19 hours ago with 29 attachments (one no longer on disk), 4 bugs filed and 5 more reported only in
// the comment, a run of about 40 phases, and 137 files of evidence on disk. The record is in the shape the earlier
// build wrote: attachment writes carry a name only, the run keeps no target, and the comment opens without a verdict line.
const fs = require('node:fs'); const path = require('node:path');
const KEY = 'SHOP-3357'; const RUN = 'SHOP-3357-m0posted';
// a 1×1 PNG, so a screenshot tile shows an image and not a broken one
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BUGS = [
  ['Card retry loses the basket after a declined payment', 'high'],
  ['The retry button stays disabled after a timeout', 'medium'],
  ['Saved card list shows an expired card first', 'low'],
  ['A second tap on Pay charges twice', 'critical'],
  ['The error banner covers the Pay button on small screens', 'medium'],
  ['The 3-D Secure sheet does not close on back', 'medium'],
  ['A declined payment shows the success icon for a moment', 'low'],
  ['The amount loses its currency sign after a retry', 'low'],
  ['VoiceOver reads the card number in full', 'high'],
];
function seed(userdata, repo) {
  const now = Date.now(); const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const H = 3600e3;
  // the evidence on disk: 137 files under the ticket's evidence folder
  const ev = path.join(repo, 'tests', 'e2e', 'evidence', KEY); fs.mkdirSync(ev, { recursive: true });
  const files = [];
  for (let i = 1; i <= 100; i++) files.push(`step-${String(i).padStart(3, '0')}.png`);
  for (let i = 1; i <= 12; i++) files.push(`flow-${String(i).padStart(2, '0')}.webm`);
  for (let i = 1; i <= 25; i++) files.push(`log-${String(i).padStart(2, '0')}.txt`);
  for (const f of files) fs.writeFileSync(path.join(ev, f), f.endsWith('.png') ? PNG : `${f}\n`);
  // the run the indexer reads (Achilles' run folder): it names the build under test
  const qa = path.join(repo, '.achilles', 'runs', 'qa-posted1'); fs.mkdirSync(qa, { recursive: true });
  fs.writeFileSync(path.join(qa, 'resume.json'), JSON.stringify({ run: 'qa-posted1', workflow: 'verify-change', ticket: KEY, build: 'build 1610011667 (e45ef2a3)', next: 'done', open_questions: [] }));
  // the runs' defect records, D1–D9, one per bug, with the same titles
  const dc = path.join(repo, '.achilles', 'defect-confirmations', KEY); fs.mkdirSync(dc, { recursive: true });
  BUGS.forEach(([title, sev], i) => fs.writeFileSync(path.join(dc, `D${i + 1}.json`), JSON.stringify({ 'defect-id': `D${i + 1}`, ticket: KEY, verdict: 'bug', severity: sev, summary: title, steps: ['Open checkout', 'Pay with the test card'], expected: 'The basket is kept', actual: title, evidence: [path.join(ev, `step-${String(i + 1).padStart(3, '0')}.png`)], recordedAt: iso(20 * H) })));
  // what went out: 29 attachments (28 on disk, one gone), the four bugs, the comment
  const attached = [...files.slice(0, 20), ...files.slice(100, 105), ...files.slice(112, 115)].map((name) => ({ path: path.join(ev, name), name, size: 70 }));
  attached.push({ path: path.join(ev, 'removed-later.png'), name: 'removed-later.png', size: 70 });
  const filed = BUGS.slice(0, 4).map(([title], i) => ({ kind: 'defect', ok: true, key: `SHOP-${4868 + i}`, url: `https://jira.example.test/browse/SHOP-${4868 + i}`, title }));
  const writes = [{ kind: 'comment', ok: true, url: `https://jira.example.test/browse/${KEY}?focusedCommentId=1` }, ...filed, ...attached.map((a) => ({ kind: 'attachment', ok: true, name: a.name }))];
  const text = `## Card payment retry on Android\n\nTested the retry flow on the PR build. The basket is lost after a declined payment, and eight more problems below.\n\n${BUGS.map(([t, s]) => `- **${s}**: ${t}`).join('\n')}`;
  const ticket = {
    key: KEY, summary: '[Android] Card payment retry keeps the basket', status: 'In Review', type: 'Story', assignee: 'Dev Example', stage: 'main', stageName: 'Testing',
    state: 'posted', queuedAt: iso(26 * H), history: [], prs: [{ url: 'https://github.com/acme/shop/pull/31176' }],
    runs: [{ id: RUN, startedAt: iso(25 * H), endedAt: iso(20 * H), stage: 'main', cost: 4.12, verdict: 'fail', sessionId: '00000000-0000-4000-8000-00000000a357' }],
    draft: { text, verdict: 'fail', summary: 'The basket is lost after a declined payment.', sha: 'a3570000', stage: 'main', warnings: [],
      bugs: BUGS.map(([title, severity]) => ({ title, severity, body: `Steps: open checkout, pay with the test card.\nWhat happened: ${title}.` })),
      defects: BUGS.slice(0, 4).map(([title, severity]) => ({ type: 'Bug', summary: title, body: `Steps: open checkout.\n\nSeverity: ${severity}`, labels: [], severity })),
      attachments: attached },
    posted: { url: `https://jira.example.test/browse/${KEY}?focusedCommentId=1`, at: iso(19 * H), sha: 'a3570000', movedTo: null, auto: false, status: 'In Review', writes },
    error: null,
  };
  // the run's events: about 40 phases, the test runs and bug checks taking turns, some of them back to back
  const evs = []; let t = 25 * H;
  const at = () => iso((t -= 60e3));
  evs.push({ kind: 'you', system: true, text: 'brief', at: at() });
  evs.push({ kind: 'task', agent: 'inspector', state: 'started', text: 'read the change', at: at() });
  evs.push({ kind: 'task', agent: 'author', state: 'started', text: 'plan the scenarios', at: at() });
  evs.push({ kind: 'task', agent: 'author', state: 'started', text: 'install the build 1610011667 apk', at: at() });
  for (let i = 1; i <= 18; i++) {
    evs.push({ kind: 'tool', tool: 'Bash', text: `running scenario ${i}/18`, at: at() });
    evs.push({ kind: 'say', text: `Scenario ${i} ran.`, at: at() });
    if (i % 3 === 0) evs.push({ kind: 'tool', tool: 'Bash', text: `running scenario ${i}/18 again`, at: at() }); // back to back: one row
    evs.push({ kind: 'task', agent: 'reproducer', state: 'started', text: `confirm a suspected bug (${i})`, at: at() });
  }
  evs.push({ kind: 'task', agent: 'reviewer', state: 'started', text: 'review', at: at() });
  evs.push({ kind: 'task', agent: 'doc-writer', state: 'started', text: 'write the report', at: at() });
  evs.push({ kind: 'turn', ok: true, cost: 4.12, at: at() });
  const projects = path.join(userdata, 'projects');
  for (const pid of fs.readdirSync(projects)) {
    const f = path.join(projects, pid, 'state.json'); let st = {}; try { st = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* none yet */ }
    st.tickets = { ...(st.tickets ?? {}), [KEY]: ticket }; st.on = false;
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(st));
    fs.mkdirSync(path.join(projects, pid, 'runs'), { recursive: true });
    fs.writeFileSync(path.join(projects, pid, 'runs', `${RUN}.jsonl`), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
  return { key: KEY, run: RUN, files: files.length, attached: attached.length, filed: filed.length, bugs: BUGS.length };
}
module.exports = { seed, KEY, BUGS };
