// The loop the product owns. It polls Jira for every stage the team set up (the main test stage and any others: test
// planning, pre-merge, confirming fixes, sign-off), runs one ticket at a time through the engine, and holds what the
// run wants to send behind one approval: the comment, the defects filed the team's way, the attachments, the status
// move and a pull-request comment are fingerprinted together, so what is posted is exactly what the person saw. Only
// this file writes to Jira or GitHub, and it checks every write against what the team said it may do.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { NEED_DELAY_MS } = require('../notify');
const { tokenName, allStages, stageJql, mayAlone, permissionText, routineOn, ACTIONS } = require('./projects');
const { needOf } = require('./device');
const { createPhones } = require('./phones'); const { createPlaces } = require('./run-place');
const { routineAnswer, routineBrief, keptSubject, gapsOf, saysGaps } = require('./routine');
const { criteriaOf, recordsOf, saysChecked, coverageOf, givenText, CHECKED, understood, UNDERSTOOD, TAKEN, testedPart, ownParts, idOf } = require('./coverage'); const { specScenarios } = require('../indexer'); const { adfText, markdownToAdf } = require('./jira');
const { defectNo, LOCAL_PATH, TOOL, bugDoubts, textDoubt, duplicateDoubt, recordOf, tellsOf } = require('./doubts');
const { createRequests } = require('./requests');
const { secretsIn, secretsInFile, envSecrets, hideSecrets, IN_TIME } = require('./secrets');
const PR = require('./project-rules');
const { plainSteps } = require('../../renderer/activity.js');
const { buildOf } = require('../../renderer/build-text.js');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const now = () => new Date().toISOString();
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
const VERDICTS = ['pass', 'fail', 'blocked'];
const IN_HAND = ['running', 'needs-you', 'posting', 'awaiting-approval'];
// Test Lab has this ticket: also one whose run was cut off and continues by itself, or that the person asked to be tested
// why a run that will go on in its own session was away; kept while it waits for something else too
const AWAY = ['answered', 'closed', 'continue'];
const inHandOf = (t) => IN_HAND.includes(t?.state) || (t?.state === 'queued' && !!(t.wait?.resume || t.asked));
// Auto-run keeps going. tick: how often the queue is looked at; beat: a held phone's
// heartbeat; park: how long a question may keep the next ticket waiting; backoff: the wait before each further try of a
// run that was cut off, and after giveUp of them it stops; steady: a run that lived this long starts that count again;
// tellAfter, tellWait: the person hears once, after so many tries or so long a wait; grace: a phone may be off adb this
// long (a restart); blind: with no network found for this long it is tried all the same.
const TIMING = { tick: 30e3, beat: 60e3, park: 120e3, backoff: [60e3, 120e3, 300e3, 900e3, 1800e3, 3600e3], tellAfter: 3, tellWait: 30 * 60e3, giveUp: 8, grace: 45e3, steady: 10 * 60e3, landed: 45e3, blind: 30 * 60e3, limitFloor: [0, 60e3, 300e3, 900e3, 1800e3], limitCalm: 10 * 60e3, diskCalm: 10 * 60e3 };
const FULL = 'The disk of this computer is full, so Test Lab cannot save anything.'; const isFull = (err) => err?.code === 'ENOSPC' || err?.code === 'EDQUOT';
const ROUTINE_MAX = 20; // answers a run gets by itself; one that asks more has lost its way
// The network, or Claude, was out of reach. In a turn's text only the runtime's own error counts, not what the run says
// about the application it tests.
const NET = /ENOTFOUND|EAI_AGAIN|ECONNRE(FUSED|SET)|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|getaddrinfo|fetch failed|could not be reached|unable to connect|connection (error|refused|reset|closed)|network error|socket hang up/i;
const netTurn = (turn) => { const m = /^\s*API Error\b:?\s*([^\n]*)/i.exec(String(turn.text ?? '')); return m && (NET.test(m[1]) || /\b(5\d\d|overloaded|timed? ?out)\b/i.test(m[1])) ? clip(m[0].trim(), 200) : null; };

// Claude's usage limit: the plan is used up until a set time, for every run on this computer. The runtime says so in the
// turn's text; when it resets comes from its own record (turn.limit) or that text, else it is asked again in half an hour.
// A key's own limit (429) names no time and is over soon. { until, short: the time says little, so the first wait is a minute, guess: it names none, api }
const LIMITED = /^\s*(you['’]ve hit your\b[^\n]{0,60}\blimit|you['’]re out of (extra )?usage|claude (ai |code )?usage limit reached|(5-hour|weekly|usage|session) limit reached)/i;
const LIMITED_KEY = /^\s*API Error\b[^\n]{0,40}(\b429\b|rate.?limit)/i;
function limitTurn(turn, at = Date.now()) {
  const text = String(turn.text ?? ''); const says = LIMITED.test(text) && text.length <= 600; const api = !says && LIMITED_KEY.test(text) && !turn.limit?.resetsAt; if (!says && !api && !(turn.limit && (turn.ok === false || turn.failed))) return null;
  if (api) return { until: at, short: true, api: true };
  let until = Number(turn.limit?.resetsAt) || Number(/\|\s*(\d{10,13})\b/.exec(text)?.[1]) || 0; if (until && until < 1e11) until *= 1000;
  if (!until) {
    const m = /\bresets?\s+(?:at\s+)?(\d{1,2})(?::(\d\d))?\s*(am|pm)?\s*(?:\(|$)/i.exec(text);
    if (m) { const d = new Date(at); d.setHours((Number(m[1]) % (m[3] ? 12 : 24)) + (/pm/i.test(m[3] ?? '') ? 12 : 0), Number(m[2] ?? 0), 0, 0); if (d.getTime() <= at && at - d.getTime() < 60 * 60e3) return { until: d.getTime(), short: true }; if (d.getTime() <= at) d.setDate(d.getDate() + 1); until = d.getTime(); } // a time that has just gone by is today's
  }
  return until > at && until < at + 8 * 86400e3 ? { until } : { until: at + 30 * 60e3, guess: true };
}
const limitText = ({ until, api }) => { const d = new Date(until); const p = (n) => String(n).padStart(2, '0'); const at = `${p(d.getHours())}:${p(d.getMinutes())}${d.toDateString() === new Date().toDateString() ? '' : ` on ${d.getDate()}-${d.getMonth() + 1}`}`; return api ? `Claude takes no more requests with this key for now (429). The queue tries again at ${at}.` : `Claude's usage limit is reached. The queue goes on when it resets, at ${at}.`; };

// What each kind of stage asks of the run.
const PURPOSE_BRIEF = {
  prepare: 'This stage prepares testing before the work is ready: read the ticket and write the test plan (what to check, the test data it needs, the risks) and the open questions a tester would ask the product owner. Do not test the application yet. Verdict: "pass" when the ticket can be tested as written, "blocked" when it is missing what a tester needs (put the questions in the comment).',
  'pre-merge': 'This stage tests the change before it is merged, on its own branch or preview, so problems are found while the pull request is open. Test what the ticket asks against that change, not against the shared environment.',
  test: 'Verify the ticket against its description and acceptance criteria on the test environment.',
  confirm: 'This stage confirms fixes: re-test each defect reported earlier on this ticket (listed under "Earlier stages") on the environment named here, and check the area around each fix for regressions. Verdict "pass" only when every one is fixed.',
  signoff: 'This stage signs the ticket off: confirm the acceptance criteria hold end to end on the environment named here, that every defect reported earlier (listed under "Earlier stages") is fixed, and that no question to the product owner is still open. Verdict "pass" only when all of that holds.',
  custom: 'Do what the team describes for this stage below.',
};

function practicesBrief(project, auto = false) {
  const pr = project.practices; const out = [];
  const td = pr.testData;
  out.push({ existing: 'Test data: use the data and accounts that already exist on the environment. Do not create records others depend on, and do not delete anything.',
    'create-cleanup': `Test data: create the records each test needs${td.prefix ? `, with names starting "${td.prefix}"` : ''}, and remove them when the test ends.`,
    'create-keep': `Test data: create the records each test needs${td.prefix ? `, with names starting "${td.prefix}"` : ''} so they can be told apart, and leave them in place.`,
    seed: `Test data: set it up with the team's seed command${td.seed ? ` (${td.seed})` : ''} before testing, rather than creating it by hand.` }[td.mode]);
  if (td.notes) out.push(`About test data, the team says: ${td.notes}`);
  const cr = pr.credentials;
  if (cr.source === 'repo-env') out.push(`Credentials: the test accounts and settings for each environment are in the repository's env files (named per environment below). Load them from there; never print, log or copy their values.`);
  if (cr.source === 'other') out.push(`Credentials: ${cr.note || (auto ? 'nobody has said where the test accounts are kept; without them, that is an open point for the owner' : 'ask the person where the test accounts are kept')}. Never print, log or copy their values.`);
  const d = pr.defects;
  out.push(d.mode === 'comment' ? 'Defects: the team reports them in the ticket comment. Describe each one in the comment and also list it under "bugs".'
    : `Defects: the team files each one as ${d.mode === 'subtask' ? `a "${d.issueType}" sub-task of the ticket` : `its own "${d.issueType}" issue, linked to the ticket`}. ${project.workflow?.permissions?.defects ? 'Test Lab files them, without the person reading them first while its bug permission is on, so each must stand on its own: one goes out only when this run recorded its independent confirmation (verdict "bug", with evidence that exists) and "id" names it; any other waits for the person' : 'Test Lab files them after the person approves'}; you list each under "bugs" with a title a developer understands at a glance and a body in the team's format. The comment names them briefly and does not repeat their steps.`);
  if (d.template) out.push(`A defect body follows this format:\n${d.template}`);
  const c = pr.comments;
  if (c.maxWords) out.push(`The comment is at most ${c.maxWords} words: the verdict, what failed, and what is asked. Detail belongs in defects and attachments.`);
  if (c.style) out.push(`How the team writes comments: ${c.style}`);
  out.push('Do not sign the comment or mention tools or AI; do not put local file paths in it (nobody else can open them). Attach evidence instead.');
  return out.map((l) => `- ${l}`).join('\n');
}

function runPrompt({ project, issue, outFile, stage = allStages(project)[0], history = [], prs = [], auto = false, given = criteriaOf(issue.description), scenarios = [] }) { // auto: auto-run is on, and what would be asked is listed with the verdict (autoBrief)
  const pr = project.practices; const ask = (what, listed) => (auto ? listed : what);
  const envList = stage.environment ? project.environments.filter((e) => e.name === stage.environment) : project.environments;
  const envs = (envList.length ? envList : project.environments).map((e) => `- ${e.name}: ${e.url}${e.envFile ? ` (settings and accounts in ${e.envFile} in the repository)` : ''}`).join('\n') || ask('- none given: ask which environment to use', '- none given: use the one the repository or the ticket names for tests, never a live one; when there is none, that is an open point for the owner');
  const accts = project.accounts.map((a) => `- ${a.label}: username ${a.username}, password in the environment variable ${a.env}_PASSWORD`).join('\n') || (pr.credentials.source === 'keychain' ? '- none given' : '- see Credentials below');
  const props = (project.properties ?? []).map((x) => `- ${x.name}${x.description ? `: ${x.description}` : ''}${x.secret ? ' (secret: read it from the environment, never print, log or write its value)' : ''}`).join('\n');
  const earlier = history.map((h) => `- ${h.name}: ${h.verdict ?? 'no verdict'}${h.summary ? `: ${h.summary}` : ''}${h.bugs?.length ? `\n  defects reported: ${h.bugs.map((b) => `${b.key ? `${b.key} ` : ''}${b.title}`).join('; ')}` : ''}`).join('\n');
  const pm = pr.preMerge;
  const preMerge = stage.purpose !== 'pre-merge' ? '' : `\nThe change:\n${prs.length ? prs.map((x) => `- ${x.url}${x.branch ? ` (branch ${x.branch})` : ''}${x.status ? `, ${x.status}` : ''}`).join('\n') : `- Jira shows no pull request for this ticket; find the branch from the ticket${ask(' or ask', '; when there is none, that is an open point for the owner')}.`}\n${
    pm.where === 'preview' ? `Test it on its preview environment: ${pm.previewUrl} (put the pull request's number in place of {number} and its branch in place of {branch}).`
      : pm.where === 'local' ? `Run it on this computer from the code repositories ${pm.codeRepos.join(', ') || ask('(none given: ask)', '(none given: an open point for the owner)')}${pm.start ? ` with: ${pm.start}` : ''}. Check the branch out in a new git worktree under ${path.dirname(outFile)}; never switch, reset or change the person's own checkouts.`
        : ask('Ask the person where this change can be tested before it merges.', 'Nobody has said where this change can be tested before it merges: find it in the repository or the ticket, or list it as an open point for the owner.')}\n`;
  return `Verify Jira ticket ${issue.key} for the project "${project.name}". Stage: ${stage.name}.

${PURPOSE_BRIEF[stage.purpose] ?? PURPOSE_BRIEF.custom}${stage.instructions ? `\nThe team's instructions for this stage: ${stage.instructions}` : ''}

Ticket ${issue.key} (${issue.type ?? 'issue'}, status ${issue.status ?? 'unknown'}): ${issue.summary}

Description:
${issue.description || '(the ticket has no description)'}
${earlier ? `\nEarlier stages on this ticket:\n${earlier}\n` : ''}${preMerge}
Test environments:
${envs}

Test accounts:
${accts}
${props ? `\nIntegration settings, set as environment variables for this run and for anything it starts (tests, scripts, tools). Use them for the platforms they name; pass them on to the orchestrator in the context of delegate_qa by name only:\n${props}\n` : ''}
How this team works:
${practicesBrief(project, auto)}
${project.notes ? `\nWhat the team said about how they work:\n${project.notes}\n` : ''}
Do this:
${given.list.length ? '' : `First, before anything else and before you call delegate_qa, ${UNDERSTOOD(path.join(path.dirname(outFile), 'requirements.json'))} Give the list to the orchestrator in the context too.
`}1. Call the delegate_qa tool once, with a task that names ${issue.key}, the stage and what to verify, and asks for the Achilles verify-change workflow run in full (every step, none trimmed; a step that cannot run is reported blocked with its reason), and a context holding the description, the earlier stages, environments, accounts and the team's practices above. The orchestrator works in the background and its hand-back arrives later as a message of its own; wait for it.
2. If the hand-back asks for context you can answer from this message, answer by calling delegate_qa again with the run id it names. ${ask('Otherwise ask the person with AskUserQuestion.', 'Otherwise go on with everything it does not block, and list it in the verdict file as an open point for the owner ("ownerDecisions", below).')}
3. When the hand-back is final, write the verdict file at: ${outFile}
   It is JSON with exactly these keys: "verdict" ("pass", "fail" or "blocked"), "summary" (one sentence), "comment" (what to post on the ticket, in Markdown, written for the developer and the product owner. Its first line is the verdict line, alone, then a blank line: "✓ Passed: …", "✓ Passed with notes: …", "✗ Failed: …", "⊘ Blocked: …" or "⊘ Needs context: …", the verdict and one sentence saying why and what happens next. Then the rest: on which build and environment, and what was found. Leave out what was tested and what was not: Test Lab writes that part itself, from "checked", so every gap goes there. Nothing, not even a title, comes before the verdict line), "bugs" (a list of {"title", "severity", "body", "id"}, empty when none; every bug needs its "id": the defect id its independent confirmation is recorded under in .achilles/defect-confirmations/${issue.key}/, e.g. "D3". One without a recorded confirmation is listed without "id" and waits for the person; never make one up; "body" holds the steps, what was expected and what happened), "attachments" (absolute paths of the evidence worth attaching: screenshots, videos, reports; at most ten, empty when none), "build" (the build that was tested, as the run identified it: its version code and commit, e.g. "build 1720033441 (b7c41d2e)"; empty when unknown)${stage.posts?.pr ? ', "prComment" (a short note for the pull request, in Markdown)' : ''}, and ${CHECKED}
   What was asked for, by id:
${givenText(given, scenarios)}
4. End with one line: VERDICT: pass, VERDICT: fail or VERDICT: blocked.

Post nothing anywhere: no Jira comment, no issue, no pull request comment, no push. Only Test Lab posts, from the verdict file. As the person had it set when this run started: ${permissionText(project)}`;
}

// With auto-run on the owner is usually away: the run decides what is its own to decide, and says so
const autoBrief = (routine) => `

Auto-run is on, so the owner may be away: do not wait for them. This goes before anything above, or earlier in this conversation, that tells you to put a question to a person.
- A choice this brief leaves to you, and that can be undone: take the safest option inside its rules, and list it in the verdict file under one more key, "assumptions": a list of sentences, each saying what you chose and why. Test Lab shows them to the owner.
- What is truly the owner's: do not put it as a question, because an open question hides your verdict. List it in the verdict file under "ownerDecisions": a list of sentences, each with what has to be decided, the options and the one you advise. Theirs is anything about a live environment, credentials or accounts, posting, git, deleting, the settings of a phone or this computer, or a permission. Never decide such a thing by yourself, and never count something that was not tested, or a failed check, as good.
- An open point does not stop the run: add it to "ownerDecisions" and go on with every scenario and check it does not block. When nothing else can go on, hand back "blocked", with in the comment what was tested, what was decided and what it waits for.
- Always name what else you did not test, in the verdict file under "notTested" (what "checked" already has as not tested need not be here again, unless it goes with a question's id): a list of {"what": "<what was not tested, and why>", "criterion": true or false: whether the ticket asks for it}, empty when nothing was left out. Test Lab puts it in the comment. A pass that leaves out something the ticket asks for is not a clean pass, and waits for the owner.
- A step that only reads or looks and did not work: run it again yourself, a few times at most, within your budget. A step that writes, sends or changes anything, or of which you are not sure: do not repeat it, list it; for an order, see the next line.
- Orders and payments on a test environment: follow the project's own rules on what may be ordered and its order budget; what they already allow needs no answer. An order is for the owner only when they do not cover it, when it is over that budget, or for anything live. When an order failed or its result is unclear, look first whether it went through; every order counts towards the budget.${routine ? `\n- ${routineBrief()}` : ''}`;

const SYSTEM = `You are the coordinator of one QA run inside Test Lab, a desktop QA tool. You verify exactly one ticket, at one stage of the team's workflow, by delegating to the Achilles orchestrator through the delegate_qa tool, and you report through a verdict file. You never post to Jira, GitHub or any other outside service, and you never push. Passwords are in environment variables: use them through the variable, and never print them or write them into a file.

Secrets: test-account passwords and secret integration properties are in environment variables or the repository's env files. Use them by reference ($NAME, process.env.NAME). Never print, echo, log, screenshot or write their values anywhere, and never put them in the verdict or a comment.`;

// What a run of this ticket will test, before it starts: the pull request, the build, the platform and the environment.
// Unknown parts get a plain fallback ("latest build of PR #…", "test env"), never a guess dressed as a fact.
const FINISHED_STATES = ['awaiting-approval', 'posted', 'rejected']; // a run finished and drafted (what it tested is its own record)
const PLATFORMS = { android: 'Android', ios: 'iOS', web: 'Web', desktop: 'Desktop', api: 'API' };
function runTarget(project, t, stage = {}) {
  const pr = (t?.prs ?? []).map((x) => /\/pull\/(\d+)/.exec(String(x?.url ?? ''))?.[1]).find(Boolean);
  const tag = /^\s*\[([A-Za-z]+)\]/.exec(String(t?.summary ?? ''))?.[1]?.toLowerCase();
  const env = String(stage?.environment ?? '').trim() || project?.environments?.find((e) => e?.name)?.name || 'test env'; // the environment the run uses, not the lanes' display name
  return { pr: pr ? `#${pr}` : null, build: t?.build ? String(t.build) : pr ? `latest build of PR #${pr}` : 'latest build', platform: PLATFORMS[tag] ?? null, env };
}
// What a finished run tested, from its own record: the target it kept when it started and the build it reported. A
// record from an earlier build has neither; the PR and platform then come from the ticket as the run saw it, and the
// build is null ("not recorded"), never "latest build".
function testedOf(project, t) {
  const run = [...(t?.runs ?? [])].reverse().find((r) => r.endedAt) ?? null; if (!run) return null;
  const stage = allStages(project ?? {}).find((x) => x.id === (run.stage ?? t.stage)) ?? allStages(project ?? {})[0] ?? {};
  const now = runTarget(project, t, stage); const kept = run.target ?? {};
  // the run's own word first, then the comment it wrote (its header names the PR, the commit and the build)
  const said = buildOf(run.build) ?? buildOf(kept.build && !/^latest build/.test(kept.build) ? kept.build : '') ?? null;
  const text = String(t?.draft?.text ?? ''); const inText = buildOf(text);
  const env = kept.env ?? now.env;
  // the market the comment names with the environment ("UK staging"): in its first line (a verdict line), else in its
  // header (the lines before the first section, "Backend: UK staging"), else in the run's summary; never further down
  const lines = text.split('\n'); const end = lines.findIndex((l) => /^#{3,}\s/.test(l));
  const head = [lines.find((l) => l.trim()) ?? '', lines.slice(0, end < 0 ? 8 : end).join('\n'), String(t?.draft?.summary ?? '')];
  const marketRe = env ? new RegExp(`\\b([A-Z]{2,3})\\s+${env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`) : null;
  const market = marketRe ? head.map((x) => marketRe.exec(x)?.[1]).find(Boolean) ?? null : null;
  return { pr: kept.pr ?? now.pr ?? said?.pr ?? inText?.pr ?? null, build: said?.text ?? inText?.text ?? null, platform: kept.platform ?? now.platform, env: market ? `${market} ${env}` : env };
}
// The pull request and the commit a run tested, as its verdict names them: its build line, else its comment, its summary.
const PULL = /^https:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/pull\/\d+/; const isPull = (u) => PULL.test(String(u ?? ''));
function pullNamed(v) {
  const from = [v?.build, v?.comment, v?.summary].map((x) => buildOf(x)); const first = (k) => from.map((x) => x?.[k]).find(Boolean) ?? null;
  return { sha: first('sha'), pr: first('pr')?.slice(1) ?? null, urls: (String(v?.comment ?? '').match(/https:\/\/[^/\s()]+\/[^/\s()]+\/[^/\s()]+\/pull\/\d+/g) ?? []).slice(0, 10) };
}
// The files that went out with the post, or go with it on a draft: the posted attachment writes, each found by its own
// path or else by name in the draft's sets (a record from an earlier build keeps names only); on a draft, its own and its
// bugs' attachments, each once. gone: the file is no longer on disk. null when nothing was attached.
function outFiles(t) {
  const d = t?.draft ?? {};
  const known = [...(d.attachments ?? []), ...(d.defects ?? []).flatMap((x) => x.attachments ?? []), ...(t?.posted ? d.filed ?? [] : []).flatMap((x) => x.attachments ?? [])].filter((a) => a?.name);
  const there = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };
  let list;
  if (t?.posted) list = (t.posted.writes ?? []).filter((w) => w.kind === 'attachment' && w.ok).map((w) => ({ name: w.name, path: w.path ?? known.find((a) => a.name === w.name)?.path ?? null }));
  else list = known.map((a) => ({ name: a.name, path: a.path ?? null, size: a.size ?? null }));
  // one file attached twice (to the ticket and to a bug) is one entry, times: 2
  const seen = new Map(); for (const f of list) { const k = f.path ?? `name:${f.name}`; const was = seen.get(k); if (was) was.times += 1; else seen.set(k, { ...f, times: 1 }); }
  return seen.size ? [...seen.values()].map((f) => ({ ...f, gone: !there(f.path) })) : null;
}

// The verdict line every ticket comment opens with, alone on its first line (the same rule as Achilles' reporting §9c):
// "✓ Passed: …", "✓ Passed with notes: …", "✗ Failed: …", "⊘ Blocked: …" or "⊘ Needs context: …". Bold around the
// verdict and a missing glyph are tolerated; a title or heading first is not a verdict line.
const VERDICT_WORDS = { passed: ['pass', '✓'], 'passed with notes': ['pass', '✓'], failed: ['fail', '✗'], blocked: ['blocked', '⊘'], 'needs context': ['blocked', '⊘'] };
const VERDICT_LINE = /^(?:([✓✗⊘])\s*)?(?:\*\*)?(passed with notes|passed|failed|blocked|needs context)(?::\*\*|\*\*:|:)\s*\S/i;
const LEAD = { pass: '✓ Passed', fail: '✗ Failed', blocked: '⊘ Blocked' };
// The comment's verdict line read back: { word, verdict, glyph } or null when the first non-empty line is not one.
// A run's record, line by line on disk at once: after a restart, or a crash, it says what was still asked.
const record = (file) => ({ writableEnded: false, write(l) { try { fs.appendFileSync(file, l); } catch { /* a full disk does not stop the run */ } }, end() { this.writableEnded = true; } });
function verdictLineOf(text) {
  const first = String(text ?? '').split('\n').find((l) => l.trim())?.trim() ?? '';
  const m = VERDICT_LINE.exec(first); if (!m) return null;
  const word = m[2].toLowerCase(); const [verdict, glyph] = VERDICT_WORDS[word];
  return { word, verdict, glyph, given: m[1] ?? null };
}
// A comment that does not open with its verdict line gets one, made from the run's verdict and summary; one that does is kept as written.
function leadWithVerdict(text, verdict, summary) {
  if (verdictLineOf(text) || !LEAD[verdict]) return text;
  const why = String(summary ?? '').replace(/\s+/g, ' ').trim() || 'details below.';
  return `${LEAD[verdict]}: ${why}\n\n${String(text).replace(/^\s+/, '')}`;
}

// The checks a comment must pass before it goes out: the verdict line first and matching the verdict, the team's
// length, no tool or AI signature, no local paths.
function commentWarnings(text, practices, verdict = null) {
  const w = []; const c = practices.comments;
  const line = verdictLineOf(text);
  if (!line) w.push('The comment does not open with its verdict line ("✓ Passed: …", "✓ Passed with notes: …", "✗ Failed: …", "⊘ Blocked: …" or "⊘ Needs context: …").');
  else if (line.given && line.given !== line.glyph) w.push(`The verdict line puts ${line.given} before "${line.word}", which takes ${line.glyph}.`);
  else if (verdict && line.verdict !== verdict) w.push(`The comment opens with "${line.word}" but the verdict is ${verdict}.`);
  const words = String(text ?? '').split(/\s+/).filter(Boolean).length;
  if (c.maxWords && words > c.maxWords) w.push(`The comment has ${words} words; the team's limit is ${c.maxWords}.`);
  if (LOCAL_PATH.test(text)) w.push('The comment has a local file path, which nobody else can open.');
  if (!c.disclose && TOOL.test(text)) w.push('The comment mentions a tool or AI; the team did not ask for that.');
  return w;
}
// Everything one approval sends, in a fixed order: the fingerprint covers all of it.
const outbound = (d) => JSON.stringify({ text: d.text ?? null, defects: (d.defects ?? []).map((x) => [x.type, x.summary, x.body, x.parent, x.labels, ...(x.attachments?.length ? [x.attachments.map((a) => a.path)] : [])]), attachments: (d.attachments ?? []).map((a) => a.path), move: d.move ?? null, pr: d.pr ? [d.pr.url, d.pr.text] : null });
const draftSha = (d) => sha(outbound(d));
// evidence left off, said without anybody's folders: a path inside the project or the run's folder, else the file name
const refusedText = (list) => list.map((x) => `${x.name} (${x.why})`).join(', ');

// Where a ticket can be after its run is done with it: a bug the assistant proposes then opens a draft of its own.
// Jira takes a summary of 255 characters and a description of about 32k; the rest are generous for a real defect
// write-up (an audit's steps, root cause and severity reason run to a few hundred characters each).
const BODY_MAX = 30000;
const ALONE_MAX = 20; // bugs one draft files without the person; the rest wait
const LIMITS = { summary: 255, description: 8000, steps: 50, step: 2000, expected: 4000, actual: 6000, environment: 2000, build: 2000, rootCause: 8000, severityReason: 3000, originNote: 3000, evidence: 10 };
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const SETTLED = ['posted', 'rejected', 'failed', 'stopped', 'interrupted', 'skipped', 'removed'];
// Whether the bug came with the ticket's change: stated plainly, with the evidence for it when there is some.
const ORIGIN_LINE = {
  'pre-existing': (key, why) => `Origin: pre-existing. This also happens on main, so it was not introduced by ${key}.${why ? ` ${why}` : ''}`,
  introduced: (key, why) => `Origin: introduced by the change in ${key}; it does not happen on main.${why ? ` ${why}` : ''}`,
  undetermined: (key, why) => `Origin: undetermined. Not shown either way whether ${key} introduced it.${why ? ` ${why}` : ''}`,
  unknown: (key, why) => (why ? `Origin: ${why}` : null),
};

const ATTACH_EXT = /\.(png|jpe?g|gif|webp|mp4|webm|mov|zip|html?|pdf|txt|json|log)$/i;
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
// a path's real form when only part of it exists: its nearest existing folder, real, and the rest as written
const realish = (p) => { let at = path.resolve(p); const rest = []; for (;;) { const r = real(at); if (r) return path.join(r, ...rest); const up = path.dirname(at); if (up === at) return path.resolve(p); rest.unshift(path.basename(at)); at = up; } };
// What a write done without approval says about itself, on the ticket's record.
const ALONE = { defects: 'filed without approval: bug permission is on', comment: 'posted without approval: comment permission is on', move: 'moved without approval: move permission is on', pr: 'posted without approval: pull-request permission is on', evidence: 'attached without approval: comment permission is on', bugEvidence: 'attached without approval: bug permission is on' };
const MAYBE = 'It may have arrived all the same: look there before it is sent again.';
const saidError = (err) => (err.unsure ? `${err.message}. ${MAYBE}` : err.message);
const partsLeft = (d) => !!(d.text != null || d.defects?.length || d.attachments?.length || d.move || d.pr);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// Why a part that Test Lab may send on its own still waits, in words for the approval box.
function holdOf(project, t) {
  const d = t?.draft; if (t?.state !== 'awaiting-approval' || !d || !project) return [];
  const may = (a) => mayAlone(project, a, d.at); const bugs = d.defects?.length ?? 0; 
  const out = [...(d.changed ?? []), ...(d.secrets ?? []).map((x) => `${x} It waits for you.`), ...(d.defects ?? []).filter((x) => x.secret).map((x) => `"${x.summary}" waits for you: ${x.hold}`)]; // said whatever is switched on
  if (d.owed?.length) out.push(`This draft waits for you: ${owedText(d.owed)}.`);
  if (d.pull?.hold && ACTIONS.some(may)) out.push(`This draft waits for you: ${d.pull.hold}`);
  if (may('defects')) for (const x of d.defects ?? []) if (x.hold && !x.secret) out.push(`"${x.summary}" waits for you: ${x.hold}`);
  if (d.warnings?.length) return ACTIONS.some(may) ? [...out, 'The checks flagged this draft, so it waits for you although Test Lab may send some of it on its own.'] : out;
  for (const [part, name] of [['comment', 'comment'], ['pr', 'pull-request comment']]) if (d.doubts?.[part]?.length && (part === 'pr' ? d.pr : d.text != null) && may(part)) out.push(`The ${name} waits for you: ${d.doubts[part].join('; ')}.`);
  if (d.text != null && may('comment') && bugs) out.push(`The comment waits for your decision on ${plural(bugs, 'bug')}: it names their keys.`);
  if (d.move && may('move') && (d.text != null || bugs)) out.push(`The move waits for the ${d.text != null ? 'comment' : plural(bugs, 'bug')}.`);
  if (d.pr && may('pr') && bugs) out.push(`The pull-request comment waits for your decision on ${plural(bugs, 'bug')}.`);
  return out;
}
// Files a check of the project gave no answer about when the run wrote them, and that have not passed it since
const owedText = (l) => `the project's own check${new Set(l.flatMap((x) => x.checks)).size === 1 ? '' : 's'} ${[...new Set(l.flatMap((x) => x.checks))].join(', ')} gave no answer about ${l.slice(0, 5).map((x) => x.file).join(', ')}${l.length > 5 ? ` and ${l.length - 5} more` : ''} (${clip(l[0].why, 200)}), and ${l.length === 1 ? 'the file has' : 'these files have'} not passed since`;
// What a run's second verdict says otherwise than its first, in words; [] when it only adds ids to bugs that had none.
// Spacing, the order of the keys, and nothing written as "" or [] are no difference.
const FIELD_WORDS = { comment: 'the comment', summary: 'the summary', build: 'the build', prComment: 'the pull-request comment', attachments: 'the evidence', assumptions: 'the assumptions', ownerDecisions: 'what it leaves to you', notTested: 'what was not tested', checked: 'the list of what was checked', title: 'title', severity: 'severity', body: 'text', steps: 'text', id: 'id' };
function verdictChanges(a, b, hide = (x) => x) {
  const flat = (x) => { const y = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : Array.isArray(x) ? x.map(flat) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, flat(x[k])]).filter(([, v]) => v !== undefined)) : x; return y === null || y === '' || (Array.isArray(y) && !y.length) ? undefined : y; };
  const same = (x, y) => JSON.stringify(flat(x)) === JSON.stringify(flat(y)); const keys = (x, y) => [...new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])];
  const short = (x) => clip(hide(typeof flat(x) === 'string' ? flat(x) : JSON.stringify(flat(x)) ?? 'nothing'), 120);
  const out = []; if (a.verdict !== b.verdict) out.push(`verdict: "${a.verdict}", then "${b.verdict}"`);
  const A = Array.isArray(a.bugs) ? a.bugs : []; const B = Array.isArray(b.bugs) ? b.bugs : [];
  if (A.length !== B.length) out.push(`${plural(A.length, 'bug')}, then ${B.length}`);
  else A.forEach((x, i) => { for (const k of keys(x, B[i])) if (!same(x?.[k], B[i]?.[k]) && !(k === 'id' && !defectNo(x?.id))) out.push(`${FIELD_WORDS[k] ?? k} of bug ${i + 1} is now "${short(B[i]?.[k])}"`); });
  for (const k of keys(a, b)) if (!['verdict', 'bugs'].includes(k) && !same(a[k], b[k]) && !(k === 'notTested' && !saysGaps(a)) && !(k === 'checked' && !saysChecked(a))) out.push(`${FIELD_WORDS[k] ?? k} is now "${short(b[k])}"`);
  return out;
}
const inside = (child, parent) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

// heldElsewhere(key): why another worker (the QA coordinator) holds the ticket, or null. A held ticket is not started.
function createPipeline({ dir, projects, vault, engine, jiraFor, githubFor = () => null, pullState = null, checkStore = null, onChange, notify: tell = () => {}, authFor = () => ({ apiKey: vault.get('claude:api-key'), claudePath: null }), heldElsewhere = () => null, autoRunner = () => null, protect = [], devices = null, before = Promise.resolve(), online = async () => true, onTaken = () => {}, onRelease = () => {}, onAutoRun = () => {}, timing = {}, onRequest = () => {} }) {
  const T = { ...TIMING, ...timing }; let closed = false;
  // devices: { dir(): the coordination folder with the phones' leases, adb(): the phones adb sees }. onTaken(): a ticket is in hand now that was not. onRelease(e): a ticket
  // or a phone was let go; onAutoRun(): a switch changed.
  const released = (e) => { try { onRelease({ at: now(), ...e }); } catch { /* news for the coordinator, never in the way */ } };
  const places = createPlaces({ root: devices?.places ?? null, adb: devices?.adbBin });
  const phones = createPhones({ ...(devices ?? {}), beatMs: T.beat, graceMs: T.grace, onRelease: ({ udid, project, reason, ticket }) => released({ type: 'device-released', udid, project, reason: `${ticket}: ${reason}` }) });
  const startedAt = Date.now(); // what was proposed before this start is never filed on its own
  // Every secret a run of this project can see. Anything the agent prints is masked with these before it is stored,
  // shown or drafted; what it already sent to Claude cannot be taken back, which is why the brief asks it not to print them.
  const secretsOf = (project) => [vault.get('claude:api-key'), vault.get(tokenName(project.jira.site, project.jira.email)), vault.get('github:token'),
    ...(project.properties ?? []).filter((x) => x.secret).map((x) => vault.get(`prop:${project.id}:${x.name}`)),
    ...project.accounts.map((a) => vault.get(`account:${project.id}:${a.env}`))].filter((v) => typeof v === 'string' && v.length >= 4)
    .sort((a, b) => b.length - a.length);
  const masker = (secrets) => (text) => (typeof text !== 'string' || !secrets.length ? text : secrets.reduce((t, s) => t.split(s).join('••••••'), text));
  // Secrets in what would go out (secrets.js): said by the key's name. The project's env files are read for it each time,
  // and nothing of them is kept. x.secret: the bug's hold is this one; it keeps the reason it had before.
  // unread: the env files that are there and cannot be read; what would go out waits, since it was not held against them.
  const knownIn = (project) => { const unread = []; const known = [...envSecrets(project.repo, unread), ...[['the Claude key', 'claude:api-key'], ['the Jira token', tokenName(project.jira.site, project.jira.email)], ['the GitHub token', 'github:token'], ...(project.properties ?? []).filter((x) => x.secret).map((x) => [x.name, `prop:${project.id}:${x.name}`]), ...project.accounts.map((a) => [`${a.env}_PASSWORD`, `account:${project.id}:${a.env}`])].map(([name, id]) => ({ name, value: vault.get(id) })).filter((x) => typeof x.value === 'string' && x.value.length >= 6)]; known.unread = unread; return known; };
  const looksSecret = (what, found) => { const not = found.filter((x) => x.startsWith('it could not')); const has = found.filter((x) => !not.includes(x)); return [has.length ? `${what} has what looks like a secret: ${has.join(', ')}.` : null, ...not.map((x) => `${what} ${x.slice(3)}.`)].filter(Boolean).join(' ') || null; };
  const unreadEnv = (known) => (known.unread?.length ? `${known.unread.slice(0, 3).join(', ')}${known.unread.length > 3 ? ` and ${known.unread.length - 3} more` : ''} could not be read, so this was not checked for the secrets in ${known.unread.length > 1 ? 'them' : 'it'}.` : null);
  // until: a draft's files share the time. A long file that was looked through is not read again while it stays the same.
  const looked = new Map();
  const fileSecret = (a, known, until = Date.now() + IN_TIME, bytes = null) => {
    let id = null; if (bytes) id = bytes.length > 500_000 ? crypto.createHash('sha256').update(JSON.stringify([a.path, a.sha256, known])).digest('hex') : null; else try { const st = fs.statSync(a.path); id = st.size > 500_000 ? crypto.createHash('sha256').update(JSON.stringify([a.path, st.size, st.mtimeMs, st.ctimeMs, st.ino, known])).digest('hex') : null; } catch { id = null; }
    let found = id ? looked.get(id) : null; if (!found) { found = secretsInFile(a.path, known, { until, bytes }); if (id && !found.some((x) => x.startsWith('it could not'))) { if (looked.size > 200) looked.clear(); looked.set(id, found); } }
    return looksSecret(hideSecrets(a.name, known), [...secretsIn(a.name, known), ...found]);
  };
  function markBug(x, known, until = Date.now() + IN_TIME) {
    if (x.secret) { if (x.secret.was) x.hold = x.secret.was; else delete x.hold; delete x.secret; }
    const why = looksSecret('Its text', secretsIn(`${x.summary}\n${x.body}`, known)) ?? (x.attachments ?? []).map((a) => fileSecret(a, known, until)).find(Boolean) ?? unreadEnv(known); if (why) { x.secret = { was: x.hold ?? null }; x.hold = why; }
    return !!why;
  }
  function markSecrets(project, d, known = knownIn(project)) {
    const until = Date.now() + IN_TIME; for (const x of d.defects ?? []) markBug(x, known, until);
    d.secrets = [looksSecret('The comment', secretsIn(d.text, known)), looksSecret('The pull-request comment', secretsIn(d.pr?.text, known)), ...(d.attachments ?? []).map((a) => fileSecret(a, known, until)), d.text != null || d.pr || d.attachments?.length ? unreadEnv(known) : null].filter(Boolean);
  }
  // the lines that say why a draft waits, without a secret that stands in a bug's title or a file's name
  const holdSaid = (project, t) => { const l = holdOf(project, t); if (unsaved.size && t.state === 'awaiting-approval') l.push(`${FULL} Nothing is sent until there is room.`); if (!l.length || !(t.draft.secrets?.length || t.draft.changed?.length || t.draft.owed?.length || t.draft.defects?.some((x) => x.secret))) return l; const known = knownIn(project); return l.map((x) => hideSecrets(x, known)); };
  const notify = (n) => { const p = n.target?.pid ? projects.get(n.target.pid) : null; let known = []; try { known = p ? knownIn(p) : []; } catch { known = []; } tell({ ...n, id: hideSecrets(n.id, known), title: hideSecrets(n.title, known), body: hideSecrets(n.body, known) }); };
  const maskDeep = (mask, v) => (typeof v === 'string' ? mask(v) : Array.isArray(v) ? v.map((x) => maskDeep(mask, x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskDeep(mask, x)])) : v);
  const live = new Map(); // project id -> { key, runId, handle, requests: Map }
  const file = (pid) => path.join(dir, pid, 'state.json');
  // The disk is full: what could not be saved stays in memory (pid → text) and counts as the state; every tick tries again.
  // Until all of it is saved no run starts and nothing is sent, because neither could be noted down.
  const unsaved = new Map(); const onceSaved = []; let fullTold = 0;
  const load = (pid) => { try { const j = JSON.parse(unsaved.get(pid) ?? fs.readFileSync(file(pid), 'utf8')); return { on: !!j.on, lastPoll: j.lastPoll ?? null, lastError: j.lastError ?? null, told: j.told ?? {}, ...(typeof j.auto === 'boolean' ? { auto: j.auto } : {}), ...(Number(j.limit) ? { limit: Number(j.limit), limitN: Number(j.limitN) || 0, limitApi: !!j.limitApi } : {}), tickets: j.tickets ?? {}, ...(j.asked ? { asked: j.asked } : {}) }; } catch { return { on: false, lastPoll: null, lastError: null, told: {}, tickets: {} }; } };
  const write = (pid, text) => {
    const tmp = `${file(pid)}.${process.pid}.tmp`;
    try { fs.mkdirSync(path.dirname(file(pid)), { recursive: true }); fs.writeFileSync(tmp, text); fs.renameSync(tmp, file(pid)); unsaved.delete(pid); return true; }
    catch (err) { try { fs.rmSync(tmp, { force: true }); } catch { /* the next try writes over it */ } if (!isFull(err)) throw err; unsaved.set(pid, text); return false; }
  };
  const save = (pid, st) => { if (!write(pid, JSON.stringify(st, null, 1))) tellFull(); onChange(pid); };
  function tellFull() { // once, and not again when it is full, has room and is full again within minutes
    const again = Date.now() - fullTold < T.diskCalm; fullTold = Date.now(); if (again) return;
    notify({ kind: 'health', id: `full:${fullTold}`, target: { screen: 'settings', at: 'health' }, title: 'The disk is full: make room', body: 'Test Lab cannot save. It keeps what happens in memory and saves it when there is room; until then no ticket starts. Empty the Trash, and leave Test Lab open.' });
  }
  // whether everything is on disk; what waited for that goes on
  function saved() {
    for (const [pid, text] of [...unsaved]) { let ok = false; try { ok = write(pid, text); } catch { /* the next tick */ } if (!ok) { fullTold = Date.now(); return false; } onChange(pid); }
    for (const fn of onceSaved.splice(0)) fn(); return true;
  }
  const whenSaved = (fn) => { if (unsaved.size) onceSaved.push(fn); else fn(); };
  const RELEASED = { posted: 'posted', rejected: 'you decided not to post it', stopped: 'stopped by you', paused: 'paused by you', failed: 'the run did not finish', interrupted: 'Test Lab was closed while it ran' };
  const update = (pid, fn) => {
    const st = load(pid);
    const had = Object.values(st.tickets).filter(inHandOf).map((t) => t.key); fn(st); save(pid, st);
    if (Object.values(st.tickets).some((t) => inHandOf(t) && !had.includes(t.key))) { try { onTaken(); } catch { /* for the coordinator, never in the way */ } } // told at once: it must not take the ticket meanwhile
    for (const key of had) if (!inHandOf(st.tickets[key])) { const t = st.tickets[key]; released({ type: 'ticket-released', key, project: projects.get(pid)?.name ?? null, reason: RELEASED[t?.state] ?? t?.state ?? 'gone' }); }
    return st;
  };
  const eventsFile = (pid, runId) => path.join(dir, pid, 'runs', `${runId}.jsonl`);
  const stageOf = (project, id) => allStages(project).find((s) => s.id === id) ?? allStages(project)[0];

  // Back in the queue, to continue by itself: a run cut off by something that passes (w: { cause, reason, udid }). Each
  // further try waits longer; false when it was tried often enough, or has used up what a run may spend.
  function later(t, w, run, { limit = 0 } = {}) {
    const was = t.tried ?? {}; const spent = (was.spent ?? 0) + (run?.cost ?? 0); const lived = run ? Date.parse(run.endedAt ?? now()) - Date.parse(run.startedAt) : 0;
    const tries = (lived >= T.steady ? 0 : was.tries ?? 0) + 1; t.tried = { tries, spent, told: lived >= T.steady ? false : !!was.told };
    if (tries >= T.giveUp) { t.tried.gaveUp = true; t.state = 'failed'; t.error = `${w.reason} Test Lab tried ${tries} times and stopped trying; ▶ continues the run where it stopped.`; return false; }
    if (limit > 0 && spent >= limit) { t.tried.gaveUp = true; t.state = 'failed'; t.error = `${w.reason} The run had used its spending limit ($${limit}), so Test Lab did not continue it by itself; ▶ continues it with a new limit.`; return false; }
    t.state = 'queued'; t.error = w.reason; t.wait = { ...w, resume: !!run?.sessionId, tries, spent, told: t.tried.told, since: now(), nextAt: new Date(Date.now() + T.backoff[Math.min(tries, T.backoff.length) - 1]).toISOString() };
    return true;
  }
  // the person hears of a wait that lasts once: per ticket, and once for everything one phone or the network holds up
  function tellWait(pid, key) {
    const t = load(pid).tickets[key]; const w = t?.wait; if (!w || w.told || !(Math.max(w.tries ?? 0, w.looks ?? 0) >= T.tellAfter || Date.now() - Date.parse(w.since) >= T.tellWait)) return;
    const what = w.udid ? `${w.cause}:${w.udid}` : w.cause === 'network' ? 'network' : `${w.cause}:${key}`; const known = projects.all().projects.some((p) => load(p.id).told[what]);
    update(pid, (st) => { const x = st.tickets[key]; x.wait.told = true; if (x.tried) x.tried.told = true; st.told[what] = now(); });
    if (!known) notify({ kind: 'unfinished', id: `${pid}:${key}:waits:${what}:${w.since}`, target: { screen: 'ticket', pid, key }, title: `${key} is waiting, Test Lab keeps trying`, body: `${w.reason} It continues by itself when that is over; tickets that do not need it go on.` });
  }

  // The questions of a run that nobody had answered when the app closed, from the run's own record: that is there after a
  // crash too, and an earlier Test Lab wrote it the same way.
  function leftOpen(pid, run) {
    let lines; try { lines = fs.readFileSync(eventsFile(pid, run.id), 'utf8').split('\n'); } catch { return []; }
    const open = new Map(); const shut = new Set(); // shut: closed without an answer, by the end of the run or because the run went on
    for (const l of lines) {
      if (!/"kind":"(question|permission|request-closed|say|tool|auto-answer)"/.test(l)) continue; let e; try { e = JSON.parse(l); } catch { continue; }
      if (e.kind === 'question' || e.kind === 'permission') open.set(e.id, e); else if (e.kind === 'request-closed') { if (e.answered) open.delete(e.id); else shut.add(e.id); } else if (e.kind === 'auto-answer') open.delete(e.id); else if (!e.agent) for (const id of shut) open.delete(id);
    }
    return [...open.values()];
  }
  // the verdict file, when it holds a verdict (null otherwise)
  const readVerdict = (f) => { try { const v = JSON.parse(fs.readFileSync(f, 'utf8')); return v && VERDICTS.includes(v.verdict) && typeof v.comment === 'string' && v.comment.trim() ? v : null; } catch { return null; } };
  // a run's first verdict, kept outside the folder the run writes in: when it is asked for something afterwards, or
  // continued after a restart, this one stands
  const firstFile = (pid, runId) => path.join(dir, pid, 'runs', `${runId}.first.json`);
  // the acceptance criteria a run was given, with the ids of its brief, kept beside it: a continued run, and the question
  // for a missing list, use the same ids even when the ticket changed meanwhile
  const givenFile = (pid, runId) => path.join(dir, pid, 'runs', `${runId}.given.json`);
  const readGiven = (pid, runId) => { try { const g = JSON.parse(fs.readFileSync(givenFile(pid, runId), 'utf8')); return Array.isArray(g?.list) ? g : null; } catch { return null; } };
  // What the run wrote down as the requirements of a ticket Test Lab can read none in. What is seen first stays: later it
  // can only add to it. It is the run's own text, so it is kept without its secrets.
  function noteUnderstood(pid, key, runId, slot, file) {
    if (!slot.given || (slot.given.list.length && slot.given.by !== 'run')) return; let raw;
    try { const st = fs.statSync(file); const at = `${file}:${st.mtimeMs}:${st.size}`; if (slot.reqSeen === at || st.size > 400_000) return; raw = JSON.parse(fs.readFileSync(file, 'utf8')); slot.reqSeen = at; } catch { return; } // not there, or half written
    const project = projects.get(pid); if (!project) return; const mask = masker(secretsOf(project)); const known = knownIn(project); const got = understood(raw)?.map((x) => ({ id: x.id, text: hideSecrets(mask(x.text), known) })); if (!got) return;
    const had = slot.given.by === 'run' ? slot.given.list : []; const more = got.filter((x) => !had.some((y) => idOf(y.id) === idOf(x.id))); if (!more.length) return;
    slot.given = { ...slot.given, list: [...had, ...more], by: 'run' }; delete slot.given.unknown; try { fs.writeFileSync(givenFile(pid, runId), JSON.stringify(slot.given)); } catch { /* it is in memory */ }
    update(pid, (st) => { const r = st.tickets[key]?.runs?.find((x) => x.id === runId); if (r) r.requirements = slot.given.list; });
  }
  const reqFile = (outFile) => path.join(path.dirname(outFile), 'requirements.json');
  // The verdict a cut-off run had written, or null: { first, over: the run's record says it had ended }. One that still
  // misses what Test Lab asks for (a bug's id, what was not tested, what a pass covers) is no whole one: that run goes on.
  // So does a pass whose given list was never saved (a full disk, an earlier Test Lab): there is nothing to hold it
  // against. Another verdict without that list is used, and waits for the person.
  function wholeVerdict(pid, run, auto) {
    const v = readVerdict(firstFile(pid, run.id)) ?? readVerdict(path.join(dir, pid, 'out', run.id, 'verdict.json')); if (!v || (auto && !saysGaps(v)) || (v.verdict === 'pass' && (!saysChecked(v) || !readGiven(pid, run.id))) || (Array.isArray(v.bugs) ? v.bugs : []).some((b) => b?.title && !defectNo(b.id))) return null;
    let last = null; try { last = fs.readFileSync(eventsFile(pid, run.id), 'utf8').split('\n').filter((l) => /"kind":"(turn|say|tool)"/.test(l)).at(-1); } catch { /* no record */ }
    let e = null; try { e = JSON.parse(last); } catch { /* cut off, or none */ } return { first: v, over: e?.kind === 'turn' && e.ok === true && !!readGiven(pid, run.id) };
  }
  // a run that was in flight when the app closed did not finish; this start says so, once per run (it is marked now,
  // so the next start does not tell again)
  const ended = []; // runs whose verdict was there: finished below, not tested again
  for (const p of projects.all().projects) {
    const cut = []; const asking = [];
    update(p.id, (st) => { for (const t of Object.values(st.tickets)) if (t.state === 'running' || (t.state === 'needs-you' && !t.parked)) {
      const run = t.runs?.at(-1); const asked = run ? leftOpen(p.id, run) : []; if (run && (t.state === 'needs-you' || asked.length)) run.open = true; // it was asking: what it had written is no verdict
      // still asked: it does not go on, and takes no phone, before it has its answer
      if (run?.sessionId && asked.length) { t.state = 'needs-you'; t.error = null; t.parked = { at: now(), runId: run.id, restarted: true, requests: asked.map((x) => ({ ...x, id: `${run.id}:${x.id}` })) }; asking.push(t); continue; }
      const v = run && !run.open ? wholeVerdict(p.id, run, !!(st.auto ?? st.on)) : null; if (v) { ended.push({ pid: p.id, key: t.key, runId: run.id, auto: !!(st.auto ?? st.on), ...v }); continue; }
      // with auto-run on it continues by itself; a question set aside is still asked
      if ((st.auto ?? st.on) && t.runs?.at(-1)) { const again = later(t, { cause: 'closed', reason: 'Test Lab was closed while this ran.' }, t.runs.at(-1)); if (again) continue; }
      t.state = 'interrupted'; t.error = 'Test Lab was closed while this ran.'; cut.push(t);
    } });
    for (const t of asking) notify({ kind: 'needs-you', id: `${p.id}:${t.key}:${t.parked.runId}:still-asked`, target: { screen: 'ticket', pid: p.id, key: t.key }, title: `${t.key} is still waiting for you`, body: `Test Lab was restarted. ${t.parked.requests[0].kind === 'permission' ? `Allow: ${t.parked.requests[0].text}` : t.parked.requests[0].questions?.[0]?.question ?? ''}` });
    for (const t of cut) notify({ kind: 'unfinished', id: `${p.id}:${t.key}:${t.runs?.at(-1)?.id ?? 'run'}:interrupted`, target: { screen: 'ticket', pid: p.id, key: t.key }, title: `${t.key}: the run did not finish`, body: `${t.error} Open it to run it again.` });
  }

  // the queries a poll asks with: when they change while Jira answers (a query saved in Settings), the answer is
  // stale and the poll asks again, so an old query's late answer never re-queues what the new one leaves
  const pollQueries = (project) => JSON.stringify(allStages(project).filter((x) => x.here).map((x) => stageJql(project, x)));
  async function poll(pid, again = 3) {
    const project = projects.get(pid);
    if (!project) return { ok: false, error: 'No such project' };
    const asked = pollQueries(project);
    const jira = jiraFor(project);
    // each stage this computer runs, in order; the first stage whose query finds a ticket takes it
    const found = new Map();
    try {
      for (const stage of allStages(project).filter((x) => x.here)) {
        for (const i of await jira.search(stageJql(project, stage), 50)) if (!found.has(i.key)) found.set(i.key, { i, stage });
      }
    } catch (err) { update(pid, (st) => { st.lastError = err.message; }); return { ok: false, error: err.message }; }
    const current = projects.get(pid); if (!current) return { ok: false, error: 'No such project' };
    if (pollQueries(current) !== asked) return again > 0 ? poll(pid, again - 1) : { ok: false, error: 'The pickup query kept changing; not polled.' };
    update(pid, (st) => {
      st.lastPoll = now(); st.lastError = null;
      for (const { i, stage } of found.values()) {
        const t = st.tickets[i.key];
        if (!t) { st.tickets[i.key] = { key: i.key, summary: i.summary, status: i.status, type: i.type, assignee: i.assignee, stage: stage.id, stageName: stage.name, state: 'queued', queuedAt: now(), runs: [], history: [] }; continue; }
        Object.assign(t, { summary: i.summary, status: i.status, type: i.type, assignee: i.assignee });
        t.history ??= [];
        if ((t.stage ?? 'main') !== stage.id) {
          // the ticket moved on to another stage: what the last stage found travels with it
          if (inHandOf(t)) continue;
          if (t.draft || t.posted) t.history.push({ stage: t.stage ?? 'main', name: t.stageName ?? 'Test', verdict: t.draft?.verdict ?? null, summary: t.draft?.summary ?? '', bugs: (t.draft?.bugs ?? []).map((b, k) => ({ title: b.title, key: t.posted?.writes?.find((w) => w.kind === 'defect' && w.ok && !w.by && w.title === b.title)?.key ?? t.posted?.writes?.filter((w) => w.kind === 'defect' && !w.by)[k]?.key ?? null, ...(b.id ? { defect: b.id } : {}) })), at: t.posted?.at ?? t.draft?.at ?? now() });
          t.history = t.history.slice(-10);
          Object.assign(t, { stage: stage.id, stageName: stage.name, state: 'queued', queuedAt: now(), draft: null, error: null, away: false, posted: null, wait: null, tried: null });
          continue;
        }
        t.stageName = stage.name;
        // it left the stage's status and came back: it is work again
        // a posted ticket counts as back only when Jira moved it since the post, not when a query edit brings it into view
        const moved = t.state !== 'posted' || !t.posted?.status || t.posted.status !== i.status;
        if (t.away && moved && ['posted', 'rejected', 'failed', 'skipped', 'interrupted', 'paused', 'stopped'].includes(t.state)) { t.state = 'queued'; t.queuedAt = now(); t.draft = null; t.error = null; }
        t.away = false;
      }
      for (const t of Object.values(st.tickets)) if (!found.has(t.key)) { t.away = true; if (t.state === 'queued' && !t.manual && !t.wait?.resume && !t.asked) { t.state = 'skipped'; t.wait = null; } }
    });
    return { ok: true, found: found.size };
  }

  // The evidence a run named, kept only when it is a real file of a sane size and kind inside the repository or the run's folder.
  function vetAttachments(list, project, outDir, extraRoots = []) {
    const roots = [real(project.repo), real(outDir), ...extraRoots.map(real)].filter(Boolean);
    const out = []; const refused = [];
    for (const raw of (Array.isArray(list) ? list : []).slice(0, 20)) {
      const p = typeof raw === 'string' ? raw : null; if (!p) continue;
      const r = path.isAbsolute(p) ? real(p) : null;
      let st = null; try { st = r ? fs.statSync(r) : null; } catch { st = null; }
      // where the path points, read through its nearest existing folder when the file is not there: "outside the
      // project" is decided before "not found", so a path elsewhere is refused the same way whether or not it exists
      // (on Windows /etc/hosts is C:\etc\hosts, which does not exist) and says nothing about what is out there
      const at = (f) => { const root = f && roots.find((x) => inside(f, x)); return root ? path.relative(root, f) : null; };
      const where = r ?? (path.isAbsolute(p) ? realish(p) : null);
      const name = clip(at(where) ?? path.basename(p), 200);
      const ext = path.extname(r ?? p).toLowerCase();
      const why = !path.isAbsolute(p) ? 'not a full path' : !roots.some((root) => inside(where, root)) ? 'outside the project' : !r || !st ? 'not found' : !st.isFile() ? 'not a file'
        : !ATTACH_EXT.test(r) ? `not evidence: ${ext || 'no extension'}` : st.size > 25 * 1024 * 1024 ? `too large: ${Math.round(st.size / 1048576)} MB, the limit is 25 MB` : null;
      if (why) { refused.push({ name, why }); continue; }
      if (out.length < 10 && !out.some((a) => a.path === r)) out.push({ path: r, name: path.basename(r), size: st.size });
    }
    return { out, refused };
  }

  // Evidence is checked again the moment it goes out, not only when it was proposed: a file swapped for a link to
  // somewhere else after approval is refused, and what is sent is the checked file itself.
  // bytes: the file as it was checked, sent instead of what lies there now.
  function attachChecked(jira, project, on, file, bytes = null) {
    const { out, refused } = vetAttachments([String(file ?? '')], project, path.join(dir, project.id, 'out'));
    if (!out.length) return Promise.reject(new Error(`not sent: ${refused[0]?.why ?? 'not evidence'}`));
    return jira.attach(on, out[0].path, bytes);
  }

  const keepFirst = (pid, runId, v) => { try { fs.writeFileSync(firstFile(pid, runId), JSON.stringify(v)); } catch { /* it is in memory; a restart then reads the run's own file */ } };
  const scenariosOf = (project, key) => [...specScenarios([project.repo], [key]).keys()];
  // why a file is no evidence of a run that began at `since`, or null. A long video is not attached, but it is evidence.
  const badEvidence = (project, outDir, dirs, since) => (p) => {
    const f = path.isAbsolute(p) ? p : path.join(project.repo, p); const why = vetAttachments([f], project, outDir, dirs).refused[0]?.why; if (why && !why.startsWith('too large')) return why;
    if (['verdict.json', 'requirements.json'].includes(path.basename(f)) && [outDir, ...dirs].some((d) => real(d) === real(path.dirname(f)))) return `the ${path.basename(f, '.json')} ${path.basename(f)[0] === 'v' ? 'itself' : 'themselves'}`;
    // some disks keep whole seconds only: such a time says no more than the second
    try { const st = fs.statSync(f); return !st.size ? 'empty' : st.mtimeMs + (st.mtimeMs % 1000 ? 0 : 999) < since ? 'from before this run' : null; } catch { return 'not found'; }
  };
  // when a run's work began: a resumed one continues the runs before it
  const beganAt = (t, run) => { let first = run; while (first?.resumedFrom) { const b = t.runs.find((r) => r.id === first.resumedFrom); if (!b) break; first = b; } return first?.startedAt ?? null; };
  // a run and those it continues, by id
  const chainOf = (t, runId) => { const chain = new Set(); for (let id = runId; id && !chain.has(id); id = t?.runs?.find((x) => x.id === id)?.resumedFrom) chain.add(id); return chain; };
  // slot.first: the verdict it had given before it was asked for ids or continued; only ids are taken from what came after
  function finishRun(pid, key, runId, outFile, cost, failure, slot = {}) {
    const paused = slot.stopped === 'pause'; const first = slot.first ?? null;
    // with a question open, or cut off by something it waits for, what the run has written so far is not its verdict yet
    const open = !!(slot.parked || slot.wait || slot.unanswered); const last = open ? null : readVerdict(outFile); let v = first ?? last; const valid = !!v;
    const project = projects.get(pid);
    slot.given ??= readGiven(pid, runId) ?? { ...criteriaOf(''), unknown: true }; noteUnderstood(pid, key, runId, slot, reqFile(outFile)); // unknown: never saved, so nothing can be said of it
    update(pid, (st) => {
      const t = st.tickets[key]; if (!t) return;
      const run = t.runs.find((r) => r.id === runId); if (run) { run.endedAt = now(); if (cost != null || !slot.closed) run.cost = cost; if (open) run.open = true; run.verdict = valid && !slot.parked && !slot.wait ? v.verdict : null; if (valid && typeof v.build === 'string' && v.build.trim()) run.build = clip(v.build.trim(), 200); if (valid) run.pull = pullNamed(v); }
      if (project && slot.parked) { t.state = 'needs-you'; t.error = null; t.parked = slot.parked; t.tried = { ...(t.tried ?? {}), spent: (t.tried?.spent ?? 0) + (cost ?? 0) }; return; }
      if (project && slot.wait?.cause === 'limit' && autoOn(pid)) { // no failed try: every ticket waits for the same moment
        const until = slot.wait.until; const spent = (t.tried?.spent ?? 0) + (cost ?? 0); st.limit = until; st.limitN = slot.wait.n; st.limitApi = slot.wait.api; t.tried = { ...(t.tried ?? {}), spent };
        t.state = 'queued'; t.error = slot.wait.reason; t.wait = { cause: 'limit', reason: slot.wait.reason, resume: !!run?.sessionId, tries: t.tried.tries ?? 0, spent, told: true, since: now(), nextAt: new Date(until).toISOString() }; return;
      }
      if (project && slot.wait) { if (autoOn(pid)) later(t, slot.wait, run, { limit: project.agent.budgetUsd }); else { t.state = 'failed'; t.error = `${slot.wait.reason} ▶ continues the run where it stopped.`; } return; }
      t.tried = null; if (valid) delete st.told.network;
      if (!valid || !project) { const stopped = failure === 'Stopped by you.'; t.state = paused && run?.sessionId ? 'paused' : stopped || paused ? 'stopped' : 'failed'; t.error = paused ? (run?.sessionId ? 'Paused by you. ▶ continues the run where it stopped.' : 'Paused before the run had a session to continue.') : stopped ? 'Stopped by you.' : slot.limited ? `${limitText(slot.limited).split('. ')[0]}; it resets later. ▶ continues the run where it stopped.` : failure || 'The run ended without a verdict.'; return; }
      const mask = masker(secretsOf(project)); const known = knownIn(project);
      const changed = first && failure && !['stop', 'pause'].includes(slot.stopped) ? ['The run had already given its verdict and was stopped, or broke off, before it had added what was missing, so it waits for you.'] : [];
      if (slot.stopped === 'stop' || slot.stopped === 'pause') changed.push(`You ${paused ? 'paused' : 'stopped'} this run after it had written its verdict, so nothing goes out by itself.`);
      if (slot.closed && !slot.over) changed.push('Test Lab was closed before it saw this run end. The verdict it had written is used, and waits for you.');
      if (first && last) {
        const differs = verdictChanges(maskDeep(mask, first), maskDeep(mask, last), (x) => hideSecrets(x, known));
        if (differs.length) changed.push(`The run had already given its verdict; after that it may only add what was missing, but its second answer changed more. The first verdict stands and waits for you. Different: ${differs.join('; ')}.`);
        else v = { ...first, bugs: (Array.isArray(first.bugs) ? first.bugs : []).map((b, i) => (b && !defectNo(b.id) && defectNo(last.bugs[i]?.id) ? { ...b, id: last.bugs[i].id } : b)) };
        if (!saysGaps(first) && saysGaps(last)) v = { ...v, notTested: last.notTested }; // more that is open never makes a verdict better than it was
      }
      if (first && last && !saysChecked(first) && saysChecked(last)) v = { ...v, checked: last.checked };
      if ((slot.auto || autoOn(pid)) && !saysGaps(v)) changed.push('The verdict does not say what was not tested, not even that it was nothing.');
      v = maskDeep(mask, v);
      const assumed = (Array.isArray(v.assumptions) ? v.assumptions : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 20).map((x) => clip(x.trim(), 400)); if (assumed.length && run) run.assumptions = assumed;
      // what the run leaves to the person: shown on the ticket, not in the comment; a pass, or a blocked, does not go out before they saw it
      const decide = (Array.isArray(v.ownerDecisions) ? v.ownerDecisions : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 20).map((x) => clip(hideSecrets(x.trim(), known), 600)); if (decide.length && run) run.decisions = decide;
      if (decide.length && v.verdict !== 'fail') changed.push(`The run leaves ${decide.length === 1 ? 'a decision' : `${decide.length} decisions`} to you: ${decide.map((x) => clip(x, 200)).join(' · ')}`);
      const stage = stageOf(project, t.stage ?? 'main'); const pr = project.practices;
      const bugs = (Array.isArray(v.bugs) ? v.bugs : []).map((b) => ({ title: clip(b?.title, 200), severity: clip(b?.severity, 20), body: clip(b?.body ?? b?.steps, 4000), ...(typeof b?.id === 'string' && /^[\w-]{1,40}$/.test(b.id.trim()) ? { id: b.id.trim() } : {}) })).filter((b) => b.title);
      // what Test Lab answered by itself with "leave it open": in every comment, by Test Lab, and held when the verdict does not name it
      const chain = chainOf(t, runId); const gaps = gapsOf((t.answers ?? []).filter((x) => chain.has(x.runId)), v, slot.issueText ?? '', (x) => hideSecrets(x, known)); changed.push(...gaps.holds);
      const own = saysChecked(v) ? ownParts(v.comment) : { text: v.comment, open: [] }; // the list is the one place that says what was tested
      // whether it covers what it was given (coverage.js), whoever let it go out by itself
      const since = Date.parse(beganAt(t, run) ?? '') || 0; const covered = coverageOf({ v, given: slot.given, records: recordsOf({ repo: project.repo, key, since }), badFile: badEvidence(project, path.dirname(outFile), earlierDirs(pid, t, run), since) });
      changed.push(...covered.holds.map((x) => hideSecrets(x, known))); const same = (a, b) => a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase()); gaps.lines.push(...covered.lines.map((x) => hideSecrets(x, known)).filter((x) => !gaps.lines.some((y) => same(x, y))));
      for (const x of own.open.map((y) => hideSecrets(y, known))) if (!gaps.lines.some((y) => same(x, y))) { gaps.lines.push(x); if (v.verdict === 'pass') changed.push(`The run's comment names something as not tested that its list does not have: ${x.replace(/\.$/, '')}.`); }
      const open_ = testedPart(v, gaps.lines, slot.given, (x) => hideSecrets(x, known)); const openPr = testedPart({}, gaps.lines);
      const said = stage.posts.comment ? leadWithVerdict(own.text.trim(), v.verdict, v.summary) : null; const text = stage.posts.comment ? clip(`${clip(said, Math.max(1000, 30000 - open_.length - (pr.comments.disclose?.length ?? 0) - 10))}${open_}${pr.comments.disclose ? `\n\n${pr.comments.disclose}` : ''}`, 30000) : null;
      const defects = stage.posts.defects && pr.defects.mode !== 'comment' && pr.defects.issueType
        ? bugs.map((b) => ({ type: pr.defects.issueType, summary: b.title, body: `${b.body}${b.severity ? `\n\nSeverity: ${b.severity}` : ''}\n\nFound while testing ${key}.`, parent: pr.defects.mode === 'subtask' ? key : null, labels: pr.defects.labels, link: pr.defects.mode === 'issue' ? pr.defects.linkType : null, severity: b.severity || null, ...(b.id ? { defect: b.id } : {}) })) : [];
      const { out: attachments, refused } = (stage.posts.comment || defects.length) && pr.defects.attach ? vetAttachments(v.attachments, project, path.dirname(outFile), earlierDirs(pid, t, run)) : { out: [], refused: [] };
      let move = stage.posts.move ? (v.verdict === 'pass' ? stage.onPass : v.verdict === 'fail' ? stage.onFail : null) : null;
      if (move && pr.moves.never.includes(move)) move = null;
      const prUrl = (t.prs ?? []).find((x) => /github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(x.url ?? ''))?.url ?? null;
      const prDraft = stage.posts.pr && pr.github.prComments && prUrl && typeof v.prComment === 'string' && v.prComment.trim() ? { url: prUrl, text: `${clip(v.prComment.trim(), 10000)}${openPr}` } : null;
      const warnings = text ? [...commentWarnings(said, pr, v.verdict), ...commentWarnings(text, { ...pr, comments: { ...pr.comments, maxWords: 0 } }, v.verdict)].filter((x, i, l) => l.indexOf(x) === i) : []; // Test Lab's own lines do not count as the run's words
      const notes = [...(slot.given.by === 'run' ? [TAKEN] : []), ...(refused.length ? [`Not attached: ${refusedText(refused)}`] : [])];
      t.draft = { text, defects, attachments, move, pr: prDraft, warnings, notes, ...(changed.length ? { changed } : {}), ...(t.owed?.length ? { owed: t.owed } : {}), verdict: v.verdict, summary: clip(v.summary ?? '', 400), bugs, at: now(), runId, stage: stage.id, stageName: stage.name };
      // the same title was filed from this ticket before (an earlier run of it): a person looks before it is filed again
      for (const x of defects) { const was = filedBefore(t, x.summary); if (was) x.hold = `A bug with this title was already filed from this ticket${was.key ? ` as ${was.key}` : ''}.`; }
      // what a person looks at first even where Test Lab may post on its own (doubts.js); it stops nothing they approve
      const doubt = bugDoubts({ repo: project.repo, key, run: { since: beganAt(t, run) ?? now() }, refused, attached: attachments, disclose: pr.comments.disclose });
      // one confirmation is one bug, and only so many are filed from one draft without a look
      const no = bugs.map((b) => defectNo(b.id)); const claimed = (i) => { if (!no[i]) return null; if (no.some((n, k) => k !== i && n === no[i])) return `Another bug of this draft names ${no[i]} too: one confirmation is for one bug.`; const was = defects[i] ? filedUnder(t, no[i], () => recordOf({ repo: project.repo, key }, no[i])) : null; return was ? `${no[i]} was already filed from this ticket as ${was.key}.` : null; };
      bugs.forEach((b, i) => { const why = (bugs.findIndex((y) => sameTitle(y.title, b.title)) < i ? 'Another bug of this draft has the same title.' : null) ?? claimed(i) ?? doubt(b) ?? (i >= ALONE_MAX ? `The run lists more than ${ALONE_MAX} bugs; this one is past what is filed from one draft without a look.` : null); const x = defects[i]; if (why) { if (!x) b.hold = why; else x.hold ??= why; } });
      const unsure = defects.length ? [] : bugs.filter((b) => b.hold).map((b) => `it reports "${b.title}". ${b.hold.replace(/\.$/, '')}`);
      if (v.verdict === 'fail' && !bugs.length && stage.purpose !== 'confirm') unsure.push('it reports a failure, but the run lists no bug');
      t.draft.doubts = { comment: [...unsure, textDoubt(text, attachments, refused)].filter(Boolean).map((x) => hideSecrets(x, known)), pr: [...unsure, textDoubt(prDraft?.text, attachments, refused)].filter(Boolean).map((x) => hideSecrets(x, known)) };
      markSecrets(project, t.draft, known); t.draft.sha = draftSha(t.draft);
      t.state = 'awaiting-approval'; t.error = null;
    });
    live.delete(pid);
    const t = load(pid).tickets[key]; tellAnswers(pid, key, runId); if (t?.wait?.cause === 'limit') { if (!slot.wait.again) notify({ kind: 'unfinished', id: `limit:${slot.wait.until}`, target: { screen: 'ticket', pid, key }, title: slot.wait.api ? 'Claude takes no more requests for now' : 'Claude\'s usage limit is reached', body: `${t.wait.reason} Every waiting ticket goes on then; nothing was lost.` }); } else if (t?.wait) tellWait(pid, key);
    if (t?.state === 'awaiting-approval') {
      // what the person allowed goes out now, once, from the draft just made; the rest waits in the approval box
      const sha = t.draft.sha;
      whenSaved(() => inLine(`${pid}:${key}`, async () => {
        await checkPull(pid, key); const x = load(pid).tickets[key]; if (x?.state !== 'awaiting-approval' || x.draft?.sha !== sha) return; // edited, posted or started again meanwhile
        if (!x.draft.warnings.length && aloneNow(pid, x.draft).length) await sendAlone(pid, key); else tellWaiting(pid, key);
      }));
    } else if (t?.state === 'failed' && t.tried?.gaveUp) notify({ kind: 'unfinished', id: `${pid}:${key}:${runId}:gave-up`, target: { screen: 'ticket', pid, key }, title: `${key}: Test Lab stopped trying`, body: t.error });
    else if (t?.state === 'failed' && !t.tried?.told) notify({ kind: 'unfinished', id: `${pid}:${key}:${runId}`, target: { screen: 'ticket', pid, key }, title: `${key}: the run did not finish`, body: t?.error ?? '' });
    setTimeout(() => tick(), Math.min(500, T.tick));
  }
  // what Test Lab answered for the person in a run, told once when the run ends
  function tellAnswers(pid, key, runId) {
    const mine = (load(pid).tickets[key]?.answers ?? []).filter((a) => a.runId === runId); if (!mine.length) return; const all = mine.flatMap((a) => a.list);
    notify({ kind: 'alone', id: `${pid}:${key}:${runId}:answers`, target: { screen: 'ticket', pid, key }, title: `${key}: answered ${plural(all.length, 'routine question')} with the default`, body: all.map((x) => `${x.question} → ${x.answer}`).join(' · ') });
  }

  // One run per project. The slot is claimed before the first await: two calls in the same moment (the queue's
  // tick and a "run now" click) would otherwise both pass the check and start the same ticket twice, the first of
  // them no longer tracked or stoppable.
  const starting = new Map(); // pid -> key being started
  const aside = new Set(); // the ticket assistant's places, one per session
  const holder = (key) => { try { return heldElsewhere(key) || null; } catch { return null; } };
  // a ticket the coordinator holds waits in the queue with the reason; it is not failed
  const noteHeld = (pid, key, why) => { const t = load(pid).tickets[key]; if (t && !IN_HAND.includes(t.state) && t.error !== why) update(pid, (st) => { st.tickets[key].error = why; }); };
  async function run(pid, key, opts = {}) {
    const busy = live.get(pid)?.key ?? starting.get(pid);
    if (busy) return busy === key ? { ok: true, already: true } : { ok: false, error: `${busy} is running; one ticket runs at a time` };
    const held = holder(key);
    if (held) { noteHeld(pid, key, held); return { ok: false, held: true, error: held }; }
    if (projects.get(pid)) save(pid, load(pid)); if (!saved()) return { ok: false, held: true, wait: { cause: 'disk', reason: FULL }, error: FULL }; // is there room to note a run?
    starting.set(pid, key);
    try { await ready; if (closed) return { ok: false, error: 'Test Lab is closing' }; return await startRun(pid, key, opts); } finally { starting.delete(pid); }
  }
  // The project's own rules and checks, where the person turned them on: null, or { on, changed, problems }. Changed since
  // then, or no longer readable: they are off until the person looks, and no run starts without what the person wanted.
  // changed: the project's files are not as approved; its runs go on with the approved copy. held: no approved copy can be used
  function checksState(project) { const x = project?.workflow.permissions; return x?.rules === true ? { on: true, ...PR.stateOf(project.repo, x.pins ?? [x.pin], checkStore) } : null; }
  const heldText = (why) => `This project's own safety checks cannot be used: ${why}. Look at them in Settings → Permissions; its runs wait until then.`;
  const checksOff = (s) => (s?.held ? heldText(s.held) : null);
  function askChecks(pid, project, s, off = checksOff(s)) {
    const id = `checks:${sha(off ?? s.live)}`; if (load(pid).told[id]) return;
    update(pid, (st) => { for (const k of Object.keys(st.told)) if (k.startsWith('checks:')) delete st.told[k]; st.told[id] = now(); });
    notify({ kind: 'needs-you', id: `${pid}:${id}:${Date.now()}`, target: { screen: 'settings', pid }, title: off ? `${project.name}: the project's safety checks cannot be used` : `${project.name}: the project's safety checks changed`, body: off ?? `${PR.changedText(s.changed)}. Runs go on with the checks as you approved them. Look at what changed in Settings → Permissions: the new ones count only after you say so.` });
  }
  const tried = new Map(); // what a harmless call to the checks said, per approved copy and state of the project
  async function tryChecks(project, s) { const k = `${s.use.meta}:${s.live}`; const was = tried.get(project.id); if (was?.k === k && Date.now() - was.at < 600e3) return null; const why = await PR.tryOut({ repo: project.repo, pin: s.use, store: checkStore }).catch((err) => err?.message ?? String(err)); if (why) return heldText(why.replace(/\.$/, '')); tried.set(project.id, { k, at: Date.now() }); return null; }
  async function startRun(pid, key, { resume = false, note = null, again = false, auto = false } = {}) {
    const project = projects.get(pid);
    if (!project) return { ok: false, error: 'No such project' };
    const checks = checksState(project); const off = checksOff(checks) ?? (checks ? await tryChecks(project, checks) : null); if (off) { noteHeld(pid, key, off); askChecks(pid, project, checks, off); return { ok: false, held: true, error: off }; } if (checks?.changed.length) askChecks(pid, project, checks); if (closed) return { ok: false, error: 'Test Lab is closing' };
    if (!checks?.changed.length && Object.keys(load(pid).told).some((k) => k.startsWith('checks:'))) update(pid, (st) => { for (const k of Object.keys(st.told)) if (k.startsWith('checks:')) delete st.told[k]; }); // as they were, or looked at: a next change is told again
    const jira = jiraFor(project);
    let issue;
    try { issue = await jira.issue(key); } catch (err) { return { ok: false, error: err.message }; }
    const known = load(pid).tickets[key]; const w = known?.state === 'queued' && !again && !note ? known.wait : null;
    if (w?.resume && known.runs?.some((x) => x.sessionId)) resume = true; // it was cut off: it continues, whoever starts it
    const stage = stageOf(project, known?.stage ?? 'main');
    let prs = [];
    if (stage.purpose === 'pre-merge' || stage.posts.pr) prs = await jira.pullRequests?.(issue.id).catch(() => []) ?? [];
    // resuming: the last run that recorded its Claude Code session continues in that session, with a new verdict file
    const before = resume ? [...(known?.runs ?? [])].reverse().find((r) => r.sessionId) : null;
    if (resume && !before) return { ok: false, error: 'This ticket has no run to resume; start it again instead.' };
    const runId = `${key}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`; // also the name a phone is held under: never the same twice
    const outDir = path.join(dir, pid, 'out', runId);
    const env = envOf(project);
    // the phone comes first: without its lease nothing is started and nothing is written down
    let slot = null; let done = null; const place = places.open(runId, { env, adb: phones.on() }); const desk = phones.open({ holder: runId, place, ticket: key, project: project.name, repo: project.repo, env, auto: () => autoOn(pid), onHeld: (udid) => usesPhone(pid, key, udid), onBlock: (b) => { usesPhone(pid, key, b.udid); if (slot && (b.lost || autoOn(pid))) cutRun(slot, b); } });
    const need = phones.on() ? needFor(project, known ?? { key, summary: issue.summary }, stage, env) : null; let phone = null;
    if (need) { const got = await desk.takeAny(need.phones); if (!got.ok) { await desk.letGo(); noteHeld(pid, key, got.reason); return { ok: false, held: true, wait: { cause: got.cause, udid: got.udid, reason: got.reason }, error: got.reason }; } phone = got.phone; }
    const giveUp = async (error) => { live.delete(pid); await desk.letGo('the run could not start'); return { ok: false, error }; };
    if (closed) return giveUp('Test Lab is closing');
    try { fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync(path.dirname(eventsFile(pid, runId)), { recursive: true }); } catch (err) { return giveUp(err.message); }
    const outFile = path.join(outDir, 'verdict.json');
    slot = { key, runId, handle: null, requests: new Map(), nudged: false, cost: 0, desk, first: null, auto: autoOn(pid), finished: new Promise((r) => { done = r; }), issueText: `${issue.summary}\n${issue.description ?? ''}` };
    // continued after it had given its verdict (Test Lab closed in between): that verdict stands. A follow-up is the
    // person's own new question, and gets a verdict of its own.
    if (before && !note && before.verdict == null) { const asked = readVerdict(firstFile(pid, before.id)); slot.first = asked ?? (before.open ? null : readVerdict(path.join(dir, pid, 'out', before.id, 'verdict.json'))); slot.askedIds = false; if (slot.first) keepFirst(pid, runId, slot.first); }
    // a follow-up is a new question about the ticket as it is now; a run that only continues keeps the list it began with
    const kept = before && !note ? readGiven(pid, before.id) : null; slot.given = kept ?? criteriaOf(issue.description); try { fs.writeFileSync(givenFile(pid, runId), JSON.stringify(slot.given)); } catch { /* it is in memory */ }
    live.set(pid, slot);
    update(pid, (st) => { const t = st.tickets[key] ?? (st.tickets[key] = { key, summary: issue.summary, status: issue.status, type: issue.type, assignee: issue.assignee, stage: stage.id, stageName: stage.name, queuedAt: now(), runs: [], history: [] }); keepEarly(t); t.state = 'running'; t.error = null; t.draft = null; t.prs = prs; delete t.wait; delete t.asked; delete t.askedAt; delete t.parked; if (!auto) t.tried = null; if (phone) { delete st.told[`device:${phone.udid}`]; delete st.told[`adb:${phone.udid}`]; } t.runs.push({ id: runId, startedAt: now(), stage: stage.id, target: runTarget(project, t, stage), ...(before ? { resumedFrom: before.id } : {}), ...(slot.given.by === 'run' ? { requirements: slot.given.list } : {}) }); });
    if (kept && !kept.list.length) noteUnderstood(pid, key, runId, slot, reqFile(path.join(dir, pid, 'out', before.id, 'verdict.json'))); // written while Test Lab was closed
    const history = load(pid).tickets[key]?.history ?? [];
    const log = record(eventsFile(pid, runId));
    const mask = masker(secretsOf(project));
    const onEvent = (raw) => {
      const ev = maskDeep(mask, raw);
      if (closed || log.writableEnded) return; // a late word from a session that has ended; what ends with the app is sorted out at the next start
      log.write(`${JSON.stringify(ev)}\n`); noteUnderstood(pid, key, runId, slot, reqFile(outFile));
      if (ev.kind === 'status' && ev.sessionId) update(pid, (st) => { const r = st.tickets[key]?.runs?.find((x) => x.id === runId); if (r) r.sessionId = String(ev.sessionId).slice(0, 100); });
      if (ev.kind === 'say' && !ev.agent) { slot.said = String(ev.text ?? ''); slot.fresh = true; }
      if (ev.kind === 'question' && answerRoutine(pid, slot, ev, log)) return;
      if (ev.kind === 'question' || ev.kind === 'permission') { slot.askedAt ??= Date.now(); slot.requests.set(ev.id, ev); update(pid, (st) => { if (st.tickets[key]) st.tickets[key].state = 'needs-you'; }); notify({ kind: 'needs-you', id: `${runId}:${ev.id}`, target: { screen: 'ticket', pid, key }, delayMs: NEED_DELAY_MS, still: () => slot.requests.has(ev.id), title: `${key} is waiting for you`, body: ev.kind === 'question' ? ev.questions?.[0]?.question ?? '' : `Allow: ${ev.text}` }); }
      if (ev.kind === 'request-closed') { if (!ev.answered) slot.unanswered = true; slot.requests.delete(ev.id); if (!slot.requests.size) slot.askedAt = null; if (!slot.requests.size && !slot.parked) update(pid, (st) => { if (st.tickets[key]?.state === 'needs-you') st.tickets[key].state = 'running'; }); }
      onChange(pid, { runId, event: ev });
    };
    const onTurnEnd = async (turn) => {
      slot.cost = turn.cost ?? slot.cost; if (!slot.stopped) slot.unanswered = false;
      const full = limitTurn(turn);
      if (full && !slot.stopped) {
        // one that comes back soon after it was over is the same one: told once, and asked about later each time
        const was = lastLimit(true); const again = !!was && Date.now() <= was.until + T.limitCalm; const now_ = again && was.until > Date.now(); // still the one another run has just hit
        const n = now_ ? was.n : again ? was.n + 1 : full.short ? 1 : 0; if (now_ && full.guess) full.until = was.until; full.until = Math.max(full.until, Date.now() + T.limitFloor[Math.min(n, T.limitFloor.length - 1)]);
        slot.limited = full; if (autoOn(pid)) slot.wait = { cause: 'limit', reason: limitText(full), until: full.until, n, api: !!full.api, again }; return { finish: true };
      }
      if (turn.ok && !turn.failed) for (const p of projects.all().projects) if (load(p.id).limit) update(p.id, (st) => { delete st.limit; delete st.limitN; delete st.limitApi; }); // Claude answers again
      const net = netTurn(turn); if (net && autoOn(pid) && !slot.stopped) { slot.wait = { cause: 'network', reason: `The run lost its connection to Claude (${net}).` }; return { finish: true }; }
      noteUnderstood(pid, key, runId, slot, reqFile(outFile));
      if (slot.askedIds) return turn.ok && turn.background > 0 ? null : { finish: true };
      if (fs.existsSync(outFile)) {
        if (!turn.ok) return { finish: true };
        // a bug without its defect id can never be matched to its confirmation: asked for once, and only ids are taken from
        // the answer (finishRun)
        const v = readVerdict(outFile); const bare = (Array.isArray(v?.bugs) ? v.bugs : []).filter((b) => b?.title && !defectNo(b.id)).map((b) => `"${clip(b.title, 200)}"`);
        const gaps = !!v && (slot.auto || autoOn(pid)) && !saysGaps(v); // with auto-run on, what was not tested is part of every verdict
        const list = v?.verdict === 'pass' && !saysChecked(v); // what a pass covers is part of it, with auto-run or without
        const reqs = v?.verdict === 'pass' && !slot.given.list.length; // what a pass is held against, where the ticket names nothing Test Lab can read
        if (!bare.length && !gaps && !list && !reqs) return { finish: true };
        slot.askedIds = true; if (!slot.first) { slot.first = v; keepFirst(pid, runId, v); }
        const ids = bare.length ? `The verdict file lists ${bare.length === 1 ? 'a bug' : 'bugs'} without the defect id: ${bare.join(', ')}. For each one, look up the id its independent confirmation is recorded under in .achilles/defect-confirmations/${key}/. If a bug has no recorded confirmation, leave the id out and it waits for the person: never make one up, and record nothing yourself.` : null;
        const open = gaps ? 'The verdict file does not say what was not tested. Add the key "notTested": a list of {"what": "<what was not tested, and why>", "criterion": true or false: whether the ticket asks for it}, or an empty list when nothing was left out. Say what is true: a gap you name is no fault.' : null;
        const what = list ? `The verdict file does not list what was checked. Add the key ${CHECKED}\n   What was asked for, by id:\n${givenText(slot.given, scenariosOf(project, key))}` : null;
        const down = reqs ? `Test Lab can read no list of requirements in this ticket. If you have not done so yet, ${UNDERSTOOD(reqFile(outFile))} ${list ? '' : 'Use the ids your "checked" list has already.'}`.trim() : null;
        if (down && !ids && !open && !what) return { say: `${down}\n\nChange nothing in the verdict file. Then end with the VERDICT line.` };
        return { say: `${[down, ids, open, what].filter(Boolean).join('\n\n')}\n\nWrite the verdict file at ${outFile} again with ${[ids ? 'those ids' : null, open && what ? 'those keys' : open || what ? 'that key' : null].filter(Boolean).join(' and ')} added and nothing else changed: the verdict, the bugs and every text stay as they are, and any other change is not used. Then end with the VERDICT line.` };
      }
      if (!turn.ok) return { finish: true };
      if (turn.background > 0) return null; // the orchestrator is still working; its hand-back starts the next turn
      if (!slot.nudged) { slot.nudged = true; return { say: `Write the verdict file now at ${outFile}, then end with the VERDICT line. If you cannot reach a verdict, write "blocked" and say why in the comment.` }; }
      return { finish: true };
    };
    // the project's rules for this run, read once: every expert gets the text the coordinator got
    let guard = null; const theirs = checks ? PR.readRules(project.repo) : null;
    if (!checks && load(pid).tickets[key]?.owed) update(pid, (st) => { delete st.tickets[key].owed; }); // switched off: nothing is asked of a check any more
    if (checks) {
      guard = PR.createChecks({ repo: project.repo, pin: checks.use, store: checkStore, own: [outDir], onEvent: (e) => { if (e.what === 'changed' && checks.changed.length && e.text === PR.changedText(checks.changed)) return; /* so before the run: said with its rules */ const ev = { at: now(), ...e }; onEvent(ev); noteCheck(pid, key, runId, maskDeep(mask, ev), project); },
        owed: load(pid).tickets[key]?.owed ?? [], onOwed: (l) => update(pid, (st) => { const x = st.tickets[key]; if (x) { if (l.length) x.owed = maskDeep(mask, l); else delete x.owed; } }) });
      const had = { file: theirs?.text ? theirs.file : null, chars: theirs?.text ? theirs.chars : 0, cut: !!theirs?.cut, sha: theirs?.sha ?? null, ...(theirs?.problem ? { problem: theirs.problem } : {}), checks: guard.names(), unused: guard.unused(), ...(checks.changed.length ? { changed: checks.changed.slice(0, 20).map((x) => PR.changedText([x])), approvedAt: project.workflow.permissions.since.rules } : {}) }; update(pid, (st) => { const r = st.tickets[key].runs.find((x) => x.id === runId); if (r) r.rules = had; });
    }
    const pm = project.practices.preMerge;
    const readDirs = stage.purpose === 'pre-merge' && pm.where === 'local' ? pm.codeRepos.filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }) : [];
    try {
      const budget = project.agent.budgetUsd; const spent = auto || w ? known?.tried?.spent ?? 0 : 0;
      const main = before && note
        ? `The QA owner has a follow-up about ${key}, after your earlier work in this conversation:\n\n<follow-up>\n${clip(String(note), 6000)}\n</follow-up>\n\nDo what it asks, within the rules of the brief at the start of this conversation. A follow-up adds to the verify-change workflow and never replaces it: pass its instructions on to the orchestrator as additions to the steps they belong to (a build to use, extra checks, videos, limits), and say that every step of the workflow still runs. Anything for Jira or the pull request (a comment, a defect, a status move) still goes only into the verdict file, from which Test Lab sends what the owner approved or allowed it to send on its own; never post it yourself. If the follow-up needs the Achilles orchestrator, resume its run through delegate_qa with its run id (the qa-… id it gave you) instead of starting a new one, and wait for its hand-back. Then write the verdict file at ${outFile} (this is the new location for it; the earlier one is not used) and end with the VERDICT line. If the follow-up changes nothing in the verdict, write the same verdict again, with a comment that says what you checked.`
        : before && w
        ? `${cutText(key, w)} Continue from where you left off; do not start over. If you handed the ticket to the Achilles orchestrator, resume that run through delegate_qa with its run id (the qa-… id it gave you) instead of starting a new one, and wait for its hand-back. Then write the verdict file at ${outFile} (this is the new location for it; the earlier one is not used) and end with the VERDICT line, exactly as the brief at the start of this conversation describes.`
        : before
        ? `${known?.state === 'paused' ? `The QA owner paused you while you were verifying ${key} and has now pressed play` : `Test Lab was closed while you were verifying ${key}`}, so this conversation stopped part-way. Continue from where you left off; do not start over. If you handed the ticket to the Achilles orchestrator, resume that run through delegate_qa with its run id (the qa-… id it gave you) instead of starting a new one, and wait for its hand-back. Then write the verdict file at ${outFile} (this is the new location for it; the earlier one is not used) and end with the VERDICT line, exactly as the brief at the start of this conversation describes.`
        : `${runPrompt({ project, issue, outFile, stage, history, prs, auto: autoOn(pid), given: slot.given, scenarios: scenariosOf(project, key) })}${again ? `\n\nRun again: an earlier run of ${key} already planned and wrote its scenarios. Re-run the same scenarios on the latest build of the change; do not plan new ones or rewrite them. Say in the comment which build this run tested and what changed since the earlier run.` : ''}`;
      const prompt = `${main}${before && !kept ? `\n\nThe verdict file also needs ${CHECKED}\n   What was asked for, by id:\n${givenText(slot.given, scenariosOf(project, key))}` : ''}${before && !slot.given.list.length ? `\n\nTest Lab can read no list of requirements in this ticket and has none from you yet. First ${UNDERSTOOD(reqFile(outFile))}` : ''}${before ? masker(secretsOf(project))(unanswered(known?.parked)) : ''}${autoOn(pid) ? autoBrief(routineOn(project, now())) : ''}${phone ? phoneText(phone) : ''}`;
      slot.handle = engine.start({ cwd: project.repo, prompt, resume: before?.sessionId ?? null, systemAppend: SYSTEM, model: project.agent.model, budgetUsd: budget > 0 ? Math.max(0.01, budget - spent) : budget, ...authFor(), env: { ...env, ...place.env }, autonomy: project.agent.autonomy, extraDirs: [outDir, ...earlierDirs(pid, load(pid).tickets[key], load(pid).tickets[key].runs.at(-1))], readDirs, protect, onEvent, onTurnEnd, grants: w?.grants ?? [], ...(phones.on() ? { onCommand: desk.gate } : {}), ...(guard ? { projectRules: { text: PR.rulesText(theirs), parts: PR.expertParts(theirs), judge: guard.judge } } : {}) });
    } catch (err) { guard?.stop(); log.end(); update(pid, (st) => { st.tickets[key].state = 'failed'; st.tickets[key].error = err.message; }); return giveUp(err.message); }
    slot.guard = guard;
    slot.handle.done.then(async (r) => {
      if (guard && !closed && !slot.stopped && !slot.wait && !slot.parked) await guard.settle(); // files that still owe an answer of a check: asked once more before there is a draft
      guard?.stop(); log.end(); if (closed) return;
      if (r?.ok === false && !slot.stopped && !slot.wait && NET.test(r.error ?? '') && autoOn(pid)) slot.wait = { cause: 'network', reason: `The run lost its connection (${clip(r.error, 160)}).` };
      await desk.letGo(slot.parked ? 'the run waits for your answer' : slot.wait ? slot.wait.reason : slot.stopped === 'pause' ? 'the run was paused' : slot.stopped ? 'the run was stopped' : 'the run ended');
      if (!closed && live.get(pid) === slot) finishRun(pid, key, runId, outFile, slot.cost, r?.ok === false && !slot.stopped ? r.error : slot.stopped ? 'Stopped by you.' : null, slot); done();
    });
    return { ok: true, runId };
  }

  // What a check did in a run, on the ticket: each thing it said once, with who asked and how often
  function noteCheck(pid, key, runId, e, project) {
    update(pid, (st) => {
      const r = st.tickets[key]?.runs?.find((x) => x.id === runId); if (!r) return; const l = (r.refusals ??= []); const who = e.agent ?? 'coordinator';
      const was = l.find((x) => x.what === e.what && x.check === e.check && x.text === e.text && x.stopped === e.stopped); if (was) { was.n += 1; if (!was.who.includes(who)) was.who.push(who); was.last = e.at; } else if (l.length < 100) l.push({ what: e.what, check: e.check ?? null, tool: e.tool ?? null, text: e.text, stopped: !!e.stopped, who: [who], n: 1, at: e.at });
    });
    if (e.what === 'changed') { const s = checksState(projects.get(pid)); if (s?.held || s?.changed.length) askChecks(pid, project, s); }
  }
  // the folders of the runs this one continues: what they recorded before they stopped is this run's evidence too
  function earlierDirs(pid, t, run) { const out = []; for (let r = run; r?.resumedFrom && out.length < 50;) { const id = r.resumedFrom; out.push(path.join(dir, pid, 'out', id)); r = t.runs.find((x) => x.id === id); } return out; }
  function envOf(project) {
    const env = {};
    for (const x of project.properties ?? []) { const v = x.secret ? vault.get(`prop:${project.id}:${x.name}`) : x.value; if (v) env[x.name] = v; }
    for (const a of project.accounts) { env[`${a.env}_USERNAME`] = a.username; const pw = vault.get(`account:${project.id}:${a.env}`); if (pw) env[`${a.env}_PASSWORD`] = pw; }
    return env;
  }
  const needFor = (project, t, stage, env = Object.fromEntries((project.properties ?? []).filter((x) => !x.secret && x.value).map((x) => [x.name, x.value]))) => needOf({ repo: project.repo, summary: t.summary, purpose: stage.purpose, known: t.device ?? null, env });
  // a run of this ticket used this phone: the next one has it before it starts
  const usesPhone = (pid, key, udid) => { if (load(pid).tickets[key] && load(pid).tickets[key].device !== udid) update(pid, (st) => { st.tickets[key].device = udid; }); };
  const phoneText = (p) => `\n\nThe phone for this run: ${p.udid}${p.file ? ` (${p.file})` : ''}. Test Lab holds it for this run and nobody else uses it meanwhile. Use this phone only, and name it in every command (adb -s ${p.udid}${p.file ? `, E2E_CAPABILITIES=${p.file}` : ''}).`;
  // The run stops here and continues by itself later (w), or when the person has answered (parked).
  function cutRun(slot, w) { if (slot.stopped || slot.wait || !slot.handle) return; slot.stopped = 'wait'; slot.wait = { cause: w.cause, udid: w.udid, reason: w.reason }; slot.handle.stop().catch(() => {}); }
  function parkRun(slot) { if (slot.stopped || slot.wait) return; slot.stopped = 'park'; slot.parked = { at: now(), runId: slot.runId, requests: [...slot.requests.values()].map((x) => ({ ...x, id: `${slot.runId}:${x.id}` })) }; slot.handle.stop().catch(() => {}); }
  const NOT_ANSWERED = 'Not answered: it is still open. Do not decide it yourself.';
  // continued by the person with questions still open: the run is told which
  const unanswered = (p) => (p?.requests?.length ? `\n\nYou were waiting for the owner. What you asked, and what came of it:\n${p.requests.map((q) => (q.kind === 'permission' ? `- You asked to use ${q.tool}: ${q.text}\n  ${q.answer ? (q.answer.allow ? 'The owner allowed it; ask once more before you do it' : 'The owner said no; do not do it') : NOT_ANSWERED}` : q.questions.map((x) => `- You asked: ${x.question}\n  ${q.answer?.[x.question] ? `The owner answered: ${q.answer[x.question]}` : NOT_ANSWERED}`).join('\n'))).join('\n')}` : '');
  const cutText = (key, w) => ((w.from ?? w.cause) === 'answered'
    ? `You were waiting for the QA owner while verifying ${key}, ${w.restarted ? 'and Test Lab was restarted meanwhile' : 'and Test Lab went on with other tickets meanwhile'}. Here is the answer:\n${w.said.join('\n')}\n\nDo not ask again what was answered.`
    : (w.from ?? w.cause) === 'continue' ? `Your run on ${key} ended before its verdict, and the QA owner has now asked for it to continue.`
    : (w.from ?? w.cause) === 'closed' ? `Test Lab was closed while you were verifying ${key}, so this conversation stopped part-way.` : `Test Lab stopped you while you were verifying ${key}, for this reason: ${w.reason} That is over now.`);
  // A routine question gets the default it marks, when the person allowed that; the answer is kept on the ticket.
  function answerRoutine(pid, slot, ev, log) {
    const p = projects.get(pid); const st = load(pid); if (!autoOn(pid) || !p || !routineOn(p, ev.at) || slot.stopped || !slot.handle) return false;
    // counted over the whole of the run: what was continued by itself is the same run. The word check also reads what the
    // run said before it asked: that says what the fixed question is about
    const t = st.tickets[slot.key]; const chain = chainOf(t, slot.runId); const given = (t?.answers ?? []).filter((x) => chain.has(x.runId)); if (given.length >= ROUTINE_MAX) return false;
    const said = String(slot.said ?? '').trim(); const about = slot.fresh ? said : ''; slot.fresh = false; // said once, for one question
    const a = routineAnswer(ev); if (a.waits || (a.gap && !about) || given.filter((x) => x.kind === a.kind).length >= a.max || keptSubject(said) || !slot.handle.answer(ev.id, a.answers)) return false;
    const e = { kind: 'auto-answer', at: now(), id: ev.id, list: a.list, why: a.why, text: a.list.map((x) => `${x.question} → ${x.answer}`).join(' · ') }; log.write(`${JSON.stringify(e)}\n`);
    update(pid, (x) => { const t = x.tickets[slot.key]; if (t) t.answers = [...(t.answers ?? []), { at: e.at, runId: slot.runId, kind: a.kind, ...(about ? { said: about.length <= 400 ? about : clip(hideSecrets(about, knownIn(projects.get(pid))), 400) } : {}), list: a.list, why: a.why }].slice(-100); });
    onChange(pid, { runId: slot.runId, event: ev }); onChange(pid, { runId: slot.runId, event: e }); return true;
  }
  // The answer to a question that was set aside: the ticket goes back in the queue and its run continues with it.
  async function answerParked(pid, id, payload) {
    let key = null; let all = false; const mask = masker(secretsOf(projects.get(pid)));
    update(pid, (st) => {
      const t = Object.values(st.tickets).find((x) => x.state === 'needs-you' && x.parked?.requests.some((q) => q.id === id && !q.answer)); if (!t) return;
      key = t.key; t.parked.requests.find((q) => q.id === id).answer = payload ?? {}; all = t.parked.requests.every((q) => q.answer); if (!all) return;
      const said = t.parked.requests.map((q) => (q.kind === 'permission' ? `- You asked to use ${q.tool}: ${q.text}\n  The owner ${q.answer.allow ? 'allowed exactly this, once' : `said no${q.answer.reason ? `: ${mask(String(q.answer.reason))}` : ''}; do not do it`}.` : q.questions.map((x) => `- You asked: ${x.question}\n  ${(() => { const a = q.answer[x.question] ?? (q.questions.length === 1 ? Object.values(q.answer)[0] : null); return a == null || a === '' ? NOT_ANSWERED : `The owner answered: ${mask([a].flat().join(', '))}`; })()}`).join('\n')));
      t.state = 'queued'; t.error = 'Answered. The run continues when it is its turn.'; t.wait = { cause: 'answered', reason: t.error, resume: true, said, ...(t.parked.restarted ? { restarted: true } : {}), grants: t.parked.requests.filter((q) => q.kind === 'permission' && q.answer.allow && q.sig).map((q) => q.sig), since: now(), tries: t.tried?.tries ?? 0, spent: t.tried?.spent ?? 0 }; delete t.parked;
    });
    if (!key) return { ok: false, error: 'That request is no longer open' };
    if (all) { if (autoOn(pid)) tick(); else { update(pid, (st) => { Object.assign(st.tickets[key], { asked: true, askedAt: now() }); }); startAsked(pid, key).catch(() => {}); } } // it says that it continues, so it does
    return { ok: true, ...(all ? { continues: true } : {}) };
  }

  // One defect to Jira: the issue, its link to the ticket and its own evidence. The writes are recorded; false when Jira
  // refused the issue. doing(w): what is about to be sent, kept on disk before it is.
  async function fileOne(jira, project, key, x, writes, doing = () => {}, auto = false) {
    // what it was (who proposed it, the run's defect it is, its severity) stays with the filed write
    const by = { ...(x.by ? { by: x.by } : {}), ...(x.defect ? { defect: x.defect } : {}), ...(x.severity ? { severity: x.severity } : {}) };
    try {
      doing({ kind: 'defect', title: x.summary });
      const made = await jira.createIssue({ project: project.jira.projectKey, type: x.type, summary: x.summary, markdown: x.body, parent: x.parent, labels: x.labels ?? [] });
      writes.push({ kind: 'defect', ok: true, key: made.key, url: made.url, title: x.summary, ...by, ...(auto ? { auto: ALONE.defects } : {}) });
      const l = { kind: 'link', key: made.key, title: x.summary, type: x.link }; const tried = now(); doing(x.link && made.key ? l : null);
      if (x.link && made.key) await jira.link(x.link, made.key, key).catch((err) => writes.push({ ...l, ok: false, retry: true, ...(err.unsure ? { unsure: true, tried } : {}), error: saidError(err) }));
      // a proposed bug carries its own evidence: it goes on the new issue, not on the ticket
      for (const a of made.key ? x.attachments ?? [] : []) {
        const w = { kind: 'attachment', key: made.key, name: a.name, path: a.path, ...(auto ? { auto: ALONE.bugEvidence } : {}) }; const tried = now(); doing({ ...w });
        try { await attachChecked(jira, project, made.key, a.path); writes.push({ ...w, ok: true }); } catch (err) { writes.push({ ...w, ok: false, retry: true, ...(err.unsure ? { unsure: true, tried } : {}), error: saidError(err) }); }
      }
      doing(null);
      return true;
    } catch (err) { writes.push({ kind: 'defect', ok: false, title: x.summary, ...(err.unsure ? { unsure: true } : {}), error: saidError(err), ...by }); doing(null); return false; }
  }
  // the comment as approved, with the keys of the bugs filed with it (said in the draft before it is approved); bugs filed
  // ahead of the comment are in its last line already, and later ones join them there
  const withBugKeys = (text, writes) => {
    const made = writes.filter((w) => w.kind === 'defect' && w.ok && w.key && !new RegExp(`\\b${w.key}\\b`).test(text)); if (!made.length) return text;
    const list = made.map((w) => `${w.key} (${w.title})`).join(', ');
    return /\n\nBugs filed: [^\n]+$/.test(text) ? `${text}, ${list}` : `${text}\n\nBugs filed: ${list}`;
  };
  const failNote = (writes) => { const failed = writes.filter((w) => !w.ok); return failed.length ? failed.map((w) => `${w.kind}${w.kind === 'link' ? ` of ${w.key}` : ''}${w.title ? ` "${w.title}"` : w.to ? ` to "${w.to}"` : w.name ? ` ${w.name}` : ''}: ${w.error}`).join('; ') : null; };
  // every bug filed from a ticket, whatever happened to the draft it came from: { title, key }
  const sameTitle = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
  const filedBefore = (t, title) => (t.filedBugs ?? []).find((b) => sameTitle(b.title, title)) ?? (t.posted?.writes ?? []).find((w) => w.kind === 'defect' && w.ok && sameTitle(w.title, title)) ?? (t.history ?? []).flatMap((h) => h.bugs ?? []).find((b) => b.key && sameTitle(b.title, title)) ?? null;
  // the bug this defect was filed as, by any run or stage of the ticket or for the coordinator: by its id, else (filed
  // without one) by what the defect's record says
  const filedUnder = (t, n, record) => {
    if (!n) return null; const sent = (l) => (l ?? []).filter((w) => w.kind === 'defect' && w.ok);
    const all = [...(t.filedBugs ?? []), ...sent(t.posted?.writes), ...(t.history ?? []).flatMap((h) => h.bugs ?? []), ...sent((t.draft?.filed ?? []).flatMap((f) => f.writes ?? []))].filter((b) => b.key);
    return all.find((b) => defectNo(b.defect) === n) ?? all.filter((b) => !defectNo(b.defect)).find((b) => tellsOf(record(), b.title)) ?? null;
  };
  const remember = (x, writes) => { for (const w of writes) if (w.kind === 'defect' && w.ok && !(x.filedBugs ?? []).some((b) => b.key === w.key)) (x.filedBugs ??= []).push({ title: w.title, key: w.key, ...(w.defect ? { defect: w.defect } : {}) }); };
  const earlyWrites = (d) => [...(d?.filed ?? []).flatMap((f) => f.writes ?? []), ...(d?.done ?? [])];

  // The parts that went out leave the draft (it holds only what still waits) and are listed on it as done: bugs in
  // "filed", the rest in "done", with their content in "kept" for the record.
  function fold(x, writes) {
    const d = x.draft; const own = (k) => writes.filter((w) => w.key === k && w.kind !== 'defect');
    remember(x, writes);
    for (const w of writes.filter((y) => y.ok)) {
      if (w.kind === 'defect') {
        const i = (d.defects ?? []).findIndex((y) => y.summary === w.title); const y = i >= 0 ? d.defects.splice(i, 1)[0] : { summary: w.title };
        (d.filed ??= []).push({ ...y, key: w.key, url: w.url, ...(w.auto ? { auto: w.auto } : {}), writes: [w, ...own(w.key)] });
      } else if (w.key) continue; // a bug's own evidence: with its bug
      else {
        (d.done ??= []).push(w); d.kept ??= {};
        if (w.kind === 'comment') { d.kept.text = d.text; d.text = null; }
        if (w.kind === 'attachment') { const i = (d.attachments ?? []).findIndex((a) => a.path === w.path); if (i >= 0) (d.kept.attachments ??= []).push(...d.attachments.splice(i, 1)); }
        if (w.kind === 'move') { d.kept.move = d.move; d.move = null; }
        if (w.kind === 'pr-comment') { d.kept.pr = d.pr; d.pr = null; }
      }
    }
    for (const w of writes.filter((y) => !y.ok && y.unsure)) maybeSent(d, w);
    if (d.text != null) d.text = withBugKeys(d.text, writes);
    d.sha = draftSha(d);
  }
  // A write that may have arrived although no answer came. A bug or a pull-request comment is set aside: only the person
  // can tell. A comment, a file or a move is looked for in Jira before it is sent again ("tried").
  function maybeSent(d, w) {
    const at = w.tried ?? w.at ?? now(); d.tried ??= {};
    if (w.kind === 'defect') { const i = (d.defects ?? []).findIndex((y) => y.summary === w.title); if (i >= 0) (d.dropped ??= []).push({ ...d.defects.splice(i, 1)[0], was: i, unsure: true }); }
    else if (w.kind === 'comment') d.tried.comment = { at, text: w.text ?? d.text };
    else if (w.kind === 'attachment' && !w.key) (d.tried.files ??= {})[w.path] = at;
    else if (w.kind === 'move') d.tried.move = at;
    else if (w.kind === 'pr-comment' && d.pr) { (d.kept ??= {}).pr = d.pr; d.pr = null; d.notes = [...(d.notes ?? []), `The comment on ${d.kept.pr.url} may have arrived although no answer came. It is not sent again; look at the pull request.`]; }
  }
  const allGone = (d) => !partsLeft(d) && !(d.dropped ?? []).some((y) => y.unsure);
  // posting that stopped half-way (Test Lab closed, or an error nobody expected)
  function cutOff(x, why) {
    const s = x.sending; delete x.sending; const d = x.draft;
    if (!d) { x.state = 'failed'; x.error = why; return; }
    if (s) {
      const writes = s.writes ?? []; const was = s.doing;
      if (was?.kind === 'attachment' && was.key) writes.push({ ...was, ok: false, retry: true, unsure: true, tried: was.at, error: `${why} ${MAYBE}` });
      if (was?.kind === 'link') writes.push({ ...was, ok: false, retry: true, unsure: true, tried: was.at, error: `${why} ${MAYBE}` });
      // a filed bug's evidence that was not reached can still go, with Retry posting
      for (const w of writes.filter((y) => y.kind === 'defect' && y.ok)) for (const a of (d.defects ?? []).find((y) => y.summary === w.title)?.attachments ?? []) if (!writes.some((y) => y.kind === 'attachment' && y.key === w.key && y.path === a.path)) writes.push({ kind: 'attachment', ok: false, retry: true, key: w.key, name: a.name, path: a.path, error: why });
      fold(x, writes);
      if (was && !was.key && was.kind !== 'link') maybeSent(d, was);
    } else { // an earlier Test Lab kept no record of how far it got: any of it may have arrived
      for (const y of [...(d.defects ?? [])]) maybeSent(d, { kind: 'defect', title: y.summary });
      const at = d.at;
      if (d.text != null) maybeSent(d, { kind: 'comment', at }); for (const a of d.attachments ?? []) maybeSent(d, { kind: 'attachment', path: a.path, at }); if (d.move) maybeSent(d, { kind: 'move', at }); if (d.pr) maybeSent(d, { kind: 'pr-comment', at });
    }
    d.sha = draftSha(d);
    if (allGone(d)) { closeDraft(x, { state: 'posted', sha: s?.sha ?? d.sha, note: null }); return; }
    x.state = 'awaiting-approval';
    x.error = `${why} What had gone out is listed as done; the rest waits for you${s?.doing || !s ? ', and what may have arrived is checked or set aside' : ''}.`;
  }
  // Whether a write that may have arrived did: read back from Jira (by its text, its name or the status).
  const flat = (v) => String(v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 2000); // letters and digits only: Jira may lay a comment out its own way
  async function arrived(jira, on, w) {
    const since = Date.parse(w.tried) - 10 * 60e3; const late = (x) => Number.isNaN(since) || !x.created || Date.parse(x.created) >= since;
    if (w.kind === 'comment') { const want = flat(adfText(markdownToAdf(w.text))); return (await jira.comments(on, 50)).some((c) => late(c) && flat(c.text) === want); }
    if (w.kind === 'attachment') return (await jira.attachments(on)).some((a) => a.name === path.basename(real(w.path) ?? w.path) && late(a));
    if (w.kind === 'move') return (await jira.issue(on)).status === w.to;
    if (w.kind === 'link') return (await jira.linked(on)).some((l) => l.key === w.to && l.type === w.type);
    return false;
  }

  // The draft is done with (sent, said no to, or every part of it filed alone): the bugs already filed from it stay in
  // the ticket's record, and an assistant's draft gives the ticket back its earlier state.
  function closeDraft(x, { state, writes = [], sha: approved = null, url = null, moved = null, auto = false, status = null, note = null }) {
    const early = earlyWrites(x.draft); const all = [...early, ...writes]; remember(x, all);
    const link = url ?? early.find((w) => w.kind === 'comment')?.url ?? null; const to = moved ?? early.find((w) => w.kind === 'move')?.to ?? null;
    if (x.draft?.by === 'assistant' && x.draft.prior) {
      const was = x.posted; const prior = x.draft.prior;
      x.state = prior.state; x.draft = prior.draft ?? null; x.error = note ?? prior.error ?? null;
      if (all.length) x.posted = { url: was?.url ?? link, at: was?.at ?? now(), sha: was?.sha ?? approved, movedTo: was?.movedTo ?? null, auto: was?.auto ?? false, status: was?.status ?? status ?? x.status, writes: [...(was?.writes ?? []), ...all] };
      return;
    }
    // the record shows the whole draft again: what went ahead of the rest is put back where it was
    if (x.draft?.kept) { const k = x.draft.kept; Object.assign(x.draft, { text: x.draft.text ?? k.text ?? null, attachments: [...(k.attachments ?? []), ...(x.draft.attachments ?? [])], move: x.draft.move ?? k.move ?? null, pr: x.draft.pr ?? k.pr ?? null }); delete x.draft.kept; }
    x.state = state; x.error = note;
    if (to) x.status = to; // what Jira now says, from the post result (the ticket may have left the pickup query)
    // what an earlier run's draft had sent before this run replaced it belongs to the same record
    const whole = [...(x.posted?.early ?? []), ...all];
    if (state === 'posted' || early.length) x.posted = { url: link, at: now(), sha: approved, movedTo: to, auto: auto || (whole.some((w) => w.ok) && whole.every((w) => !w.ok || w.auto)), status: to || status || x.status, writes: whole };
  }
  // a new run replaces the draft: what had gone out from it stays in the ticket's record
  function keepEarly(x) {
    const id = (w) => [w.kind, w.key, w.path, w.url, w.to].join('|'); const known = new Set((x.posted?.writes ?? []).map(id));
    const early = earlyWrites(x.draft).filter((w) => !known.has(id(w))); if (!early.length) return;
    remember(x, early); const was = x.posted; const c = early.find((w) => w.kind === 'comment'); const m = early.find((w) => w.kind === 'move');
    x.posted = { url: c?.url ?? was?.url ?? null, at: was?.at ?? now(), sha: was?.sha ?? null, movedTo: m?.to ?? was?.movedTo ?? null, auto: was?.auto ?? false, status: was?.status ?? x.status, writes: [...(was?.writes ?? []), ...early], early: [...(was?.early ?? []), ...early] };
  }

  // A run that did not finish: can it be continued in its own session, and the last plain step it reached
  const DIDNT_STATES = ['failed', 'interrupted', 'stopped'];
  const lastSteps = new Map();
  function recovery(pid, t) {
    const last = t.runs?.at(-1);
    if (!DIDNT_STATES.includes(t.state)) return { resumable: false };
    // read once per run (a run that did not finish writes no more events)
    if (last && lastSteps.has(last.id)) return { resumable: !!last.sessionId, lastStep: lastSteps.get(last.id) };
    let lastStep = null;
    try { const ev = fs.readFileSync(eventsFile(pid, last.id), 'utf8').split('\n').filter(Boolean).slice(-1500).map((l) => JSON.parse(l)); lastStep = plainSteps(ev, { state: 'running' }).at(-1)?.label ?? null; } catch { lastStep = null; }
    // no events on disk (Test Lab closed before they were written): the run had at least started
    if (!lastStep && last) lastStep = 'Started the run';
    if (last && lastStep) lastSteps.set(last.id, lastStep);
    return { resumable: !!last?.sessionId, lastStep };
  }

  // Retry posting: only the writes Jira refused, each once, from the posted draft; the comment and the filed bugs that
  // went through are never sent again. One retry at a time per ticket.
  const retrying = new Set();
  async function retryPost(pid, key) {
    const project = projects.get(pid); const t = load(pid).tickets[key];
    if (!project || !t?.posted) return { ok: false, error: 'Nothing was posted for this ticket' };
    if (!['posted', 'rejected'].includes(t.state)) return { ok: false, error: 'Retry once the rest of the draft is posted or closed' };
    const failed = (t.posted.writes ?? []).map((w, i) => [w, i]).filter(([w]) => !w.ok && w.retry);
    if (!failed.length) return { ok: false, error: 'Nothing to retry: every write went through' };
    const slot = `${pid}:${key}`; if (retrying.has(slot)) return { ok: false, error: 'A retry is already sending' };
    retrying.add(slot);
    try {
      const jira = jiraFor(project); const pr = project.practices; const d = t.draft ?? {}; const stage = stageOf(project, d.stage ?? t.stage ?? 'main');
      let now_; try { now_ = await jira.issue(key); } catch (err) { return { ok: false, error: `Could not re-read ${key}: ${err.message}` }; }
      if (pr.moves.never.includes(now_.status)) return { ok: false, error: `Not sent: ${key} is now in "${now_.status}", which the team said Test Lab never touches.` };
      if (pr.moves.skipLabel && (now_.labels ?? []).includes(pr.moves.skipLabel)) return { ok: false, error: `Not sent: ${key} has the label "${pr.moves.skipLabel}".` };
      let sent = 0;
      // each write is marked on disk before it goes ("unsure") and settled after, so a retry cut off half-way is looked up
      // in Jira the next time instead of sent again
      const put = (i, w) => update(pid, (st) => { const x = st.tickets[key]; if (x?.posted?.writes?.[i]?.kind === w.kind) x.posted.writes[i] = w; });
      for (const [w, i] of failed) {
        const gh = w.kind === 'pr-comment' ? githubFor() : null;
        if (w.kind === 'comment' ? !w.text : w.kind === 'attachment' ? !w.path : w.kind === 'move' ? ![stage.onPass, stage.onFail].includes(w.to) || pr.moves.never.includes(w.to) : w.kind === 'pr-comment' ? !gh || !d.pr?.text : w.kind === 'link' ? !w.type || !w.key : true) continue;
        const on = w.key ?? key; const { error: was, unsure, tried, auto, ...clean } = w; let out;
        const good = (more = {}) => { sent += 1; return { ...clean, ok: true, ...more, retried: now() }; };
        try {
          if (unsure && await arrived(jira, on, w.kind === 'link' ? { ...w, to: key } : w)) out = good(w.kind === 'comment' ? { url: `${jira.base ?? ''}/browse/${key}` } : {});
          else {
            const go = () => put(i, { ...w, unsure: true, tried: now() });
            if (w.kind === 'comment') { go(); const c = await jira.comment(key, w.text); out = good({ url: c.url }); }
            else if (w.kind === 'attachment') { go(); await attachChecked(jira, project, on, w.path); out = good(); }
            else if (w.kind === 'link') { go(); await jira.link(w.type, w.key, key); out = good(); }
            else if (w.kind === 'move') { const tr = (await jira.transitions(key)).find((x) => x.to === w.to); if (tr) { go(); await jira.transition(key, tr.id); out = good(); } else out = { ...clean, error: `Jira offers no move to "${w.to}" from where the ticket is` }; }
            else { go(); const c = await gh.comment(d.pr.url, d.pr.text); out = good({ url: c.url }); }
          }
        } catch (err) { out = { ...clean, error: saidError(err), ...(err.unsure ? (w.kind === 'pr-comment' ? { retry: false } : { unsure: true, tried: now() }) : {}) }; }
        put(i, out);
      }
      update(pid, (st) => { const x = st.tickets[key]; if (!x?.posted) return; const m = x.posted.writes.find((w) => w.kind === 'move' && w.ok); if (sent && m) { x.posted.movedTo = m.to; x.status = m.to; } x.error = failNote(x.posted.writes); });
      const left = load(pid).tickets[key].posted.writes.filter((w) => !w.ok).length;
      return { ok: true, sent, left };
    } finally { retrying.delete(slot); }
  }

  // a post that reached Jira or GitHub and failed, all or in part: the draft waits again
  let postFails = 0;
  const postFailed = (pid, key, error) => notify({ kind: 'post-failed', id: `${pid}:${key}:${Date.now()}:${(postFails += 1)}`, target: { screen: 'ticket', pid, key }, title: `${key}: posting failed`, body: String(error ?? '') });
  // The parts of a draft Test Lab may send on its own right now, in the order they go: its bugs, the comment (with the
  // ticket's evidence), the move, the pull-request comment. Everything after a bug that waits, waits; the move also waits
  // for the comment. only: one proposed bug, alone.
  const bugMayGo = (p, d, x, only) => !x.hold && (only ? x.summary === only : x.by !== 'assistant') && mayAlone(p, 'defects', x.at ?? d.at);
  function aloneNow(pid, d, { only = null, sent = [] } = {}) {
    const p = projects.get(pid); const did = (k) => sent.some((w) => w.kind === k && w.ok);
    const mine = (x) => bugMayGo(p, d, x, only);
    const open = (d.defects ?? []).filter((x) => !sent.some((w) => w.kind === 'defect' && w.title === x.summary && w.ok));
    const refused = open.some((x) => sent.some((w) => w.kind === 'defect' && w.title === x.summary));
    const bugs = open.filter((x) => mine(x) && !sent.some((w) => w.kind === 'defect' && w.title === x.summary));
    const out = bugs.length ? ['defects'] : []; if (d.pull?.hold || d.owed?.length) return []; if (only) return out; if (d.changed?.length) return []; if (d.secrets?.length) return out;
    const may = (a) => mayAlone(p, a, d.at); const free = !refused && open.length === bugs.length && !(d.defects ?? []).some((x) => x.hold); if (!free) return out;
    const comment = d.text != null && !did('comment'); const tried = sent.some((w) => w.kind === 'comment');
    if (comment && !tried && may('comment') && !d.doubts?.comment?.length) out.push('comment');
    if ((d.attachments ?? []).length && (d.text != null ? did('comment') && may('comment') : may('defects'))) out.push('evidence');
    if (d.move && !did('move') && may('move') && (!comment || out.includes('comment'))) out.push('move');
    if (d.pr && !did('pr-comment') && may('pr') && !d.doubts?.pr?.length) out.push('pr');
    return out;
  }
  // The pull request as it is now against the commit the run tested, looked up right before anything goes by itself.
  // Which one: the run's own words first (the number it names, a link in its comment), then what Jira links.
  async function checkPull(pid, key) {
    const project = projects.get(pid); const t = load(pid).tickets[key]; const d = t?.draft; if (!project || !d) return;
    const run = [...(t.runs ?? [])].reverse().find((r) => r.endedAt) ?? null; const named = run?.pull ?? pullNamed({ build: run?.build, comment: d.text ?? d.prior?.draft?.text });
    let r;
    try {
      let urls = [...(t.prs ?? []).map((x) => x?.url), ...named.urls];
      if (!urls.some(isPull)) urls = await linkedPulls(project, key);
      urls = [...new Set(urls.filter(isPull).map((u) => PULL.exec(u)[0]))]; const mine = named.pr ? urls.filter((u) => u.endsWith(`/${named.pr}`)) : urls;
      const why = !urls.length ? 'none is known for this ticket' : !mine.length ? `the run names PR #${named.pr}, and its address is not known` : mine.length > 1 ? 'the ticket has more than one, and the run does not say which it tested' : !pullState ? 'there is no GitHub sign-in to look with' : null;
      r = why ? { said: `The pull request was not checked: ${why}.` } : await pullState({ url: mine[0], sha: named.sha });
    } catch { r = { said: 'The pull request was not checked: it could not be looked up.' }; }
    update(pid, (st) => { const x = st.tickets[key]?.draft; if (!x || x.sha !== d.sha) return; x.notes = [...(x.notes ?? []).filter((y) => y !== x.pull?.said), r.said]; x.pull = r; });
  }
  async function linkedPulls(project, key) {
    let timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer in time')), 8000); });
    const ask = async () => { const jira = jiraFor(project); const i = await jira.issue(key); return (await jira.pullRequests?.(i.id) ?? []).map((x) => x?.url); };
    try { return await Promise.race([ask(), late]); } finally { clearTimeout(timer); }
  }
  const inHand = new Map(); // `${pid}:${key}` -> the last thing in line: a run's own sends and proposed bugs take turns
  function inLine(slot, fn) { const p = (inHand.get(slot) ?? Promise.resolve()).then(fn); const quiet = p.catch(() => {}); inHand.set(slot, quiet); quiet.then(() => { if (inHand.get(slot) === quiet) inHand.delete(slot); }); return p; }

  function tellWaiting(pid, key) {
    const t = load(pid).tickets[key]; const d = t?.draft; if (t?.state !== 'awaiting-approval' || !d) return;
    const some = d.done?.length || d.filed?.length;
    notify({ kind: 'approval', id: `${pid}:${key}:${d.sha}`, target: { screen: 'ticket', pid, key }, title: `${key}: ${d.verdict ? `${d.verdict}, ` : ''}${d.warnings.length ? 'the draft needs a look' : some ? 'the rest waits for your approval' : 'ready for your approval'}`, body: d.warnings[0] ?? (holdSaid(projects.get(pid), t).join(' ') || d.summary) });
  }
  // what Test Lab did on its own, told once
  function tellAlone(pid, key, writes) {
    const ok = writes.filter((w) => w.ok && w.auto); if (!ok.length) return;
    const bugs = ok.filter((w) => w.kind === 'defect'); const did = [bugs.length ? `filed ${bugs.map((w) => w.key).join(', ')}` : null, ok.some((w) => w.kind === 'comment') ? 'posted the comment' : null, ok.some((w) => w.kind === 'move') ? `moved to ${ok.find((w) => w.kind === 'move').to}` : null, ok.some((w) => w.kind === 'pr-comment') ? 'commented on the pull request' : null].filter(Boolean);
    if (did.length) notify({ kind: 'alone', id: `${pid}:${key}:${ok.map((w) => w.key ?? w.url ?? w.to ?? '').join('|')}:${now()}`, target: { screen: 'ticket', pid, key }, title: `${key}: ${did.join(', ')}`, body: `Without approval, as you allowed in Settings → Permissions.${bugs.length ? ` ${bugs.map((w) => w.title).join(' · ')}` : ''}` });
  }
  async function sendAlone(pid, key, { only = null } = {}) {
    let r;
    try { r = await post(pid, key, load(pid).tickets[key]?.draft?.sha, { auto: true, only }); } catch (err) { r = { ok: false, error: String(err?.message ?? err) }; update(pid, (st) => { const x = st.tickets[key]; if (x?.state === 'awaiting-approval') x.error = `Not sent on its own: ${r.error}`; }); }
    tellAlone(pid, key, r.writes ?? []);
    if (!r.told) tellWaiting(pid, key);
    return r;
  }

  // auto: without the person, only the parts aloneNow gives, asked again before every write (a switch turned off holds
  // whatever has not gone). Otherwise the person approved exactly this draft and all of it goes.
  async function post(pid, key, approvedSha, { auto = false, only = null } = {}) {
    const project = projects.get(pid);
    const t = load(pid).tickets[key];
    if (!project || !t?.draft) return { ok: false, error: 'There is no draft to post' };
    if (t.state !== 'awaiting-approval') return { ok: false, error: 'This draft is not waiting for approval' };
    const d = t.draft;
    if (d.sha !== approvedSha || draftSha(d) !== approvedSha) return { ok: false, error: 'The draft changed after you read it. Read it again, then post.' };
    const jira = jiraFor(project);
    // claim the draft first, in one step: a second approval finds it taken and posts nothing
    let claimed = false;
    update(pid, (st) => { const x = st.tickets[key]; if (x?.state === 'awaiting-approval' && x.draft?.sha === approvedSha) { x.state = 'posting'; x.sending = { at: now(), auto, sha: approvedSha, writes: [], doing: null }; claimed = true; } });
    if (!claimed) return { ok: false, error: 'This draft is already being posted' };
    if (!saved()) { update(pid, (st) => { const x = st.tickets[key]; delete x.sending; x.state = 'awaiting-approval'; }); return { ok: false, error: `Not posted: ${FULL}` }; }
    try { return await sendDraft({ pid, key, project, d, t, jira, approvedSha, auto, only }); }
    catch (err) { // nobody expected it: nothing is lost track of
      update(pid, (st) => { const x = st.tickets[key]; if (x?.state === 'posting') cutOff(x, `Posting stopped: ${err?.message ?? err}.`); });
      postFailed(pid, key, err?.message ?? err); return { ok: false, told: true, error: String(err?.message ?? err) };
    }
  }
  async function sendDraft({ pid, key, project, d, t, jira, approvedSha, auto, only }) {
    const pr = project.practices; const stage = stageOf(project, d.stage ?? t.stage ?? 'main');
    const writes = []; let url = null;
    const doing = (w) => { const put = (x) => update(pid, (st) => { const s = st.tickets[key]?.sending; if (s) { s.writes = writes; s.doing = x ? { ...x, at: now() } : null; } }); put(w); if (w && !saved()) { put(null); throw new Error(FULL); } }; // what cannot be noted is not sent
    const goes = (part) => !auto || aloneNow(pid, d, { only, sent: writes }).includes(part);
    const mark = (part) => (auto ? { auto: ALONE[part] } : {});
    const giveBack = (error) => { update(pid, (st) => { const x = st.tickets[key]; delete x.sending; x.state = 'awaiting-approval'; x.error = error; }); postFailed(pid, key, error); return { ok: false, told: true, error }; };
    // the team's never-touch rules hold at the moment of posting, not only when the ticket was picked up
    let now_;
    try { now_ = await jira.issue(key); } catch (err) { return giveBack(`Could not re-read ${key}: ${err.message}`); }
    if (pr.moves.never.includes(now_.status)) return giveBack(`Not posted: ${key} is now in "${now_.status}", which the team said Test Lab never touches.`);
    if (pr.moves.skipLabel && (now_.labels ?? []).includes(pr.moves.skipLabel)) return giveBack(`Not posted: ${key} has the label "${pr.moves.skipLabel}".`);
    // one write that an earlier try may have done already is looked for first: found, it counts as sent
    const once = async (w, tried, send) => { if (tried && await arrived(jira, key, { ...w, tried })) return { url: `${jira.base ?? ''}/browse/${key}`, found: true }; doing(w); return send(); };
    // the bugs first, then the one comment, which names the new bugs' keys (it is never edited afterwards)
    const known = auto ? knownIn(project) : []; // sent without a person: what goes is looked at once more, files as they are now
    const unfiled = []; // proposed bugs Jira refused: they stay in the queue for another try
    for (const x of d.defects ?? []) {
      if (auto) {
        if (!bugMayGo(projects.get(pid), d, x, only)) continue;
        const why = await duplicateDoubt(jira, { project: project.jira.projectKey, key, title: x.summary, record: recordOf({ repo: project.repo, key }, defectNo(x.defect)), not: [...writes, ...(d.filed ?? [])].map((w) => w.key).filter(Boolean) });
        if (why) { x.hold = why; continue; }
        if (markBug(x, known)) continue;
        if (!bugMayGo(projects.get(pid), d, x, only)) continue; // turned off while Jira was searched
      }
      if (!(await fileOne(jira, project, key, x, writes, doing, auto))) unfiled.push(x.summary);
    }
    if (d.text && goes('comment')) {
      const text = withBugKeys(d.text, writes); const was = d.tried?.comment;
      try { const c = await once({ kind: 'comment', text: was?.text ?? text }, was?.at, () => { doing({ kind: 'comment', text }); return jira.comment(key, text); }); url = c.url; writes.unshift({ kind: 'comment', ok: true, url: c.url, ...(c.found && was.text !== text ? { note: 'an earlier try had arrived, with the text from before your last edit' } : {}), ...mark('comment') }); }
      catch (err) {
        const lost = err.unsure ? { unsure: true, tried: now() } : {};
        // nothing went yet: the draft goes back as it was; bugs already filed: the comment waits for Retry posting
        if (!auto && !writes.some((w) => w.ok)) { update(pid, (st) => { const x = st.tickets[key]; delete x.sending; if (err.unsure) maybeSent(x.draft, { kind: 'comment', text, at: now() }); x.state = 'awaiting-approval'; x.error = `Not posted: ${saidError(err)}`; }); postFailed(pid, key, `Not posted: ${saidError(err)}`); return { ok: false, told: true, error: err.message }; }
        writes.unshift({ kind: 'comment', ok: false, retry: true, text, ...lost, error: saidError(err) });
      }
      doing(null);
    }
    for (const a of d.attachments ?? []) {
      if (!goes('evidence')) break;
      if (auto) { const why = fileSecret(a, known) ?? unreadEnv(known); if (why) { d.secrets = [...(d.secrets ?? []), why]; break; } }
      const w = { kind: 'attachment', name: a.name, path: a.path };
      try { await once(w, d.tried?.files?.[a.path], () => attachChecked(jira, project, key, a.path)); writes.push({ ...w, ok: true, ...mark(d.text != null ? 'evidence' : 'bugEvidence') }); } catch (err) { writes.push({ ...w, ok: false, retry: true, ...(err.unsure ? { unsure: true, tried: now() } : {}), error: saidError(err) }); }
      doing(null);
    }
    let moved = null;
    if (d.move && goes('move')) {
      if (![stage.onPass, stage.onFail].includes(d.move) || pr.moves.never.includes(d.move)) writes.push({ kind: 'move', ok: false, to: d.move, retry: false, error: 'not a move this stage may make' });
      else {
        try {
          const there = d.tried?.move && now_.status === d.move; const tr = there ? null : (await jira.transitions(key)).find((x) => x.to === d.move);
          if (tr) { if (goes('move')) { doing({ kind: 'move', to: d.move }); await jira.transition(key, tr.id); moved = d.move; } } else if (there) moved = d.move;
          else writes.push({ kind: 'move', ok: false, to: d.move, retry: true, error: `Jira offers no move to "${d.move}" from where the ticket is` });
          if (moved) writes.push({ kind: 'move', ok: true, to: d.move, ...mark('move') });
        } catch (err) { writes.push({ kind: 'move', ok: false, to: d.move, retry: true, ...(err.unsure ? { unsure: true, tried: now() } : {}), error: saidError(err) }); }
      }
      doing(null);
    }
    if (d.pr && goes('pr')) {
      const gh = githubFor();
      if (!gh) writes.push({ kind: 'pr-comment', ok: false, url: d.pr.url, retry: false, error: 'No GitHub token is saved' });
      else { doing({ kind: 'pr-comment' }); try { const c = await gh.comment(d.pr.url, d.pr.text); writes.push({ kind: 'pr-comment', ok: true, url: c.url, ...mark('pr') }); } catch (err) { writes.push({ kind: 'pr-comment', ok: false, url: d.pr.url, retry: !err.unsure, ...(err.unsure ? { unsure: true } : {}), error: saidError(err) }); } }
    }
    const note = failNote(writes);
    update(pid, (st) => {
      const x = st.tickets[key]; delete x.sending;
      if (auto) {
        // what went is done; what was refused, what is not allowed and what depends on either waits for the person
        for (const y of x.draft.defects ?? []) { const z = d.defects.find((q) => q.summary === y.summary); if (z?.hold) y.hold = z.hold; if (z?.secret) y.secret = z.secret; }
        if (d.secrets?.length) x.draft.secrets = d.secrets;
        fold(x, writes); if (moved) x.status = moved;
        if (allGone(x.draft)) closeDraft(x, { state: 'posted', sha: approvedSha, status: now_.status, note: failNote(earlyWrites(x.draft)) });
        else { x.state = 'awaiting-approval'; x.error = note; }
        return;
      }
      if (x.draft?.by === 'assistant' && x.draft.prior) {
        // the assistant's bugs went out: the ticket goes back to where it was, its earlier post kept beside the new writes
        for (const w of writes) if (!w.ok && w.unsure && w.kind === 'defect') maybeSent(x.draft, w);
        const left = (x.draft.defects ?? []).filter((y) => unfiled.includes(y.summary));
        if (left.length || (x.draft.dropped ?? []).some((y) => y.unsure && unfiled.includes(y.summary))) {
          // the filed ones join the record; the refused ones keep waiting
          const was = x.posted; remember(x, writes);
          x.posted = { url: was?.url ?? url, at: was?.at ?? now(), sha: was?.sha ?? approvedSha, movedTo: was?.movedTo ?? null, auto: was?.auto ?? false, status: was?.status ?? now_.status ?? x.status, writes: [...(was?.writes ?? []), ...earlyWrites(x.draft), ...writes] };
          x.draft.filed = []; x.draft.done = []; x.draft.defects = left; x.draft.sha = draftSha(x.draft); x.state = 'awaiting-approval'; x.error = `Not filed, still waiting: ${note}`;
        } else closeDraft(x, { writes, sha: approvedSha, url, status: now_.status, note });
        return;
      }
      closeDraft(x, { state: 'posted', writes, sha: approvedSha, url, moved, status: now_.status, note: failNote([...earlyWrites(x.draft), ...writes]) });
    });
    if (note) postFailed(pid, key, note);
    return { ok: true, told: !!note, url, movedTo: moved, note, writes };
  }

  // autoRunner(project): the coordinator session auto-run stands for in this project, or null (this runner does it)
  const autoOf = (project) => { try { return project ? autoRunner(project) || null : null; } catch { return null; } };
  // Whether auto-run is on, as its switch shows it: the coordinator's where it is that session's, else this project's own.
  // (state.auto keeps the coordinator's last one: at the start of Test Lab that session is not read yet.)
  const autoOn = (pid) => { const co = autoOf(projects.get(pid)); return co ? !!co.on : load(pid).on; };
  // until when Claude's usage limit holds every run back, or 0: one plan for all projects of this computer
  // ending: also what a run that is ending at this moment has just been told
  function lastLimit(ending = false) { const l = [...projects.all().projects.map((p) => load(p.id)).filter((x) => x.limit), ...(ending ? [...live.values()].map((x) => x.wait).filter((w) => w?.cause === 'limit').map((w) => ({ limit: w.until, limitN: w.n, limitApi: w.api })) : [])].sort((a, b) => b.limit - a.limit)[0]; return l ? { until: l.limit, n: l.limitN, api: l.limitApi } : null; }
  const limitedUntil = () => { const l = lastLimit(); return l && l.until > Date.now() ? l : null; };
  // Why a queued ticket cannot start now ({ cause, reason, udid }), or null. Looking costs nothing: no agent is started
  // to find out. Phones of this project's own run count as free: the run ends (or is set aside) before the next starts.
  async function stands(project, st, t, see) {
    const held = holder(t.key); if (held) return { cause: 'held', reason: held }; const w = t.wait;
    if (see.full) return { cause: 'disk', reason: FULL };
    const full = see.limit; if (full) return { cause: 'limit', reason: limitText(full) };
    const off = see.checks(); if (off) return { cause: 'checks', reason: off };
    if (w?.cause === 'network' && !(await see.online()) && Date.now() - Date.parse(w.since) < T.blind) return { cause: 'network', reason: w.reason };
    const need = phones.on() ? needFor(project, t, stageOf(project, t.stage ?? 'main')) : null;
    if (need) { const own = live.get(project.id)?.runId; const no = phones.inUse(need.phones, (h) => h === own) ?? phones.off(need.phones, await see.adb()); if (no) return no; }
    return w?.nextAt && Date.parse(w.nextAt) > Date.now() ? { ...w, keep: true } : null;
  }
  function noteWait(pid, key, why) {
    if (why.cause === 'held') { noteHeld(pid, key, why.reason); return; }
    const t = load(pid).tickets[key]; if (t?.state !== 'queued') return; const w = t.wait;
    if (!why.keep && (w?.cause !== why.cause || w.udid !== why.udid || w.reason !== why.reason || t.error !== why.reason)) {
      const same = w?.cause === why.cause && w.udid === why.udid; const back = AWAY.includes(w?.cause) ? { said: w.said, grants: w.grants, from: w.from ?? w.cause } : { said: w?.said, grants: w?.grants, from: w?.from };
      update(pid, (st) => { const x = st.tickets[key]; if (x?.state === 'queued') { x.error = why.reason; x.wait = { ...JSON.parse(JSON.stringify(back)), cause: why.cause, ...(why.udid ? { udid: why.udid } : {}), reason: why.reason, resume: !!w?.resume, tries: w?.tries ?? 0, looks: w?.looks ?? 0, spent: w?.spent ?? 0, told: same ? !!w.told : false, since: same ? w.since : now(), ...(w?.nextAt ? { nextAt: w.nextAt } : {}) }; } });
    }
    if (!['limit', 'disk', 'checks'].includes(why.cause)) tellWait(pid, key); // told once for all of them when it was reached
  }
  // The queue as it will run, first to last: a run whose question was answered, then what the person asked to be tested now
  // (in that order), then by the time a ticket came in. With auto-run off only what was asked for starts by itself; where the
  // coordinator picks the tickets (co), also a run of this runner that was cut off or answered.
  const answered = (t) => (t.wait?.cause === 'answered' || t.wait?.from === 'answered' ? 0 : 1);
  const cutOffByLimit = (t) => (t.wait?.cause === 'limit' && t.wait.resume ? 0 : 1); // it was running already: before the ones that were not
  function lineUp(pid, co = autoOf(projects.get(pid)), on = autoOn(pid)) {
    return Object.values(load(pid).tickets).filter((x) => x.state === 'queued' && (x.asked || (on && (!co || x.wait?.resume))))
      .sort((a, b) => answered(a) - answered(b) || (a.asked ? 0 : 1) - (b.asked ? 0 : 1) || (a.asked && b.asked ? String(a.askedAt).localeCompare(String(b.askedAt)) : 0) || cutOffByLimit(a) - cutOffByLimit(b) || String(a.queuedAt).localeCompare(String(b.queuedAt)));
  }
  const anyAsked = (st) => Object.values(st.tickets).some((t) => t.state === 'queued' && t.asked);
  // Why a queued ticket waits, for the list and its page. starts: it starts by itself when its turn comes; place: its place
  // among those; after: the ticket whose run it waits for, and asks: that run waits for the person; held: who holds it now;
  // picker: the coordinator that picks the tickets here.
  function turnOf(pid, t, line, co, on, slot) {
    const i = line.findIndex((x) => x.key === t.key); const after = slot?.key ?? starting.get(pid) ?? null;
    return { starts: i >= 0, place: i >= 0 ? i + 1 : null, asked: !!t.asked, after: after === t.key ? null : after, asks: !!slot?.requests.size, held: holder(t.key), on, picker: co ? co.name ?? 'the coordinator' : null };
  }
  // The queue of one project: every waiting ticket shows why it waits; the first that can start does. While a run waits
  // for the person and another ticket could start, or it has a phone others may need, that run is set aside with its question.
  const pumping = new Set(); const pollAt = new Map(); // pid -> { n, next }: checks of Jira that failed
  async function pump(pid) {
    if (pumping.has(pid) || closed) return; pumping.add(pid);
    try {
      await ready; const project = projects.get(pid); const st = load(pid); if (!project || closed || !(autoOn(pid) || anyAsked(st))) return;
      const once = (fn) => { let v; return () => (v ??= Promise.resolve().then(fn)); }; const see = { online: once(() => online(project).catch(() => false)), adb: once(() => phones.adb()), limit: limitedUntil(), full: unsaved.size > 0, checks: (() => { let v; return () => (v ??= { off: checksOff(checksState(project)) }).off; })(), state: () => checksState(project) }; // one answer for all of them: a reset halfway must not let a new ticket pass the run that was cut off
      let next = null;
      for (const t of lineUp(pid)) {
        const why = await stands(project, st, t, see); if (closed) return; if (why?.cause === 'checks') askChecks(pid, project, see.state()); if (why) noteWait(pid, t.key, why); else next ??= t.key;
      }
      const slot = live.get(pid);
      if (slot) { if ((next || (autoOn(pid) && slot.desk.holds().length)) && slot.requests.size && Date.now() - slot.askedAt >= T.park && load(pid).tickets[slot.key]?.runs?.at(-1)?.sessionId) parkRun(slot); return; }
      if (!see.limit && limitedUntil()) return; // reached while this looked: the next look puts the run that was cut off first
      const n = load(pid).tickets[next]; if (!next || starting.has(pid) || n?.state !== 'queued' || !(n.asked || autoOn(pid))) return;
      await begin(pid, next, { auto: !n.asked });
    } finally { pumping.delete(pid); }
  }
  // Starts a queued ticket. One that cannot start keeps its place in the queue, with the reason.
  async function begin(pid, next, opts) {
    let r; try { r = await run(pid, next, opts); } catch (err) { r = { ok: false, error: String(err?.message ?? err) }; }
    if (r.ok || closed || load(pid).tickets[next]?.state !== 'queued' || live.has(pid)) return r;
    if (r.wait) { noteWait(pid, next, r.wait); return r; } if (r.held) return r;
    // it could not start (Jira out of reach, for one): later, and later each time; the other tickets have their turn
    const net = NET.test(r.error ?? ''); update(pid, (x) => { const t = x.tickets[next]; const w = t.wait; const looks = (w?.looks ?? 0) + 1; const cause = net ? 'network' : 'start'; t.error = r.error; t.wait = { ...(w ?? {}), ...(w && AWAY.includes(w.cause) ? { from: w.cause } : {}), cause, reason: r.error, resume: !!w?.resume, tries: w?.tries ?? 0, looks, since: w?.cause === cause ? w.since : now(), nextAt: new Date(Date.now() + T.backoff[Math.min(looks, T.backoff.length) - 1]).toISOString() }; delete t.wait.udid; });
    tellWait(pid, next); return r;
  }
  // "Test this": the ticket is tested now, or, while another run is in progress, as soon as that one ends or is set aside,
  // before the rest of the queue. That holds with auto-run off and where the coordinator picks the tickets too. What stops it
  // (a phone in use, Jira out of reach, the coordinator holds it) is said and stays on the ticket, and it starts when that is over.
  // { ok, runId | after: the ticket it waits for | waits: the reason | already }
  async function ask(pid, key) {
    if (!projects.get(pid)) return { ok: false, error: 'No such project' };
    if ((live.get(pid)?.key ?? starting.get(pid)) === key) return { ok: true, already: true };
    if (load(pid).tickets[key]?.state !== 'queued') { const r = await putInQueue(pid, key); if (!r.ok) return r; }
    update(pid, (st) => { const t = st.tickets[key]; if (t?.state === 'queued' && !t.asked) { t.asked = true; t.askedAt = now(); } });
    return startAsked(pid, key);
  }
  async function startAsked(pid, key) {
    const busy = () => live.get(pid)?.key ?? starting.get(pid); let r = null;
    if (!busy()) r = await begin(pid, key, {});
    const t = load(pid).tickets[key]; const other = busy();
    if (r?.ok) return r;
    if (other && other !== key) return { ok: true, after: other };
    return t?.state === 'queued' ? { ok: true, waits: holder(key) ?? t.wait?.reason ?? r?.error } : { ok: other === key || t?.state === 'awaiting-approval', ...(r?.error ? { error: r.error } : {}) };
  }
  // Continue, on a run that did not finish: now, or, while another run is in progress, when its turn comes, as "Test this" does
  async function goOn(pid, key) {
    const busy = live.get(pid)?.key ?? starting.get(pid); const x = load(pid).tickets[key];
    if (busy && busy !== key && x?.state === 'queued' && x.asked && x.wait?.resume) return { ok: true, after: busy };
    if (!busy || busy === key || !DIDNT_STATES.includes(x?.state) || !x.runs?.some((y) => y.sessionId)) return run(pid, key, { resume: true });
    update(pid, (st) => { const t = st.tickets[key]; Object.assign(t, { state: 'queued', queuedAt: now(), manual: true, error: null, asked: true, askedAt: now(), wait: { cause: 'continue', reason: 'It continues when it is its turn.', resume: true, since: now() } }); });
    return startAsked(pid, key);
  }
  async function putInQueue(pid, key) { const project = projects.get(pid); let i; try { i = await jiraFor(project).issue(key); } catch (err) { return { ok: false, error: err.message }; } let ok = false; update(pid, (st) => { const t = st.tickets[key]; if (!t) { st.tickets[key] = { key, summary: i.summary, status: i.status, type: i.type, assignee: i.assignee, stage: 'main', stageName: allStages(project)[0].name, state: 'queued', queuedAt: now(), runs: [], history: [], manual: true }; ok = true; } else if (!IN_HAND.includes(t.state)) { t.state = 'queued'; t.queuedAt = now(); t.manual = true; t.error = null; delete t.wait; ok = true; } }); return ok ? { ok: true } : { ok: false, error: 'That ticket is already in hand' }; }
  function tick() {
    if (closed) return;
    if (saved()) phones.tidy();
    for (const p of projects.all().projects) {
      const st = load(p.id);
      const co = autoOf(p); if (co ? co.up && st.auto !== co.on : 'auto' in st) update(p.id, (x) => { if (co) x.auto = co.on; else delete x.auto; });
      if (anyAsked(st)) pump(p.id).catch(() => {}); // what the person asked for waits for no switch and no check of Jira
      if (!(co ? co.on : st.on)) continue; // where the coordinator picks the tickets, the list is kept fresh and only this runner's own cut-off runs go on (pump)
      const due = !st.lastPoll || Date.now() - Date.parse(st.lastPoll) >= p.workflow.pollMinutes * 60e3; const f = pollAt.get(p.id);
      if (due && !f?.busy && Date.now() >= (f?.next ?? 0)) {
        pollAt.set(p.id, { n: f?.n ?? 0, busy: true });
        poll(p.id).catch((err) => ({ ok: false, error: err.message })).then((r) => { // a check that failed is not repeated at once
          if (r.ok) pollAt.delete(p.id); else { const n = (f?.n ?? 0) + 1; pollAt.set(p.id, { n, next: Date.now() + Math.min(T.tick * n, T.backoff[2]) }); }
          pump(p.id).catch(() => {});
        });
        continue;
      }
      if (!f?.busy) pump(p.id).catch(() => {});
    }
  }
  // Posting that was cut off: what had gone out is recorded as sent, the write under way may have arrived, and all the
  // rest waits for the person. Nothing is sent from here, whatever the permissions say.
  for (const p of projects.all().projects) {
    const cut = [];
    if (Object.values(load(p.id).tickets).some((t) => t.state === 'posting')) update(p.id, (st) => { for (const t of Object.values(st.tickets)) if (t.state === 'posting') { cutOff(t, 'Test Lab was closed while it was posting.'); if (t.state === 'awaiting-approval') cut.push(t); } });
    for (const t of cut) notify({ kind: 'approval', id: `${p.id}:${t.key}:${t.draft.sha}:cut`, target: { screen: 'ticket', pid: p.id, key: t.key }, title: `${t.key}: posting was cut off, the rest waits for you`, body: t.error });
  }

  // what the coordinator asks for in Jira: a comment or a move, sent by the same client with the same look-ups (requests.js)
  const requests = createRequests({ saved: () => saved() || FULL, projects, load, update, jiraFor, notify, inLine, arrived, attachChecked, secretsOf, masker, knownIn, looksSecret, secretsIn, fileSecret, unreadEnv, hideSecrets, commentWarnings, saidError, startedAt, onRequest,
    // what of the ticket's own run is unfinished, in words, or null
    busy: (pid, key) => { const t = load(pid).tickets[key]; const s = t?.state; return live.get(pid)?.key === key || starting.get(pid) === key || ['running', 'needs-you'].includes(s) ? 'has a run in progress' : s === 'paused' ? 'has a paused run' : s === 'posting' ? 'has a draft being posted' : s === 'awaiting-approval' ? 'has a draft that waits for the owner' : s === 'queued' && (t.wait || t.asked) ? 'has a run that waits to start or go on' : null; },
    landedMs: T.landed,
    vetAttachments: (list, project) => vetAttachments(list, project, path.join(dir, project.id, 'out')) });

  // phones an earlier Test Lab on this computer still held when it crashed
  const ownHolders = () => new Set(projects.all().projects.flatMap((p) => Object.values(load(p.id).tickets).flatMap((t) => [...(t.runs ?? []).map((x) => x.id), ...(t.desk ? [t.desk] : [])])));
  const swept = places.sweep(); // first what still runs, then its phones
  const phonesReady = phones.on() ? swept.then(() => phones.leftovers(((mine) => (h) => mine.has(h))(ownHolders()))).then((l) => { for (const e of l) released({ type: 'device-released', udid: e.udid, project: null, reason: `${e.ticket ?? e.holder}: Test Lab was closed while it was used` }); }) : swept;
  const ready = Promise.all([phonesReady, before]); // before: what a run and its checks need first (the PATH as a terminal has it)
  const timer = setInterval(tick, T.tick);
  for (const { pid, key, runId, ...x } of ended) finishRun(pid, key, runId, path.join(dir, pid, 'out', runId, 'verdict.json'), null, null, { ...x, closed: true });

  // A change to a waiting draft: the warnings and the fingerprint follow it, so an earlier approval no longer fits.
  function changeDraft(pid, key, fn) {
    let out = null; const project = projects.get(pid);
    update(pid, (st) => {
      const t = st.tickets[key];
      if (!t?.draft || t.state !== 'awaiting-approval' || !project) return;
      if (fn(t.draft) === false) return;
      t.draft.warnings = t.draft.text ? commentWarnings(t.draft.text, project.practices, t.draft.verdict) : [];
      markSecrets(project, t.draft); t.draft.sha = draftSha(t.draft); out = t.draft.sha;
    });
    return out ? { ok: true, sha: out } : { ok: false, error: 'This draft is not waiting for approval' };
  }

  // A bug the ticket assistant or the coordinator proposes, one at a time per ticket. It joins the ticket's approval
  // queue, filed the team's way. With the bug permission on it is then filed from there at once, through the same post
  // and the same checks; otherwise nothing reaches Jira until the owner approves. madeAt: when it was written down, for
  // one that comes from a file: written before this start, or before the permission, it waits for the owner.
  function propose(pid, key, input = {}, { madeAt = null } = {}) {
    return inLine(`${pid}:${key}`, async () => {
      const r = queueBug(pid, key, input, madeAt);
      if (!r.ok || r.already) return r;
      const fresh = !madeAt || Date.parse(madeAt) >= startedAt; let d = load(pid).tickets[key]?.draft;
      if (fresh && d?.defects?.some((y) => y.summary === r.summary && bugMayGo(projects.get(pid), d, y, r.summary))) { await checkPull(pid, key); d = load(pid).tickets[key]?.draft; }
      if (fresh && d && aloneNow(pid, d, { only: r.summary }).length) {
        const s = await sendAlone(pid, key, { only: r.summary }); const w = (s.writes ?? []).find((x) => x.kind === 'defect' && x.ok);
        if (w) return { ...r, alone: true, filed: w.key, url: w.url ?? null, note: `Filed as ${w.key}, ${ALONE.defects.replace(/^filed /, '')}.${(s.writes ?? []).some((x) => !x.ok) ? ` ${failNote(s.writes)}` : ''}`, waiting: load(pid).tickets[key]?.state === 'awaiting-approval' ? load(pid).tickets[key].draft?.defects?.length ?? 0 : 0 };
        return { ...r, note: `Not filed on its own (${s.note ?? s.error ?? (load(pid).tickets[key]?.draft?.defects ?? []).find((y) => y.summary === r.summary)?.hold?.replace(/\.$/, '') ?? 'the permission was turned off'}); it waits for the owner in Test Lab.` };
      }
      const x = d?.defects?.find((y) => y.summary === r.summary); const hold = x?.hold ?? d?.pull?.hold ?? (d?.owed?.length ? owedText(d.owed) : null);
      notify({ kind: 'approval', id: `${pid}:${key}:bug:${r.summary}`, target: { screen: 'ticket', pid, key }, title: `${key}: a bug waits for your approval`, body: hold && mayAlone(projects.get(pid), 'defects', x?.at) ? `"${r.summary}" waits for you: ${hold}` : r.summary });
      return { ...r, note: `It waits for the owner's approval in Test Lab.${hold ? ` ${hold}` : ''}` };
    });
  }
  function queueBug(pid, key, input, madeAt) {
    const project = projects.get(pid);
    if (!project) return { ok: false, error: 'No such project' };
    const t0 = load(pid).tickets[key];
    if (!t0) return { ok: false, error: `${key} is not one of ${project.name}'s tickets` };
    const pr = project.practices; const dp = pr.defects;
    const stage = stageOf(project, t0.stage ?? 'main');
    if (!stage.posts.defects) return { ok: false, error: `The "${stage.name}" stage does not file bugs (project setup, "May send"). Give the owner the bug as text instead.` };
    if (!dp.issueType) return { ok: false, error: `${project.name} has no issue type for bugs. The owner sets it in the project setup ("How you work"); until then give the bug as text.` };
    if (live.get(pid)?.key === key || starting.get(pid) === key || ['running', 'needs-you', 'posting', 'queued', 'paused'].includes(t0.state)) return { ok: false, error: `A run has ${key} (${t0.state}); its draft would replace a proposal. Propose the bug when the run has finished.` };
    if (t0.state !== 'awaiting-approval' && !SETTLED.includes(t0.state)) return { ok: false, error: `${key} is ${t0.state}; a bug cannot be proposed for it now.` };
    const mask = masker(secretsOf(project));
    const filedAs = (sm) => (t0.state === 'awaiting-approval' ? (t0.draft?.filed ?? []).flatMap((f) => f.writes) : []).find((w) => w.kind === 'defect' && w.ok && sameTitle(w.title, sm)) ?? filedBefore(t0, sm);
    // Nothing is cut: a field over its limit is refused, naming the field, so the assistant can shorten it itself.
    const over = [];
    const s = (name, v, n) => { const t = typeof v === 'string' ? v.trim() : ''; if (t.length > n) over.push(`${name} has ${t.length} characters; the limit is ${n}`); return mask(t); };
    const summary = s('summary', input.summary, LIMITS.summary).replace(/\s+/g, ' ');
    if (!summary) return { ok: false, error: 'A bug needs a summary: one line a developer understands at a glance.' };
    if (filedAs(summary)) return { ok: true, already: true, filed: filedAs(summary).key, key, project: project.name, summary, waiting: t0.state === 'awaiting-approval' ? t0.draft?.defects?.length ?? 0 : 0, attached: [], refused: [] };
    const rawSteps = (Array.isArray(input.steps) ? input.steps : typeof input.steps === 'string' ? input.steps.split('\n') : []).filter((x) => typeof x === 'string' && x.trim());
    if (rawSteps.length > LIMITS.steps) over.push(`steps has ${rawSteps.length} items; the limit is ${LIMITS.steps}`);
    const steps = rawSteps.map((x, i) => s(`step ${i + 1}`, x, LIMITS.step).replace(/^\s*(\d+[.)]|[-*])\s*/, ''));
    const description = s('description', input.description, LIMITS.description); const expected = s('expected', input.expected, LIMITS.expected); const actual = s('actual', input.actual, LIMITS.actual);
    const environment = s('environment', input.environment, LIMITS.environment); const build = s('build', input.build, LIMITS.build); const rootCause = s('rootCause', input.rootCause, LIMITS.rootCause);
    const severityReason = s('severityReason', input.severityReason, LIMITS.severityReason); const originNote = s('originNote', input.originNote, LIMITS.originNote);
    const severity = typeof input.severity === 'string' ? input.severity.trim().toLowerCase() : '';
    const defectId = typeof input.defect === 'string' && /^[\w-]{1,40}$/.test(input.defect.trim()) ? input.defect.trim() : null; // the run's defect it is (D3)
    if (severity && !SEVERITIES.includes(severity)) over.push(`severity is "${clip(input.severity, 40)}"; it is one of low, medium, high or critical, and its reason goes in severityReason`);
    const evidence = (Array.isArray(input.evidence) ? input.evidence : []).filter((x) => typeof x === 'string');
    if (evidence.length > LIMITS.evidence) over.push(`evidence has ${evidence.length} files; the limit is ${LIMITS.evidence}`);
    if (over.length) return { ok: false, error: `Over a limit, so nothing was cut and nothing proposed: ${over.join('; ')}. Shorten those fields (or split the bug) and propose it again.` };
    if (!description && !steps.length && !actual) return { ok: false, error: 'A bug needs its steps, what actually happens, or a description, so a developer can reproduce it.' };
    const origin = ORIGIN_LINE[input.origin] ? input.origin : 'unknown';
    const sev = severity ? `Severity: ${severity}.${severityReason ? ` ${severityReason}` : ''}` : severityReason ? `Severity: ${severityReason}` : '';
    const body = [description, steps.length ? `Steps to reproduce:\n${steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}` : '', expected ? `Expected: ${expected}` : '', actual ? `Actual: ${actual}` : '',
      [environment ? `Environment: ${environment}` : '', build ? `Build: ${build}` : ''].filter(Boolean).join('\n'), rootCause ? `Root cause: ${rootCause}` : '', ORIGIN_LINE[origin](key, originNote), sev, `Found while testing ${key}.`].filter(Boolean).join('\n\n');
    if (body.length > BODY_MAX) return { ok: false, error: `The bug's body would have ${body.length} characters; Jira takes ${BODY_MAX}. Nothing was cut: shorten the longest fields and propose it again.` };
    if (LOCAL_PATH.test(`${summary}\n${body}`)) return { ok: false, error: 'The bug has a local file path in its text, which nobody else can open. Name evidence in "evidence" (it is attached) and keep paths out of the text.' };
    const { out: attachments, refused } = dp.attach ? vetAttachments(evidence, project, path.join(dir, pid, 'out')) : { out: [], refused: evidence.map((x) => ({ name: clip(path.basename(x), 200), why: 'the project does not attach evidence' })) };
    const defect = { type: dp.issueType, summary, body, parent: dp.mode === 'subtask' ? key : null, labels: dp.labels, link: dp.mode === 'subtask' ? null : dp.linkType, by: 'assistant', origin, severity: severity || null, ...(defectId ? { defect: defectId } : {}), attachments, at: madeAt ?? now() };
    // with the bug permission on, these still make it wait for a person
    const n = defectNo(defectId); const twin = filedUnder(t0, n, () => recordOf({ repo: project.repo, key }, n)); const shares = n && t0.state === 'awaiting-approval' && (t0.draft?.defects ?? []).some((x) => defectNo(x.defect) === n && !sameTitle(x.summary, summary));
    const last = t0.runs?.at(-1); const doubt = bugDoubts({ repo: project.repo, key, run: last ? { since: beganAt(t0, last), until: last.endedAt ?? null } : null, attached: attachments, disclose: pr.comments.disclose });
    const hold = twin ? `${n} was already filed from this ticket as ${twin.key}.` : shares ? `Another bug of this draft names ${n} too: one confirmation is for one bug.` : dp.attach && refused.length ? 'Evidence it names could not be attached.' : doubt({ id: defectId, title: summary, body }); // a proposed bug needs the independent confirmation a run's bug does
    if (hold) defect.hold = hold;
    markBug(defect, knownIn(project));
    let out = null;
    update(pid, (st) => {
      const t = st.tickets[key];
      if (!t) { out = { ok: false, error: `${key} is gone` }; return; }
      if (t.state === 'awaiting-approval' && t.draft) {
        const same = (t.draft.defects ?? []).find((x) => x.summary.toLowerCase() === summary.toLowerCase()) ?? (t.draft.dropped ?? []).find((x) => x.unsure && sameTitle(x.summary, summary));
        if (same) { out = { ok: true, already: true }; return; }
        if ((t.draft.defects ?? []).length >= 20) { out = { ok: false, error: 'The draft already holds 20 bugs; the owner reviews those first.' }; return; }
        (t.draft.defects ??= []).push(defect);
      } else if (SETTLED.includes(t.state)) {
        t.draft = { text: null, defects: [defect], attachments: [], move: null, pr: null, warnings: [], notes: [], verdict: null, summary: 'Review each bug, edit it or leave it out, then post: they are all filed together, nothing before.', bugs: [], at: now(), runId: null, stage: t.stage ?? 'main', stageName: t.stageName ?? stage.name, by: 'assistant', prior: { state: t.state, draft: t.draft ?? null, error: t.error ?? null } };
        t.state = 'awaiting-approval'; t.error = null;
      } else { out = { ok: false, error: `${key} is ${t.state}; a bug cannot be proposed for it now.` }; return; }
      if (refused.length) t.draft.notes = [...(t.draft.notes ?? []), `Not attached to "${summary}": ${refusedText(refused)}`];
      t.draft.sha = draftSha(t.draft);
      out = { ok: true };
    });
    if (out?.already) return { ok: true, already: true, key, project: project.name, summary, waiting: load(pid).tickets[key]?.draft?.defects?.length ?? 0, attached: [], refused: [] };
    if (!out?.ok) return out ?? { ok: false, error: 'Not proposed' };
    return { ok: true, key, project: project.name, summary, type: dp.issueType, parent: defect.parent, link: defect.link, attached: attachments.map((a) => a.name), refused: refused.map((x) => `${x.name} (${x.why})`), waiting: load(pid).tickets[key].draft.defects.length };
  }

  return {
    // every project's secret values, to take them out of a text that is no project's own; never shown
    secretsKnown: (unread) => projects.all().projects.flatMap((p) => { const k = knownIn(p); unread.push(...k.unread); return k; }),
    // busy: the ticket that is tested, or whose result is being looked at or sent (for src/keep-awake.js)
    poll, run, ask, tick, propose, request: requests.ask, decideRequest: requests.decide, requestRefused: requests.refusedNote, requestUnread: requests.unread, leftovers: () => ready, busy: (pid) => live.get(pid)?.key ?? starting.get(pid) ?? [...inHand.keys()].find((k) => k.startsWith(`${pid}:`))?.slice(pid.length + 1) ?? null, isOn: (pid) => autoOn(pid),
    // The ticket assistant's place at the phones, for as long as one answer takes: the same lease, the same rules.
    desk(pid, key) {
      const project = projects.get(pid); if (!project) return { gate: null, env: {}, letGo: async () => {}, close: async () => {} }; let desk = null;
      const place = places.open(`assistant-${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`, { env: envOf(project), adb: phones.on() }); aside.add(place); const close = async () => { aside.delete(place); await place.end(); }; if (!phones.on()) return { gate: null, env: place.env, letGo: async () => {}, close };
      const open = () => { const id = `${key}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}-assistant`; update(pid, (st) => { if (st.tickets[key]) st.tickets[key].desk = id; }); return phones.open({ holder: id, place: { hold: place.hold, drop: place.drop, end: async () => {}, endNow() {} }, ticket: key, project: project.name, repo: project.repo, env: envOf(project) }); };
      return { env: place.env, close, gate: (command, x) => (desk ??= open()).gate(command, x), async letGo() { const d = desk; desk = null; await d?.letGo('the assistant answered'); } };
    },
    // the person's approval; it takes its turn with what is being filed on its own for the same ticket
    post: (pid, key, approvedSha) => inLine(`${pid}:${key}`, () => post(pid, key, approvedSha)),
    resume: goOn,
    // a message from the owner for a finished run: the run's own session continues with it and ends with a new draft
    followUp: (pid, key, note) => { const body = String(note ?? '').trim(); if (!body) return Promise.resolve({ ok: false, error: 'The message is empty' }); return run(pid, key, { resume: true, note: body }); },
    // masks the project's secrets in text Test Lab passes on (the ticket assistant's context)
    maskFor: (pid) => { const p = projects.get(pid); return p ? masker(secretsOf(p)) : (x) => x; },
    status(pid) {
      const st = load(pid); const slot = live.get(pid); const project = projects.get(pid);
      const order = { 'needs-you': 0, 'awaiting-approval': 1, running: 2, posting: 2, queued: 3, failed: 4, interrupted: 4, posted: 5, rejected: 6, removed: 7, skipped: 8 };
      const co = autoOf(project); const on = co ? !!co.on : !!st.on; const line = lineUp(pid, co, on);
      return { on: co ? co.on : !!st.on, auto: co, lastPoll: st.lastPoll, lastError: st.lastError, checks: checksState(project), active: slot ? { key: slot.key, runId: slot.runId, requests: [...slot.requests.values()].map((x) => ({ ...x, id: `${slot.runId}:${x.id}` })) } : null, // named as they are once the run is set aside: an answer finds its own run, and only that
        stages: project ? allStages(project).map((x) => ({ id: x.id, name: x.name, purpose: x.purpose, here: x.here })) : [],
        tickets: Object.values(st.tickets).map((t) => ({ ...t, target: project ? runTarget(project, t, stageOf(project, t.stage ?? 'main')) : null, tested: project && FINISHED_STATES.includes(t.state) ? testedOf(project, t) : null, out: outFiles(t), hold: holdSaid(project, t), ...(t.state === 'queued' ? { turn: turnOf(pid, t, line, co, on, slot) } : {}), ...recovery(pid, t) })).sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9) || String(b.queuedAt).localeCompare(String(a.queuedAt))) };
    },
    auto: (pid) => autoOf(projects.get(pid)),
    // the first ticket in the queue that is tested without another click, or null (for src/keep-awake.js)
    waits: (pid) => { const on = autoOn(pid); return Object.values(load(pid).tickets).find((t) => t.state === 'queued' && (on || t.asked))?.key ?? null; },
    // the first waiting ticket that needs a phone: { key, phone: whether one is connected }, or null (for src/health.js)
    async phoneWait(pid) {
      const project = projects.get(pid); if (!project || !phones.on()) return null; const on = autoOn(pid);
      for (const t of Object.values(load(pid).tickets)) { if (t.state !== 'queued' || !(on || t.asked)) continue; const need = needFor(project, t, stageOf(project, t.stage ?? 'main')); if (need) return { key: t.key, phone: !phones.off(need.phones, await phones.adb()) }; }
      return null;
    },
    setOn(pid, on) { update(pid, (st) => { st.on = !!on; }); try { onAutoRun(pid, !!on); } catch { /* information only */ } if (on) tick(); return { ok: true }; },
    events(pid, runId) { if (!/^[A-Z][A-Z0-9]+-\d+-[a-z0-9]+$/.test(String(runId))) return []; try { return fs.readFileSync(eventsFile(pid, runId), 'utf8').split('\n').filter(Boolean).slice(-1500).map((l) => JSON.parse(l)); } catch { return []; } },
    send(pid, text) { const slot = live.get(pid); return slot?.handle?.send(String(text).slice(0, 8000)) ? { ok: true } : { ok: false, error: 'No run is in progress' }; },
    answer(pid, id, payload) {
      const slot = live.get(pid); const mine = slot && String(id).startsWith(`${slot.runId}:`); const raw = mine ? String(id).slice(slot.runId.length + 1) : id;
      if (mine && slot.parked) return slot.finished.then(() => answerParked(pid, String(id), payload)); // it is being set aside at this moment: the answer goes with it
      if (mine && slot.stopped) return { ok: false, error: 'This run is stopping; it did not get the answer' };
      return slot?.handle?.answer(raw, payload) ? { ok: true } : answerParked(pid, String(id), payload);
    },
    // stop: the running ticket's run, or (with a key) a paused ticket, which then can no longer be continued
    async stop(pid, key = null) {
      const slot = live.get(pid);
      if (key && slot?.key !== key) {
        const t = load(pid).tickets[key]; if (t?.state !== 'paused' && !t?.parked && !(t?.state === 'queued' && t.wait?.resume)) return { ok: false, error: `${key} is not running or paused` };
        update(pid, (st) => { const x = st.tickets[key]; x.state = 'stopped'; x.error = 'Stopped by you.'; delete x.parked; delete x.wait; delete x.asked; delete x.askedAt; x.tried = null; }); return { ok: true };
      }
      if (!slot) return { ok: false, error: 'No run is in progress' }; slot.unanswered ||= slot.requests.size > 0; slot.stopped = 'stop'; await slot.handle.stop(); return { ok: true };
    },
    // pause: the same as stop for the engine, but the ticket stays resumable in the run's session
    async pause(pid) { const slot = live.get(pid); if (!slot) return { ok: false, error: 'No run is in progress' }; slot.unanswered ||= slot.requests.size > 0; slot.stopped = 'pause'; await slot.handle.stop(); return { ok: true }; },
    editDraft(pid, key, text) { const body = String(text ?? '').trim(); if (!body) return { ok: false, error: 'The comment is empty' }; if (body.length > 30000) return { ok: false, error: `The comment has ${body.length} characters; Jira takes 30000.` }; return changeDraft(pid, key, (d) => { if (d.text == null) return false; d.text = body; d.edited = true; return true; }); },
    // "don't file" sets a bug aside; "restore" puts it back where it was in the list
    dropDefect(pid, key, i) { return changeDraft(pid, key, (d) => { if (!d.defects?.[i]) return false; (d.dropped ??= []).push({ ...d.defects.splice(i, 1)[0], was: i }); return true; }); },
    restoreDefect(pid, key, j) { return changeDraft(pid, key, (d) => { if (!d.dropped?.[j]) return false; const { was, ...x } = d.dropped.splice(j, 1)[0]; (d.defects ??= []).splice(Math.min(Number.isInteger(was) ? was : Infinity, d.defects.length), 0, x); return true; }); },
    dropDefectAttachment(pid, key, i, j) { return changeDraft(pid, key, (d) => { const x = d.defects?.[i]; if (!x?.attachments?.[j]) return false; x.attachments.splice(j, 1); return true; }); },
    // the owner's own words for a defect before it is filed: its one-line summary and its body
    editDefect(pid, key, i, { summary, body } = {}) {
      const sm = String(summary ?? '').trim().replace(/\s+/g, ' '); const bd = String(body ?? '').trim();
      if (!sm || !bd) return { ok: false, error: 'A bug needs a summary and a body' };
      if (sm.length > LIMITS.summary) return { ok: false, error: `The summary has ${sm.length} characters; Jira takes ${LIMITS.summary}.` };
      if (bd.length > BODY_MAX) return { ok: false, error: `The body has ${bd.length} characters; Jira takes ${BODY_MAX}.` };
      return changeDraft(pid, key, (d) => { const x = d.defects?.[i]; if (!x) return false; x.summary = sm; x.body = bd; x.edited = true; return true; });
    },
    // a file the owner adds from the Evidence tab: the same rules as a run's evidence (inside the project or the
    // run's folders, an evidence type, a sane size); it changes the fingerprint like any edit
    retryPost,
    attachFile(pid, key, file) {
      const project = projects.get(pid); if (!project) return { ok: false, error: 'No such project' };
      const { out, refused } = vetAttachments([String(file ?? '')], project, path.join(dir, pid, 'out'));
      if (!out.length) return { ok: false, error: `Not attached: ${refused[0]?.name ?? 'the file'} (${refused[0]?.why ?? 'not a file'})` };
      let dup = false;
      const r = changeDraft(pid, key, (d) => { if ((d.attachments ??= []).some((x) => x.path === out[0].path)) { dup = true; return false; } d.attachments.push(out[0]); return true; });
      return dup ? { ok: false, error: `${out[0].name} is already attached` } : r;
    },
    dropAttachment(pid, key, i) { return changeDraft(pid, key, (d) => { if (!d.attachments?.[i]) return false; d.attachments.splice(i, 1); return true; }); },
    // "don't post": a draft of the assistant's own bugs puts the ticket back where it was, with its run's draft
    // "don't post": nothing more is sent; bugs already filed from the draft one at a time stay in the ticket's record
    reject(pid, key) { let ok = false; update(pid, (st) => { const t = st.tickets[key]; if (t?.state !== 'awaiting-approval') return; ok = true; closeDraft(t, { state: 'rejected' }); }); return { ok }; },
    // a ticket from a saved filter, put in the queue by hand, for the main stage
    async enqueue(pid, key) { const r = await putInQueue(pid, key); if (r.ok) tick(); return r; },
    // remove from the queue (the waiting slot only, never a run): a ticket queued by hand that never ran is forgotten; one
    // with a past keeps its record and leaves the queue, as one that left the status does (a Jira check does not requeue it)
    dequeue(pid, key) { let ok = false; update(pid, (st) => { const t = st.tickets[key]; if (t?.state !== 'queued' || live.get(pid)?.key === key || starting.get(pid) === key) return; if (!t.runs?.length && t.manual && !t.requests?.length) delete st.tickets[key]; else { t.state = 'removed'; t.manual = false; delete t.wait; delete t.asked; delete t.askedAt; } ok = true; }); return ok ? { ok: true } : { ok: false, error: 'That ticket is not waiting in the queue' }; },
    requeue(pid, key) { let ok = false; update(pid, (st) => { const t = st.tickets[key]; if (t && !['running', 'needs-you', 'posting'].includes(t.state)) { t.state = 'queued'; t.queuedAt = now(); t.error = null; delete t.wait; t.tried = null; ok = true; } }); if (ok) tick(); return { ok }; },
    close() { saved(); closed = true; clearInterval(timer); for (const x of aside) x.endNow(); phones.closeNow(); for (const slot of live.values()) { slot.guard?.stop(); slot.handle?.stop().catch(() => {}); } },
  };
}

module.exports = { createPipeline, inHandOf, runTarget, testedOf, outFiles, runPrompt, sha, draftSha, commentWarnings, leadWithVerdict, verdictLineOf, limitTurn };
