// The checks' temp folders. Every check gets one folder of its own, marked as Test Lab's, and all it makes is in there:
// a pass removes it, a failure keeps the last three, a stop (Ctrl-C, SIGTERM) removes it. A check that was killed outright
// cannot clean up, so the window and product checks look at their start for what such a run left (sweep, below).
// `node tests/temp.js` lists what a sweep would take and removes nothing. TEST_LAB_KEEP=1 keeps the folder (screenshots).
'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { spawnSync } = require('node:child_process');

const MARKER = '.test-lab-check.json'; const KIND = 'test-lab-check'; const CHECKOUT = path.join(__dirname, '..');
const DAY = 24 * 3600e3; const KEEP_FAILED = 3;
// Only this family is swept. Never a wider pattern: the app's own phone folders (testlab-<uid>-<hex>) and a fresh install
// that is running (testlab-fresh-…) begin the same way.
const SWEPT = /^testlab-window-[A-Za-z0-9]{6}$/;

const readMarker = (dir) => { try { const f = path.join(dir, MARKER); if (!fs.lstatSync(f).isFile()) return null; const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j?.kind === KIND ? j : null; } catch { return null; } };
const writeMarker = (dir, j) => fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ kind: KIND, ...j }));
// a real folder of this user, not a link
const mine = (dir) => { try { const s = fs.lstatSync(dir); return s.isDirectory() && (!process.getuid || s.uid === process.getuid()) ? s : null; } catch { return null; } };

// Links inside are removed as links, never followed; folders a check made unreadable are opened first.
function remove(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* something in it is locked */ }
  if (!mine(dir)) return !fs.existsSync(dir);
  const open = (d) => { try { fs.chmodSync(d, 0o700); for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) open(path.join(d, e.name)); } catch { /* next */ } };
  open(dir); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* it stays, marked */ }
  return !fs.existsSync(dir);
}

// The paths processes use now: their command lines and open files. null when it cannot be told; then nothing is removed.
function inUseNow() {
  const ask = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 256 << 20 }); return r.error || r.signal || !r.stdout?.trim() ? null : r.stdout; };
  const ps = ask('ps', ['-axww', '-o', 'command=']); const lsof = ps && ask('lsof', ['-n', '-P', '-w', '-F', 'n']); // lsof ends with 1 for a file it could not read, and still lists the rest
  if (!lsof) return null; const all = `${ps}\n${lsof}`; return (dir) => [dir, dir.replace(/^\/private\//, '/')].some((d) => all.includes(d));
}

const newest = (dir, s) => { let t = Math.max(s.birthtimeMs, s.mtimeMs); for (const e of fs.readdirSync(dir)) { const x = fs.lstatSync(path.join(dir, e)); t = Math.max(t, x.birthtimeMs, x.mtimeMs); } return t; };
// Why a folder stays, or null when a sweep may take it
function whyKept(root, name, { now, inUse }) {
  if (!SWEPT.test(name)) return 'another name'; const dir = path.join(root, name); const s = mine(dir); if (!s) return 'a link, or not a folder of this user';
  if (!readMarker(dir)) return "not marked as one of Test Lab's checks";
  try { if (now - newest(dir, s) <= DAY) return 'made or changed in the last 24 hours'; } catch { return 'it cannot be read'; }
  const used = inUse(); return !used ? 'it cannot be told whether it is in use' : used(dir) ? 'in use' : null;
}
// { taken: [{ name, kb, at }], kept: { name: why } }. dry: only looks.
function sweep({ root = os.tmpdir(), now = Date.now(), dry = false, inUse = inUseNow, log = console.log } = {}) {
  const out = { taken: [], kept: {} }; let at; let names; try { at = fs.realpathSync(root); names = fs.readdirSync(at); } catch { return out; }
  for (const name of names.filter((n) => n.startsWith('testlab-'))) {
    const why = whyKept(at, name, { now, inUse }); if (why) { out.kept[name] = why; continue; } // asked again for each folder, right before it goes
    const dir = path.join(at, name); const kb = Number(spawnSync('du', ['-sk', dir], { encoding: 'utf8' }).stdout?.split(/\s/)[0]) || 0; const made = fs.lstatSync(dir).birthtimeMs;
    if (dry || (!whyKept(at, name, { now, inUse }) && remove(dir))) out.taken.push({ name, kb, at: made }); else out.kept[name] = 'it could not be removed';
  }
  if (out.taken.length) { const days = out.taken.map((x) => x.at).sort((a, b) => a - b).map((x) => new Date(x).toISOString().slice(0, 16)); log(`${dry ? 'would remove' : 'removed'} ${out.taken.length} folder(s) killed checks left (${Math.round(out.taken.reduce((n, x) => n + x.kb, 0) / 1024)} MB, made ${days[0]} to ${days.at(-1)}): ${out.taken.map((x) => x.name).join(', ')}`); }
  return out;
}
// of the failed runs of this family in this checkout, all but the last three
function prune(root, family) {
  const failed = fs.readdirSync(root).filter((n) => n.startsWith(`testlab-${family}-`)).map((n) => path.join(root, n)).filter((d) => mine(d)).map((d) => ({ d, m: readMarker(d) })).filter((x) => x.m?.state === 'failed' && x.m.family === family && x.m.checkout === CHECKOUT).sort((a, b) => b.m.endedAt - a.m.endedAt).slice(KEEP_FAILED);
  if (!failed.length) return; const used = inUseNow(); if (used) for (const { d } of failed) if (!used(d) && readMarker(d)?.state === 'failed') remove(d);
}

// This check's folder. It goes when the process ends; keep: after a failure it stays, with the two before it.
// onStop: what must stop first when the check is told to stop (the app it started).
function folder(family, { keep = false, onStop = () => {} } = {}) {
  const root = fs.realpathSync(os.tmpdir()); const dir = fs.mkdtempSync(path.join(root, `testlab-${family}-`)); const pid = process.pid; let over = false;
  const mark = { family, checkout: CHECKOUT, pid, startedAt: Date.now() }; writeMarker(dir, { ...mark, state: 'running' });
  const end = (code) => {
    if (over || process.pid !== pid) return; over = true;
    if (process.env.TEST_LAB_KEEP === '1') { writeMarker(dir, { ...mark, state: 'kept', endedAt: Date.now() }); console.log(`kept: ${dir}`); return; }
    if (!code || !keep) { remove(dir); return; }
    writeMarker(dir, { ...mark, state: 'failed', endedAt: Date.now() }); console.log(`its folder is kept: ${dir}`); try { prune(root, family); } catch { /* the next failure tries again */ }
  };
  process.on('exit', end);
  for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]]) process.once(sig, () => { Promise.resolve().then(onStop).catch(() => {}).then(() => { end(0); process.exit(128 + n); }); });
  return dir;
}
// The same, and everything this process and its children put in the temp folder goes in there too
function own(family, o) { const dir = folder(family, o); for (const k of ['TMPDIR', 'TMP', 'TEMP']) process.env[k] = dir; return dir; }

module.exports = { folder, own, sweep, remove, inUseNow, MARKER, KEEP_FAILED };
if (require.main === module) { const r = sweep({ dry: true }); if (!r.taken.length) console.log('nothing to remove'); for (const [n, why] of Object.entries(r.kept)) if (SWEPT.test(n)) console.log(`stays: ${n} (${why})`); }
