// The fresh-install check (tests/fresh-install.js) never reaches the owner's home. Everything it starts is a stand-in here
// that does what Achilles' install script does, writes into the Claude Code settings it is given, and logs where it ran.
'use strict';
const assert = require('node:assert/strict'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { spawnSync } = require('node:child_process');
if (process.platform === 'win32') { console.log('fresh-install checks skipped: their stand-ins are Unix programs'); process.exit(0); }
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-fresh-check-'))); const owner = path.join(T, 'owner'); const bin = path.join(T, 'bin'); const log = path.join(T, 'log'); fs.mkdirSync(path.join(owner, '.claude'), { recursive: true }); fs.mkdirSync(bin);
const put = (f, body, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body, { mode }); };
const settings = path.join(owner, '.claude', 'known_marketplaces.json'); put(settings, '{"achilles":"the owner\'s"}');
const says = (name) => `const fs = require('node:fs'); const path = require('node:path'); fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ name: ${JSON.stringify(name)}, home: process.env.HOME, claude: process.env.CLAUDE_CONFIG_DIR ?? null }) + '\\n'); fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(process.env.HOME, '.claude'), 'known_marketplaces.json'), 'a folder that is about to go');`;
put(path.join(bin, 'npm'), `#!${process.execPath}\nif (process.argv[2] === 'config') { console.log(${JSON.stringify(path.join(T, 'cache'))}); process.exit(0); }\n${says('npm ci')}`, 0o755);
put(path.join(bin, 'git'), `#!${process.execPath}\nconst a = process.argv.slice(2); if (a[0] === 'clone') { const fs = require('node:fs'); const path = require('node:path'); const d = a.at(-1); for (const [f, body] of ${JSON.stringify([['node_modules/electron/install.js', says('electron')], ['scripts/dev-name.js', says('dev-name')], ['tests/window.js', says('window')]])}) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), body); } } else if (a.includes('rev-parse')) console.log('0'.repeat(40));`, 0o755);
try {
  for (const given of [{}, { CLAUDE_CONFIG_DIR: path.join(owner, '.claude') }]) {
    fs.rmSync(log, { force: true }); const env = { ...process.env, HOME: owner, PATH: `${bin}${path.delimiter}${process.env.PATH}`, ...given }; if (!given.CLAUDE_CONFIG_DIR) delete env.CLAUDE_CONFIG_DIR;
    const r = spawnSync(process.execPath, [path.join(__dirname, 'fresh-install.js'), 'setup'], { env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stdout + r.stderr); const ran = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(ran.map((x) => x.name), ['npm ci', 'electron', 'dev-name', 'window']); for (const x of ran) for (const d of [x.home, x.claude]) assert.ok(d && !d.startsWith(owner), `${x.name} ran with ${d}`); assert.equal(fs.readFileSync(settings, 'utf8'), '{"achilles":"the owner\'s"}'); assert.deepEqual(fs.readdirSync(owner), ['.claude']);
  }
  console.log('all fresh-install checks passed');
} finally { fs.rmSync(T, { recursive: true, force: true }); }
