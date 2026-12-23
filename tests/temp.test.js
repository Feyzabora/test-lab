// The checks clean up after themselves (tests/temp.js), in a temp folder of this check's own. Run: npm test
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { spawn, spawnSync } = require('node:child_process');
const temp = require('./temp.js'); const { MARKER } = temp;
if (process.argv[2] === 'child') { // a stand-in check: node temp.test.js child <own|folder> <family> <keep|-> <end>
  const [,,, how, family, keep, end] = process.argv; const d = temp[how](family, { keep: keep === 'keep' }); fs.writeFileSync(path.join(d, 'shot.png'), 'x'); if (how === 'own') fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-inner-'));
  fs.mkdirSync(path.join(d, 'locked')); fs.writeFileSync(path.join(d, 'locked', 'x'), 'x'); fs.chmodSync(path.join(d, 'locked'), 0); console.log(d);
  if (end === 'pass') process.exit(0); if (end === 'natural') return; if (end === 'throw') throw new Error('a check failed'); if (end === 'fail') process.exit(1); setInterval(() => {}, 1000); return;
}
const root = temp.own('temp'); let n = 0; const box = () => { const d = path.join(root, `box${++n}`); fs.mkdirSync(d); return d; };
const child = (T, args, env = {}) => spawnSync(process.execPath, [__filename, 'child', ...args], { env: { ...process.env, TMPDIR: T, TMP: T, TEMP: T, ...env }, encoding: 'utf8' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const quiet = () => {};
const old = (d, h = 25) => { const t = new Date(Date.now() - h * 3600e3); for (const e of fs.readdirSync(d)) fs.lutimesSync(path.join(d, e), t, t); fs.utimesSync(d, t, t); };
const made = (T, name, { marker = true, h = 25 } = {}) => { const d = path.join(T, name); fs.mkdirSync(path.join(d, 'shots'), { recursive: true }); fs.writeFileSync(path.join(d, 'shots', 'a.png'), 'x'); if (marker) fs.writeFileSync(path.join(d, MARKER), JSON.stringify({ kind: 'test-lab-check', state: 'running' })); old(d, h); return d; };
(async () => {
  for (const end of ['pass', 'natural']) for (const how of ['own', 'folder']) { const T = box(); const r = child(T, [how, 'window', 'keep', end]); assert.equal(r.status, 0, r.stderr); assert.deepEqual(fs.readdirSync(T), [], `${how}, ${end}`); }
  console.log('T1 a pass leaves nothing, also of folders made inside and ones that were locked');
  if (process.platform !== 'win32') for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) { const T = box(); const c = spawn(process.execPath, [__filename, 'child', 'own', 'window', 'keep', 'stay'], { env: { ...process.env, TMPDIR: T } }); await new Promise((r) => c.stdout.once('data', r)); c.kill(sig); const code = await new Promise((r) => c.once('exit', r)); assert(code > 128, `${sig}: ${code}`); assert.deepEqual(fs.readdirSync(T), [], sig); }
  console.log('T2 a check that is stopped leaves nothing');
  if (process.platform !== 'win32') {
    const T = box(); const all = []; for (let i = 0; i < 5; i += 1) { const r = child(T, ['own', 'window', 'keep', i % 2 ? 'throw' : 'fail']); assert.equal(r.status, 1); all.push(path.basename(r.stdout.split('\n')[0])); }
    assert.deepEqual(fs.readdirSync(T).sort(), all.slice(2).sort(), 'the last three failures'); assert(fs.existsSync(path.join(T, all[4], 'shot.png')));
    child(T, ['own', 'window', 'keep', 'pass']); assert.equal(fs.readdirSync(T).length, 3, 'a pass does not touch them'); const o = child(T, ['own', 'other', '-', 'fail']); assert.equal(o.status, 1); assert.equal(fs.readdirSync(T).length, 3, 'a check that keeps none');
    // another checkout's failures and one that still runs are not counted
    const U = box(); for (const [name, m] of [['testlab-window-aaaaaa', { checkout: '/elsewhere', state: 'failed' }], ['testlab-window-bbbbbb', { state: 'running' }]]) { const d = made(U, name); fs.writeFileSync(path.join(d, MARKER), JSON.stringify({ kind: 'test-lab-check', family: 'window', checkout: path.join(__dirname, '..'), endedAt: 1, ...m })); }
    for (let i = 0; i < 4; i += 1) child(U, ['own', 'window', 'keep', 'fail']); assert.equal(fs.readdirSync(U).length, 5); assert(fs.existsSync(path.join(U, 'testlab-window-aaaaaa')) && fs.existsSync(path.join(U, 'testlab-window-bbbbbb')));
    const K = box(); child(K, ['own', 'window', 'keep', 'pass'], { TEST_LAB_KEEP: '1' }); assert.equal(fs.readdirSync(K).length, 1); assert(fs.existsSync(path.join(K, fs.readdirSync(K)[0], 'shot.png')));
    console.log('T3 failures: the last three stay, of this checkout only; TEST_LAB_KEEP=1 keeps the screenshots');
  }
  if (process.platform !== 'win32' && temp.inUseNow()) {
    const T = box(); const canary = path.join(box(), 'canary'); fs.mkdirSync(canary); fs.writeFileSync(path.join(canary, 'keep.txt'), 'x');
    const killed = spawn(process.execPath, [__filename, 'child', 'own', 'window', 'keep', 'stay'], { env: { ...process.env, TMPDIR: T } }); await new Promise((r) => killed.stdout.once('data', r)); killed.kill('SIGKILL'); await new Promise((r) => killed.once('exit', r));
    const left = fs.readdirSync(T)[0]; assert(left, 'a killed check leaves its folder'); fs.symlinkSync(canary, path.join(T, left, 'link')); temp.sweep({ root: T, log: quiet }); assert(fs.existsSync(path.join(T, left)), 'not before a day has passed');
    old(path.join(T, left)); const stay = { young: made(T, 'testlab-window-young1', { h: 23 }), open: made(T, 'testlab-window-opened'), named: made(T, 'testlab-window-named1'), unmarked: made(T, 'testlab-window-nomark', { marker: false }), uid: made(T, 'testlab-502-0a1b2c3d4e5f'), fresh: made(T, 'testlab-fresh-AbCdEf'), long: made(T, 'testlab-window-AbCdEfG'), product: made(T, 'testlab-product-AbCdEf'), device: made(T, 'device-rec-AbCdEf') };
    const inside = made(T, 'testlab-window-inside'); fs.writeFileSync(path.join(inside, 'fresh.txt'), 'x'); const day = new Date(Date.now() - 25 * 3600e3); fs.utimesSync(inside, day, day); stay.inside = inside; // something in it is new
    const away = made(box(), 'testlab-window-target'); fs.symlinkSync(away, path.join(T, 'testlab-window-linked'));
    const falseMark = made(T, 'testlab-window-marker', { marker: false }); fs.symlinkSync(path.join(T, 'testlab-window-young1', MARKER), path.join(falseMark, MARKER)); old(falseMark); stay.falseMark = falseMark;
    const holder = spawn(process.execPath, ['-e', 'require("fs").openSync(process.env.F);console.log(1);setInterval(()=>{},1e3)'], { env: { ...process.env, F: path.join(stay.open, 'shots', 'a.png') } }); const namer = spawn(process.execPath, ['-e', 'console.log(1);setInterval(()=>{},1e3)', path.join(stay.named, 'x')]);
    try {
      await Promise.all([holder, namer].map((c) => new Promise((r) => c.stdout.once('data', r))));
      const none = temp.sweep({ root: T, inUse: () => null, log: quiet }); assert.deepEqual(none.taken, [], 'a check that cannot be made keeps everything'); const dry = temp.sweep({ root: T, dry: true, log: quiet }); assert.deepEqual(dry.taken.map((x) => x.name), [left], JSON.stringify(dry.kept)); assert(fs.existsSync(path.join(T, left)), 'a look removes nothing');
      let asked = 0; const late = temp.sweep({ root: T, log: quiet, inUse: () => { asked += 1; return (d) => d.endsWith(left) && asked > 1; } }); assert(!late.taken.some((x) => x.name === left), 'taken into use between the look and the removal'); for (const d of [stay.open, stay.named]) made(T, path.basename(d)); // that stand-in did not see these two in use
      const said = []; const r = temp.sweep({ root: T, log: (x) => said.push(x) }); assert.deepEqual(r.taken.map((x) => x.name), [left]); assert.match(said.join(), /removed 1 folder/); assert(!fs.existsSync(path.join(T, left)));
      for (const [what, d] of Object.entries(stay)) assert(fs.existsSync(d), `${what} stays`); assert(fs.existsSync(path.join(away, 'shots', 'a.png')) && fs.lstatSync(path.join(T, 'testlab-window-linked')).isSymbolicLink(), 'a link stays, and what it leads to'); assert(fs.existsSync(path.join(canary, 'keep.txt')), 'what a link inside leads to stays');
    } finally { holder.kill('SIGKILL'); namer.kill('SIGKILL'); }
    await wait(50); console.log('T4 a killed check is swept after a day; a young, open, named, unmarked, linked or other folder stays');
  } else console.log('T4 not checked here: ps or lsof is missing, so nothing is ever swept');
  // every check that makes a temp folder does it through temp.js
  for (const f of fs.readdirSync(__dirname).filter((x) => /\.js$/.test(x) && !/^temp/.test(x))) { const s = fs.readFileSync(path.join(__dirname, f), 'utf8'); if (/mkdtempSync/.test(s)) assert(/require\('\.\/temp\.js'\)/.test(s), `${f} makes a temp folder of its own`); }
  for (const f of ['window.js', 'product.test.js']) assert(/temp\.sweep\(\)/.test(fs.readFileSync(path.join(__dirname, f), 'utf8')), `${f} sweeps at its start`);
  console.log('T5 every check uses it; the window and product checks sweep at their start'); console.log('all temp folder checks passed');
})().catch((e) => { console.error('FAILED', e.stack ?? e); process.exit(1); });
