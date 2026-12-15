#!/usr/bin/env node
// `npx @civitas-cerebrum/test-lab` (or `test-lab` after a global install): starts the desktop app with the
// Electron that came with the package. Arguments pass through; the exit code is the app's.
const { spawn } = require('node:child_process');
const path = require('node:path');

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

// npm can skip package install scripts (newer npm does by default). Electron's downloads the Electron binary, so do
// that here on first run, and apply this package's own small setup step (menu name on macOS, terminal helper).
let electronDir;
try { electronDir = path.dirname(require.resolve('electron/package.json')); } catch { console.error('Test Lab: Electron is missing. Reinstall with: npm install -g @civitas-cerebrum/test-lab'); process.exit(1); }
if (!fs.existsSync(path.join(electronDir, 'path.txt'))) {
  console.error('Test Lab: downloading Electron (first run only)…');
  const r = spawnSync(process.execPath, [path.join(electronDir, 'install.js')], { cwd: electronDir, stdio: 'inherit' });
  if (r.status !== 0 || !fs.existsSync(path.join(electronDir, 'path.txt'))) { console.error('Test Lab: the Electron download failed. Check the network and run the command again.'); process.exit(1); }
}
try { require('../scripts/dev-name.js'); } catch { /* cosmetic only */ }

let electron;
try { electron = require('electron'); } catch (err) { console.error(`Test Lab: Electron could not be loaded: ${err.message}`); process.exit(1); }
if (typeof electron !== 'string') { console.error('Test Lab: run this with Node.js, not from inside Electron.'); process.exit(1); }

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE; // set by some shells and editors; it would start Electron as plain Node.js
const child = spawn(electron, [path.join(__dirname, '..'), ...process.argv.slice(2)], { stdio: 'inherit', env, windowsHide: false });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { if (!child.killed) child.kill(sig); });
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 0));
child.on('error', (err) => { console.error(`Test Lab could not start: ${err.message}`); process.exit(1); });
