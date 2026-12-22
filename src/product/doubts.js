// What makes a run's result wait for a person although Test Lab may send it on its own: a bug nobody confirmed, evidence
// that is not there, an issue Jira may already have. Reads only. A person's approval is never held by any of it.
const fs = require('node:fs');
const path = require('node:path');
const { readDefects } = require('../indexer');

const base = (p) => String(p ?? '').split(/[\\/]/).pop();
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// A defect's number however it is written: "D3", "d3" and "SHOP-1-D3" are one on SHOP-1. null: not a defect id.
const defectNo = (id) => /(?:^|-)(D\d+)$/i.exec(String(id ?? '').trim())?.[1]?.toUpperCase() ?? null;
const LOCAL_PATH = /(^|[\s(`'"])(\/Users\/|\/home\/|~\/|[A-Za-z]:\\|file:\/\/)/;
const TOOL = /(generated (with|by)|co-authored-by|\bclaude\b|chatgpt|\bas an ai\b|🤖)/i;

// The run's own confirmations: Achilles records what the independent reproducer found per defect, in
// .achilles/defect-confirmations/<KEY>/<KEY>-Dn.json (read as the ticket page reads them). run: this ticket's own last
// run, { since, until }; a defect number is given out again by a later run, so a record from before it (or from after it
// ended) says nothing about its bug. null: the ticket has no run. refused: the evidence that could not be attached,
// [{ name, why }]. attached: the files that go along. disclose: the team says in its comments that a tool was used.
function bugDoubts({ repo, key, run, refused = [], attached = [], disclose = '' }) {
  let records = null;
  const unconfirmed = (bug) => {
    const nothing = 'No independent confirmation is recorded for this bug'; const n = defectNo(bug.id);
    if (!run) return `${nothing}: this ticket has no run of its own in Test Lab.`;
    if (!n) return `${nothing}: it has no defect id.`;
    const other = /^([A-Z][A-Z0-9]+-\d+)-D\d+$/i.exec(String(bug.id).trim())?.[1]?.toUpperCase(); if (other && other !== key) return `Its defect id ${String(bug.id).trim()} belongs to ${other}, not to this ticket.`;
    records ??= [...readDefects([repo]).values()].filter((r) => r.ticketKey === key && !r.audit);
    const r = records.find((x) => defectNo(x.id) === n); if (!r) return `${nothing}.`;
    if (r.verdict !== 'bug') return `The independent check of ${n} ended with "${r.verdict}", not "bug".`;
    const at = (x) => Date.parse(x.recordedAt); const early = (x) => !(at(x) >= Date.parse(run.since)); const late = (x) => !!run.until && at(x) > Date.parse(run.until);
    if (early(r)) return `The confirmation of ${n} is from an earlier run, not from this ticket's last one.`;
    if (late(r)) return `The confirmation of ${n} was recorded after this ticket's last run ended, so it is not that run's.`;
    const j = readJson(r.file) ?? {}; const files = [...(Array.isArray(j.evidence) ? j.evidence : [j.evidence]), ...(Array.isArray(j.video) ? j.video : [j.video])].map((e) => (typeof e === 'string' ? e : e?.path)).filter((e) => typeof e === 'string' && e);
    // coarse, by words: half of the title is in what the record says, and no other record of the run says more of it
    const fit = (x) => about(bug.title, x === r ? j : readJson(x.file)); const mine = fit(r);
    if (mine < ABOUT) return `The confirmation of ${n} is about something else: "${r.title.slice(0, 160)}".`;
    const better = records.find((x) => x !== r && !early(x) && !late(x) && fit(x) > mine); if (better) return `The confirmation of ${defectNo(better.id) ?? better.id} fits this bug better than that of ${n}, which it names.`;
    if (!files.length) return `The confirmation of ${n} names no evidence.`;
    const gone = files.filter((f) => !fs.existsSync(path.resolve(repo, f))); if (gone.length) return `Its evidence is not there: ${gone.map(base).join(', ')}.`;
    const said = `${bug.title} ${bug.body}`; const lost = refused.filter((x) => files.some((f) => base(f) === base(x.name)) || said.includes(base(x.name)));
    return lost.length ? `Its evidence could not be attached: ${lost.map((x) => `${x.name} (${x.why})`).join(', ')}.` : null;
  };
  // its text, as a comment's is checked: nobody reads it before it is filed
  const text = (bug) => {
    const body = String(bug.body ?? '').trim(); const all = `${bug.title}\n${body}`;
    if (!body) return 'It has no description.';
    if (!hasSteps(body)) return 'Its description has no steps to reproduce it.';
    if (LOCAL_PATH.test(all)) return 'Its text has a local file path, which nobody else can open.';
    if (!disclose && TOOL.test(all)) return 'Its text mentions a tool or AI; the team did not ask for that.';
    const files = textDoubt(all, attached, []); return files ? `Its text needs a look: ${files}.` : null;
  };
  return (bug) => unconfirmed(bug) ?? text(bug);
}
// Steps: a list, or a "steps" / "to reproduce" line with something after it that is not the next heading.
const hasSteps = (body) => /^\s*(?:\d+[.)]|[-*•])\s+\S/m.test(body) || /(?:\bsteps?\b[^\n:]*|\breproduc\w*\b[^\n:]*)(?::\**|\n)\s*(?!\**(?:expected|actual)\b)\S/i.test(body) || /\b(?:to reproduce|repro(?:duction)?)\b[ ,]+\w+/i.test(body);
const ABOUT = 0.5;
const about = (title, j) => { const w = wordsOf(title); const h = j?.handover; return w.length ? share(w, [j?.summary, j?.claim, j?.question, j?.actual, j?.expected, typeof h === 'string' ? h : h?.claim].filter((x) => typeof x === 'string').join(' ')) : 0; };

// A text that names a file which does not go with it, or points at its attachments when one of them was refused.
const FILE = /[\w@-][\w@.-]*\.(?:png|jpe?g|gif|webp|webm|mp4|mov|pdf|har|zip|html|log|txt|json|csv)\b/gi;
function textDoubt(text, attached, refused) {
  if (!text) return null;
  const has = new Set(attached.map((a) => a.name.toLowerCase())); const named = [...new Set(text.match(FILE) ?? [])].filter((f) => !has.has(f.toLowerCase()));
  const lost = refused.filter((x) => text.includes(base(x.name)) || /\b(?:attached|attachments?|screenshots?|recordings?|videos?)\b/i.test(text));
  if (lost.length) return `it points at evidence that could not be attached: ${lost.map((x) => `${x.name} (${x.why})`).join(', ')}`;
  return named.length ? `it names evidence that is not attached: ${named.join(', ')}` : null;
}

// Possible duplicates. Words Jira's search leaves out, or that say nothing, are not compared.
const SMALL = new Set('the and are but for into not such that their then there these they this was will with has have when from its after before'.split(' '));
const wordsOf = (s) => [...new Set(String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => (w.length > 2 || /\d/.test(w)) && !SMALL.has(w));
// "applies" and "applied" are one word here: Jira's search takes them so too
const sameWord = (a, b) => { if (a === b) return true; let i = 0; while (i < a.length && a[i] === b[i]) i += 1; return i >= Math.max(4, Math.min(a.length, b.length) - 2); };
const share = (ours, theirs) => { const t = wordsOf(theirs); return ours.filter((w) => t.some((x) => sameWord(w, x))).length / ours.length; };
// An issue that has three in four of our words has, of (allowed misses + 1) groups of them, at least one whole: the query
// asks for any whole group, so Jira returns every such issue and few others.
const NEAR = 0.75;
function nearQuery(words) {
  const groups = Array.from({ length: Math.floor(words.length * (1 - NEAR)) + 1 }, () => []); words.forEach((w, i) => groups[i % groups.length].push(w));
  return groups.map((g) => `(${g.map((w) => `summary ~ "${w}"`).join(' AND ')})`).join(' OR ');
}
// Why this bug may be in Jira already, or null. not: keys filed from this very draft (its other bugs). Not being able to
// tell is a reason too.
async function duplicateDoubt(jira, { project, key, title, not = [] }) {
  const words = wordsOf(title); if (!words.length) return 'Jira could not be searched for a bug like this one: its title has no words to search for.';
  try {
    const say = (i, where) => `Possibly a duplicate of ${i.key} "${i.summary}" (${i.status ?? 'no status'})${where}.`; const other = (i) => !not.includes(i.key);
    const near = (await jira.searchAll(`project = "${project}" AND statusCategory != Done AND (${nearQuery(words)}) ORDER BY created DESC`)).filter(other).find((i) => share(words, i.summary) >= NEAR);
    if (near) return say(near, '');
    // one on this ticket already, open or closed, needs less to be the same defect
    const here = (await jira.searchAll(`issue in linkedIssues("${key}") OR parent = "${key}"`)).filter(other).find((i) => share(words, i.summary) >= 0.5);
    return here ? say(here, `, already on ${key}`) : null;
  } catch (err) { return `Jira could not be searched for a bug like this one: ${err?.message ?? err}.`; }
}

module.exports = { defectNo, LOCAL_PATH, TOOL, bugDoubts, textDoubt, duplicateDoubt, nearQuery };
