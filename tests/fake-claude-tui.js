#!/usr/bin/env node
// A stand-in for `claude` in the console window check: `agents --json` lists one session, and `attach <job>` draws a
// full screen at the terminal's size and redraws it on every resize, logging each size it was given (one line per
// redraw) to TEST_LAB_TUI_LOG, so the check can tell when the console asked the session to repaint.
'use strict';
const fs = require('node:fs');
const [cmd, job] = process.argv.slice(2);
if (cmd === 'agents') { process.stdout.write(JSON.stringify([{ id: process.env.TEST_LAB_COORDINATOR_JOB, pid: process.pid, name: 'fake loop', state: 'working' }])); process.exit(0); }
if (cmd !== 'attach' || job !== process.env.TEST_LAB_COORDINATOR_JOB) process.exit(2);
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
