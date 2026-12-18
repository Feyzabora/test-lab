#!/usr/bin/env node
// A stand-in for `claude` in the window checks. Never a real session, never a model.
// Console check (TEST_LAB_COORDINATOR_JOB set): `agents --json` lists that one session, and `attach <job>` draws a
// full screen at the terminal's size and redraws it on every resize, logging each size it was given (one line per
// redraw) to TEST_LAB_TUI_LOG, so the check can tell when the console asked the session to repaint.
// Coordinator checks (no TEST_LAB_COORDINATOR_JOB): background sessions kept as state.json files under
// TEST_LAB_SESSIONS_HOME/.claude/jobs, as Claude Code keeps them. `--bg` starts one (or, with --resume, continues a
// stopped one; continuing a live one starts a copy, as Claude Code does), `stop` stops one, `agents --json` lists the
// live ones. Every command but `agents` is logged, one JSON line { argv, cwd }, to TEST_LAB_CLAUDE_LOG.
'use strict';
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const argv = process.argv.slice(2);
const [cmd, job] = argv;
const forced = process.env.TEST_LAB_COORDINATOR_JOB;
const jobs = path.join(process.env.TEST_LAB_SESSIONS_HOME ?? '/nonexistent', '.claude', 'jobs');
const read = (id) => { try { return JSON.parse(fs.readFileSync(path.join(jobs, id, 'state.json'), 'utf8')); } catch { return null; } };
const write = (id, st) => { fs.mkdirSync(path.join(jobs, id), { recursive: true }); fs.writeFileSync(path.join(jobs, id, 'state.json'), JSON.stringify(st)); };
const all = () => { try { return fs.readdirSync(jobs).map((id) => ({ id, st: read(id) })).filter((x) => x.st); } catch { return []; } };
if (cmd !== 'agents' && process.env.TEST_LAB_CLAUDE_LOG) fs.appendFileSync(process.env.TEST_LAB_CLAUDE_LOG, `${JSON.stringify({ argv, cwd: process.cwd() })}\n`);

if (cmd === 'agents') {
  if (forced) { process.stdout.write(JSON.stringify([{ id: forced, pid: process.pid, name: 'fake loop', state: 'working' }])); process.exit(0); }
  process.stdout.write(JSON.stringify(all().filter((x) => x.st.state !== 'stopped').map((x) => ({ id: x.id, pid: process.pid, name: x.st.name, state: x.st.state, cwd: x.st.cwd, sessionId: x.st.sessionId }))));
  process.exit(0);
}
if (argv.includes('--bg')) {
  const prompt = argv.at(-1);
  // the watching prompt makes the session run the pipeline's watcher, which Test Lab sees in the session's fan
  const fan = /mode: watching/.test(prompt) ? [{ label: `node ${process.env.TEST_LAB_PIPELINE_NAME ?? 'qa-pipeline'}.mjs watch` }] : [];
  const r = argv.indexOf('--resume');
  if (r >= 0) {
    const sid = argv[r + 1];
    const had = all().find((x) => x.st.sessionId === sid);
    if (had && had.st.state === 'stopped') { write(had.id, { ...had.st, state: 'idle', fan, updatedAt: new Date().toISOString() }); process.stdout.write(`Continued ${had.id}\n`); process.exit(0); }
    // a live session continued again: a copy, as Claude Code does
    const id = crypto.randomBytes(4).toString('hex');
    write(id, { sessionId: crypto.randomUUID(), cwd: process.cwd(), name: had?.st.name ?? 'copy', state: 'idle', fan, updatedAt: new Date().toISOString() });
    process.stdout.write(`Session ${sid} is running; started a copy as ${id}\n`); process.exit(0);
  }
  const n = argv.indexOf('--name');
  const id = crypto.randomBytes(4).toString('hex');
  write(id, { sessionId: crypto.randomUUID(), cwd: process.cwd(), name: n >= 0 ? argv[n + 1] : null, state: 'idle', fan, updatedAt: new Date().toISOString() });
  process.stdout.write(`Started ${id} in the background. claude attach ${id}\n`);
  process.exit(0);
}
if (cmd === 'stop' || cmd === 'kill') { const st = read(job); if (!st) process.exit(1); write(job, { ...st, state: 'stopped', fan: [] }); process.stdout.write(`Stopped ${job}\n`); process.exit(0); }
if (cmd === 'respawn') process.exit(read(job) ? 0 : 1);

if (cmd !== 'attach' || job !== forced) process.exit(2);
const draw = () => {
  const cols = process.stdout.columns; const rows = process.stdout.rows;
  fs.appendFileSync(process.env.TEST_LAB_TUI_LOG, `${cols}x${rows}\n`);
  const line = (t) => `│ ${t}`.padEnd(cols - 1).slice(0, cols - 1) + '│';
  const body = [`╭${'─'.repeat(cols - 2)}╮`, line(`fake loop ${cols}x${rows}`), ...Array.from({ length: rows - 3 }, (_, i) => line(`row ${i + 1} ${'·'.repeat(Math.max(0, cols - 14))}`)), `╰${'─'.repeat(cols - 2)}╯`];
  process.stdout.write(`\x1b[2J\x1b[H${body.join('\r\n')}`);
};
process.stdout.on('resize', draw);
process.stdin.setRawMode?.(true); process.stdin.resume();
draw();
