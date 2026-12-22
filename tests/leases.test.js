// The device lease: one holder per phone, whoever asks and whenever they ask. Real processes race for it here. Everything
// is in throwaway folders with invented phones; no adb. Run: npm test (or: node tests/leases.test.js)
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawn } = require('node:child_process');
const MODULE = path.join(__dirname, '..', 'src', 'device-leases.js');
const P = 'FAKE0PIXEL01';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// a racer: `node leases.test.js racer <dir> <log> <holder> <rounds>` takes the phone, checks nobody else is on it, lets go
if (process.argv[2] === 'racer') {
  const L = require(MODULE); const [, , , dir, log, holder, rounds] = process.argv;
  (async () => {
    let got = 0; let tries = 0; const end = Date.now() + 40_000;
    while (got < Number(rounds)) {
      if (Date.now() > end) { fs.appendFileSync(log, `STARVED ${holder} ${got}\n`); process.exit(1); }
      tries += 1; const r = await L.take(dir, P, { holder, ticket: 'SHOP-1' });
      if (!r.ok) { await wait(1 + Math.random() * 6); continue; }
      const inside = path.join(dir, 'inside');
      try { fs.writeFileSync(inside, holder, { flag: 'wx' }); } catch { fs.appendFileSync(log, `TWO ${holder} beside ${(() => { try { return fs.readFileSync(inside, 'utf8'); } catch { return '?'; } })()}\n`); process.exit(1); }
      await wait(Math.random() * 3); const b = await L.beat(dir, P, { holder }); if (!b.ok) fs.appendFileSync(log, `LOST ${holder} ${b.why}\n`);
      fs.rmSync(inside); got += 1; fs.appendFileSync(log, `ok ${holder}\n`);
      const x = await L.release(dir, P, { holder }); if (!x.ok) fs.appendFileSync(log, `KEPT ${holder} ${x.why}\n`);
    }
    process.exit(0);
  })();
  return;
}
// one that dies while it holds the lock file: `… crasher <dir>`
if (process.argv[2] === 'crasher') { const L = require(MODULE); L.lockForTest(process.argv[3]); process.kill(process.pid, 'SIGKILL'); return; }

const L = require(MODULE);
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-lease-'))); let n = 0;
const fresh = () => { const d = path.join(T, `d${++n}`); fs.mkdirSync(d); return d; };
const file = (d) => path.join(d, 'device-leases.json'); const lock = (d) => path.join(d, 'device-leases.json.lock');
const disk = (d) => JSON.parse(fs.readFileSync(file(d), 'utf8'));
const run = (args, o = {}) => new Promise((resolve) => { const c = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], ...o }); let out = ''; c.stdout.on('data', (x) => { out += x; }); c.stderr.on('data', (x) => { out += x; }); c.on('exit', (code, signal) => resolve({ code, signal, out })); if (o.child) o.child(c); });
const old = (min) => new Date(Date.now() - min * 60e3).toISOString();

(async () => {
  { // L1 the format, and who may do what
    const d = fresh(); const r = await L.take(d, P, { holder: 'SHOP-101-abc', ticket: 'SHOP-101' }); assert(r.ok, JSON.stringify(r));
    const e = disk(d)[P]; assert.deepEqual(Object.keys(disk(d)), [P], 'keyed by udid, nothing else in the file'); assert.deepEqual(Object.keys(e), ['holder', 'ticket', 'since', 'heartbeat']); assert.equal(e.holder, 'SHOP-101-abc'); assert.equal(e.ticket, 'SHOP-101'); assert(Date.now() - Date.parse(e.since) < 5000 && e.since === e.heartbeat);
    const c = await L.take(d, P, { holder: 'coordinator', ticket: 'SHOP-9' }); assert(!c.ok && c.why === 'held' && c.lease.holder === 'SHOP-101-abc'); assert.match(c.text, new RegExp(`${P}.*in use.*SHOP-101`));
    assert.equal((await L.beat(d, P, { holder: 'coordinator' })).why, 'not-yours'); assert.equal((await L.release(d, P, { holder: 'coordinator' })).why, 'not-yours'); assert.equal(disk(d)[P].holder, 'SHOP-101-abc', 'only the holder refreshes or releases');
    await wait(5); assert((await L.beat(d, P, { holder: 'SHOP-101-abc' })).ok); assert.equal(disk(d)[P].since, e.since); assert(disk(d)[P].heartbeat > e.heartbeat);
    assert((await L.take(d, 'OTHER', { holder: 'coordinator', ticket: null })).ok, 'another phone is free'); assert((await L.release(d, P, { holder: 'SHOP-101-abc' })).ok); assert.deepEqual(Object.keys(disk(d)), ['OTHER']);
    assert((await L.release(d, P, { holder: 'SHOP-101-abc' })).ok, 'releasing twice is fine'); assert.equal((await L.beat(d, P, { holder: 'SHOP-101-abc' })).why, 'gone'); assert(!fs.existsSync(lock(d)), 'no lock file is left');
    console.log('L1 one holder per phone; only the holder refreshes or releases; the file is keyed by udid');
  }
  { // L2 ten minutes without a heartbeat, and a clock that is wrong
    const d = fresh(); const put = (hb, o = {}) => fs.writeFileSync(file(d), JSON.stringify({ [P]: { holder: 'coordinator', ticket: 'SHOP-9', since: old(60), heartbeat: hb, ...o }, OTHER: { holder: 'x', ticket: null, since: old(1), heartbeat: old(1), more: 'kept' } }));
    put(old(9.9)); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'held'); put(old(10.1)); assert((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).ok, 'expired'); assert.equal(disk(d).OTHER.more, 'kept', "another phone's entry is left as it was");
    assert.equal((await L.beat(d, P, { holder: 'coordinator' })).why, 'not-yours', 'one that slept past its lease does not take it back');
    put(old(30)); assert((await L.beat(d, P, { holder: 'coordinator' })).ok, 'late, but nobody took it: still its own');
    put(new Date(Date.now() + 3600e3).toISOString()); { const r = await L.take(d, P, { holder: 'r', ticket: 'S-1' }); assert(!r.ok && r.why === 'unreadable', 'a heartbeat from the future is not trusted either way'); }
    console.log('L2 a lease ends after 10 minutes without a heartbeat, never before');
  }
  { // L3 a file nobody can read right: busy, said so, and left alone
    const d = fresh(); for (const bad of ['', '{', '[]', 'null', '"x"', '7', '{"FAKE0PIXEL01": tru']) { fs.writeFileSync(file(d), bad); for (const fn of [() => L.take(d, P, { holder: 'r', ticket: 'S-1' }), () => L.beat(d, P, { holder: 'r' }), () => L.release(d, P, { holder: 'r' })]) { const r = await fn(); assert(!r.ok && r.why === 'unreadable', `${bad}: ${JSON.stringify(r)}`); assert.match(r.text, /device-leases\.json/); } assert.equal(fs.readFileSync(file(d), 'utf8'), bad, 'never overwritten'); }
    for (const e of [null, 'coordinator', {}, { holder: '' }, { holder: 'c' }, { holder: 'c', heartbeat: 'soon' }, { holder: 7, heartbeat: old(1) }]) { fs.writeFileSync(file(d), JSON.stringify({ [P]: e })); const r = await L.take(d, P, { holder: 'r', ticket: 'S-1' }); assert(!r.ok && r.why === 'unreadable', JSON.stringify(e)); assert((await L.take(d, 'OTHER', { holder: 'r', ticket: 'S-1' })).ok, 'a broken entry holds only its own phone'); assert.deepEqual(disk(d)[P], e); }
    if (process.platform !== 'win32' && process.getuid?.() !== 0) { fs.writeFileSync(file(d), '{}'); fs.chmodSync(file(d), 0); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'unreadable'); fs.chmodSync(file(d), 0o600); }
    fs.rmSync(file(d)); fs.mkdirSync(file(d)); assert.equal((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).why, 'unreadable');
    console.log('L3 an unreadable file or entry is a busy phone, said so, never overwritten');
  }
  { // L4 a lock file left by a crash
    const d = fresh(); const c = await run([__filename, 'crasher', d]); assert.equal(c.signal ?? 'SIGKILL', 'SIGKILL'); assert(fs.existsSync(lock(d)), 'the crash left the lock file'); const t = Date.now(); assert((await L.take(d, P, { holder: 'r', ticket: 'S-1' })).ok, 'a dead process does not hold the lock'); assert(Date.now() - t < 2000); assert.deepEqual(fs.readdirSync(d), ['device-leases.json']);
    // one written by hand, without a process: young it counts, old it does not
    const e = fresh(); fs.writeFileSync(lock(e), ''); assert.equal((await L.take(e, P, { holder: 'r', ticket: 'S-1' }, { waitMs: 100 })).why, 'locked'); const x = new Date(Date.now() - 31_000); fs.utimesSync(lock(e), x, x); assert((await L.take(e, P, { holder: 'r', ticket: 'S-1' })).ok);
    // broken after a crash of the one that was breaking it
    const f = fresh(); fs.writeFileSync(lock(f), ''); fs.utimesSync(lock(f), x, x); const claim = L.claimForTest(f); fs.mkdirSync(claim); assert.equal((await L.take(f, P, { holder: 'r', ticket: 'S-1' }, { waitMs: 100 })).why, 'locked', 'somebody is breaking it'); fs.utimesSync(claim, x, x); assert((await L.take(f, P, { holder: 'r', ticket: 'S-1' })).ok, 'and died doing so');
    // a breaker that was held up: the leftover it had judged is gone, and a new lock stands in its place
    const g = fresh(); fs.writeFileSync(lock(g), ''); fs.utimesSync(lock(g), x, x); const judged = L.idForTest(g); fs.rmSync(lock(g)); const tok = L.lockForTest(g); L.breakForTest(g, judged); assert(tok && fs.existsSync(lock(g)), 'the new lock was removed as if it were the old one');
    console.log('L4 a lock file left by a crash is broken: at once when its process is gone, else after 30 seconds');
  }
  { // L5 processes racing, from a stale lock and an expired lease, with some that die holding the lock
    const d = fresh(); const log = path.join(T, 'race.log'); fs.writeFileSync(log, ''); fs.writeFileSync(file(d), JSON.stringify({ [P]: { holder: 'gone', ticket: null, since: old(60), heartbeat: old(11) } })); fs.writeFileSync(lock(d), ''); const x = new Date(Date.now() - 60_000); fs.utimesSync(lock(d), x, x);
    const N = 12; const R = 25; let over = false; const crashes = (async () => { let k = 0; while (!over && k < 15) { k += 1; await run([__filename, 'crasher', d]); await wait(40); } return k; })();
    const all = await Promise.all(Array.from({ length: N }, (_, i) => run([__filename, 'racer', d, log, i ? `SHOP-${i}-run` : 'coordinator', String(R)]))); over = true; const k = await crashes;
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n'); const bad = lines.filter((l) => !l.startsWith('ok ')); assert.deepEqual(bad, [], all.map((r) => r.out).join('')); assert.equal(lines.length, N * R); assert.deepEqual(disk(d), {});
    console.log(`L5 ${N} processes took one phone ${N * R} times, ${k} others died holding the lock: never two at once`);
  }
  { // L6 many processes finding the same stale lock at the same moment, again and again
    for (let i = 0; i < 6; i += 1) { const d = fresh(); const log = path.join(T, `stale${i}.log`); fs.writeFileSync(log, ''); fs.writeFileSync(lock(d), ''); const x = new Date(Date.now() - 60_000); fs.utimesSync(lock(d), x, x); await Promise.all(Array.from({ length: 10 }, (_, j) => run([__filename, 'racer', d, log, `r${j}`, '2']))); const lines = fs.readFileSync(log, 'utf8').trim().split('\n'); assert(lines.length === 20 && lines.every((l) => l.startsWith('ok ')), lines.filter((l) => !l.startsWith('ok ')).join()); }
    console.log('L6 ten processes at one stale lock, six times: it is broken once, never under a new holder');
  }
  { // L7 the coordinator's command: the same code, copied beside the file, from any folder, also in an ES-module project
    const ws = fresh(); fs.writeFileSync(path.join(ws, 'package.json'), '{"type":"module"}'); const d = path.join(ws, '.testlab', 'coordination'); fs.mkdirSync(d, { recursive: true }); assert.equal(L.installCommand(d), path.join(d, 'device-lease.cjs')); const cmd = path.join(d, 'device-lease.cjs');
    const cli = (...a) => run([cmd, ...a], { cwd: os.tmpdir() });
    let r = await cli('take', P, 'SHOP-9'); assert.equal(r.code, 0, r.out); assert.equal(disk(d)[P].holder, 'coordinator'); assert.equal(disk(d)[P].ticket, 'SHOP-9'); const t = await L.take(d, P, { holder: 'SHOP-1-r', ticket: 'SHOP-1' }); assert.equal(t.why, 'held'); assert.match(t.text, /QA coordinator/);
    r = await cli('beat', P); assert.equal(r.code, 0, r.out); r = await cli('status'); assert(r.out.includes(P) && /coordinator/.test(r.out)); r = await cli('release', P); assert.equal(r.code, 0, r.out); assert.deepEqual(disk(d), {});
    await L.take(d, P, { holder: 'SHOP-1-r', ticket: 'SHOP-1' }); r = await cli('take', P, 'SHOP-9'); assert.equal(r.code, 1); assert.match(r.out, /SHOP-1/); r = await cli('release', P); assert.equal(r.code, 1); assert.equal(disk(d)[P].holder, 'SHOP-1-r', 'the command cannot let go of a run\'s phone'); r = await cli('hold', P, 'SHOP-9', '--', process.execPath, '-e', 'console.log("RAN")'); assert(r.code !== 0 && !/RAN/.test(r.out), 'the command after hold does not start without the phone'); await L.release(d, P, { holder: 'SHOP-1-r' });
    r = await cli('hold', P, 'SHOP-9', '--', process.execPath, '-e', `console.log(JSON.parse(require("fs").readFileSync(${JSON.stringify(file(d))}, "utf8")).${P}.holder); process.exit(7)`); assert.equal(r.code, 7, 'its own exit code'); assert(/^coordinator$/m.test(r.out)); assert.deepEqual(disk(d), {}, 'and lets go after it');
    if (process.platform !== 'win32') { let kid; const p = run([cmd, 'hold', P, 'SHOP-9', '--', process.execPath, '-e', 'setTimeout(() => {}, 60000)'], { child: (c) => { kid = c; } }); for (let i = 0; i < 200 && !fs.readFileSync(file(d), 'utf8').includes(P); i += 1) await wait(20); kid.kill('SIGTERM'); await p; assert.deepEqual(disk(d), {}, 'stopped: the phone is let go'); }
    r = await cli('take'); assert.equal(r.code, 2); fs.writeFileSync(cmd, 'changed'); L.installCommand(d); assert.equal((await cli('status')).code, 0, 'put right when somebody changed it');
    // racing the app with the command
    const got = await Promise.all([...Array.from({ length: 6 }, () => cli('take', P, 'SHOP-9').then((x) => (x.code === 0 ? 'coordinator' : null))), ...Array.from({ length: 6 }, (_, i) => L.take(d, P, { holder: `run${i}`, ticket: 'S-1' }).then((x) => (x.ok ? `run${i}` : null)))]); assert.equal(new Set(got.filter(Boolean)).size, 1, `one holder: ${got}`); assert.equal(disk(d)[P].holder, got.find(Boolean));
    console.log('L7 the coordinator\'s command takes, keeps, runs under and lets go of a phone, by the same rules');
  }
  { // L8 what a crash of Test Lab left behind, and letting go when the app closes (no waiting there)
    const d = fresh(); for (const [u, h] of [['A', 'SHOP-1-r1'], ['B', 'coordinator'], ['C', 'SHOP-9-other-lab']]) await L.take(d, u, { holder: h, ticket: null }); assert.deepEqual((await L.releaseMine(d, (h) => h.startsWith('SHOP-1-'))).map((x) => x.udid), ['A']); assert.deepEqual(Object.keys(disk(d)), ['B', 'C']);
    assert(L.releaseNow(d, 'C', { holder: 'SHOP-9-other-lab' }).ok); assert.deepEqual(Object.keys(disk(d)), ['B']); fs.writeFileSync(file(d), '{'); assert.deepEqual(await L.releaseMine(d, () => true), []); assert.deepEqual(await L.releaseMine(path.join(d, 'nowhere'), () => true), []);
    console.log('L8 leftovers of its own are let go at start-up; the coordinator\'s and another Test Lab\'s stay');
  }
  fs.rmSync(T, { recursive: true, force: true }); console.log('all lease checks passed');
})().catch((err) => { console.error(err); process.exit(1); });
