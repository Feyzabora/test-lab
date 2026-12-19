// The window checks from a fresh install in a folder like the launcher's ("…/Application Support/Test Lab Launcher/
// test-lab": spaces, a new Electron bundle that never had keychain access). Clones this checkout's HEAD there, runs
// npm ci and the given window steps (all of them by default), and removes the folder again.
// Run: node tests/fresh-install.js [step ...]
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const root = path.join(__dirname, '..');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-fresh-')));
const dir = path.join(base, 'Application Support', 'Test Lab Launcher', 'test-lab');
const run = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts }); if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}`); };
let code = 1;
try {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  run('git', ['clone', '-q', '--no-hardlinks', root, dir]);
  run('git', ['-C', dir, 'checkout', '-q', spawnSync('git', ['-C', root, 'rev-parse', 'HEAD']).stdout.toString().trim()]);
  run('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir });
  // electron's own download step, when the install skipped it
  if (!fs.existsSync(path.join(dir, 'node_modules', 'electron', 'path.txt'))) { run(process.execPath, [path.join(dir, 'node_modules', 'electron', 'install.js')], { cwd: dir }); run(process.execPath, [path.join(dir, 'scripts', 'dev-name.js')], { cwd: dir }); }
  const r = spawnSync(process.execPath, [path.join(dir, 'tests', 'window.js'), ...process.argv.slice(2)], { cwd: dir, stdio: 'inherit' });
  code = r.status ?? 1;
} catch (err) { console.error('FAILED', err.message); }
fs.rmSync(base, { recursive: true, force: true });
console.log(code === 0 ? 'fresh install: window checks passed' : 'fresh install: WINDOW CHECKS FAILED');
process.exit(code);
