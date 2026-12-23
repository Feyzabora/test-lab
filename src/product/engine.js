// The agent runtime the product owns: one Claude Agent SDK session per ticket, with the bundled Achilles plugin
// loaded from the app itself. Nothing here depends on a Claude Code install, its settings or its sign-in: user and
// project settings are not loaded, and the session gets only the plugin, the project folder and the key it is given.
const fs = require('node:fs');
const path = require('node:path');
const { launcher } = require('../winbin');

const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
let sdkModule = null;
const loadSdk = async () => (sdkModule ??= await import('@anthropic-ai/claude-agent-sdk'));

// Never available to a run, whatever the autonomy: anything that publishes outside the machine. Posting is the
// app's job, after the approval gate.
const NEVER = ['Bash(git push *)', 'Bash(gh pr create *)', 'Bash(gh pr comment *)', 'Bash(gh pr merge *)', 'Bash(gh pr review *)', 'Bash(gh pr edit *)', 'Bash(gh pr close *)', 'Bash(gh pr reopen *)', 'Bash(gh pr ready *)', 'Bash(gh issue *)', 'Bash(gh release *)', 'Bash(gh api *)', 'Bash(npm publish *)'];

// A second line behind NEVER: the patterns there miss `git -C dir push`, `/usr/bin/git push`, `cd x && git push`, an
// alias in a subshell and the like. Anything that looks like publishing is refused here as well, before autonomy.
const API_KEY_CAP_USD = 100;
const PUBLISH_REFUSED = 'Publishing (push, pull requests, issues, releases, packages) is not available to a run. Test Lab posts results itself, as the person approved or allowed.';
function publishes(command) {
  const c = String(command ?? '');
  // each simple command on its own: split on ; && || | newlines and command substitutions
  for (const seg of c.split(/;|&&|\|\||\||\n|\$\(|\)|`/)) {
    const words = seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    for (let i = 0; i < words.length; i += 1) {
      if (!/(^|\/)git$/.test(words[i])) continue;
      let k = i + 1; // skip git's own options to reach the subcommand
      while (k < words.length && words[k].startsWith('-')) k += /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(words[k]) ? 2 : 1;
      if (/^(push|send-email|request-pull)$/.test(words[k] ?? '')) return true;
    }
  }
  // gh: reading a pull request (view, diff, checks, list, status, checkout) is how a pre-merge stage finds the change
  return /\bgh\s+pr\s+(?!(view|diff|checks|list|status|checkout)\b)\S/.test(c) || /\bgh\s+pr\s*$/.test(c) || /\bgh\s+(issue|release|api|repo|gist|secret|workflow)\b/.test(c) || /\b(npm|pnpm|yarn)\s+publish\b/.test(c)
    || /\bcurl\b[^|;&]*-X\s*(POST|PUT|PATCH|DELETE)\b[^|;&]*atlassian\.net/i.test(c);
}

function toolBrief(name, input = {}) {
  if (name === 'Bash') return clip(input.description ? `${input.description} · ${input.command ?? ''}` : input.command, 400);
  if (name === 'mcp__achilles__delegate_qa') return clip(input.task, 500);
  if (/__propose_bug$/.test(name)) return clip(input.summary ?? '', 300); // shown after the tool's name: "propose_bug: <summary>"
  if (name === 'AskUserQuestion') return clip((input.questions ?? []).map((q) => q.question).join(' / '), 600);
  if (name === 'Agent' || name === 'Task') return clip(`${input.subagent_type ?? 'agent'}: ${input.description ?? ''}`, 300);
  if (/^(Read|Edit|Write|NotebookEdit)$/.test(name)) return clip(input.file_path, 300);
  if (name === 'Skill') return clip(`${input.skill ?? ''} ${input.args ?? ''}`, 200);
  const s = JSON.stringify(input); return clip(s === '{}' ? '' : s, 300);
}
const resultText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '');

function queue() {
  const items = []; let wake = null; let ended = false;
  return {
    push(v) { items.push(v); wake?.(); },
    end() { ended = true; wake?.(); },
    async* [Symbol.asyncIterator]() {
      for (;;) {
        while (items.length) yield items.shift();
        if (ended) return;
        await new Promise((r) => { wake = r; }); wake = null;
      }
    },
  };
}

// The environment a run starts with. Claude Code mode signs in the way the person's own Claude Code does, so any API
// key or token in the app's environment is removed (it would be billed instead of the plan), and so are the variables
// of a Claude Code session the app may itself have been started from.
function runEnv({ claudePath, apiKey, env }) {
  const base = { ...process.env };
  for (const k of Object.keys(base)) if (/^(CLAUDE_?CODE|CLAUDECODE|CLAUDE_AGENT|CLAUDE_JOB|CLAUDE_SESSION|CLAUDE_PROJECT|CLAUDE_ENV|CLAUDE_CONFIG_DIR_OVERRIDE)/.test(k)) delete base[k];
  if (claudePath) { delete base.ANTHROPIC_API_KEY; delete base.ANTHROPIC_AUTH_TOKEN; }
  return { ...base, ACHILLES_SKIP_CLAUDE_REGISTRATION: '1', ...env, ...(!claudePath && apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}) };
}

function createEngine({ pluginPath, sdk = loadSdk }) {
  // claudePath: run on the person's installed Claude Code and its sign-in (their plan). Without it, the bundled
  // runtime with apiKey.
  function start({ cwd, prompt, systemAppend = '', model = 'claude-opus-5-5', budgetUsd = 0, apiKey = null, claudePath = null, env = {}, autonomy = 'auto', extraDirs = [], readDirs = [], resume = null, forkSession = false, allowedTools = null, deny = [], readRoots = null, protect = [], tools = [], toolServer = 'testlab', onCommand = null, projectRules = null, grants = [], onEvent, onTurnEnd }) {
    // projectRules: { text, parts, judge }, only where the person turned them on (project-rules.js): the project's rules as
    // text for the run and, in parts, for each expert; judge(call) before every tool call can refuse it and nothing else.
    // onCommand(command, { cwd }): asked before every shell command, a subagent's too; { deny } refuses it. grants: calls (by
    // their sig: for Bash the command itself) the person allowed before the run was set aside: each is good once, for exactly that call.
    const given = [...grants]; const sigOf = (name, x) => require('node:crypto').createHash('sha256').update(JSON.stringify([name, name === 'Bash' ? String(x?.command ?? '') : x])).digest('hex').slice(0, 32);
    const no = (why) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } });
    // readRoots: reading files (Read, Glob, Grep) outside these folders asks the person, whatever auto mode would decide
    // Compared as real paths (macOS /var is /private/var; a root may be a symlink): a path not there yet is taken from
    // its nearest existing folder, and a symlink inside a root that leads out of it counts as outside.
    const real = (p) => { let at = path.resolve(cwd, String(p)); const rest = []; for (;;) { try { return path.join(fs.realpathSync(at), ...rest); } catch { const up = path.dirname(at); if (up === at) return path.resolve(cwd, String(p)); rest.unshift(path.basename(at)); at = up; } } };
    const roots = readRoots?.map((d) => real(d)) ?? null;
    // protect: Test Lab's own files (its projects with their permissions, its vault, the tickets' records). No session
    // edits them; the permissions are sealed in the vault as well, for a write that goes another way.
    const FOLDER_REFUSED = 'Only the QA coordinator asks for things there. A run and the ticket assistant leave their result and Test Lab posts it.';
    // { all() }: folders and files no session of Test Lab's reads, writes or names in a command, looked up at each call. It
    // stops a run that tries, not a program that hides the name: a run has the person's rights on this computer.
    const shut = () => protect.flatMap((x) => (typeof x?.all === 'function' ? x.all() : [])); const low = (s) => (process.platform === 'linux' ? s : s.toLowerCase());
    const inShut = (p) => { const f = low(real(p)); return shut().some((d) => { const r = low(real(d)); return f === r || f.startsWith(r + path.sep); }); };
    const touches = (command, at) => {
      if (inShut(at)) return true; const plain = low(String(command ?? '').replace(/["']/g, '')); const all = shut();
      // a backslash hides a letter in a shell, and is a folder's mark on Windows: both are looked at
      return [plain.replace(/\\/g, ''), plain.replace(/\\+/g, '/')].some((c) => /(?:^|[^\w-])\.testlab(?![\w-])|jira-requests|\btlp_/.test(c)
        || all.some((d) => [d, real(d)].some((x) => c.includes(low(String(x).replace(/\\/g, '/')))) || (d.endsWith('.jsonl') && c.includes(low(path.basename(d)))))
        || c.split(/[\s;|&<>()=`$]+/).some((w) => w.includes('/') && inShut(path.resolve(at, w))));
    };
    const own = (p) => { const f = real(p); const same = process.platform === 'win32' || process.platform === 'darwin' ? (a, b) => a.toLowerCase() === b.toLowerCase() : (a, b) => a === b; return inShut(p) || protect.filter((x) => typeof x.all !== 'function').some((x) => (typeof x === 'string' ? same(real(x), f) : x.all ? same(f.slice(0, real(x.all).length + 1), real(x.all) + path.sep) : same(path.basename(f), x.name) && !path.relative(real(x.under), f).startsWith('..') && path.relative(real(x.under), f).split(path.sep).length === 2)); };
    const outside = (p) => { const f = real(p); return !roots.some((r) => f === r || f.startsWith(r + path.sep)); };
    // An API key is billed per token: there "no limit" still ends a run at API_KEY_CAP_USD, so a run that loops cannot
    // spend without end. On a Claude plan usage belongs to the plan, and no limit means none.
    const cap = budgetUsd > 0 ? budgetUsd : apiKey ? API_KEY_CAP_USD : 0;
    const input = queue();
    const ownDirs = extraDirs.map((d) => path.resolve(d));
    const pending = new Map(); // requests waiting for the person
    const agents = new Map(); // tool use id of a background task -> who it is
    let background = 0; let limit = null; let seq = 0; let q = null; let closed = false; let lastErr = '';
    const emit = (ev) => { try { onEvent({ at: new Date().toISOString(), ...ev }); } catch { /* the window may be gone */ } };
    const userTurn = (text) => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, origin: { kind: 'human' } });
    const ask = (kind, payload, signal) => new Promise((resolve) => {
      const id = `r${++seq}`;
      pending.set(id, resolve);
      signal?.addEventListener('abort', () => { if (pending.delete(id)) { emit({ kind: 'request-closed', id }); resolve(null); } }, { once: true });
      emit({ kind, id, ...payload });
    });
    const who = (m) => (m.parent_tool_use_id ? agents.get(m.parent_tool_use_id) ?? 'expert' : null);

    const done = (async () => {
      const mod = await sdk(); const { query } = mod;
      // tools Test Lab itself serves to this session only (the ticket assistant's propose_bug), in process
      const mcpServers = tools.length ? { [toolServer]: mod.createSdkMcpServer({ name: toolServer, version: '1.0.0', tools: tools.map((t) => mod.tool(t.name, t.description, t.shape(require('zod').z), async (args) => {
        const r = await t.handler(args); return { content: [{ type: 'text', text: String(r?.text ?? '') }], ...(r?.isError ? { isError: true } : {}) };
      })) }) } : null;
      q = query({
        prompt: input,
        options: {
          cwd, model, ...(cap > 0 ? { maxBudgetUsd: cap } : {}), plugins: [{ type: 'local', path: typeof pluginPath === 'function' ? pluginPath() : pluginPath }],
          ...(resume ? { resume, ...(forkSession ? { forkSession: true } : {}) } : {}), // a resumed run continues its own Claude Code session, with its conversation; a fork copies it into a new session and leaves the original alone
          settingSources: [], strictMcpConfig: true, ...(mcpServers ? { mcpServers } : {}),
          // auto: Claude Code's classifier approves what is safe and asks the person (canUseTool) when it cannot decide
          permissionMode: autonomy === 'auto' ? 'auto' : 'acceptEdits', additionalDirectories: [...extraDirs, ...readDirs], // readDirs: code repositories a pre-merge stage reads; the brief tells it to check changes out in a worktree under its own folder
          allowedTools: allowedTools ?? ['mcp__achilles__delegate_qa', 'Read', 'Glob', 'Grep'], disallowedTools: [...NEVER, ...deny],
          systemPrompt: { type: 'preset', preset: 'claude_code', append: projectRules?.text ? `${systemAppend}\n\n${projectRules.text}` : systemAppend },
          env: runEnv({ claudePath, apiKey, env }),
          // on Windows an npm-installed Claude Code is a .cmd shim: hand the SDK the .exe or .js it wraps
          ...(claudePath ? (() => { const l = launcher(claudePath); return l.kind === 'direct' ? { pathToClaudeCodeExecutable: l.file } : l.kind === 'node' ? { pathToClaudeCodeExecutable: l.script } : {}; })() : {}),
          stderr: (d) => { lastErr = clip(`${lastErr}${d}`.slice(-600), 600); },
          // the publishing check runs on every Bash call, whoever approves it: in auto mode the classifier may
          // approve a call without canUseTool being asked
          // onFailure 'block': a check that throws, or whose answer cannot be read, refuses the call; by default it would go ahead
          hooks: { PreToolUse: [{ matcher: 'Bash', timeout: 60, onFailure: 'block', hooks: [async (h) => (publishes(h?.tool_input?.command)
            ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: PUBLISH_REFUSED } } : {})] },
          // the longest wait inside (a phone restarting) ends well before this timeout, so the refusal says why
          ...(onCommand ? [{ matcher: 'Bash|Monitor|PowerShell', timeout: 180, onFailure: 'block', hooks: [async (h) => { try { const r = await onCommand(String(h?.tool_input?.command ?? ''), { cwd: h?.cwd ?? cwd }); return r?.deny ? no(r.deny) : {}; } catch (err) { return no(`Test Lab could not check this command (${err?.message ?? err}), so it did not run.`); } }] }] : []),
          ...(protect.length ? [{ matcher: 'Write|Edit|MultiEdit|NotebookEdit', timeout: 60, onFailure: 'block', hooks: [async (h) => { const t = h?.tool_input ?? {}; const where = t.file_path ?? t.notebook_path ?? null; return where && own(where) ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'That file is Test Lab\'s own. What Test Lab may do on its own is set by the owner in Settings → Permissions.' } } : {}; }] }] : []),
          ...(protect.some((x) => x?.all) ? [{ matcher: 'Bash|Monitor|PowerShell|Read|Glob|Grep', timeout: 60, onFailure: 'block', hooks: [async (h) => { const t = h?.tool_input ?? {}; const at = h?.cwd ?? cwd; const where = [t.file_path, t.path, h?.tool_name === 'Glob' ? String(t.pattern ?? '').split(/[*?[{]/)[0] : null].filter(Boolean); return where.some((p) => inShut(path.resolve(at, p))) || (t.command != null && touches(t.command, at)) ? no(FOLDER_REFUSED) : {}; }] }] : []),
          ...(roots ? [{ matcher: 'Read|Glob|Grep', timeout: 60, onFailure: 'block', hooks: [async (h) => {
            const t = h?.tool_input ?? {}; const where = t.file_path ?? t.path ?? null;
            return where && outside(where) ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Outside the ticket\'s folders' } } : {};
          }] }] : []),
          // the project's own checks, last: only a refusal is passed on, and one that could not be asked is a refusal. They end
          // well before this timeout, so the refusal says why
          ...(projectRules?.judge ? [{ timeout: 180, onFailure: 'block', hooks: [async (h) => { try { const r = await projectRules.judge(h); return r?.deny ? no(r.deny) : {}; } catch (err) { return no(`The project's own checks could not be run (${err?.message ?? err}), so this did not run.`); } }] }] : [])],
          ...(projectRules?.parts?.length ? { SubagentStart: [{ hooks: projectRules.parts.map((x) => async () => ({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: x } })) }] } : {}) },
          canUseTool: async (name, toolInput, opts) => {
            if (name === 'AskUserQuestion') {
              const questions = (toolInput.questions ?? []).map((x) => ({ question: clip(x.question, 800), header: x.header ?? '', multi: !!x.multiSelect, options: (x.options ?? []).map((o) => ({ label: clip(o.label, 160), description: clip(o.description ?? '', 300) })) }));
              // more: the call says more than these texts (another field, a text too long to show whole, a subagent asking)
              const only = (o, ...keys) => Object.keys(o ?? {}).every((k) => keys.includes(k)); const l = toolInput.questions ?? [];
              const more = !!opts?.agentID || !only(toolInput, 'questions') || l.some((x) => !only(x, 'question', 'header', 'multiSelect', 'options') || String(x.question ?? '').length > 800 || (x.options ?? []).some((o) => !only(o, 'label', 'description') || String(o.label ?? '').length > 160 || String(o.description ?? '').length > 300));
              const answers = await ask('question', { questions, agent: null, ...(more ? { more } : {}) }, opts?.signal);
              if (!answers) return { behavior: 'deny', message: 'Nobody answered.' };
              return { behavior: 'allow', updatedInput: { ...toolInput, answers } };
            }
            if (name === 'Bash' && publishes(toolInput.command)) return { behavior: 'deny', message: PUBLISH_REFUSED };
            // the run's own output folder (the verdict) is Test Lab's, not the project's: writing there needs no question
            if (/^(Write|Edit)$/.test(name) && ownDirs.some((d) => path.resolve(String(toolInput.file_path ?? '')).startsWith(d + path.sep))) return { behavior: 'allow' };
            if (autonomy === 'autonomous') return { behavior: 'allow' };
            const sig = sigOf(name, toolInput); const at = given.indexOf(sig); if (at >= 0) { given.splice(at, 1); return { behavior: 'allow' }; }
            const ok = await ask('permission', { tool: name, text: toolBrief(name, toolInput), sig }, opts?.signal);
            return ok?.allow ? { behavior: 'allow' } : { behavior: 'deny', message: ok?.reason || 'The person declined this action.' };
          },
        },
      });
      input.push(userTurn(prompt));
      emit({ kind: 'you', text: clip(prompt, 4000), system: true });
      for await (const m of q) {
        if (m.type === 'system') {
          if (m.subtype === 'init') emit({ kind: 'status', sessionId: m.session_id ?? null, text: `Session started · ${m.model} · ${claudePath ? `Claude Code ${m.claude_code_version ?? ''}`.trim() : 'API key'}`, keySource: m.apiKeySource ?? null, plugin: (m.plugins ?? []).some((p) => p.name === 'achilles'), plugins: (m.plugins ?? []).map((p) => p.name), skills: (m.skills ?? []).length, foreign: (m.skills ?? []).filter((s) => !s.startsWith('achilles:') && s.includes(':')).slice(0, 10) });
          else if (m.subtype === 'task_started') { agents.set(m.tool_use_id, m.subagent_type ? String(m.subagent_type).replace(/^achilles:achilles-/, '') : 'expert'); emit({ kind: 'task', state: 'started', task: m.task_id, agent: agents.get(m.tool_use_id), text: clip(m.description, 300) }); }
          else if (m.subtype === 'task_progress') emit({ kind: 'task', state: 'progress', task: m.task_id, agent: agents.get(m.tool_use_id) ?? null, text: clip(m.description ?? m.summary ?? '', 300) });
          else if (m.subtype === 'task_notification' || m.subtype === 'task_updated') { const st = m.status ?? m.patch?.status; if (st && st !== 'running') emit({ kind: 'task', state: st, task: m.task_id, agent: agents.get(m.tool_use_id) ?? null, text: clip(m.summary ?? '', 300) }); }
          else if (m.subtype === 'background_tasks_changed') background = (m.tasks ?? []).length;
          else if (m.subtype === 'ui_status' && m.text) emit({ kind: 'status', text: clip(m.text, 200), live: true });
        } else if (m.type === 'rate_limit_event') { const i = m.rate_limit_info ?? {}; limit = i.status === 'rejected' && !i.isUsingOverage ? { resetsAt: i.resetsAt ?? null } : null; // Claude's usage limit, and when it resets
        } else if (m.type === 'assistant') {
          for (const c of m.message?.content ?? []) {
            if (c.type === 'text' && c.text?.trim()) emit({ kind: 'say', agent: who(m), text: clip(c.text, 8000) });
            else if (c.type === 'tool_use') emit({ kind: 'tool', agent: who(m), tool: c.name, text: toolBrief(c.name, c.input), id: c.id });
          }
        } else if (m.type === 'user') {
          const c = m.message?.content;
          if (typeof c === 'string') { if (!m.isReplay && m.origin?.kind !== 'human') emit({ kind: 'note', agent: who(m), text: clip(c, 3000) }); }
          else for (const b of Array.isArray(c) ? c : []) if (b.type === 'tool_result') emit({ kind: 'tool-result', id: b.tool_use_id, error: !!b.is_error, text: clip(resultText(b.content), 1500) });
        } else if (m.type === 'result') {
          emit({ kind: 'turn', ok: m.subtype === 'success', subtype: m.subtype, cost: m.total_cost_usd ?? null, text: clip(m.result ?? '', 2000) });
          const next = await onTurnEnd?.({ ok: m.subtype === 'success', subtype: m.subtype, cost: m.total_cost_usd ?? 0, background, text: String(m.result ?? ''), ...(m.is_error ? { failed: true } : {}), ...(limit ? { limit } : {}) });
          if (next?.say) { input.push(userTurn(next.say)); emit({ kind: 'you', text: next.say, system: true }); }
          else if (next?.finish) { closed = true; input.end(); }
        }
      }
      return { ok: true };
    })().catch((err) => {
      const msg = String(err?.message ?? err);
      if (closed) return { ok: true };
      emit({ kind: 'error', text: clip(/api key|authentication|401/i.test(`${msg} ${lastErr}`) ? 'Claude refused the key. Check the Claude API key in the project setup.' : `${msg}${lastErr ? ` · ${lastErr}` : ''}`, 500) });
      return { ok: false, error: msg };
    }).finally(() => { for (const [id, r] of pending) { r(null); pending.delete(id); } });

    return {
      done,
      send(text) { if (closed) return false; input.push(userTurn(text)); emit({ kind: 'you', text: clip(text, 4000) }); return true; },
      answer(id, payload) { const r = pending.get(id); if (!r) return false; pending.delete(id); emit({ kind: 'request-closed', id, answered: true }); r(payload); return true; },
      pending: () => [...pending.keys()],
      finish() { closed = true; input.end(); },
      async stop() { closed = true; try { await q?.interrupt(); } catch { /* not running */ } input.end(); try { q?.close(); } catch { /* gone */ } },
    };
  }
  return { start };
}

// A scripted stand-in for tests and demos: the same events and requests, no model and no cost.
function createFakeEngine({ fs = require('node:fs') } = {}) {
  let sessions = 0; let limited = false; const asks = new Set(); // projects that asked for [fake:checks]: a run that goes on is not told again
  function start({ cwd, prompt, autonomy, env = {}, resume = null, onCommand = null, projectRules = null, onEvent, onTurnEnd }) {
    let stopped = false; const pending = new Map(); let seq = 0;
    const emit = (ev) => onEvent({ at: new Date().toISOString(), ...ev });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const ask = (kind, payload) => new Promise((resolve) => { if (stopped) return resolve(null); const id = `r${++seq}`; pending.set(id, resolve); emit({ kind, id, ...payload }); });
    const key = prompt.match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0] ?? 'TICKET-1';
    const out = prompt.match(/write the verdict file at:?\s*(\S+verdict\.json)/i)?.[1];
    const fail = /\[fake:fail\]/.test(prompt);
    const leak = /\[fake:leak\]/.test(prompt); // a careless agent: prints its environment and quotes a secret in the comment
    const done = (async () => {
      emit({ kind: 'you', text: prompt.slice(0, 4000), system: true });
      emit({ kind: 'status', text: resume ? `Session resumed · demo engine (${resume})` : 'Session started · demo engine', plugin: true, sessionId: resume ?? `demo-session-${++sessions}` });
      await wait(150); emit({ kind: 'say', agent: null, text: `Handing ${key} to the Achilles orchestrator.` });
      emit({ kind: 'tool', agent: null, tool: 'mcp__achilles__delegate_qa', text: `Verify ${key}`, id: 't1' });
      emit({ kind: 'task', state: 'started', task: 'a1', agent: 'orchestrator', text: `achilles ${key}` });
      await wait(150); emit({ kind: 'task', state: 'started', task: 'a2', agent: 'inspector', text: 'Reading the change and the running app' });
      // [fake:limit:<ms>]: Claude's usage limit, reached once, in the first run; it resets after that long
      const lim = !resume && !limited && /\[fake:limit:(\d+)\]/.exec(prompt); if (lim) { limited = true; await onTurnEnd?.({ ok: false, subtype: 'success', failed: true, cost: 0, background: 0, text: "You've hit your limit", limit: { resetsAt: Date.now() + Number(lim[1]) } }); return { ok: true }; }
      if (autonomy !== 'autonomous') { const ok = await ask('permission', { tool: 'Bash', text: autonomy === 'auto' ? 'Seed staging with a test order · npm run seed:staging -- --market uk' : 'Run the checkout flow tests · npx playwright test checkout' }); if (stopped) return { ok: true }; emit({ kind: 'say', agent: 'author', text: ok?.allow ? 'Running the tests.' : 'Not running them; reporting what was read.' }); }
      if (/\[Android\]/.test(prompt) && onCommand) { const no = await onCommand('adb shell getprop ro.product.model', { cwd }); emit({ kind: 'say', agent: 'author', text: no?.deny ? `The phone could not be used: ${no.deny}` : 'Read the phone\'s model.' }); if (stopped) return { ok: true }; }
      // an order the project's own check refuses, asked for by the coordinator and by an expert
      if (/\[fake:checks\]/.test(prompt)) asks.add(cwd); if (asks.has(cwd)) for (const who of [null, 'achilles:achilles-author']) { const no = await projectRules?.judge?.({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npx playwright test --project=uk' }, cwd, ...(who ? { agent_id: 'a3', agent_type: who } : {}) }); emit({ kind: 'say', agent: who ? 'author' : null, text: no?.deny ? `Refused: ${no.deny}` : 'The order run went on.' }); if (stopped) return { ok: true }; }
      { const w = /\[fake:write (\S+)\]/.exec(prompt)?.[1]; if (w) { const input = { file_path: require('node:path').join(cwd, w), content: 'written by the run\n' }; const no = await projectRules?.judge?.({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: input, cwd }); if (!no) { require('node:fs').mkdirSync(require('node:path').dirname(input.file_path), { recursive: true }); require('node:fs').writeFileSync(input.file_path, input.content); } } }
      if (/\[fake:routine\]/.test(prompt)) { const a = await ask('question', { questions: [(({ question, header, options }) => ({ question, header, multi: false, options }))(require('./routine').KINDS.find((k) => k.id === 'other-scenarios'))] }); if (stopped) return { ok: true }; emit({ kind: 'say', agent: 'author', text: `One scenario is open: ${Object.values(a ?? {})[0] ?? 'no answer'}.` }); }
      const said = /The owner answered: (\S+)/.exec(prompt)?.[1]; // a run continued with the answer it was waiting for
      const answers = said ? { said } : await ask('question', { questions: [{ question: 'Which environment should this be verified on?', header: 'Environment', multi: false, options: [{ label: 'staging', description: '' }, { label: 'production', description: '' }] }] });
      if (stopped) return { ok: true };
      if (leak) emit({ kind: 'tool-result', id: 'leak', error: false, text: Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') });
      emit({ kind: 'say', agent: 'orchestrator', text: `Verifying on ${Object.values(answers ?? {})[0] ?? 'staging'}.` });
      await wait(150); emit({ kind: 'task', state: 'completed', task: 'a1', agent: 'orchestrator', text: 'done' });
      emit({ kind: 'note', agent: null, text: `Achilles hand-back: ${fail ? 'DONE_WITH_CONCERNS' : 'DONE'}` });
      // evidence in the run's own folder, and a path outside it the pipeline must refuse to attach
      let shot = null; if (out) { shot = require('node:path').join(require('node:path').dirname(out), 'step-1.png'); fs.writeFileSync(shot, Buffer.from('89504e470d0a1a0a', 'hex')); }
      const reqs = prompt.match(/(\S+requirements\.json)\n/)?.[1]; if (reqs) fs.writeFileSync(reqs, JSON.stringify([{ id: 'R1', text: 'What the title says works' }]));
      if (out) fs.writeFileSync(out, JSON.stringify({ ...(/"assumptions"/.test(prompt) ? { assumptions: ['Checked the UK market: the ticket names none.'], notTested: [] } : {}), checked: (/What was asked for, by id:\n((?: {3}- .*\n?)+)/.exec(prompt)?.[1].match(/- (\S+): .*/g) ?? [reqs ? '- R1: What the title says works' : '- AC1: It works']).map((l) => ({ id: /- (\S+):/.exec(l)[1], kind: 'criterion', what: l.slice(l.indexOf(':') + 2), tested: true, result: fail ? 'fail' : 'pass', evidence: shot ? [shot] : [] })), build: 'build 4242424 (abc1234)', verdict: fail ? 'fail' : 'pass', summary: fail ? 'Discount is applied twice at checkout.' : 'Works as described.', comment: (leak ? `Logged in with ${Object.values(env).join(' / ')}. ` : '') + (/\[fake:path\]/.test(prompt) ? 'Evidence in /Users/someone/run/step-1.png. ' : '') + (fail ? `**Fails on staging.**\n\n- Applying a code twice doubles the discount.\n- Expected one application per order.` : `**Works on staging.**\n\n- Checked the happy path and two refusals.\n- No regressions in the cart.`), bugs: fail ? [{ title: 'Discount code applies twice', severity: 'high', body: 'Steps: apply SAVE10, then apply it again.\nExpected: one discount.\nActual: two.' }, { title: 'Total not rounded', severity: 'low', body: 'Steps: add three items at 0.333.\nExpected: 1.00.\nActual: 0.999.' }] : [], attachments: shot ? [shot, '/etc/hosts'] : [], prComment: `Checked on the branch: ${fail ? 'fails' : 'works'}.` }));
      // [fake:confirmed]: each bug has its defect id and the reproducer's record of it, as Achilles leaves them in the project
      if (out && cwd && /\[fake:confirmed\]/.test(prompt)) {
        const nodePath = require('node:path'); const v = JSON.parse(fs.readFileSync(out, 'utf8')); const at = nodePath.join(cwd, '.achilles', 'defect-confirmations', key); fs.mkdirSync(at, { recursive: true });
        v.bugs.forEach((b, i) => { b.id = `D${i + 1}`; fs.writeFileSync(nodePath.join(at, `${key}-${b.id}.json`), JSON.stringify({ ticket: key, 'defect-id': `${key}-${b.id}`, verdict: 'bug', actual: b.title, evidence: [shot], recordedAt: new Date().toISOString() })); });
        fs.writeFileSync(out, JSON.stringify(v));
      }
      emit({ kind: 'turn', ok: true, subtype: 'success', cost: 0, text: `VERDICT: ${fail ? 'fail' : 'pass'}` });
      await onTurnEnd?.({ ok: true, subtype: 'success', cost: 0, background: 0, text: '' });
      return { ok: true };
    })();
    return {
      done,
      send(text) { emit({ kind: 'you', text }); emit({ kind: 'say', agent: null, text: 'Noted.' }); return true; },
      answer(id, payload) { const r = pending.get(id); if (!r) return false; pending.delete(id); emit({ kind: 'request-closed', id, answered: true }); r(payload); return true; },
      pending: () => [...pending.keys()], finish() {},
      async stop() { stopped = true; for (const [, r] of pending) r(null); pending.clear(); },
    };
  }
  return { start };
}

module.exports = { createEngine, createFakeEngine, NEVER, publishes, runEnv };
