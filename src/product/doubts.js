// What makes a run's result wait for a person although Test Lab may send it on its own: a bug nobody confirmed, evidence
// that is not there, an issue Jira may already have. Reads only. A person's approval is never held by any of it.
const fs = require('node:fs');
const path = require('node:path');
const { readDefects } = require('../indexer');

const base = (p) => String(p ?? '').split(/[\\/]/).pop();
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// The run's own confirmations: Achilles records what the independent reproducer found per defect, in
// .achilles/defect-confirmations/<KEY>/<KEY>-Dn.json (read as the ticket page reads them). since: when this run began; a
// defect number is given out again by a later run, so an older record says nothing about this run's bug.
// refused: the evidence that could not be attached, [{ name, why }].
function bugDoubts({ repo, key, since = null, refused = [] }) {
  let records = null;
  return (bug) => {
    const n = /(?:^|-)(D\d+)$/i.exec(String(bug.id ?? '').trim())?.[1]?.toUpperCase(); const nothing = 'No independent confirmation is recorded for this bug.';
    if (!n) return nothing;
    records ??= [...readDefects([repo]).values()].filter((r) => r.ticketKey === key && !r.audit);
    const r = records.find((x) => x.id.toUpperCase() === `${key}-${n}` || x.id.toUpperCase() === n); if (!r) return nothing;
    if (r.verdict !== 'bug') return `The independent check of ${n} ended with "${r.verdict}", not "bug".`;
    if (since && !(Date.parse(r.recordedAt) >= Date.parse(since))) return `The confirmation of ${n} is from an earlier run, not from this one.`;
    const j = readJson(r.file) ?? {}; const files = [...(Array.isArray(j.evidence) ? j.evidence : [j.evidence]), ...(Array.isArray(j.video) ? j.video : [j.video])].map((e) => (typeof e === 'string' ? e : e?.path)).filter((e) => typeof e === 'string' && e);
    if (!files.length) return `The confirmation of ${n} names no evidence.`;
    const gone = files.filter((f) => !fs.existsSync(path.resolve(repo, f))); if (gone.length) return `Its evidence is not there: ${gone.map(base).join(', ')}.`;
    const said = `${bug.title} ${bug.body}`; const lost = refused.filter((x) => files.some((f) => base(f) === base(x.name)) || said.includes(base(x.name)));
    return lost.length ? `Its evidence could not be attached: ${lost.map((x) => `${x.name} (${x.why})`).join(', ')}.` : null;
  };
}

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

module.exports = { bugDoubts, textDoubt, duplicateDoubt, nearQuery };
