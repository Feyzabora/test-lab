// Is this computer fit for testing? Five points: free disk, Jira checks, something waiting for the person too long, the
// phone, the backup. Each says in one line what is wrong and what to do. It only looks and tells: no run ever waits for it.
// A point turns red after two looks in a row; that is told once, and again only after it was well in between.
'use strict';
const fs = require('node:fs'); const path = require('node:path'); const { execFile } = require('node:child_process');

const HOUR = 3600e3; const WEEK = 7 * 24 * HOUR; const EVERY = 5 * 60e3; const APPIUM = 'http://127.0.0.1:4723';
const LIMITS = { amberGb: 50, redGb: 25, backGb: 2, polls: 3, blockedMs: 2 * HOUR, backupMs: 48 * HOUR };
const NAMES = { disk: 'Free disk', jira: 'Jira checks', blocked: 'Waiting for you', phone: 'Phone', backup: 'Backup' }; const IDS = Object.keys(NAMES);
const RANK = { red: 0, amber: 1 };
const age = (ms) => { const m = Math.round(ms / 60e3); return m < 120 ? `${m} min` : m < 48 * 60 ? `${Math.floor(m / 60)} hours` : `${Math.floor(m / 1440)} days`; };
const num = (x) => typeof x === 'number' && Number.isFinite(x);

// One point from the facts: { level: 'ok' | 'amber' | 'red' | 'known' | 'unknown', short, line }. Fixed words, names and
// numbers only: the text of an error or a question stays where it is.
const POINTS = {
  disk({ disk }, now, was) {
    if (!num(disk?.freeGb)) return { level: 'unknown' }; const gb = disk.freeGb; const up = (l) => (was === 'red' && l === 'redGb' ? LIMITS.backGb : 0); // near the mark it does not go to and fro
    const level = gb < LIMITS.redGb + up('redGb') ? 'red' : gb < LIMITS.amberGb ? 'amber' : 'ok'; return { level, short: `${Math.floor(gb)} GB free: make room`, line: `Only ${Math.floor(gb)} GB free on this computer; runs stop when it is full. Empty the Trash or delete old recordings.` };
  },
  jira({ jira }, now, was, seen) {
    if (!Array.isArray(jira)) return { level: 'unknown' }; const no = jira.find((x) => x.refused);
    if (no) return { level: 'red', short: 'Jira token refused: renew it', line: `Jira refuses the sign-in of ${no.project}, so no new ticket comes in. Enter a new API token under Settings → Jira.` };
    const old = jira.map((x) => ({ ...x, ms: now - (x.lastPoll ?? seen(`jira:${x.project}`)) })).filter((x) => x.ms > LIMITS.polls * x.pollMinutes * 60e3).sort((a, b) => b.ms - a.ms)[0];
    return old ? { level: 'red', short: 'Jira not checked: network or VPN?', line: `The last good Jira check of ${old.project} was ${age(old.ms)} ago. Check the network and the VPN, then click the Jira time in the header.` } : { level: 'ok' };
  },
  blocked({ blocked }, now) {
    if (!Array.isArray(blocked)) return { level: 'unknown' }; const l = blocked.filter((x) => now - x.since > LIMITS.blockedMs).sort((a, b) => a.since - b.since); if (!l.length) return { level: 'ok' };
    return { level: 'red', short: `${l[0].what} waits: answer it`, line: `${l[0].what} has waited ${age(now - l[0].since)} for your answer${l.length > 1 ? `, and ${l.length - 1} more` : ''}. Open it and answer.` };
  },
  phone({ phone }) {
    if (phone === undefined) return { level: 'unknown' }; if (!phone || (phone.phone && phone.appium)) return { level: 'ok' };
    return !phone.phone ? { level: 'red', short: 'phone not connected: plug it in', line: `${phone.key} needs the phone and it is not connected. Connect it by cable, unlock it and allow USB debugging.` } : { level: 'red', short: 'Appium not running: start it', line: `${phone.key} needs the phone and Appium does not answer. Start Appium on this computer.` };
  },
  backup({ backup }, now) {
    if (backup?.none) return { level: 'known', line: 'No backup disk is set up. Connect one and switch on Time Machine in System Settings.' }; if (!num(backup?.at)) return { level: 'unknown' };
    const ms = now - backup.at; return ms > LIMITS.backupMs ? { level: 'red', short: 'backup too old: connect the disk', line: `The last backup was ${age(ms)} ago. Connect the backup disk and let Time Machine finish.` } : { level: 'ok' };
  },
};

// facts(): { disk, jira, blocked, phone, backup }. notify(event): src/notify.js. file: what was told and what is known.
function createHealth({ file, facts, notify = () => {}, onChange = () => {}, now = Date.now, everyMs = EVERY }) {
  let mem = {}; try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && typeof j === 'object' && !Array.isArray(j)) mem = j; } catch { /* none yet */ }
  mem = { items: mem.items ?? {}, known: mem.known ?? {} }; const seenAt = new Map(); let last = 0; let points = {}; let busy = null; // seenAt: since when a project without a good check is watched
  const save = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(mem)); fs.renameSync(`${file}.tmp`, file); } catch { /* kept in memory; tried again at the next look */ } };
  const seen = (k) => { if (!seenAt.has(k)) seenAt.set(k, now()); return seenAt.get(k); };
  const knownNow = (id, level) => { const k = mem.known[id]; return !!k && k.until > now() && (k.level === 'red' || level !== 'red'); };
  async function look() {
    let f; try { f = (await facts()) ?? {}; } catch { f = {}; } const at = now(); const gap = at - last > 3 * everyMs; last = at; // a gap: just started, or the computer slept
    const live = new Set((Array.isArray(f.jira) ? f.jira : []).filter((x) => !x.lastPoll).map((x) => `jira:${x.project}`)); for (const k of [...seenAt.keys()]) if (!live.has(k)) seenAt.delete(k);
    for (const id of IDS) {
      const m = mem.items[id] ?? {}; let p; try { p = POINTS[id](f, at, m.level, seen); } catch { p = { level: 'unknown' }; }
      points[id] = p; if (p.level === 'unknown') { m.bad = 0; m.reds = 0; mem.items[id] = m; continue; } // not known now: what was told stays told
      if (p.level === 'ok' || p.level === 'known') { mem.items[id] = {}; if (p.level === 'ok') delete mem.known[id]; continue; }
      m.bad = gap ? 1 : (m.bad ?? 0) + 1; m.reds = p.level !== 'red' ? 0 : gap ? 1 : (m.reds ?? 0) + 1; // looks in a row
      if (p.level === 'red' && (m.level === 'red' || m.reds >= 2)) m.level = 'red'; else { delete m.told; if (m.level || m.bad >= 2) m.level = 'amber'; }
      mem.items[id] = m;
      if (mem.known[id] && !knownNow(id, m.level)) { delete mem.known[id]; delete m.told; }
      if (m.level === 'red' && !m.told && !knownNow(id, 'red')) { m.told = at; try { notify({ kind: 'health', id: `${id}:${at}`, target: { screen: 'settings', at: 'health' }, title: `This computer: ${p.short}`, body: p.line }); } catch { /* the line in the window says it */ } }
    }
    save(); try { onChange(); } catch { /* the window is gone */ }
  }
  function item(id) {
    const p = points[id] ?? { level: 'unknown' }; const m = mem.items[id] ?? {}; const base = { id, name: NAMES[id], line: p.line ?? null, short: p.short ?? null };
    if (p.level === 'amber' || p.level === 'red') { const level = m.level ?? 'ok'; if (level === 'ok') return { ...base, level, line: null, short: null }; return knownNow(id, level) ? { ...base, level: 'known', until: mem.known[id].until } : { ...base, level }; }
    return { ...base, level: p.level, line: p.level === 'known' ? p.line : null };
  }
  function state() { const items = IDS.map(item); const l = items.filter((x) => x.level in RANK).sort((a, b) => RANK[a.level] - RANK[b.level]); return { items, line: l[0] ?? null, more: Math.max(0, l.length - 1), at: last || null }; }
  return {
    check: () => (busy ??= look().finally(() => { busy = null; })), state,
    // silent for a week, or again; what gets worse than it was is told all the same
    known(id, on) { if (!NAMES[id]) return { ok: false, error: 'No such point' }; const level = mem.items[id]?.level; if (on && !(level in RANK)) return { ok: false, error: 'There is nothing to mark' }; if (on) mem.known[id] = { until: now() + WEEK, level }; else delete mem.known[id]; save(); onChange(); return { ok: true, state: state() }; },
  };
}

// What the runs and the coordinator say. A project counts for Jira only while its auto-run is on: else nothing is checked.
const time = (x) => { const t = Date.parse(x ?? ''); return Number.isFinite(t) ? t : null; };
async function workFacts({ projects, pipeline, coordinator = null, appium }) {
  const jira = []; const blocked = []; let wait = null;
  for (const p of projects) {
    const st = pipeline.status(p.id); if (st.on) jira.push({ project: p.name, pollMinutes: Number(p.workflow?.pollMinutes) || 5, lastPoll: time(st.lastPoll), refused: /refused the sign-in/.test(st.lastError ?? '') });
    for (const t of st.tickets) { if (t.state !== 'needs-you') continue; const l = (st.active?.key === t.key ? st.active.requests : t.parked?.requests ?? []).filter((x) => !x.answer).map((x) => time(x.at)).filter(num); const since = l.length ? Math.min(...l) : time(t.parked?.at); if (num(since)) blocked.push({ what: t.key, since }); }
    if (!wait || wait.phone) wait = (await pipeline.phoneWait(p.id)) ?? wait;
  }
  if (coordinator?.status === 'needs-you' && num(time(coordinator.at))) blocked.push({ what: coordinator.name ?? 'The QA coordinator', since: time(coordinator.at) });
  return { jira, blocked, phone: wait ? { ...wait, appium: !wait.phone || !!(await appium()) } : null };
}
const diskFacts = async (dir) => { try { const s = await fs.promises.statfs(dir); return { freeGb: (s.bavail * s.bsize) / 1e9 }; } catch { return { freeGb: null }; } };
const appiumUp = async (url = APPIUM) => { try { return (await fetch(`${url}/status`, { signal: AbortSignal.timeout(4000) })).ok; } catch { return false; } };
// Time Machine, read only: which disk, and when it last finished. A mounted disk is not asked for.
const lastBackup = (xml) => { const l = [...String(xml).matchAll(/<key>SnapshotDates<\/key>\s*<array>([\s\S]*?)<\/array>/g)].flatMap((m) => [...m[1].matchAll(/<date>([^<]+)<\/date>/g)].map((d) => time(d[1]))).filter(num); return l.length ? Math.max(...l) : null; };
async function backupFacts() {
  if (process.platform !== 'darwin') return { at: null }; const ask = (cmd, args) => new Promise((r) => execFile(cmd, args, { timeout: 15_000, maxBuffer: 8 << 20 }, (err, out, e) => r(`${out ?? ''}${err ? e ?? '' : ''}`)));
  if (/No destinations configured/i.test(await ask('/usr/bin/tmutil', ['destinationinfo']))) return { at: null, none: true }; return { at: lastBackup(await ask('/usr/bin/defaults', ['export', '/Library/Preferences/com.apple.TimeMachine', '-'])) };
}

// For the watchdog (scripts/watchdog.sh), which cannot ask an app that is gone: whether auto-run is on, and which process this is
function createAlive({ file }) {
  let started = null; const had = () => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
  return { async write(on) {
    if (process.platform !== 'darwin') return; started ??= await new Promise((r) => execFile('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], { env: { LC_ALL: 'C' } }, (err, out) => r(err ? null : out.trim()))); if (!started) return;
    const text = `${on ? 'on' : 'off'}\n${process.pid}\n${started}\n`; if (text === had()) return; try { fs.writeFileSync(file, text); } catch { /* the next look */ }
  } };
}
module.exports = { createHealth, workFacts, diskFacts, backupFacts, lastBackup, appiumUp, createAlive, EVERY };
