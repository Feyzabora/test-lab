// Jira actions the coordinator asks Test Lab for: a comment or a status move on one ticket of a project. The request is a
// file any program on this computer could have written, so it is data: only its own few fields are read, everything about
// it is checked here, and nothing in it can approve it, change a switch or name another project. Test Lab sends it with
// its own Jira client, either after the person's click on exactly what they saw (fingerprint), or without a click where
// the project's coordinator switches allow it and no check finds anything. The record stays on the ticket.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { mayAlone } = require('./projects');
const { textDoubt } = require('./doubts');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const HOW = { comment: 'posted without approval: the coordinator comment switch is on', move: 'moved without approval: the coordinator move switch is on' };
const TEXT_MAX = 30000; const WAITING_MAX = 20; const KEPT = 200;

// What looks like a secret, whatever project it is from. The match itself is never repeated in a message.
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/, /\bglpat-[\w-]{16,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/, /\bxox[abprs]-[\w-]{10,}/, /\bATATT[\w=-]{20,}/, /\bAIza[\w-]{30,}/, /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/,
  /\b(?:bearer|basic)\s+[A-Za-z0-9+/._~-]{16,}=*/i, /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
  /["']?\b(?:password|passwd|pwd|passcode|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)\b["']?\s*[:=]\s*["']?[^\s"',;]{6,}/i,
];
const hasSecret = (text, known) => known.some((k) => text.includes(k)) || SECRETS.some((re) => re.test(text));
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;
const READABLE = /\.(?:txt|log|json|html?)$/i;

// The mark a review leaves next to a file: <file>.reviewed.json, { "reviewed": true, "sha256": "<of the file>" }.
function reviewDoubt(file, hash) {
  let m = null; try { m = JSON.parse(fs.readFileSync(`${file}.reviewed.json`, 'utf8')); } catch { m = null; }
  if (m?.reviewed !== true && m?.masked !== true) return 'is not marked as reviewed or masked';
  return m.sha256 === hash ? null : 'changed after it was reviewed';
}

// What one click approves: everything that is sent, and what of it already went.
const fingerprint = (r) => sha(JSON.stringify([r.id, r.key, r.action, r.text ?? null, r.from ?? null, r.to ?? null, (r.attachments ?? []).map((a) => [a.path, a.sha256]), (r.writes ?? []).filter((w) => w.ok).map((w) => [w.kind, w.path ?? null])])).slice(0, 16);

function createRequests({ projects, load, update, jiraFor, notify, inLine, arrived, vetAttachments, attachChecked, secretsOf, masker, commentWarnings, saidError, startedAt, onRequest = () => {} }) {
  const maskFor = (project) => masker(secretsOf(project));
  const recOf = (pid, key, id) => (load(pid).tickets[key]?.requests ?? []).find((r) => r.id === id) ?? null;
  const change = (pid, key, id, fn) => { let out = null; update(pid, (st) => { const r = st.tickets[key]?.requests?.find((x) => x.id === id); if (r && fn(r, st.tickets[key]) !== false) { r.sha = fingerprint(r); out = r; } }); return out; };
  const target = (pid, key) => ({ screen: 'ticket', pid, key });
  const what = (r) => (r.action === 'move' ? `move it to "${r.to}"` : 'post a comment');
  // the switch as it is now, for something written at r.at; a move to a Done status has its own opt-in
  const may = (pid, r) => { const p = projects.get(pid); return r.fresh && mayAlone(p, r.action === 'move' ? 'coordMove' : 'coordComment', r.at) && (!r.done || mayAlone(p, 'coordDone', r.at)); };
  const answer = (r) => ({ ok: true, id: r.id, ticket: r.key, action: r.action, state: r.state === 'sending' ? 'waiting' : r.state, ...(r.how ? { how: r.how } : {}), ...(r.url ? { url: r.url } : {}),
    note: r.state === 'done' ? `${r.action === 'move' ? `Moved to "${r.to}"` : 'Posted'}, ${r.how}.` : r.state === 'declined' ? 'The owner said no: nothing more is sent. Do not ask for the same again.' : `It waits for the owner's click in Test Lab.${[...(r.hold ?? []), r.error].filter(Boolean).map((h) => ` ${h}`).join('')}` });
  const tell = (r) => { try { onRequest({ file: r.file, ...answer(r) }); } catch { /* the file is told again with the next change */ } };

  // why Jira's own state forbids it now, or null (the team's never-touch statuses and skip label, and what the request says)
  function forbidden(project, r, issue) {
    const m = project.practices.moves;
    if (m.never.some((s) => same(s, issue.status))) return `${r.key} is in "${issue.status}", which the team said Test Lab never touches.`;
    if (m.skipLabel && (issue.labels ?? []).includes(m.skipLabel)) return `${r.key} has the label "${m.skipLabel}".`;
    if (r.action !== 'move') return null;
    if (m.never.some((s) => same(s, r.to))) return `"${r.to}" is a status the team said Test Lab never touches.`;
    return same(issue.status, r.from) ? null : `The request says ${r.key} is in "${r.from}", but Jira says it is in "${issue.status}".`;
  }
  const wayTo = async (jira, r) => (await jira.transitions(r.key)).find((x) => same(x.to, r.to)) ?? null;
  const noWay = (r) => `Jira offers no move to "${r.to}" from where ${r.key} is.`;

  // the checks of a comment: what makes it wait for a person although the switch is on
  async function commentDoubts(project, jira, r, body, refused, given) {
    const known = secretsOf(project); const out = [...commentWarnings(body, project.practices)];
    if (HIDDEN.test(r.text)) out.push('The comment has invisible characters.');
    if (hasSecret(given, known)) out.push(`The comment has what looks like a secret.${known.some((k) => given.includes(k)) ? ' The ones Test Lab knows are shown and sent as ••••••.' : ''}`);
    const named = textDoubt(body, r.attachments, refused); if (named) out.push(`${named[0].toUpperCase()}${named.slice(1)}.`);
    for (const x of refused) out.push(`${x.name} cannot be attached: ${x.why}.`);
    const free = mayAlone(project, 'coordUnreviewed', r.at);
    for (const a of r.attachments) {
      const why = free ? null : reviewDoubt(a.path, a.sha256); if (why) out.push(`${a.name} ${why}.`);
      if (hasSecret(a.name, known) || (READABLE.test(a.name) && hasSecret(fs.readFileSync(a.path, 'utf8'), known))) out.push(`${a.name} has what looks like a secret.`);
    }
    try { if (await arrived(jira, r.key, { kind: 'comment', text: r.text })) out.push(`${r.key} already has a comment with this text.`); } catch (err) { out.push(`Jira could not be asked whether this comment is there already: ${err.message}.`); }
    return out.map(maskFor(project));
  }

  // One request from the coordinator's folder. madeAt: when the file was written; file: its name, which with its content
  // makes its id, so the same file seen twice is one request.
  function ask(pid, key, input = {}, { madeAt = null, file = '' } = {}) {
    return inLine(`${pid}:${key}`, async () => {
      const no = (error) => ({ ok: false, error });
      const project = projects.get(pid); const t = load(pid).tickets[key];
      if (!project || !t || !key.startsWith(`${project.jira.projectKey}-`)) return no(`${key} is not a ticket of this Test Lab project.`);
      const { action } = input; const str = (v) => (typeof v === 'string' ? v.trim() : '');
      if (action === 'bug') return no('Bugs go in the proposals folder, not here.');
      if (action !== 'comment' && action !== 'move') return no('"action" must be "comment" or "move"; Test Lab does nothing else for the coordinator.');
      const id = `jr-${sha(JSON.stringify([file, madeAt, input])).slice(0, 12)}`; const was = recOf(pid, key, id); if (was) return answer(was);
      const at = madeAt ?? now(); const r = { id, key, action, by: 'coordinator', file, at, takenAt: now(), fresh: Date.parse(at) >= startedAt, state: 'waiting', hold: [], writes: [], tried: {} };
      const jira = jiraFor(project); const waiting = (t.requests ?? []).filter((x) => x.state === 'waiting');
      if (waiting.length >= WAITING_MAX) return no(`${WAITING_MAX} requests already wait on ${key}.`);
      let body = ''; let refused = []; let given = '';
      if (action === 'comment') {
        body = str(input.text).replace(/\r\n?/g, '\n'); if (!body) return no('A comment needs its "text".');
        given = body; body = maskFor(project)(body); // a password or token Test Lab knows is never kept, shown or posted
        const line = project.practices.comments.disclose; if (line && body.endsWith(line)) body = body.slice(0, -line.length).trimEnd();
        r.text = line ? `${body}\n\n${line}` : body; if (r.text.length > TEXT_MAX) return no(`The comment has ${r.text.length} characters; the limit is ${TEXT_MAX}.`);
        const v = vetAttachments(Array.isArray(input.attachments) ? input.attachments : [], project); refused = v.refused;
        r.attachments = v.out.map((a) => ({ ...a, sha256: sha(fs.readFileSync(a.path)) }));
        if (waiting.some((x) => x.text === r.text)) return no('The same comment already waits for the owner.');
      } else {
        r.from = str(input.from).slice(0, 80); r.to = str(input.to).slice(0, 80);
        if (!r.from || !r.to) return no('A move needs "from" (the status Jira shows now) and "to".');
        if (same(r.from, r.to)) return no('"from" and "to" are the same status.');
        if (waiting.some((x) => x.action === 'move' && same(x.to, r.to))) return no('The same move already waits for the owner.');
      }
      let issue; try { issue = await jira.issue(key); } catch (err) { return no(`Jira could not be asked about ${key}: ${err.message}. Ask again later.`); }
      const stop = forbidden(project, r, issue); if (stop) return no(stop);
      if (action === 'move') {
        let way; try { way = await wayTo(jira, r); } catch (err) { return no(`Jira could not be asked for the moves of ${key}: ${err.message}. Ask again later.`); }
        if (!way) return no(noWay(r));
        r.to = way.to; r.from = issue.status; r.done = way.category !== 'new' && way.category !== 'indeterminate'; // not known counts as Done
        if (r.done && !mayAlone(project, 'coordDone', at)) r.hold.push(`"${r.to}" is a Done status, which needs your click.`);
      } else r.hold = await commentDoubts(project, jira, r, body, refused, given);
      r.sha = fingerprint(r);
      update(pid, (st) => { const x = st.tickets[key]; if (!x) return; const l = [...(x.requests ?? []), r]; x.requests = l.filter((y, i) => y.state === 'waiting' || i >= l.length - KEPT); });
      if (!recOf(pid, key, id)) return no(`${key} left Test Lab meanwhile.`);
      if (!r.hold.length && may(pid, r)) { await send(pid, key, id, { auto: true }); return answer(recOf(pid, key, id)); }
      notify({ kind: 'approval', id: `${pid}:${id}`, target: target(pid, key), title: `${key}: the coordinator asks to ${what(r)}`, body: r.hold.join(' ') || (action === 'move' ? `From "${r.from}" to "${r.to}".` : r.text) });
      return answer(r);
    });
  }

  // The writes of one request, each noted on disk before it goes. auto: without a click, so the switch is asked before
  // every one. What went is never sent again; what may have arrived is looked for in Jira first.
  async function send(pid, key, id, { auto = false } = {}) {
    const project = projects.get(pid); const r = change(pid, key, id, (x) => { if (x.state !== 'waiting') return false; x.state = 'sending'; x.error = null; x.auto = auto; return true; });
    if (!r) return { ok: false, error: 'This request is not waiting any more.' };
    const jira = jiraFor(project); const slot = (w) => (w.kind === 'attachment' ? w.path : w.kind);
    const back = (error, failed = true) => { const x = change(pid, key, id, (y) => { y.state = 'waiting'; y.error = error; }); if (failed) notify({ kind: 'post-failed', id: `${pid}:${id}:${now()}`, target: target(pid, key), title: `${key}: what the coordinator asked for was not sent`, body: error }); else notify({ kind: 'approval', id: `${pid}:${id}:${now()}`, target: target(pid, key), title: `${key}: the rest of a coordinator request waits for you`, body: error }); tell(x); return { ok: false, error }; };
    const once = async (w, go) => {
      const tried = recOf(pid, key, id).tried[slot(w)]; let got = {};
      if (!(tried && await arrived(jira, key, { ...w, tried }))) {
        change(pid, key, id, (x) => { x.tried[slot(w)] = now(); });
        try { got = (await go()) ?? {}; } catch (err) { if (!err.unsure) change(pid, key, id, (x) => { delete x.tried[slot(w)]; }); throw err; }
      }
      change(pid, key, id, (x) => { delete x.tried[slot(w)]; x.writes.push({ kind: w.kind, ...(w.path ? { path: w.path, name: w.name } : {}), ok: true, at: now(), auto }); if (got.url) x.url = got.url; });
    };
    try {
      const issue = await jira.issue(key); const went = (k) => recOf(pid, key, id).writes.some((w) => w.kind === k || w.path === k);
      const there = r.action === 'move' && r.tried.move && same(issue.status, r.to); // an earlier try had arrived
      const stop = there ? null : forbidden(project, r, issue); if (stop) return back(`Not sent: ${stop}`);
      if (r.action === 'move') {
        const way = there ? null : await wayTo(jira, r); if (!there && !way) return back(`Not sent: ${noWay(r)}`);
        if (!there && !r.done && way.category !== 'new' && way.category !== 'indeterminate') return back(`Not sent: "${r.to}" is a Done status now. Ask again.`);
        if (auto && !may(pid, r)) return back('The switch was turned off.', false);
        await once({ kind: 'move', to: r.to }, () => jira.transition(key, way.id));
      } else {
        for (const a of r.attachments) if (!went(a.path)) { let h = null; try { h = sha(fs.readFileSync(a.path)); } catch { h = null; } if (h !== a.sha256) return back(`Not sent: ${a.name} ${h ? 'changed' : 'is gone'} since you were shown it.`); }
        if (!went('comment')) { if (auto && !may(pid, r)) return back('The switch was turned off.', false); await once({ kind: 'comment', text: r.text }, () => jira.comment(key, r.text)); }
        for (const a of r.attachments) {
          if (went(a.path)) continue; if (auto && !may(pid, r)) return back('The switch was turned off; the comment is posted, the rest waits.', false);
          await once({ kind: 'attachment', path: a.path, name: a.name }, () => attachChecked(jira, project, key, a.path).then(() => null));
        }
      }
    } catch (err) { return back(`Not sent: ${saidError(err)}`); }
    const done = change(pid, key, id, (x, t) => { x.state = 'done'; x.doneAt = now(); x.how = x.writes.every((w) => w.auto) ? HOW[x.action] : x.writes.some((w) => w.auto) ? 'partly without approval, the rest approved by you' : 'approved by you'; x.hold = []; if (x.action === 'move') t.status = x.to; });
    if (auto) notify({ kind: 'alone', id: `${pid}:${id}`, target: target(pid, key), title: `${key}: ${r.action === 'move' ? `moved to "${r.to}"` : 'posted a comment'} for the coordinator`, body: 'Without approval, as you allowed in Settings → Permissions.' });
    tell(done); return { ok: true, state: 'done', url: done.url ?? null };
  }

  // The person's click. sha: what they were shown; to: the status the button named (a move is approved by its target).
  function decide(pid, key, id, { approve = false, sha: seen = null, to = null } = {}) {
    return inLine(`${pid}:${key}`, async () => {
      const r = recOf(pid, key, id); if (r?.state !== 'waiting') return { ok: false, error: 'This request is not waiting any more.' };
      if (approve !== true) { const x = change(pid, key, id, (y) => { y.state = 'declined'; y.doneAt = now(); }); tell(x); return { ok: true }; }
      if (r.sha !== seen || fingerprint(r) !== seen) return { ok: false, error: 'The request changed after you read it. Read it again.' };
      if (r.action === 'move' && to !== r.to) return { ok: false, error: `The approval must name the status: "${r.to}".` };
      return send(pid, key, id);
    });
  }

  // Test Lab was closed while one was going out: what went is noted, the rest waits for a click.
  function recover() {
    for (const p of projects.all().projects) {
      const cut = []; const is = (r) => r.state === 'sending';
      if (!Object.values(load(p.id).tickets).some((t) => t.requests?.some(is))) continue;
      update(p.id, (st) => { for (const t of Object.values(st.tickets)) for (const r of t.requests ?? []) if (is(r)) { r.state = 'waiting'; r.error = 'Test Lab was closed while it was going out. What may have arrived is looked for in Jira before anything is sent.'; r.sha = fingerprint(r); cut.push(r); } });
      for (const r of cut) { notify({ kind: 'approval', id: `${p.id}:${r.id}:cut`, target: target(p.id, r.key), title: `${r.key}: a coordinator request was cut off`, body: r.error }); tell(r); }
    }
  }
  recover();
  return { ask, decide };
}

module.exports = { createRequests };
