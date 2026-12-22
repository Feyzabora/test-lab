// Who has the phone. One phone, one holder: a project run of Test Lab, or the QA coordinator (a separate Claude Code
// session). Both keep to device-leases.json in <workspace>/.testlab/coordination, keyed by the phone's udid:
//   { "<udid>": { "holder": "<project run id>" | "coordinator", "ticket", "since", "heartbeat" } }
// Every change is made under device-leases.json.lock (created exclusively), on a fresh read, written beside the file and
// renamed over it. A lease ends after ten minutes without a heartbeat. What cannot be read right counts as busy and is
// never overwritten: a wrong guess here would put two runs on one phone.
// This file stands alone (Node's own modules only): Test Lab copies it next to the leases as device-lease.cjs, the
// command the coordinator uses, so both sides run the same code.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE = 'device-leases.json'; const COMMAND = 'device-lease.cjs'; const COORDINATOR = 'coordinator';
const TTL_MS = 10 * 60e3; // a lease without a heartbeat for this long is over
const LOCK_STALE_MS = 30e3; // a lock file whose process cannot be asked (written by hand) is a leftover after this long
const AHEAD_MS = 60e3; // a heartbeat further in the future than this is not one
const WAIT_MS = 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lockOf = (dir) => path.join(dir, `${FILE}.lock`);
const idOf = (p) => { try { const s = fs.statSync(p); return `${s.ino}-${Math.floor(s.mtimeMs)}`; } catch { return null; } };
const ageOf = (p) => { try { return Date.now() - fs.statSync(p).mtimeMs; } catch { return -1; } };

/* ---------- the lock ---------- */
function gone(lock) { // whether the lock is a leftover
  if (ageOf(lock) > LOCK_STALE_MS) return true;
  let pid = null; try { pid = JSON.parse(fs.readFileSync(lock, 'utf8')).pid; } catch { return false; }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return false; } catch (err) { return err.code === 'ESRCH'; }
}
// A leftover is removed by exactly one process: the one that makes the folder named after that very lock file. It looks
// once more before it removes it, so a new lock made meanwhile is never the one that goes.
const claimOf = (lock, id, g = 0) => `${lock}.${id}${g ? `.${g}` : ''}.breaking`;
const breakLock = (lock) => { const id = idOf(lock); if (id && gone(lock)) removeLeftover(lock, id); };
function removeLeftover(lock, id) {
  for (let g = 0; g < 5; g += 1) {
    const claim = claimOf(lock, id, g);
    try { fs.mkdirSync(claim); } catch { if (ageOf(claim) > LOCK_STALE_MS) continue; return; } // its breaker died too: the next name
    try { if (idOf(lock) === id) fs.unlinkSync(lock); } catch { /* gone already */ }
    for (let k = 0; k <= g; k += 1) { try { fs.rmdirSync(claimOf(lock, id, k)); } catch { /* not there */ } }
    return;
  }
}
function lockNow(dir) { // a token, or null when somebody else has it
  const lock = lockOf(dir); const token = crypto.randomBytes(8).toString('hex'); let fd;
  try { fd = fs.openSync(lock, 'wx'); } catch (err) { if (err.code !== 'EEXIST' && err.code !== 'EPERM' && err.code !== 'EBUSY') throw err; breakLock(lock); return null; }
  try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, token, at: new Date().toISOString() })); } finally { fs.closeSync(fd); }
  return token;
}
const lockIsMine = (dir, token) => { try { return JSON.parse(fs.readFileSync(lockOf(dir), 'utf8')).token === token; } catch { return false; } };
function unlock(dir, token) { if (lockIsMine(dir, token)) { try { fs.unlinkSync(lockOf(dir)); } catch { /* gone */ } } }

/* ---------- the file ---------- */
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
function read(dir) { // { leases } or { error }
  const file = path.join(dir, FILE); let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) { return err.code === 'ENOENT' ? { leases: {} } : { error: `${file} cannot be read (${err.code ?? err.message})` }; }
  try { const j = JSON.parse(text); if (j && typeof j === 'object' && !Array.isArray(j)) return { leases: j }; } catch { /* below */ }
  return { error: `${file} is not valid JSON` };
}
function stateOf(e, now = Date.now()) { // 'held' | 'expired' | 'unreadable'
  const beat = e && typeof e === 'object' && typeof e.holder === 'string' && e.holder ? Date.parse(e.heartbeat) : NaN;
  if (Number.isNaN(beat) || beat - now > AHEAD_MS) return 'unreadable';
  return now - beat > TTL_MS ? 'expired' : 'held';
}
const clock = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : ` since ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const heldText = (udid, e) => `The phone ${udid} is in use by ${e.holder === COORDINATOR ? 'the QA coordinator' : `the run ${e.holder}`}${e.ticket ? ` (${e.ticket})` : ''}${clock(e.since)}.`;
const badText = (udid, why) => `Who has the phone ${udid} cannot be told: ${why}. It counts as in use until the file is right again.`;
function write(dir, leases, token) {
  const file = path.join(dir, FILE); const tmp = `${file}.${process.pid}.${token}.tmp`;
  const fd = fs.openSync(tmp, 'w'); try { fs.writeSync(fd, `${JSON.stringify(leases, null, 2)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (!lockIsMine(dir, token)) { fs.rmSync(tmp, { force: true }); return false; } // it took so long that the lock was taken for a leftover
  try { fs.renameSync(tmp, file); return true; } catch { fs.rmSync(tmp, { force: true }); return false; }
}
// One change under the lock, or null when it is not to be had right now. fn(leases) → { result, changed }
function once(dir, udid, fn) {
  let token; try { fs.mkdirSync(dir, { recursive: true }); token = lockNow(dir); } catch (err) { return { ok: false, why: 'unreadable', text: badText(udid, `${dir} cannot be written (${err.code ?? err.message})`) }; }
  if (!token) return null;
  try {
    const { leases, error } = read(dir); if (error) return { ok: false, why: 'unreadable', text: badText(udid, error) };
    const { result, changed } = fn(leases); if (changed && !write(dir, leases, token)) return null;
    return result;
  } catch (err) { return { ok: false, why: 'unreadable', text: badText(udid, String(err.message ?? err)) }; } finally { unlock(dir, token); }
}
const LOCKED = (dir, udid) => ({ ok: false, why: 'locked', text: `The phone ${udid} counts as in use: ${lockOf(dir)} is held by another program.` });
async function change(dir, udid, fn, waitMs = WAIT_MS) { for (const end = Date.now() + waitMs; ;) { const r = once(dir, udid, fn); if (r) return r; if (Date.now() >= end) return LOCKED(dir, udid); await sleep(3 + Math.random() * 12); } }

const taking = (udid, { holder, ticket = null }) => (leases) => {
  const at = new Date().toISOString(); const e = has(leases, udid) ? leases[udid] : null; const st = has(leases, udid) ? stateOf(e) : 'free';
  if (st === 'unreadable') return { result: { ok: false, why: 'unreadable', text: badText(udid, `its entry in ${FILE} is not a lease`) } };
  if (st === 'held' && e.holder !== holder) return { result: { ok: false, why: 'held', lease: e, text: heldText(udid, e) } };
  leases[udid] = st !== 'free' && e.holder === holder ? { ...e, ticket: ticket ?? e.ticket ?? null, heartbeat: at } : { holder, ticket, since: at, heartbeat: at };
  return { result: { ok: true, lease: leases[udid] }, changed: true };
};
const mine = (udid, holder, leases) => {
  if (!has(leases, udid)) return { ok: false, why: 'gone', text: `Nobody holds the phone ${udid}.` }; const e = leases[udid];
  if (!e || typeof e !== 'object' || typeof e.holder !== 'string') return { ok: false, why: 'unreadable', text: badText(udid, `its entry in ${FILE} is not a lease`) };
  return e.holder === holder ? null : { ok: false, why: 'not-yours', lease: e, text: heldText(udid, e) };
};
const beating = (udid, { holder }) => (leases) => { const no = mine(udid, holder, leases); if (no) return { result: no }; leases[udid] = { ...leases[udid], heartbeat: new Date().toISOString() }; return { result: { ok: true, lease: leases[udid] }, changed: true }; };
const releasing = (udid, { holder }) => (leases) => { const no = mine(udid, holder, leases); if (no) return { result: no.why === 'gone' ? { ok: true, already: true } : no }; delete leases[udid]; return { result: { ok: true }, changed: true }; };

const take = (dir, udid, who, { waitMs } = {}) => change(dir, udid, taking(udid, who), waitMs);
const beat = (dir, udid, who, { waitMs } = {}) => change(dir, udid, beating(udid, who), waitMs);
const release = (dir, udid, who, { waitMs } = {}) => change(dir, udid, releasing(udid, who), waitMs);
// for the moment the app closes, when nothing waits any more: a few tries in a row, blocking
function releaseNow(dir, udid, who) { const nap = new Int32Array(new SharedArrayBuffer(4)); for (let i = 0; i < 25; i += 1) { const r = once(dir, udid, releasing(udid, who)); if (r) return r; Atomics.wait(nap, 0, 0, 20); } return LOCKED(dir, udid); }
// what an earlier Test Lab left when it crashed: the leases whose holder is one of its own runs
async function releaseMine(dir, isMine) {
  if (!fs.existsSync(path.join(dir, FILE))) return []; const { leases = {} } = read(dir); const out = [];
  for (const [udid, e] of Object.entries(leases)) if (typeof e?.holder === 'string' && isMine(e.holder) && (await release(dir, udid, { holder: e.holder })).ok) out.push({ udid, ...e });
  return out;
}
// Who holds a phone now, without the lock: { free } or { free: false, why, text, lease }
function look(dir, udid, holder = null) {
  const { leases, error } = read(dir); if (error) return { free: false, why: 'unreadable', text: badText(udid, error) }; if (!has(leases, udid)) return { free: true };
  const e = leases[udid]; const st = stateOf(e); if (st === 'unreadable') return { free: false, why: st, text: badText(udid, `its entry in ${FILE} is not a lease`) };
  return st === 'expired' || e.holder === holder ? { free: true, lease: e } : { free: false, why: 'held', lease: e, text: heldText(udid, e) };
}
// The coordinator's command, kept the same as this file.
function installCommand(dir) {
  const to = path.join(dir, COMMAND); const body = fs.readFileSync(__filename, 'utf8'); let was = null; try { was = fs.readFileSync(to, 'utf8'); } catch { /* not yet */ }
  if (was !== body) { fs.mkdirSync(dir, { recursive: true }); const tmp = `${to}.${process.pid}.tmp`; fs.writeFileSync(tmp, body); fs.renameSync(tmp, to); }
  return to;
}

module.exports = { FILE, COMMAND, COORDINATOR, TTL_MS, LOCK_STALE_MS, take, beat, release, releaseNow, releaseMine, look, read, stateOf, installCommand, lockForTest: lockNow, breakForTest: (dir, id) => removeLeftover(lockOf(dir), id), idForTest: (dir) => idOf(lockOf(dir)), claimForTest: (dir) => claimOf(lockOf(dir), idOf(lockOf(dir))) };

/* ---------- the command ---------- */
async function command(argv) {
  const dir = __dirname; const [what, udid, ...rest] = argv; const me = { holder: COORDINATOR }; const ticket = rest[0] && rest[0] !== '--' ? rest[0] : null;
  const say = (r, ok) => { process.stdout.write(`${r.ok ? ok : r.text}\n`); return r.ok ? 0 : 1; };
  if (what === 'status') { const { leases, error } = read(dir); if (error) { process.stdout.write(`${error}\n`); return 1; } const l = Object.entries(leases); process.stdout.write(l.length ? `${l.map(([u, e]) => (stateOf(e) === 'expired' ? `${u}: free (the lease of ${e.holder} ran out)` : stateOf(e) === 'held' ? heldText(u, e) : badText(u, 'its entry is not a lease'))).join('\n')}\n` : 'No phone is in use.\n'); return 0; }
  if (!udid || !['take', 'beat', 'release', 'hold'].includes(what)) { process.stdout.write(`Use: node ${COMMAND} take <udid> <ticket> | beat <udid> | release <udid> | hold <udid> <ticket> -- <command> | status\n`); return 2; }
  if (what === 'take') return say(await take(dir, udid, { ...me, ticket }), `Taken: ${udid} is yours. Refresh it at least every 5 minutes (beat) and release it when you are done.`);
  if (what === 'beat') return say(await beat(dir, udid, me), 'Refreshed.');
  if (what === 'release') return say(await release(dir, udid, me), 'Released.');
  const at = rest.indexOf('--'); const [cmd, ...args] = at < 0 ? [] : rest.slice(at + 1); if (!cmd) { process.stdout.write('hold needs a command after --\n'); return 2; }
  const got = await take(dir, udid, { ...me, ticket }); if (!got.ok) return say(got, '');
  const child = require('node:child_process').spawn(cmd, args, { stdio: 'inherit', shell: false });
  const timer = setInterval(async () => { const r = await beat(dir, udid, me); if (!r.ok && ['gone', 'not-yours'].includes(r.why)) { process.stdout.write(`The phone was lost: ${r.text} The command is stopped.\n`); child.kill(); } }, 60e3);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => child.kill(s));
  const code = await new Promise((resolve) => { child.on('error', (err) => { process.stdout.write(`${err.message}\n`); resolve(127); }); child.on('exit', (c, s) => resolve(c ?? (s ? 143 : 1))); });
  clearInterval(timer); await release(dir, udid, me); return code;
}
if (require.main === module) command(process.argv.slice(2)).then((code) => process.exit(code), (err) => { process.stdout.write(`${err.message}\n`); process.exit(1); });
