// The one list the person sees: what is ready, what Test Lab would install or change (the exact commands, where, and
// what they change outside the project), what only the person can do, and the trial at the end. The approval is for this
// list and no other: its fingerprint covers every change on it, down to the lockfile an install follows.
'use strict';
const crypto = require('node:crypto'); const path = require('node:path'); const { shownOf, named } = require('./commands');
const sha = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const and = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '');
const few = (l, n = 4) => (l.length > n ? `${l.slice(0, n).join(', ')} and ${l.length - n} more` : and(l));
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const LINKS = { claude: 'https://claude.com/claude-code', node: 'https://nodejs.org/en/download', adb: 'https://developer.android.com/tools/releases/platform-tools' };

// What one approved step is, compared again right before it is carried out. Its commands are kept beside it: by then fewer
// of them may be needed (a browser that is there already), never another one.
const shaOf = (t) => sha([t.id, t.where, t.changes, t.backup, t.input ?? null]);
function buildPlan(f, { pid, repo, claudeDir, coordDir, dataDir, suggested = [] }) {
  const ready = []; const todo = []; const person = []; const ok = (id, title, detail = '') => ready.push({ id, title, detail });
  const settings = path.join(claudeDir, 'settings.json'); const plugins = path.join(claudeDir, 'plugins'); const copies = path.join(dataDir, 'guided-setup-backups');
  const add = (t) => { const x = { commands: [], needs: [], backup: [], where: null, detail: '', ...t }; x.shown = x.commands.map((c) => shownOf(c)); todo.push(x); return x; };
  const ask = (t) => person.push({ detail: '', ...t });
  const outside = (what) => `outside the project: ${what} (copy kept in ${copies})`;

  // Claude Code itself: installing, updating and signing in are the person's
  const c = f.claude ?? {};
  if (!c.installed) ask({ id: 'claude', title: 'Install Claude Code', detail: 'Install it, then sign in with "claude auth login".', link: LINKS.claude });
  else if (c.old) ask({ id: 'claude', title: 'Update Claude Code', detail: `Version ${c.version} is too old.`, command: 'claude update' });
  else if (!c.signedIn) ask({ id: 'claude', title: 'Sign in to Claude Code', detail: 'Run this in a terminal. Test Lab never signs in for you.', command: 'claude auth login' });
  else ok('claude', 'Claude Code', `${c.version ?? 'installed'}, signed in`);

  if (f.folder.exists) ok('folder', 'Exchange folder', f.folder.path);
  else if (coordDir) add({ id: 'folder', title: 'Make the exchange folder', detail: 'Where Test Lab and the coordinator pass files to each other.', where: coordDir, changes: ['a new folder, .testlab/coordination; in a git checkout, one line in .git/info/exclude keeps it out of git'] });

  const d = f.deps; const goodDeps = d.known && !d.missing.length;
  if (goodDeps) ok('deps', 'Dependencies', `${d.wanted} of ${d.wanted} installed`);
  else if (!d.known) ask({ id: 'deps', title: 'Install the project\'s dependencies', detail: `${repo} has no package.json Test Lab can read, so it does not know how.` });
  else if (!d.lock) ask({ id: 'deps', title: 'Install the project\'s dependencies', detail: `No lockfile in ${repo}, so Test Lab does not install: run this there yourself.`, command: 'npm install' });
  else if (!d.hasTool) ask({ id: 'deps', title: `Install ${d.tool === 'npm' ? 'Node.js' : d.tool}`, detail: `The project's ${d.lock} needs ${d.tool}, which was not found.`, ...(d.tool === 'npm' ? { link: LINKS.node } : { command: `npm install -g ${d.tool}` }) });
  else add({ id: 'deps', title: 'Install the project\'s dependencies', detail: `${few(d.missing)} ${d.missing.length === 1 ? 'is' : 'are'} missing or not the version in ${d.lock}.`, commands: [d.command], where: repo, input: d.steers, backup: d.achilles ? [settings, path.join(plugins, 'known_marketplaces.json'), path.join(plugins, 'installed_plugins.json')] : [],
    changes: ['node_modules, made new from the lockfile', 'runs the packages\' own install scripts, which can change more', ...(d.achilles ? [outside(`Achilles, one of them, registers itself in ${settings} and ${plugins}`)] : [])] });

  const b = f.browsers; const extra = b.used ? suggested.map((s) => named(s.command)).filter((id) => id?.startsWith('browser-')).map((id) => id.slice(8)).filter((n) => !b.wanted.includes(n) && (b.lacks ?? ['chromium', 'firefox', 'webkit']).includes(n)) : [];
  const browser = (list, more) => add({ id: more ? 'browsers-more' : 'browsers', title: `Install Playwright's ${and(list.map((n) => (n === 'webkit' ? 'WebKit' : cap(n))))}`, detail: more ? 'Suggested by the coordinator from the project\'s own setup notes.' : 'The browsers the project\'s Playwright config uses.', commands: list.map((n) => `browser-${n}`), where: repo, needs: goodDeps ? [] : ['deps'], changes: [b.dir ? `outside the project: ${b.dir}` : 'Playwright\'s browser folder in node_modules'], ...(more ? { from: 'coordinator' } : {}) });
  if (b.used && !b.missing.length) ok('browsers', 'Playwright browsers', and(b.wanted)); else if (b.used) browser(b.missing, false);
  if (extra.length) browser([...new Set(extra)], true);

  const p = f.plugin; const pluginFiles = [settings, path.join(plugins, 'installed_plugins.json'), path.join(plugins, 'known_marketplaces.json')];
  const plug = (title, commands, detail = '') => add({ id: 'plugin', title, detail, commands, where: null, backup: pluginFiles, changes: [outside(`${settings} and ${plugins}`)] });
  if (p.installed && p.enabled && !(p.older && p.user && p.market === 'known')) ok('plugin', 'Achilles plugin', `${p.version ?? 'installed'}${p.older ? `; Test Lab's own runs use ${p.wants}` : ''}`);
  else if (!c.installed) ask({ id: 'plugin', title: 'Achilles plugin', detail: 'Test Lab can add it once Claude Code is installed.' });
  else if (p.installed && !p.enabled) plug('Switch the Achilles plugin on', ['plugin-enable'], 'It is installed and switched off.');
  else if (p.installed) plug('Update the Achilles plugin', ['marketplace-update', 'plugin-update'], `${p.version} is installed; ${p.wants} is what Test Lab's own runs use.`);
  else if (p.market === 'other') ask({ id: 'plugin', title: 'Install the Achilles plugin', detail: 'Claude Code already has another source under the name "achilles", which Test Lab does not replace. Install the plugin from the source you trust.', command: 'claude plugin install achilles@achilles' });
  else plug('Install the Achilles plugin', [...(p.market === 'none' ? ['marketplace-add'] : []), 'plugin-install'], 'The testing method the coordinator works with.');

  if (f.hook.installed && f.hook.letsCode) ok('hook', 'Messages to the coordinator', 'on');
  else if (!f.hook.letsCode) ask({ id: 'hook', title: 'Install lets-code', detail: 'Test Lab sends the coordinator messages with it. Then check again.', command: 'npx @civitas-cerebrum/lets-code install' });
  else add({ id: 'hook', title: 'Let the coordinator receive messages', detail: 'Adds lets-code\'s hook, which hands a Claude Code session the messages Test Lab sends.', commands: ['hook-install'], backup: [settings], changes: [outside(settings)] });

  const ph = f.phone; let udid = null;
  if (ph.needed) {
    const on = ph.devices.filter((x) => x.state === 'device').map((x) => x.udid); const mine = ph.named.length ? ph.named.filter((u) => on.includes(u)) : on; const off = ph.devices.find((x) => x.state === 'unauthorized' && (!ph.named.length || ph.named.includes(x.udid)));
    udid = mine.length === 1 || ph.named.length ? mine[0] ?? null : null; const say = (title, detail, o = {}) => ask({ id: 'phone', title, detail, ...o });
    if (!ph.android) say('Connect the iPhone', 'Test Lab cannot check an iPhone. Connect it, trust this computer on it, and start Appium.');
    else if (!ph.adb) say('Install adb', 'The Android platform tools were not found; the project tests an app.', { link: LINKS.adb });
    else if (!ph.appium) say('Install Appium', 'The project tests an app and Appium was not found.', { command: 'npm install -g appium' });
    else if (!ph.driver) say('Add Appium\'s Android driver', 'Appium is there; its UiAutomator2 driver was not found.', { command: 'appium driver install uiautomator2' });
    else if (off) say('Allow this computer on the phone', `The phone ${off.udid} is connected; unlock it and press Allow on its question.`);
    else if (!mine.length) say('Connect the phone', ph.named.length ? `The project names ${and(ph.named)}, which adb does not list. Connect it with USB debugging on.` : 'adb lists no phone. Connect one with USB debugging on.');
    else ok('phone', 'Phone', `adb, Appium, ${and(mine)}`);
  }

  const e = f.env; if (e.lacks.length) ask({ id: 'env', title: `Fill in ${e.lacks.length} name${e.lacks.length === 1 ? '' : 's'} in .env`, detail: `Listed in ${e.example}, not set in ${path.join(repo, '.env')}. Type the value${e.lacks.length === 1 ? '' : 's'} there yourself; Test Lab does not ask for ${e.lacks.length === 1 ? 'it' : 'them'}.`, names: e.lacks });
  else if (e.example) ok('env', '.env', `sets every name in ${e.example}`);

  if (f.trust.trusted) ok('trust', 'Coordinator\'s folder', 'trusted by Claude Code');
  else if (f.trust.folder) ask({ id: 'trust', title: 'Let the coordinator use its folder', detail: `Claude Code has not been told you trust ${f.trust.at ?? f.trust.folder}.`, action: 'trust' });

  // the coordinator's other suggestions: shown, never run
  let n = 0; for (const s of suggested) { const id = named(s.command); if (id) continue; n += 1; ask({ id: `said-${n}`, title: s.title, detail: s.why ?? '', command: s.command, from: 'coordinator' }); }

  const trial = [{ id: 'try-coordinator', title: 'The coordinator answers a message', commands: [], shown: [] }];
  if (f.runner) trial.push({ id: 'try-runner', title: f.runner === 'cypress' ? 'The test runner starts' : 'The test runner starts and lists its tests', detail: 'Runs no test.', commands: [`list-${f.runner}`], shown: [shownOf(`list-${f.runner}`)], where: repo });
  if (ph.needed && ph.android) trial.push(udid ? { id: 'try-phone', title: 'The phone answers', commands: ['phone-answers'], udid, shown: [shownOf('phone-answers', { udid })] } : { id: 'try-phone', title: 'The phone answers', commands: [], shown: [], detail: 'Once the phone is connected.' });
  for (const t of todo) t.sha = shaOf(t); for (const t of trial) t.sha = sha([t.id, t.where ?? null]);
  return { ready, todo, person, trial, runner: f.runner, fingerprint: sha({ pid, repo, todo: todo.map((t) => [t.sha, t.title, t.shown]), trial: trial.map((t) => [t.sha, t.shown]) }) };
}
module.exports = { buildPlan, LINKS };
