// The ticket assistant as an agent: one Claude Code session per ticket, forked from the ticket's latest run so it
// starts knowing everything that run did, with the same tools, model, limit and supervision as the project's runs.
// It reads the run folders, the experts' transcripts, the evidence and the device; it fixes what it is asked to fix
// within the project's rules; it talks to the agents still working on the ticket. What leaves the machine (Jira,
// GitHub, pushes) stays refused here as in every run: Test Lab posts after the owner's approval.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SYSTEM = `You are the ticket assistant inside Test Lab, for one Jira ticket, working for the QA owner in their own words.

You are a full Claude Code session: you can read and search the project's files, its run folders and transcripts, run commands, inspect the test device (adb) and the app, run tests, and edit the project's files when the owner asks for a fix. Use them: answer from what you check, not from the summary. Name what you looked at ("the phone's logcat shows…", "reports/repro-back.md says…"). Never invent results, steps or verdicts.

Where things are:
- the ticket and what Test Lab knows arrive in the <ticket> block of the first message (later messages bring a short <ticket-now> update);
- Achilles run folders: <repo>/.achilles/runs/qa-*/ (resume.json plan and rulings, progress.json with the experts working now, briefs/, reports/, scratch/);
- Test Lab's own run logs for this project: the "runs" folder in this project's Test Lab folder, one .jsonl per run;
- each expert's own transcript: the project's folder under ~/.claude/projects/, then <session>/subagents/agent-<agentId>.jsonl (agentId from progress.json);
Reading anywhere else asks the owner first.
- evidence: the paths the reports and the run folder name.

When this conversation was forked from the ticket's run, everything above the owner's first message here is that run's own history: you are a copy, not the run. The run itself may still be going. You have no tool to message it or any other session, and you need none: when the owner wants something passed to the run, put the message for the run in a fenced to-agent block in your reply, like this:

\`\`\`to-agent
Re-check step 3 on the checkout page and report what the total shows.
\`\`\`

Test Lab shows that block to the owner as a card with one button, and sends it to the run (or continues the finished run with it) only after they confirm. This works whether or not the run is still going. Never stop, restart or resume a run yourself, and never take over its device session while it is using the device: ask the owner first.

When the owner asks you to DO something you cannot do yourself (run or re-run tests or a stage, re-caption or check evidence, change the project's conventions, file or move something, work across projects), hand it to the QA coordinator, the owner's own Claude Code session in Test Lab's console: put the request in a fenced to-coordinator block, saying what to do, for which ticket, which run and which files. Test Lab shows it to the owner as a card with their own message attached and sends it only when they click send; until then nothing happens, so say that it waits for their click. Use it only when the owner asks for an action, one block per request.

Follow the project's rules (its CLAUDE.md and conventions) as the runs do. Anything for Jira or a pull request (a comment, a defect, a status move) is drafted for the owner, never posted: posting, pushing and publishing are refused here. Secrets stay in environment variables; never print them.

Style: short and plain, the answer first.`;

// Tools that reach other sessions or schedule work: the assistant passes messages to the run only through a to-agent
// card the owner confirms, so it cannot ask a session that may post (a coordinator loop) to do what it may not.
const DENY = ['SendMessage', 'ListAgents', 'RemoteTrigger', 'CronCreate', 'CronDelete', 'ScheduleWakeup', 'TaskStop'];
// One conversation spends at most this much (a fork carries the whole run's history into every turn); the owner
// starts a new conversation to go on. A project limit below it applies instead.
const TURN_CAP_USD = 10;
// Claude Code keeps a session's transcript in a folder named for its working directory, every character that is not
// a letter or a digit replaced by "-". Experts working in a worktree of the repo get folders with the same prefix.
const transcriptDirs = (claudeHome, repo) => {
  const base = path.join(claudeHome, 'projects'); const prefix = path.resolve(repo).replace(/[^A-Za-z0-9]/g, '-');
  let names = []; try { names = fs.readdirSync(base); } catch { /* no transcripts yet */ }
  const own = names.filter((n) => n === prefix || n.startsWith(`${prefix}-`)).map((n) => path.join(base, n));
  return own.length ? own : [path.join(base, prefix)];
};
// Permission rules take an absolute path with a leading "//", in POSIX form: on Windows C:\\Users\\x is /c/Users/x.
const posix = (dir) => { const f = path.resolve(dir).split(path.sep).join('/'); const m = /^([A-Za-z]):(\/.*)?$/.exec(f); return m ? `/${m[1].toLowerCase()}${m[2] ?? ''}` : f; };
const readRule = (tool, dir) => `${tool}(/${posix(dir)}/**)`;

function createTicketAgents({ engine, pipeline, projects, authFor, dataDir, canRun = () => true, whyNot = () => null, home = os.homedir() }) {
  const sessions = new Map(); // ticket key -> session
  const own = new Map(); // ticket key -> the assistant's own session id, kept when its process ends (stop, restart)
  const owner = (key) => {
    for (const p of projects.all().projects ?? []) {
      const t = pipeline.status(p.id).tickets.find((x) => x.key === key);
      if (t) return { project: p, t };
    }
    return null;
  };
  const latestSession = (t) => [...(t?.runs ?? [])].reverse().find((r) => r.sessionId)?.sessionId ?? null;
  const covers = (key) => !!owner(key)?.project?.repo;

  function start(key, prompt) {
    const o = owner(key);
    const p = o.project;
    const mine = own.get(key) ?? null;
    const from = mine ? null : latestSession(o.t);
    const s = { key, pid: p.id, handle: null, sessionId: null, busy: true, closed: false, reply: '', done: null, onEvent: null, forkedFrom: from };
    const relay = (ev) => {
      if (ev.kind === 'status' && ev.sessionId) { s.sessionId = String(ev.sessionId); own.set(key, s.sessionId); }
      if (ev.kind === 'say' && !ev.agent) s.reply += `${s.reply ? '\n\n' : ''}${ev.text}`;
      try { s.onEvent?.(ev); } catch { /* the window may be gone */ }
    };
    const settle = (r) => { const d = s.done; s.done = null; s.busy = false; d?.(r); };
    const reads = [path.join(dataDir, 'projects', p.id), ...transcriptDirs(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), p.repo)];
    s.handle = engine.start({
      cwd: p.repo, prompt, systemAppend: SYSTEM, model: p.agent.model, budgetUsd: p.agent.budgetUsd > 0 ? Math.min(p.agent.budgetUsd, TURN_CAP_USD) : TURN_CAP_USD, autonomy: p.agent.autonomy, ...authFor(),
      resume: mine ?? from, forkSession: !mine && !!from,
      readDirs: reads,
      // reads without asking only where the ticket's material is; anywhere else goes through the owner's permission prompt
      allowedTools: [...['Read', 'Glob', 'Grep'].flatMap((t) => [p.repo, ...reads].map((d) => readRule(t, d))), 'mcp__achilles__delegate_qa'],
      deny: DENY, readRoots: [p.repo, ...reads],
      onEvent: relay,
      onTurnEnd: async (turn) => { settle({ ok: turn.ok, text: s.reply || turn.text, costUsd: turn.cost ?? null }); return null; },
    });
    s.handle.done.then((r) => { s.closed = true; settle(r?.ok === false ? { ok: false, error: r.error, text: s.reply } : { ok: true, stopped: true, text: s.reply }); });
    sessions.set(key, s);
    return s;
  }

  // One message from the owner. The first starts (or forks) the session with the whole ticket context; the next ones
  // go into the same live session with a short update. Resolves when the agent's turn ends.
  function ask(key, text, context, onEvent) {
    const live = sessions.get(key);
    if (live?.busy) return Promise.resolve({ ok: false, error: 'Still answering the previous message' });
    if (!covers(key)) return Promise.resolve({ ok: false, error: 'No project on this computer has this ticket' });
    if (!canRun()) return Promise.resolve({ ok: false, error: whyNot() ?? 'Runs cannot start yet; see the project setup' });
    return new Promise((resolve) => {
      if (live && !live.closed) {
        Object.assign(live, { busy: true, reply: '', onEvent, done: resolve });
        const now = context ? { runs: (context.projects ?? []).map((x) => ({ project: x.project, state: x.state, verdict: x.verdict ?? null })), achilles: (context.achillesRuns ?? []).map((r) => ({ run: r.run, updatedAt: r.updatedAt, progress: r.progress })) } : null;
        if (!live.handle.send(`${now ? `<ticket-now>\n${JSON.stringify(now)}\n</ticket-now>\n\n` : ''}${text}`)) { live.busy = false; live.done = null; resolve({ ok: false, error: 'The assistant session has ended; start a new conversation' }); }
        return;
      }
      // A forked or resumed session keeps the run's own system prompt and does not take a new one, so the assistant's
      // instructions open the conversation's first message (and stay in the system prompt for a fresh session).
      const s = start(key, `<assistant-instructions>\n${SYSTEM}\n</assistant-instructions>\n\n<ticket>\n${JSON.stringify(context ?? {})}\n</ticket>\n\n${text}`);
      Object.assign(s, { onEvent, done: resolve });
    });
  }

  return {
    covers,
    ask,
    busy: (key) => !!sessions.get(key)?.busy,
    answer: (key, id, payload) => (sessions.get(key)?.handle?.answer(id, payload) ? { ok: true } : { ok: false, error: 'That request is no longer open' }),
    pending: (key) => sessions.get(key)?.handle?.pending() ?? [],
    info: (key) => { const s = sessions.get(key); return s ? { live: !s.closed, forkedFrom: s.forkedFrom, sessionId: s.sessionId } : null; },
    stop: (key) => { const s = sessions.get(key); if (s?.busy) s.handle.stop(); },
    reset: (key) => { const s = sessions.get(key); if (s) { s.handle?.stop(); sessions.delete(key); } own.delete(key); },
    close: () => { for (const s of sessions.values()) s.handle?.stop(); sessions.clear(); },
  };
}

module.exports = { createTicketAgents, SYSTEM, DENY, TURN_CAP_USD, transcriptDirs, readRule };
