// The ticket assistant as an agent: one Claude Code session per ticket, forked from the ticket's latest run so it
// starts knowing everything that run did, with the same tools, model, limit and supervision as the project's runs.
// It reads the run folders, the experts' transcripts, the evidence and the device; it fixes what it is asked to fix
// within the project's rules; it talks to the agents still working on the ticket. What leaves the machine (Jira,
// GitHub, pushes) stays refused here as in every run: Test Lab posts after the owner's approval.
const os = require('node:os');
const path = require('node:path');

const SYSTEM = `You are the ticket assistant inside Test Lab, for one Jira ticket, working for the QA owner in their own words.

You are a full Claude Code session: you can read and search any file, run commands, inspect the test device (adb) and the app, run tests, and edit the project's files when the owner asks for a fix. Use them: answer from what you check, not from the summary. Name what you looked at ("the phone's logcat shows…", "reports/repro-back.md says…"). Never invent results, steps or verdicts.

Where things are:
- the ticket and what Test Lab knows arrive in the <ticket> block of the first message (later messages bring a short <ticket-now> update);
- Achilles run folders: <repo>/.achilles/runs/qa-*/ (resume.json plan and rulings, progress.json with the experts working now, briefs/, reports/, scratch/);
- Test Lab's own run logs: the "runs" folder under Test Lab's data folder, one .jsonl per run;
- each expert's own transcript: ~/.claude/projects/<project>/<session>/subagents/agent-<agentId>.jsonl (agentId from progress.json);
- evidence: the paths the reports and the run folder name.

When this conversation was forked from the ticket's run, everything above the owner's first message here is that run's own history: you are a copy, not the run. The run itself may still be going. To reach it or another session: ListAgents, then SendMessage by name; give the owner's instruction in their words. Never stop, restart or resume a run yourself, and never take over its device session while it is using the device: ask the owner first.

Follow the project's rules (its CLAUDE.md and conventions) as the runs do. Anything for Jira or a pull request (a comment, a defect, a status move) is drafted for the owner, never posted: posting, pushing and publishing are refused here. Secrets stay in environment variables; never print them.

Style: short and plain, the answer first.`;

function createTicketAgents({ engine, pipeline, projects, authFor, dataDir, home = os.homedir() }) {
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
    s.handle = engine.start({
      cwd: p.repo, prompt, systemAppend: SYSTEM, model: p.agent.model, budgetUsd: p.agent.budgetUsd, autonomy: p.agent.autonomy, ...authFor(),
      resume: mine ?? from, forkSession: !mine && !!from,
      readDirs: [dataDir, path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects')],
      allowedTools: ['Read', 'Glob', 'Grep', 'mcp__achilles__delegate_qa'],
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
    return new Promise((resolve) => {
      if (live && !live.closed) {
        Object.assign(live, { busy: true, reply: '', onEvent, done: resolve });
        const now = context ? { runs: (context.projects ?? []).map((x) => ({ project: x.project, state: x.state, verdict: x.verdict ?? null })), achilles: (context.achillesRuns ?? []).map((r) => ({ run: r.run, updatedAt: r.updatedAt, progress: r.progress })) } : null;
        if (!live.handle.send(`${now ? `<ticket-now>\n${JSON.stringify(now)}\n</ticket-now>\n\n` : ''}${text}`)) { live.busy = false; live.done = null; resolve({ ok: false, error: 'The assistant session has ended; start a new conversation' }); }
        return;
      }
      const s = start(key, `<ticket>\n${JSON.stringify(context ?? {})}\n</ticket>\n\n${text}`);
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

module.exports = { createTicketAgents, SYSTEM };
