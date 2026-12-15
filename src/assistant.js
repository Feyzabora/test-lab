// The chat assistant: a separate, headless Claude Code session that answers questions about the QA loop
// from the state Test Lab already reads, and walks newcomers through setup.
// It is not the coordinator and cannot act on it: no tools, no MCP servers, no plugins, no project settings.
// It never sees secrets (it has no file access) and is told not to ask for them.
const { spawn } = require('node:child_process');
const { launcher } = require('./winbin');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SYSTEM = `You are the assistant inside Test Lab, a desktop window onto a QA loop: a long-running Claude Code session (the "coordinator") that picks Jira tickets, runs the Achilles "verify-change" workflow on each by dispatching experts (inspector, author, reviewer, reproducer, doc-writer), and files what it finds.

Every message you get starts with a <state> block: what Test Lab read from disk a moment ago (the coordinator, tickets in flight with their plan, current stage, experts and next action, the queue, and how this machine's setup stands). Answer from it. If the state does not hold the answer, say so plainly; never invent ticket status, steps or results.

You cannot do anything to the loop: you have no tools and cannot read files, run commands, post to Jira or message the coordinator. When the user wants the coordinator to do or know something, write the exact message for them and tell them to press "send to coordinator"; say that the loop takes it as information and may not answer.

Setup and support: help newcomers get the loop working (role, test-automation checkout, Atlassian email and API token, the pipeline's shared test accounts and service tokens, plugin install with "node scripts/onboard.mjs", "npm ci" in the checkout, then starting Claude Code in the checkout and saying "start the QA pipeline"). NEVER ask for, repeat or accept a password, token or key in this chat: chats are stored and sent to an API. If the user pastes one, tell them to rotate it if it is real and to enter it in Settings instead. Point to the place to enter things with these markers, each on its own line, which Test Lab turns into buttons:
[[run:KEY]] [[open:settings]] [[open:settings:machine]] [[open:settings:atlassian]] [[open:settings:accounts]] [[open:settings:services]] [[open:onboarding]] [[open:ticket:KEY]]

Projects: Test Lab also tests tickets itself, without a coordinator. The state's "projects" lists them: each covers one Jira project key, picks up tickets by its query, and runs one ticket at a time; the person answers its questions and approves what it posts in the Projects view. When the user asks to test, verify or run a ticket and a project covers its key, do not send them to the coordinator: put [[run:KEY]] in the reply with the full key (for "9453" and one project with key PAYEX, PAYEX-9453). That shows a button; the user pressing it starts the run, you do not. If the number could be something else (a board or PR number), say which key the button uses. If a run is already in progress in that project, say the ticket will wait in the queue.

Style: short and plain, the answer first. Use ticket keys as written. Stage names in a plan are the orchestrator's own free text; a workflow step marked "inferred" is Test Lab's reading of that name, so say "about step N" for those.`;

function createAssistant({ dir, bin = 'claude', model = 'sonnet', budgetUsd = 0.5 }) {
  let sessionId = null;
  let started = false;
  let child = null;
  let stopped = false;

  function ask(text, state, onEvent) {
    if (child) return Promise.resolve({ ok: false, error: 'Still answering the previous message' });
    fs.mkdirSync(dir, { recursive: true }); // an empty folder of its own: no project settings, hooks or CLAUDE.md apply
    if (!sessionId) sessionId = crypto.randomUUID();
    const args = [
      '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--restricted',
      '--model', model, '--max-budget-usd', String(budgetUsd), '--system-prompt', SYSTEM,
      ...(started ? ['--resume', sessionId] : ['--session-id', sessionId]),
    ];
    return new Promise((resolve) => {
      let out = '';
      let buf = '';
      let err = '';
      let result = null;
      try { const l = launcher(bin); child = spawn(l.file, [...l.pre, ...args], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } }); }
      catch (e) { child = null; return resolve({ ok: false, error: `Could not start Claude Code: ${e.message}` }); }
      const done = (r) => { if (child) { child = null; resolve(r); } };
      child.on('error', (e) => done({ ok: false, error: e.code === 'ENOENT' ? 'Claude Code is not installed on this machine (the "claude" command was not found)' : String(e.message) }));
      child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      child.stdout.on('data', (d) => {
        buf += d;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          let ev; try { ev = JSON.parse(line); } catch { continue; }
          if (ev.type === 'system' && ev.subtype === 'init') { started = true; onEvent?.({ type: 'init', tools: ev.tools ?? [], mcp: (ev.mcp_servers ?? []).length, model: ev.model ?? null }); }
          else if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') { out += ev.event.delta.text; onEvent?.({ type: 'delta', text: ev.event.delta.text }); }
          else if (ev.type === 'assistant' && !out) { const t = (ev.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join(''); if (t) { out = t; onEvent?.({ type: 'delta', text: t }); } }
          else if (ev.type === 'result') result = ev;
        }
      });
      child.on('close', (code) => {
        if (stopped) { stopped = false; return done({ ok: true, stopped: true, text: out }); }
        if (result && !result.is_error) return done({ ok: true, text: out || result.result || '', costUsd: result.total_cost_usd ?? null });
        const why = result?.result || err.trim().split('\n').pop() || `Claude Code stopped with code ${code}`;
        done({ ok: false, error: /log ?in|auth|credential|api key/i.test(why) ? `Claude Code is not signed in: run "claude" once in a terminal and sign in. (${why.slice(0, 160)})` : why.slice(0, 300), text: out });
      });
      child.stdin.end(`<state>\n${JSON.stringify(state)}\n</state>\n\n${text}`);
    });
  }

  return {
    ask,
    stop: () => { if (child) stopped = true; try { child?.kill(); } catch { /* gone */ } },
    reset: () => { try { child?.kill(); } catch { /* gone */ } sessionId = null; started = false; },
    busy: () => !!child,
  };
}

// A message to the live coordinator goes through the machine's own session channel (the lets-code hook),
// which hands it to that session as information. Nothing else can reach a running session safely:
// resuming it would start a second copy of the loop.
function run(bin, args, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { const l = launcher(bin); child = spawn(l.file, [...l.pre, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return resolve({ code: -1, out: e.message, missing: true }); }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: String(e.message), missing: e.code === 'ENOENT' }); });
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: out.trim() }); });
  });
}

// The channel addresses a Claude Code session by its process: claude:<pid>. The pid comes from Claude Code's own
// list of sessions, matched on the session id, so only a session that is running right now can be addressed.
async function sendToCoordinator({ bin = 'lets-code', claudeBin = 'claude', sessionId, text, waitSeconds = 10 }) {
  if (!sessionId) return { ok: false, error: 'No running coordinator session was found on this machine' };
  const body = String(text ?? '').trim();
  if (!body) return { ok: false, error: 'The message is empty' };
  if (body.length > 4000) return { ok: false, error: 'The message is too long (4,000 characters at most)' };
  const list = await run(claudeBin, ['agents', '--json']);
  if (list.missing) return { ok: false, error: 'Claude Code is not installed on this machine' };
  let pid = null;
  try { const all = JSON.parse(list.out); pid = (Array.isArray(all) ? all : all.agents ?? []).find((a) => a.sessionId === sessionId)?.pid ?? null; } catch { /* handled below */ }
  if (!Number.isInteger(pid)) return { ok: false, error: 'The coordinator session is not running right now' };
  const r = await run(bin, ['message', `claude:${pid}`, '--wait', String(waitSeconds), '--', body], (waitSeconds + 15) * 1000);
  if (r.missing) return { ok: false, error: 'The session channel (lets-code) is not installed on this machine' };
  return r.code === 0 ? { ok: true, note: r.out.slice(0, 300) } : { ok: false, error: r.out.slice(0, 300) || `lets-code stopped with code ${r.code}` };
}

module.exports = { createAssistant, sendToCoordinator, SYSTEM };
