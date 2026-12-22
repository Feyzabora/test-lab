// Stand-ins for the programs the guided setup starts in the window checks: npm, claude, lets-code and the repository's
// playwright. They change only the throwaway computer tests/window/guided-fixture.js made, and log every call, one JSON
// line { tool, argv, cwd }, to TEST_LAB_GUIDED_LOG. Never a real program, download or session. Switches are files in
// TEST_LAB_GUIDED_CASE: "npm-fails", "npm-hangs", "runner-fails", "silent" (the coordinator does not answer), "suggests" (a text command).
'use strict';
const fs = require('node:fs'); const path = require('node:path');
module.exports = (tool) => {
  const argv = process.argv.slice(2); const all = argv.join(' '); const env = process.env; const box = env.TEST_LAB_GUIDED_CASE; const has = (n) => fs.existsSync(path.join(box, n)); const say = (t) => process.stdout.write(`${t}\n`);
  const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
  const dir = env.CLAUDE_CONFIG_DIR; const change = (f, fn) => { let j = {}; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* new */ } fn(j); put(f, j); }; const settings = path.join(dir, 'settings.json');
  fs.appendFileSync(env.TEST_LAB_GUIDED_LOG, `${JSON.stringify({ tool, argv, cwd: process.cwd(), pid: process.pid })}\n`);
  if (tool === 'npm' && all === 'ci') {
    say('npm warn deprecated example@1.0.0: invented'); say(`> shop-tests setup: signed in with ${env.TEST_LAB_GUIDED_SECRET}`);
    if (has('npm-hangs')) { setInterval(() => {}, 1000); return; } if (has('npm-fails')) { process.stderr.write('npm error code ENOTFOUND\nnpm error network request to https://registry.example.test failed\n'); process.exit(1); }
    const at = path.join(process.cwd(), 'node_modules'); put(path.join(at, '@playwright', 'test', 'package.json'), { name: '@playwright/test', version: '1.62.0' }); put(path.join(at, 'playwright-core', 'package.json'), { name: 'playwright-core', version: '1.62.0' }); put(path.join(at, 'playwright-core', 'browsers.json'), { browsers: [{ name: 'chromium', revision: '1232' }, { name: 'chromium-headless-shell', revision: '1232' }, { name: 'webkit', revision: '2327' }, { name: 'ffmpeg', revision: '1011' }] });
    require(path.join(__dirname, 'window', 'guided-fixture.js')).program(path.join(at, '.bin'), 'playwright'); say('added 212 packages in 4s'); return;
  }
  if (tool === 'playwright' && argv[0] === 'install') { say(`Downloading ${argv[1]}`); for (const n of argv[1] === 'webkit' ? ['webkit-2327', 'ffmpeg-1011'] : ['chromium-1232', 'chromium_headless_shell-1232', 'ffmpeg-1011']) put(path.join(env.PLAYWRIGHT_BROWSERS_PATH, n, 'INSTALLATION_COMPLETE'), ''); return; }
  if (tool === 'playwright' && all === 'test --list') { if (has('runner-fails')) { process.stderr.write("Error: Cannot find module './shop-data'\n"); process.exit(1); } say('Listing tests:\n  [chromium] › shop.spec.ts:3:1 › basket\nTotal: 3 tests in 1 file'); return; }
  if (tool === 'adb' && all === 'devices') { let l = ''; try { l = fs.readFileSync(path.join(box, 'adb-list'), 'utf8'); } catch { /* none */ } say(`List of devices attached\n${l}`); return; }
  if (tool === 'adb' && all === '-s FAKE123 shell getprop ro.build.version.release') { let l = '{}'; try { l = fs.readFileSync(path.join(process.cwd(), '.testlab', 'coordination', 'device-leases.json'), 'utf8'); } catch { /* none */ } fs.writeFileSync(path.join(box, 'lease-during'), l); say('17'); return; } // who had the phone when it was asked
  if (tool === 'claude' && argv[0] === '--version') { say('2.1.400 (Claude Code)'); return; }
  if (tool === 'claude' && argv[0] === 'auth') { say(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' })); return; }
  if (tool === 'claude' && all === 'plugin marketplace add civitas-cerebrum/achilles') { change(path.join(dir, 'plugins', 'known_marketplaces.json'), (j) => { j.achilles = { source: { source: 'github', repo: 'civitas-cerebrum/achilles' } }; }); return; }
  if (tool === 'claude' && all === 'plugin install achilles@achilles --scope user') { put(path.join(dir, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'achilles@achilles': [{ scope: 'user', version: '99.0.0' }] } }); change(settings, (j) => { j.enabledPlugins = { ...j.enabledPlugins, 'achilles@achilles': true }; }); return; }
  if (tool === 'lets-code' && all === 'claude-hook install') { change(settings, (j) => { j.hooks = { ...j.hooks, Stop: [{ hooks: [{ type: 'command', command: 'lets-code-claude-inbox' }] }] }; }); return; }
  if (tool === 'lets-code' && argv[0] === 'message') { // the coordinator's side: it answers through the file it was told to write
    const text = argv.at(-1); const file = /Write your answer to (.+?\.answer\.json) as JSON/.exec(text)?.[1]; say(`delivered to ${argv[1]}`); if (!file || has('silent')) return; const word = /"answer": ?"([^"]+)"/.exec(text)?.[1];
    put(file, word ? { answer: word } : /why a setup step failed/.test(text) ? { note: 'The tests need the shop data file, which docs/setup.md says to make first.', steps: [{ title: 'Make the shop data file', command: 'make shop-data', why: 'docs/setup.md' }] } : { note: 'README.md names one step more.', steps: has('suggests') ? [{ title: 'Add the shop host', command: 'sudo ./add-host.sh', why: 'README.md' }] : [] }); return;
  }
  process.stderr.write(`unexpected: ${tool} ${all}\n`); process.exit(64);
};
