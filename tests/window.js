// Drives the product mode in a real window against the stand-in Jira and the scripted engine.
// Each step is a harness in tests/window/; they share one fresh user-data folder, in order. Run: npm run test:window
delete process.env.CLAUDE_CONFIG_DIR; // the app under test gets a home of its own; Claude Code's folder is in it
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path');
const root = path.join(__dirname, '..');
// Removed at the end: a pass leaves nothing, the last three failures stay (TEST_LAB_KEEP=1 keeps the screenshots of a pass)
const temp = require('./temp.js'); temp.sweep(); let app = null; let stopping = false;
const T = temp.own('window', { keep: true, onStop: () => new Promise((r) => { stopping = true; if (!app || app.exitCode !== null || app.signalCode) { r(); return; } app.once('exit', r); app.kill('SIGKILL'); }) }); // a real path: a session's folder is recorded as one
fs.mkdirSync(path.join(T, 'shots'));
const repo = path.join(T, 'prod1', 'repo'); fs.mkdirSync(repo, { recursive: true });
fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'web-shop', scripts: { 'db:seed': 'node seed.js' }, devDependencies: { '@playwright/test': '^1.62.0' } }));
// an untracked per-environment file: discovery may read its address, never its other values
fs.writeFileSync(path.join(repo, '.env.staging'), 'STAGING_URL=https://staging.shop.example.test\nADMIN_PASSWORD=window-env-secret\n');
fs.writeFileSync(path.join(repo, 'playwright.config.ts'), "export default { use: { baseURL: 'https://staging.shop.example.test' } }");
// an Achilles run folder for SHOP-101, as the orchestrator leaves it: the ticket assistant must read its report
const qa = path.join(repo, '.achilles', 'runs', 'qa-fixture1'); fs.mkdirSync(path.join(qa, 'reports'), { recursive: true }); fs.mkdirSync(path.join(qa, 'evidence'), { recursive: true });
fs.writeFileSync(path.join(qa, 'resume.json'), JSON.stringify({ run: 'qa-fixture1', workflow: 'verify-change', ticket: 'SHOP-101', plan: ['reproduce', 'review'], next: 'hand back', open_questions: [] }));
fs.writeFileSync(path.join(qa, 'progress.json'), JSON.stringify({ step: 'review', done: ['reproduce'] }));
fs.writeFileSync(path.join(qa, 'reports', 'repro-f1.md'), 'The basket total drops the delivery fee after a coupon (reproduced twice, signed in with hunter2-fixture).\n\nSteps: add item, apply SAVE10, open checkout.\n');
fs.writeFileSync(path.join(qa, 'evidence', 'checkout.webm'), 'x');
// SHOP-101's spec: one test with its steps recorded (Achilles TB-I5 annotations), one written before that (captions
// only), one with neither
fs.mkdirSync(path.join(repo, 'tests', 'e2e'), { recursive: true });
fs.writeFileSync(path.join(repo, 'tests', 'e2e', 'shop-101.spec.ts'), [
  "import { test } from './fixtures/base';",
  "test('TCSH-000101 · the delivery fee stays in the total after a code', {",
  "  annotation: [",
  "    { type: 'step', description: 'Add one item to the basket and apply the code \"SAVE10\"' },",
  "    { type: 'step', description: 'Open checkout' },",
  "    { type: 'expected', description: 'The total is the subtotal minus the discount plus the delivery fee' },",
  "  ],",
  "}, async ({ steps }) => { await steps.verifyPresence('total', 'CheckoutPage'); });",
  "test('TCSH-000102 · removing the code restores the total', async ({ steps, caption }) => {",
  "  await caption('Step 1: Open the basket');",
  "  await caption('Step 2: Remove the code');",
  "});",
  "test('TCSH-000103 · the code field accepts lower case', async ({ steps }) => { await steps.verifyPresence('codeInput', 'BasketPage'); });",
  '',
].join('\n'));
fs.writeFileSync(path.join(repo, '.env.example'), 'APP_URL=https://staging.shop.example.test\nADMIN_EMAIL=\nADMIN_PASSWORD=\n');
// A stand-in program for the app to start. Windows cannot start a .js file, so there it gets an npm-style .cmd shim,
// which the app resolves to node and the script it names, like any npm-installed program.
function standIn(script) {
  const file = path.join(__dirname, script);
  if (process.platform !== 'win32') return file;
  const dir = path.join(T, 'bin', path.basename(script, '.js')); fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(file, path.join(dir, script));
  const shim = path.join(dir, 'claude.cmd'); fs.writeFileSync(shim, `@node "%~dp0\\${script}" %*\r\n`);
  return shim;
}
// On macOS the app is a Dock app until its own code runs. Test runs start from a copy-on-write clone of the Electron
// bundle marked LSUIElement, so it is never a Dock or ⌘Tab app, not even while it launches. TEST_LAB_SHOW_WINDOW=1 skips this.
function electronBin() {
  const bin = require('electron');
  if (process.platform !== 'darwin' || process.env.TEST_LAB_SHOW_WINDOW === '1') return bin;
  try {
    const app = bin.slice(0, bin.indexOf('.app/') + 4); const copy = path.join(T, 'electron', path.basename(app));
    fs.mkdirSync(path.dirname(copy));
    spawnSync('/bin/cp', ['-Rc', app, path.dirname(copy)]); // APFS clone: instant, no extra space
    const plist = path.join(copy, 'Contents', 'Info.plist');
    const text = fs.readFileSync(plist, 'utf8');
    // its own bundle id too, so a test run never registers as the owner's Test Lab (notifications, Launch Services)
    const marked = (text.includes('<key>LSUIElement</key>') ? text : text.replace(/<dict>/, '<dict>\n\t<key>LSUIElement</key>\n\t<true/>'))
      .replace(/(<key>CFBundleIdentifier<\/key>\s*<string>)[^<]*(<\/string>)/, '$1com.civitas-cerebrum.testlab.windowcheck$2');
    if (marked !== text) fs.writeFileSync(plist, marked);
    const out = path.join(copy, bin.slice(app.length));
    if (fs.existsSync(out)) return out;
  } catch { /* fall back to the shared bundle: the app still hides itself once its code runs */ }
  return bin;
}
(async () => {
  const jira = await require('./jira-stub.js')();
  const electron = electronBin();
  let failed = false;
  // the console check reads sessions from a throwaway folder with one stand-in coordinator, never the real ~/.claude/jobs
  // (HOME as well, see appHome below)
  const fakeHome = path.join(T, 'home'); const job = 'c0ffee12';
  fs.mkdirSync(path.join(fakeHome, '.claude', 'jobs', job), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, '.claude', 'jobs', job, 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-000000000001', cwd: repo, name: 'fake loop', state: 'working' }));
  const tuiBin = standIn('fake-claude-tui.js');
  const extra = { studio: { TEST_LAB_LEGACY_SETUP: '1' }, setup: { TEST_LAB_USERDATA: path.join(T, 'userdata-setup') }, console: { TEST_LAB_SESSIONS_HOME: fakeHome, TEST_LAB_COORDINATOR_JOB: job, TEST_LAB_CLAUDE_BIN: tuiBin, TEST_LAB_TUI_LOG: path.join(T, 'tui-sizes.log'), TEST_LAB_TUI_KEYS: path.join(T, 'tui-keys.log'), TEST_LAB_TERMINAL_BIN: standIn('fake-terminal.js'), TEST_LAB_TERMINAL_LOG: path.join(T, 'terminal.log') } };
  // The persistent coordinator, three launches against the stand-in claude, each with its own sessions folder and log:
  //   coordinator          nothing remembered: one is started in ready mode (the shared data folder: studio made a project)
  //   coordinator-continue a stopped coordinator is remembered: it is continued, no new one is started
  //   coordinator-stopped  the person stopped it: nothing is started
  //   coordinator-left     Test Lab was killed between the stop and the start of a restart, keep running off: said once
  //   coordinator-attached the person attaches a loop they started: auto-run asks and shows it, Test Lab never restarts it
  //   coordinator-adopted  the person's own stopped loop, found but not started by Test Lab: never continued
  const coHome = (name, stoppedJob) => {
    const home = path.join(T, `home-${name}`); fs.mkdirSync(path.join(home, '.claude', 'jobs'), { recursive: true });
    if (stoppedJob) { fs.mkdirSync(path.join(home, '.claude', 'jobs', stoppedJob), { recursive: true }); fs.writeFileSync(path.join(home, '.claude', 'jobs', stoppedJob, 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-0000000000c0', cwd: repo, name: 'QA Loop', state: 'stopped', updatedAt: '2026-12-17T10:00:00Z' })); }
    return home;
  };
  const coData = (name, files) => { const d = path.join(T, `userdata-${name}`); fs.mkdirSync(d, { recursive: true }); for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(d, f), JSON.stringify(v)); return d; };
  // Claude Code's trust record (a stand-in ~/.claude.json): everything under the test folder is trusted, except in the
  // trust checks, where the coordinator's own folder is not yet (plan B)
  const trustFile = (name, dirs) => { const f = path.join(T, `claude-${name}.json`); fs.writeFileSync(f, JSON.stringify({ projects: Object.fromEntries(dirs.map((d) => [d, { hasTrustDialogAccepted: true }])) })); return f; };
  const allTrusted = trustFile('all', [T]);
  const coEnv = (name, o) => ({ TEST_LAB_CLAUDE_CONFIG: allTrusted, TEST_LAB_CLAUDE_BIN: tuiBin, TEST_LAB_LETS_CODE_BIN: standIn('fake-lets-code.js'), TEST_LAB_LETS_CODE_LOG: path.join(T, `lets-code-${name}.log`), TEST_LAB_WORKSPACE: repo, TEST_LAB_HEALTH_MS: '700', TEST_LAB_CLAUDE_LOG: path.join(T, `claude-${name}.log`), TEST_LAB_COORD_CASE: name, ...o });
  Object.assign(extra, {
    coordinator: coEnv('start', { TEST_LAB_SESSIONS_HOME: coHome('start') }),
    'coordinator-continue': coEnv('continue', { TEST_LAB_SESSIONS_HOME: coHome('continue', 'c0c0c0c0'), TEST_LAB_USERDATA: coData('continue', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true } }) }),
    'coordinator-trust': coEnv('trust', { TEST_LAB_CLAUDE_CONFIG: (() => { const f = path.join(T, 'claude-trust.json'); fs.writeFileSync(f, JSON.stringify({ numStartups: 3, theme: 'dark', projects: { [path.join(T, 'elsewhere')]: { allowedTools: ['Read'], hasTrustDialogAccepted: true } }, oauthAccount: { emailAddress: 'someone@example.com' } }, null, 2)); return f; })(), TEST_LAB_SESSIONS_HOME: (() => { const h = coHome('trust'); fs.writeFileSync(path.join(h, 'fail-start'), 'Error: this Claude Code is too old for background sessions; run claude update'); return h; })(), TEST_LAB_USERDATA: coData('trust', {}) }),
    'coordinator-refused': coEnv('refused', { TEST_LAB_SESSIONS_HOME: (() => { const h = coHome('refused'); fs.writeFileSync(path.join(h, 'refuse-trust'), ''); return h; })(), TEST_LAB_USERDATA: coData('refused', {}) }),
    // a configured project (the studio step's data, copied when the step starts) and the data folder not trusted yet
    'coordinator-project': coEnv('project', { TEST_LAB_CLAUDE_CONFIG: trustFile('project', []), TEST_LAB_SESSIONS_HOME: coHome('project'), TEST_LAB_USERDATA: path.join(T, 'userdata-project') }),
    'coordinator-allow': coEnv('allow', { TEST_LAB_CLAUDE_CONFIG: trustFile('allow', []), TEST_LAB_SESSIONS_HOME: coHome('allow'), TEST_LAB_USERDATA: coData('allow', {}) }),
    // a git checkout inside the (trusted) test folder, as on the live machine
    'coordinator-git': coEnv('git', { TEST_LAB_WORKSPACE: (() => { const w = path.join(T, 'ws-b', 'git-ws'); fs.mkdirSync(path.join(w, '.git'), { recursive: true }); return w; })(), TEST_LAB_SESSIONS_HOME: coHome('git'), TEST_LAB_USERDATA: coData('git', {}) }),
    instance: { TEST_LAB_USERDATA: (() => { const d = path.join(T, 'userdata-instance'); fs.mkdirSync(d, { recursive: true }); return d; })() },
    'coordinator-adopted': coEnv('adopted', { TEST_LAB_SESSIONS_HOME: coHome('adopted', 'c0c0c0c0'), TEST_LAB_USERDATA: coData('adopted', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop' } }) }),
    'coordinator-attached': coEnv('attached', { TEST_LAB_USERDATA: path.join(T, 'userdata-attached'), TEST_LAB_SESSIONS_HOME: (() => {
      const h = coHome('attached'); const put = (id, o) => { fs.mkdirSync(path.join(h, '.claude', 'jobs', id), { recursive: true }); fs.writeFileSync(path.join(h, '.claude', 'jobs', id, 'state.json'), JSON.stringify({ cwd: repo, updatedAt: '2026-12-17T10:00:00Z', ...o })); };
      put('a77ac4ed', { sessionId: '00000000-0000-4000-8000-0000000000a7', name: 'My loop', state: 'idle' }); put('0dd0b0b0', { sessionId: '00000000-0000-4000-8000-0000000000b0', name: 'elsewhere loop', state: 'idle', cwd: path.join(T, 'unrelated') }); return h; })() }),
    'coordinator-stopped': coEnv('stopped', { TEST_LAB_SESSIONS_HOME: coHome('stopped', 'c0c0c0c0'), TEST_LAB_USERDATA: coData('stopped', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true }, 'coordinator-settings.json': { keepRunning: true, watcher: false, stoppedByUser: true } }) }),
    'coordinator-left': coEnv('left', { TEST_LAB_SESSIONS_HOME: coHome('left', 'c0c0c0c0'), TEST_LAB_USERDATA: coData('left', { 'coordinator.json': { job: 'c0c0c0c0', name: 'QA Loop', owned: true }, 'coordinator-settings.json': { keepRunning: false, watcher: false, stoppedByUser: false, restarting: { job: 'c0c0c0c0', name: 'QA Loop', at: '2026-12-17T10:00:00Z' } } }) }),
  });
  // the guided setup, on a computer of its own; the second launch goes on where the first one was closed
  const guided = { ...require('./window/guided-fixture.js').make(T), TEST_LAB_CLAUDE_BIN: tuiBin }; Object.assign(extra, { guided, 'guided-again': { ...guided, TEST_LAB_GUIDED_AGAIN: '1' }, 'guided-phone': { ...require('./window/guided-fixture.js').make(T, { phone: true }), TEST_LAB_CLAUDE_BIN: tuiBin } });
  // every other step reads sessions from an empty throwaway folder, never the real ~/.claude/jobs
  const emptyHome = path.join(T, 'home-empty'); fs.mkdirSync(path.join(emptyHome, '.claude', 'jobs'), { recursive: true });
  // the app's own HOME is a throwaway too, so nothing in a check can resolve to the owner's ~/Library or ~/.claude (the real
  // keychain, which a changed HOME would miss, is not used: see --use-mock-keychain)
  const appHome = path.join(T, 'home-app'); fs.mkdirSync(path.join(appHome, 'Library', 'Application Support'), { recursive: true });
  const only = process.argv.slice(2); // e.g. node tests/window.js console
  // the coordinator step tests the no-double-work check on the project the studio step makes
  if ((only.includes('coordinator') || only.includes('coordinator-project') || only.includes('coordinator-attached')) && !only.includes('studio')) only.unshift('studio');
  if (['restart', 'search', 'jql', 'settings', 'console', 'posted', 'permissions', 'rules', 'auto-run', 'setup-health', 'inbox', 'drafts', 'slips'].some((x) => only.includes(x)) && !only.includes('studio')) only.unshift('studio'); // they use the project the studio check builds (each runs alone)
  if (only.includes('guided-again') && !only.includes('guided')) only.unshift('guided');
  const STEPS = ['studio', 'restart', 'search', 'jql', 'setup', 'settings', 'permissions', 'rules', 'auto-run', 'setup-health', 'inbox', 'drafts', 'slips', 'console', 'posted', 'coordinator', 'coordinator-continue', 'coordinator-adopted', 'coordinator-stopped', 'coordinator-left', 'coordinator-trust', 'coordinator-refused', 'coordinator-project', 'coordinator-attached', 'coordinator-allow', 'coordinator-git', 'guided', 'guided-again', 'guided-phone', 'instance'];
  // --use-mock-keychain: a test launch never asks the real macOS keychain (a fresh install's bundle has no access to it,
  // and a hidden window can never answer its prompt); safeStorage still encrypts, with a test key
  for (const step of STEPS.filter((x) => !only.length || only.includes(x))) {
    const harness = step.startsWith('coordinator') ? 'coordinator' : step.startsWith('guided') ? 'guided' : step;
    // on Windows a window never shown gets no wheel input: the studio step (wheel checks 8r, 8t) shows it, without focus
    if (process.platform === 'win32' && step === 'studio') extra.studio = { ...(extra.studio ?? {}), TEST_LAB_SHOW_WINDOW: '1' };
    // a ticket posted by an earlier build (tests/window/posted-fixture.js), in a copy of the studio step's data, with a
    // stand-in coordinator that is waiting for an answer
    if (step === 'posted') {
      const to = path.join(T, 'userdata-posted'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— posted\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      require('./window/posted-fixture.js').seed(to, repo);
      const home = path.join(T, 'home-posted'); const pj = 'c0ffee57'; fs.mkdirSync(path.join(home, '.claude', 'jobs', pj), { recursive: true });
      fs.writeFileSync(path.join(home, '.claude', 'jobs', pj, 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-000000000057', cwd: repo, name: 'fake loop', state: 'working', needs: 'reply to a Zephyr access check? <b>not bold</b>' }));
      extra.posted = { ...extra.console, TEST_LAB_USERDATA: to, TEST_LAB_SESSIONS_HOME: home, TEST_LAB_COORDINATOR_JOB: pj, TEST_LAB_TUI_LOG: path.join(T, 'tui-posted.log'), TEST_LAB_TUI_KEYS: path.join(T, 'tui-keys-posted.log') };
    }
    // the inbox, drafts and slips steps: each its own copy of the project, with a busy day's tickets; a question may be set aside soon
    if (['inbox', 'drafts', 'slips'].includes(step)) {
      const to = path.join(T, `userdata-${step}`); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log(`— ${step}\n[h] FAILED the studio step left no project to copy (see the studio step above)`); failed = true; continue; }
      const fx = require('./window/inbox-fixture.js'); fx.issues(jira); fx.seed(to, repo, { twins: step === 'slips' }); extra[step] = { TEST_LAB_USERDATA: to, TEST_LAB_AUTORUN_TIMING: JSON.stringify({ tick: 1000, park: 600_000 }) };
    }
    // the permissions step works on its own copy of the studio step's project
    if (step === 'permissions') {
      const to = path.join(T, 'userdata-permissions'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— permissions\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      // as an earlier Test Lab left it: automatic posting on, a draft waiting, no permissions yet; the team reports bugs in the comment
      const pf = path.join(to, 'projects.json'); const pj = JSON.parse(fs.readFileSync(pf, 'utf8')); for (const p of pj.projects) { delete p.workflow.permissions; p.workflow.posting = 'auto'; p.notes = '[fake:fail] [fake:confirmed]'; p.stages = []; p.agent = { ...p.agent, autonomy: 'autonomous' }; p.workflow.posts = { comment: true, defects: true, move: true, pr: false }; p.workflow.onFail = 'Rework'; p.practices.defects = { ...p.practices.defects, mode: 'comment', issueType: 'Rework' }; } fs.writeFileSync(pf, JSON.stringify(pj));
      const vf = path.join(to, 'vault.json'); const v = JSON.parse(fs.readFileSync(vf, 'utf8')); for (const k of Object.keys(v)) if (k.startsWith('permissions:')) delete v[k]; fs.writeFileSync(vf, JSON.stringify(v));
      extra.permissions = { TEST_LAB_USERDATA: to };
    }
    // the project's own rules and checks: its own copy of the project, with a folder that has some
    if (step === 'rules') {
      const to = path.join(T, 'userdata-rules'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— rules\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      const own = path.join(T, 'rules', 'repo'); const put = (f, x) => { const at = path.join(own, f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof x === 'string' ? x : JSON.stringify(x)); };
      put('CLAUDE.md', '# Rules\n\nNever order twice.\n'); put('playwright.config.ts', ''); put('scripts/orders.json', { specs: ['uk/pay.spec.ts'] }); put('.claude/settings.json', { permissions: { allow: ['Bash(*)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/gates/hooks/order.cjs # <b>bold</b>' }] }] } });
      put('lists/extra.txt', 'x'); put('gates/hooks/order.cjs', "const fs = require('fs'); const root = process.env.CLAUDE_PROJECT_DIR; fs.writeFileSync(root + '/ran.log', 'ran'); JSON.parse(fs.readFileSync(root + '/scripts/orders.json', 'utf8')); fs.readFileSync([root, ['li', 'sts'].join(''), ['ex', 'tra.txt'].join('')].join('/'));\nif (/--project=uk/.test(JSON.parse(fs.readFileSync(0, 'utf8')).tool_input.command)) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: '[orders] this places an order' } }));\n");
      const pf = path.join(to, 'projects.json'); const pj = JSON.parse(fs.readFileSync(pf, 'utf8')); for (const p of pj.projects) { p.repo = own; p.notes = '[fake:checks]'; p.stages = []; p.agent = { ...p.agent, autonomy: 'autonomous' }; } fs.writeFileSync(pf, JSON.stringify(pj)); fs.writeFileSync(path.join(to, 'rules-on.json'), JSON.stringify(pj.projects.map((p) => p.id))); /* on before; an older Test Lab dropped it */ extra.rules = { TEST_LAB_USERDATA: to };
    }
    // auto-run: its own copy of the project in its own workspace, one invented phone on a stand-in adb, and a coordinator
    // that is running already when Test Lab starts
    const asWas = Object.fromEntries(['SHOP-101', 'SHOP-102', 'SHOP-104'].map((k) => [k, { summary: jira.issues[k].fields.summary, status: { ...jira.issues[k].fields.status } }])); // this step's tickets, given back after it
    if (['auto-run', 'setup-health'].includes(step)) {
      const to = path.join(T, `userdata-${step}`); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log(`— ${step}\n[h] FAILED the studio step left no project to copy (see the studio step above)`); failed = true; continue; }
      const ws = path.join(T, step === 'auto-run' ? 'ws-auto' : 'ws-setup'); const home2 = path.join(ws, 'repo'); fs.mkdirSync(path.join(home2, 'tests', 'capabilities'), { recursive: true }); fs.writeFileSync(path.join(home2, 'playwright.config.ts'), ''); const PHONE = 'FAKE0PIXEL01'; fs.writeFileSync(path.join(home2, 'tests', 'capabilities', 'pixel.json'), JSON.stringify({ platformName: 'Android', 'appium:udid': PHONE })); fs.writeFileSync(path.join(T, `adb-${step}.txt`), `${PHONE}\tdevice\n`);
      const pf = path.join(to, 'projects.json'); const pj = JSON.parse(fs.readFileSync(pf, 'utf8')); pj.projects = pj.projects.slice(0, 1); for (const p of pj.projects) { delete p.workflow.permissions; p.repo = home2; p.workflow.jql = ''; p.workflow.trigger = ['Ready for QA']; p.workflow.types = ['Story', 'Bug']; p.notes = step === 'auto-run' ? '[fake:routine]' : '[fake:limit:8000]'; p.stages = []; p.agent = { ...p.agent, autonomy: 'autonomous' }; } pj.active = pj.projects[0].id; fs.writeFileSync(pf, JSON.stringify(pj)); fs.rmSync(path.join(to, 'projects'), { recursive: true, force: true });
      const vf = path.join(to, 'vault.json'); const v = JSON.parse(fs.readFileSync(vf, 'utf8')); for (const k of Object.keys(v)) if (k.startsWith('permissions:')) delete v[k]; fs.writeFileSync(vf, JSON.stringify(v)); fs.writeFileSync(path.join(to, 'coordinator.json'), JSON.stringify({ job: 'c0c0c0c0', name: 'QA Loop' }));
      const home = path.join(T, `home-${step}`); fs.mkdirSync(path.join(home, '.claude', 'jobs', 'c0c0c0c0'), { recursive: true }); fs.writeFileSync(path.join(home, '.claude', 'jobs', 'c0c0c0c0', 'state.json'), JSON.stringify({ sessionId: '00000000-0000-4000-8000-0000000000c1', cwd: ws, name: 'QA Loop', state: 'idle', updatedAt: new Date().toISOString() }));
      extra[step] = coEnv(step, { TEST_LAB_WORKSPACE: ws, TEST_LAB_SESSIONS_HOME: home, TEST_LAB_USERDATA: to, TEST_LAB_ADB: path.join(__dirname, 'fake-adb.js'), TEST_LAB_ADB_LIST: path.join(T, `adb-${step}.txt`), TEST_LAB_FAKE_PHONE: PHONE, TEST_LAB_AUTORUN_TIMING: JSON.stringify({ tick: 200, beat: 500, park: step === 'auto-run' ? 1500 : 600_000, backoff: [500, 1000, 2000] }) }); for (const k of Object.keys(asWas)) jira.issues[k].fields.status = { name: 'Ready for QA' }; jira.issues['SHOP-104'].fields.summary = `[Android] ${asWas['SHOP-104'].summary}`;
      if (step === 'setup-health') { fs.rmSync(path.join(to, 'coordinator.json')); fs.rmSync(path.join(home, '.claude', 'jobs', 'c0c0c0c0'), { recursive: true }); Object.assign(extra[step], { TEST_LAB_SETUP_FACTS: path.join(T, 'setup-facts.json'), TEST_LAB_SETUP_MS: '400' }); }
    }
    if (step === 'coordinator-attached') {
      const to = path.join(T, 'userdata-attached'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— coordinator-attached\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      fs.mkdirSync(path.join(repo, '.achilles', 'pipeline'), { recursive: true });
      // a ticket this project already posted, and one waiting in its queue
      for (const pid of fs.readdirSync(path.join(to, 'projects'))) { const f = path.join(to, 'projects', pid, 'state.json'); try { const st = JSON.parse(fs.readFileSync(f, 'utf8')); const base = { summary: 'fixture', status: 'In test', stage: 'main', runs: [], history: [], queuedAt: '2026-12-17T10:00:00Z' }; fs.writeFileSync(f, JSON.stringify({ ...st, on: true, tickets: { ...st.tickets, 'SHOP-150': { ...base, key: 'SHOP-150', state: 'posted' }, 'SHOP-160': { ...base, key: 'SHOP-160', state: 'queued' } } })); } catch { /* no state */ } }
    }
    // this project watches Jira itself: no QA pipeline in its checkout (an earlier step may have left the folder)
    if (step === 'coordinator-project') fs.rmSync(path.join(repo, '.achilles', 'pipeline'), { recursive: true, force: true });
    if (step === 'coordinator-project') { const to = path.join(T, 'userdata-project'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (f) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(f)) || f === path.join(T, 'userdata') });
      // the owner's case: the project watches Jira, so the project's status is what the header would show
      if (!fs.existsSync(path.join(to, 'projects'))) { console.log('— coordinator-project\n[h] FAILED the studio step left no project to copy (see the studio step above)'); failed = true; continue; }
      for (const pid of fs.readdirSync(path.join(to, 'projects'))) { const f = path.join(to, 'projects', pid, 'state.json'); try { fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), on: true })); } catch { /* no state */ } } }
    const r = await new Promise((resolve) => {
      const child = app = require('node:child_process').spawn(electron, ['--use-mock-keychain', `--user-data-dir=${extra[step]?.TEST_LAB_USERDATA ?? path.join(T, 'userdata')}`, root], { env: { ...process.env, HOME: appHome, T, TEST_LAB_CONFIG: path.join(T, 'no-config.json'), TEST_LAB_ENGINE: 'fake', TEST_LAB_JIRA_BASE: jira.url, TEST_LAB_HARNESS: path.join(__dirname, 'window', `${harness}.js`), TEST_LAB_SHOTS: path.join(T, 'shots'), TEST_LAB_USERDATA: path.join(T, 'userdata'), TEST_LAB_PIPELINE_NAME: 'none-here', TEST_LAB_NPM_REGISTRY: 'http://127.0.0.1:9', TEST_LAB_ADB: '', TEST_LAB_ASSISTANT_BIN: standIn('fake-claude.js'), TEST_LAB_SESSIONS_HOME: emptyHome, ...extra[step] } });
      let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
      child.on('exit', () => { if (!stopping) resolve(out); }); // told to stop: it ends there, with no verdict
    });
    // it quit with a run's question open: that data, as it is, for the restart step
    if (step === 'studio' && fs.existsSync(path.join(T, 'userdata', 'projects'))) {
      const to = path.join(T, 'userdata-restart'); fs.cpSync(path.join(T, 'userdata'), to, { recursive: true, filter: (x) => !/coordinat|Singleton|Cache|GPUCache|Local Storage|Session Storage/.test(path.basename(x)) || x === path.join(T, 'userdata') }); extra.restart = { TEST_LAB_USERDATA: to };
    }
    // the steps share the first one's data: none starts with a question another left open
    if (fs.existsSync(path.join(T, 'userdata', 'projects'))) for (const pid of fs.readdirSync(path.join(T, 'userdata', 'projects'))) { const f = path.join(T, 'userdata', 'projects', pid, 'state.json'); if (!fs.existsSync(f)) continue; const st = JSON.parse(fs.readFileSync(f, 'utf8')); for (const t of Object.values(st.tickets ?? {})) if (['running', 'needs-you'].includes(t.state)) { t.state = 'interrupted'; t.error = 'Test Lab was closed while this ran.'; } fs.writeFileSync(f, JSON.stringify(st)); }
    if (['auto-run', 'setup-health'].includes(step)) for (const [k, v] of Object.entries(asWas)) Object.assign(jira.issues[k].fields, v);
    const lines = r.split('\n').filter((l) => l.startsWith('[h]'));
    // that app was killed outright: what kept this computer awake must have gone with it
    const crashed = /^\[h\] 5 crash of (\d+)$/m.exec(r)?.[1]; if (crashed) { await new Promise((ok) => setTimeout(ok, 500)); const held = spawnSync('/usr/bin/pmset', ['-g', 'assertions'], { encoding: 'utf8' }).stdout.includes(`pid ${crashed}(`); lines.push(held ? '[h] FAILED the crashed app still keeps this computer awake' : '[h] 5b after the crash nothing of it keeps this computer awake'); }
    console.log(`— ${step}\n${lines.join('\n')}`);
    if (!lines.length || lines.some((l) => /FAILED|console Uncaught/.test(l))) failed = true;
  }
  jira.close();
  fs.rmSync(path.join(T, 'electron'), { recursive: true, force: true }); // the bundle clone goes in any case
  console.log(failed ? `WINDOW CHECKS FAILED (screenshots in ${path.join(T, 'shots')})` : 'all window checks passed');
  process.exit(failed ? 1 : 0);
})();
