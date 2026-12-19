// Plain activity: a run's engine events as a short list of plain steps (reading the change, planning, getting the build
// ready, running the tests n of m, checking suspected bugs, finished or didn't finish). No expert names and no commands
// in the list; every event is kept under its step, for "show details". An event of an unknown kind still shows, as a
// plain line. Loaded by the window (a plain script) and by the product checks (CommonJS).
(function (root) {
  const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
  const KNOWN = new Set(['you', 'status', 'say', 'note', 'task', 'tool', 'tool-result', 'turn', 'error', 'question', 'permission', 'request-closed']);
  // which plain step an event starts, or null when it belongs to the step already open
  function stepOf(e) {
    if (!KNOWN.has(e.kind)) return 'Working on the ticket';
    if (e.kind === 'you') return e.system ? 'Started the run' : `You: ${clip(e.text, 80)}`;
    if (e.kind === 'status') return /started|resumed/i.test(e.text ?? '') && !e.live ? 'Started the run' : null;
    if (e.kind === 'error') return 'Something went wrong';
    const text = `${e.text ?? ''}`; const agent = String(e.agent ?? '');
    if (e.kind === 'task' || e.kind === 'tool') {
      if (agent === 'reproducer' || /\b(confirm|reproduc)/i.test(text)) return 'Checking suspected bugs';
      if (agent === 'inspector') return 'Reading the change';
      if (agent === 'reviewer') return 'Reviewing the results';
      if (agent === 'doc-writer') return 'Writing the report';
      if (/\bbuild\b|\binstall\b|\.apk\b|\.ipa\b|\bdeploy/i.test(text)) return 'Getting the build ready';
      if (/\brunning\b|\bscenario \d+\s*\/\s*\d+|\btests? run\b|playwright test/i.test(text)) return 'Running the tests';
      if (/\bplan|\bdesign/i.test(text)) return 'Planning the tests';
    }
    return null;
  }
  const FINISHED = ['awaiting-approval', 'posted', 'rejected'];
  const DIDNT = ['failed', 'interrupted', 'stopped'];
  function plainSteps(events, { state, bugs } = {}) {
    const steps = []; let turn = [];
    // a phase's name without its progress ("Running the tests, 3 of 5" is "Running the tests")
    const phase = (label) => String(label ?? '').replace(/, \d+ of \d+$/, '');
    for (const e of events ?? []) {
      if (e.kind === 'turn') { turn.push(e); continue; }
      const label = stepOf(e); const last = steps.at(-1);
      // a phase that starts again right after itself stays one row, counted (count is a field: the label stays plain)
      if (label && last && phase(last.label) === label) { if (label !== 'Started the run') last.count += 1; last.raw.push(...turn, e); } // (a session's start and its status line are one start)
      else if (label) steps.push({ label, at: e.at ?? null, raw: [...turn, e], count: 1 });
      else if (last) last.raw.push(...turn, e);
      else steps.push({ label: 'Started the run', at: e.at ?? null, raw: [...turn, e], count: 1 });
      turn = [];
      const run = steps.at(-1);
      if (run.label.startsWith('Running the tests')) { const m = /(\d+)\s*\/\s*(\d+)/.exec(e.text ?? ''); if (m) run.label = `Running the tests, ${m[1]} of ${m[2]}`; }
    }
    if (!steps.length && !turn.length) return [];
    for (const x of steps) x.state = 'done';
    if (FINISHED.includes(state)) { const n = Number(bugs) || 0; steps.push({ label: `Finished: ${n ? `${n} bug${n === 1 ? '' : 's'}` : 'no bugs'} found`, at: turn.at(-1)?.at ?? null, raw: turn, state: 'done', count: 1 }); }
    else if (DIDNT.includes(state)) steps.push({ label: "Didn't finish", at: turn.at(-1)?.at ?? null, raw: turn, state: 'failed', count: 1 });
    else { if (turn.length && steps.length) steps.at(-1).raw.push(...turn); if (steps.length && ['running', 'needs-you', 'posting'].includes(state)) steps.at(-1).state = 'now'; }
    return steps;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { plainSteps };
  else root.plainSteps = plainSteps;
})(this);
