// Part of tests/guided-setup.test.js: how a command is started. Real child processes, but only small scripts written here.
'use strict';
const assert = require('node:assert/strict'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
module.exports = ({ test, load }) => {
  const T = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-guided-exec-')));
  // a program of this name, written as a Node script (on Windows with an npm-style shim, as npm installs them)
  const program = (dir, name, body) => { fs.mkdirSync(dir, { recursive: true }); if (process.platform === 'win32') { fs.writeFileSync(path.join(dir, `${name}.js`), body); fs.writeFileSync(path.join(dir, `${name}.cmd`), `@node "%~dp0\\${name}.js" %*\r\n`); return path.join(dir, `${name}.cmd`); } const f = path.join(dir, name); fs.writeFileSync(f, `#!/usr/bin/env node\n${body}`, { mode: 0o755 }); return f; };
  const run = async (exec, o) => { const lines = []; const c = exec.start({ line: (l) => lines.push(l), timeoutMs: 10_000, ...o }); return { ...(await c.done), lines }; };

  test('start: the exact words, no shell, nothing to type into, whole lines', async () => {
    const d = T(); const repo = path.join(d, 'a repo'); fs.mkdirSync(repo); program(path.join(d, 'bin'), 'npm', "process.stdout.write('one\\ntw'); setTimeout(() => { process.stdout.write('o\\nlast'); process.stderr.write('err\\n'); console.log(''); console.log(JSON.stringify([process.argv.slice(2), process.cwd()])); process.stdin.on('data', () => {}).on('end', () => console.log('nobody there')); }, 30);");
    const exec = load('exec').createExec({ which: load('exec').createWhich({ only: path.join(d, 'bin') }) }); const r = await run(exec, { argv: ['npm', 'ci'], repo, cwd: repo }); assert.equal(r.code, 0); assert.ok(r.lines.includes('one') && r.lines.includes('two') && r.lines.includes('last') && r.lines.includes('err'), r.lines.join('|')); assert.ok(r.lines.includes(JSON.stringify([['ci'], repo]))); assert.ok(r.lines.includes('nobody there')); fs.rmSync(d, { recursive: true });
  });
  test('start: only words from the fixed list, whoever asks', () => {
    const exec = load('exec').createExec({ which: () => process.execPath }); for (const argv of [['rm', '-rf', '/'], ['npm', 'install', '-g', 'x'], ['npm', 'ci', '--foreground-scripts'], ['sudo', 'npm', 'ci'], ['claude', '--permission-mode', 'bypassPermissions'], ['claude', 'auth', 'login'], ['adb', '-s', 'X1Y2', 'shell', 'rm'], [], null, 'npm ci']) assert.throws(() => exec.start({ argv, repo: '/x', cwd: '/x', line: () => {} }), /may run/);
  });
  test('start: a program of the repository comes from its node_modules, never from anywhere else', async () => {
    const d = T(); const repo = path.join(d, 'repo'); fs.mkdirSync(repo); program(path.join(d, 'bin'), 'playwright', "console.log('from the computer')"); const exec = load('exec').createExec({ which: load('exec').createWhich({ only: path.join(d, 'bin') }) });
    assert.match((await run(exec, { argv: ['playwright', 'test', '--list'], repo, cwd: repo })).missing, /playwright/); program(path.join(repo, 'node_modules', '.bin'), 'playwright', "console.log('from the repo')"); assert.deepEqual((await run(exec, { argv: ['playwright', 'test', '--list'], repo, cwd: repo })).lines, ['from the repo']); fs.rmSync(d, { recursive: true });
  });
  test('stop and a time limit end the command and everything it started', async () => {
    const d = T(); const pidFile = path.join(d, 'pid'); program(path.join(d, 'bin'), 'npm', `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); setInterval(() => {}, 1000);`);
    const exec = load('exec').createExec({ which: load('exec').createWhich({ only: path.join(d, 'bin') }) }); const c = exec.start({ argv: ['npm', 'ci'], repo: d, cwd: d, line: () => {}, timeoutMs: 10_000 }); while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, 'utf8')) await wait(20); const child = Number(fs.readFileSync(pidFile, 'utf8')); assert.ok(alive(child)); assert.ok(exec.alive(c.osPid, 'npm ci')); assert.equal(exec.alive(c.osPid, 'claude plugin'), false, 'another program with that number is not it'); c.kill(); assert.equal((await c.done).killed, true); for (let i = 0; i < 100 && alive(child); i += 1) await wait(30); assert.equal(alive(child), false);
    fs.rmSync(pidFile); const r = await run(exec, { argv: ['npm', 'ci'], repo: d, cwd: d, timeoutMs: 700 }); assert.deepEqual([r.timedOut, r.killed], [true, true]); fs.rmSync(d, { recursive: true, force: true });
  });
  test('a test run finds only stand-ins: without their folder there is no program at all', () => {
    const { createWhich } = load('exec'); const none = createWhich({ harness: true }); for (const t of ['npm', 'claude', 'lets-code', 'adb', 'appium', 'node']) assert.equal(none(t), null); const w = createWhich({ env: { PATH: '' }, home: '/nobody', extra: [] }); assert.equal(w('npm'), null); assert.equal(createWhich({ env: { PATH: path.dirname(process.execPath) }, home: '/nobody', extra: [] })('../node'), null, 'a name, not a path');
  });
  test('phones as adb lists them', () => { const { parseDevices } = load('exec'); assert.deepEqual(parseDevices('* daemon started successfully\nList of devices attached\nFAKE123\tdevice usb:1\nemulator-5554\toffline\nX9\tunauthorized\n\n'), [{ udid: 'FAKE123', state: 'device' }, { udid: 'emulator-5554', state: 'offline' }, { udid: 'X9', state: 'unauthorized' }]); assert.deepEqual(parseDevices(''), []); });
  test('a test run starts nothing from a repository either, unless its stand-ins are named', async () => {
    const d = T(); program(path.join(d, 'node_modules', '.bin'), 'playwright', "console.log('started')"); const go = (o) => run(load('exec').createExec(o), { argv: ['playwright', 'install', 'chromium'], repo: d, cwd: d }); const which = load('exec').createWhich({ harness: true });
    const no = await go({ which, local: false }); assert.deepEqual([no.missing, no.lines], ['playwright', []]); assert.deepEqual((await go({ which })).lines, ['started']); fs.rmSync(d, { recursive: true });
  });
  test('adb: the phones it lists, and the one question of the trial', async () => {
    const d = T(); program(path.join(d, 'bin'), 'adb', "const a = process.argv.slice(2).join(' '); console.log(a === 'devices' ? 'List of devices attached\\nFAKE123\\tdevice\\n' : a === '-s FAKE123 shell getprop ro.build.version.release' ? '17' : 'unexpected ' + a);"); const exec = load('exec').createExec({ which: load('exec').createWhich({ only: path.join(d, 'bin') }) });
    assert.deepEqual(await exec.devices(), [{ udid: 'FAKE123', state: 'device' }]); const r = await run(exec, { argv: load('commands').argvOf('phone-answers', { udid: 'FAKE123' }), repo: d, cwd: d }); assert.deepEqual([r.code, r.lines], [0, ['17']]); fs.rmSync(d, { recursive: true }); assert.deepEqual(await load('exec').createExec({ which: () => null }).devices(), []);
  });
};
