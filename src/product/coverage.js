// Whether a pass covers what the run was given. The verdict lists every acceptance criterion and scenario with whether it
// was tested, its result and the evidence behind it ("checked"); that list is held against what the ticket and the run's own
// records name, by id and never by wording. It only ever makes a pass wait for the person: nothing here makes a verdict
// better. What it cannot see: a run that writes "tested" beside a file that does not show it.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
const { specScenarios } = require('../indexer');
const LONG = 20_000; // where Test Lab stops reading a ticket's description (jira.js)
const line = (s, n = 200) => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const plain = (s) => s.replace(/\*\*|__|`/g, '').replace(/^\s*#{1,6}\s+(?!\|)/, '').trim();

/* ---------- what the ticket asks for ---------- */
const HEAD = /^(?:acceptance criteri(?:a|on)|acceptatie ?criteria|acs?)(?: \([^)]*\))?\s*:?$/i;
// Sections that say the same under another name. What a team calls done ("code reviewed") is how it works, so that one, and
// check boxes with no heading at all, count only where the ticket names nothing else.
const ALSO = /^(?:(?:(?:non-)?functional |business |user |product )?requirements?|eisen|vereisten)(?: \([^)]*\))?\s*:?$/i; const DOD = /^(?:definition of done|dod)(?: \([^)]*\))?\s*:?$/i; const BOX = /^\s*(?:[-*+•]\s+)?(?:\[[ xX]?\]|☐|☑)\s*(\S.*)$/;
const headOf = (l) => { const t = l.replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F\u20E3]|:[a-z][\w+-]*:/giu, '').replace(/\s+/g, ' ').trim(); return { rank: HEAD.test(t) ? 0 : ALSO.test(t) ? 1 : DOD.test(t) ? 2 : null, other: OTHER.test(t) }; }; // without its pictures
const END = /^\(end of “(.+)”\)$/; // where an opened panel ends (adfText, jira.js)
const OTHER = /^(?:out of scope|not in scope|notes?|remarks?|technical(?: \w+)?|implementation(?: \w+)?|design(?:s| links?)?|test ?data|test(?:ing)? (?:notes?|steps|instructions)|steps to \w+|environments?|definition of ready|links?|attachments?|background|context|description|dependencies|questions?|open questions?|release notes?)\s*:?$/i;
const LABEL = /^AC[\s-]?(\d+[a-z]?)\s*(?:[:.)]|[-–—](?=\s))\s*(.+)$/i; const BULLET = /^(\s*)(?:[-*+•]|\d+[.)]|☐|☑)\s+(?:\[[ xX]?\]\s*)?(.+)$/; const GHERKIN = /^(?:given|when|then|and|but)\b/i; const SCENARIO = /^scenario(?: outline)?\s*:\s*(.+)$/i;
const idOf = (s) => { const t = String(s ?? '').trim().toUpperCase(); const m = /^AC[\s_-]?0*(\d+[A-Z]?)$/.exec(t); return m ? `AC${m[1]}` : t; };
// [{ id, text }] in the ticket's order, numbered by Test Lab where the ticket has no label of its own. cut: the ticket is
// longer than what is read, so there may be more.
function criteriaOf(description) {
  const text = String(description ?? ''); const items = []; let inside = null; let last = null; let base = 0; let gap = false; let rows = false; let rank = 0; let aside = false; const open = []; // inside: the heading's level, 0 for a heading in bold or plain words
  const add = (t, r = inside === null || LABEL.test(t) ? 0 : rank) => { last = { text: t, rank: r }; items.push(last); };
  const lines = text.split(/\r?\n/); const ends = new Set(lines.map((x) => END.exec(plain(x))?.[1]).filter(Boolean).map(plain));
  for (const raw of lines) {
    const l = plain(raw); if (!/[\p{L}\p{N}]/u.test(l)) { gap = true; if (!l) rows = false; continue; }
    const end = END.exec(l); if (end && open.at(-1)?.title === plain(end[1])) { ({ inside, rank, aside } = open.pop()); last = null; gap = true; continue; } // what was so before the panel is so after it
    const panel = ends.has(l) && /^\s*\*\*/.test(raw); if (panel) open.push({ title: l, inside, rank, aside }); const level = /^\s*(#{1,6})\s+(?!\|)/.exec(raw)?.[1].length ?? null; const wasGap = gap; gap = false;
    const head = headOf(l); if (head.rank !== null) { inside = panel ? 0.5 : level ?? 0; rank = head.rank; aside = false; last = null; base = 0; continue; } // 0.5: a heading inside the panel does not end it
    if (panel && inside !== null) { last = null; continue; }
    const label = LABEL.exec(l.replace(/^(?:[-*+•]|\d+[.)])\s+/, '')); const scenario = SCENARIO.exec(l);
    if (inside !== null && ((level !== null && (inside === 0 || level <= inside)) || head.other)) { inside = null; last = null; aside = head.other; if (!label && !scenario) continue; } if (level !== null || panel || head.other) aside = true; // check boxes under a heading of their own are its
    if (scenario) { add(scenario[1]); last.gherkin = true; continue; }
    if (last?.gherkin && GHERKIN.test(l)) { last.text += ` ${l}`; continue; }
    const b = BULLET.exec(raw); const box = inside === null && !aside && !label ? BOX.exec(raw) : null; if (box) { if (last?.box !== undefined && /^\s*/.exec(raw)[0].length > last.box) last.text += ` ${plain(box[1])}`; else { add(plain(box[1]), 3); last.box = /^\s*/.exec(raw)[0].length; } continue; } // one bullet that is a whole "given …, when …, then …" is a criterion wherever it stands
    if (inside === null) { if (label) add(l.replace(/^(?:[-*+•]|\d+[.)])\s+/, '')); else if (b && /^given\b.+\bwhen\b.+\bthen\b/i.test(plain(b[2]))) add(plain(b[2])); else if (last && !wasGap && !b && level === null) last.text += ` ${l}`; else last = null; continue; }
    if (level !== null) { last = null; continue; } // a sub-heading
    if (b) { if (!last?.bullet) base = b[1].length; if (last?.bullet && b[1].length > base) last.text += ` ${plain(b[2])}`; else { add(plain(b[2])); last.bullet = true; } continue; }
    if (/\s\|\s/.test(l)) { if (!rows && /criteri|^#|^id\b|^nr\b|description|given/i.test(l) && !/\d.*\|.*\d/.test(l)) { rows = true; continue; } rows = true; if (!/^[\s|:-]+$/.test(l)) add(l); continue; }
    if (last && (!wasGap || (GHERKIN.test(l) && !/^given\b/i.test(l) && GHERKIN.test(last.text)))) { last.text += ` ${l}`; continue; }
    if (/:$/.test(l) || (/^\s*(?:\*\*|__)/.test(raw) && /(?:\*\*|__)\s*$/.test(raw))) { last = null; continue; } // it leads in what follows
    add(l);
  }
  const sure = items.some((x) => x.rank < 2); const best = Math.min(3, ...items.map((x) => x.rank)); const used = items.filter((x) => (sure ? x.rank < 2 : x.rank === best)).sort((a, b) => a.rank - b.rank); // the acceptance criteria first: their numbers do not shift
  const taken = new Set(); const out = used.map((x) => { const m = LABEL.exec(x.text); const id = m ? idOf(`AC${m[1]}`) : null; if (!id || taken.has(id)) return { id: null, text: m ? m[2] : x.text }; taken.add(id); return { id, text: m[2] }; });
  let n = 0; for (const x of out) if (!x.id) { do n += 1; while (taken.has(`AC${n}`)); x.id = `AC${n}`; taken.add(x.id); }
  return { list: out.map((x) => ({ id: x.id, text: x.text.replace(/\s+/g, ' ').trim() })), cut: text.length >= LONG };
}

// What a run wrote down as the ticket's requirements, where none can be read from the ticket: [{ id, text }] or null.
const NONE = /^\W*(?:none|nothing|n\/?a)?\W*$/i;
function understood(x, hide = (s) => s) {
  const l = (Array.isArray(x) ? x : Array.isArray(x?.requirements) ? x.requirements : []).map((y) => (typeof y === 'string' ? { text: y } : y)).filter((y) => typeof y?.text === 'string' && !NONE.test(y.text)).slice(0, 200); if (!l.length) return null;
  const said = l.map((y) => (typeof y.id === 'string' && /^[\w .-]{1,40}$/.test(y.id.trim()) && hide(y.id) === y.id ? idOf(y.id) : null)); const taken = new Set(said.filter(Boolean)); const used = new Set(); let n = 0;
  return l.map((y, i) => { let id = said[i]; if (!id || used.has(id)) { do n += 1; while (taken.has(`R${n}`)); id = `R${n}`; taken.add(id); } used.add(id); return { id, text: line(hide(y.text), 300) }; });
}
const UNDERSTOOD = (file) => `write down what you take from the ticket as its requirements, from its title, its text and its parent, at: ${file}
   It is a JSON list with one entry for each requirement that can be tested: {"id": "R1", "text": "<the requirement, in one sentence>"}. A ticket that says little has at least the one its title names. Test Lab shows the list on the ticket, the comment says that the run took it from the text, and what is on it stays on it. "checked" in the verdict file has an entry for each of its ids.`;

/* ---------- what the run itself recorded ---------- */
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }; const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const NOT_PASSED = /^\s*(fail|failed|blocked|partial(?:ly)?|not[- ]observable|not[- ]tested|untested|unproven|skipped)\b/i;
// since: when this run's work began, in ms; what is older belongs to an earlier run and says nothing of this one.
function recordsOf({ repo, key, since }) {
  const scenarios = new Map(); for (const id of specScenarios([repo], [key]).keys()) scenarios.set(id, { bad: null });
  const named = new RegExp(`(?<![A-Za-z0-9])${key}(?!\\d)`, 'i'); const newest = new Map(); let left = 5000;
  const walk = (d, depth) => { for (const x of list(d)) { if ((left -= 1) < 0) return; const f = path.join(d, x.name); if (x.isDirectory() && depth < 8) walk(f, depth + 1); else if (x.isFile() && x.name === 'result.json') { let st; try { st = fs.statSync(f); } catch { continue; } if (st.mtimeMs < since || st.size > 400_000) continue; const j = json(f); const id = /^([A-Z]{2,}-\d+[a-z]?)\b/.exec(j?.title ?? '')?.[1]; if (!id || id === key || typeof j.status !== 'string') continue; const at = Date.parse(j.startTime ?? '') || st.mtimeMs; if (!newest.has(id) || newest.get(id).at < at) newest.set(id, { at, j }); } } };
  for (const top of [['docs', 'evidence'], ['tests', 'e2e', 'evidence'], ['tests', 'platform', 'evidence']]) for (const x of list(path.join(repo, ...top))) if (x.isDirectory() && named.test(x.name)) walk(path.join(repo, ...top, x.name), 0);
  for (const [id, { j }] of newest) scenarios.set(id, { bad: j.status === 'passed' || j.status === j.expectedStatus && j.status !== 'skipped' ? null : `its newest result is "${line(j.status, 40)}"` });
  const signoff = []; const f = path.join(repo, '.achilles', 'adversarial-verification', `${key}.json`); let at = 0; try { at = fs.statSync(f).mtimeMs; } catch { /* none */ }
  const r = at >= since ? json(f) : null; if (r?.criteria && typeof r.criteria === 'object') for (const [id, v] of Object.entries(r.criteria)) { const t = typeof v === 'string' ? v : v?.verdict ?? v?.status ?? v?.result; if (typeof t === 'string' && NOT_PASSED.test(t)) signoff.push(`The run's own sign-off has ${line(id, 60)} as "${line(t, 120)}".`); }
  if (r?.review?.coverageSufficient === false) signoff.push('The run\'s own sign-off says that the coverage is not sufficient.');
  return { scenarios, signoff };
}

/* ---------- the verdict's list against both ---------- */
const word = (x) => typeof x === 'string' && !!x.trim();
const saysChecked = (v) => Array.isArray(v?.checked) && v.checked.length > 0 && v.checked.every((x) => x && typeof x === 'object' && typeof x.tested === 'boolean' && (word(x.what) || word(x.id)));
const PLAIN = /^\s*[✓✔✅]?\uFE0F?\s*(?:pass|passed|ok)\s*[.!]?\s*$/i; // "pass, apart from Safari" is no pass
// badFile(path): why this is no evidence of this run, or null. lines: what was not tested, for the comment.
function coverageOf({ v, given, records, badFile }) {
  const pass = v?.verdict === 'pass'; const said = saysChecked(v) ? v.checked : null; const holds = [];
  const lines = (said ?? []).filter((x) => !x.tested).map((x) => `${word(x.what) ? line(x.what) : line(x.id)}${word(x.why) && !line(x.what).includes(line(x.why)) ? `: ${line(x.why)}` : ''}`); if (!pass) return { lines, holds };
  if (given?.cut) holds.push('The ticket\'s description is longer than Test Lab reads, so it cannot tell whether everything it asks for was tested.');
  if (given && !given.list?.length && !given.unknown && !given.cut) holds.push('Test Lab can read no list of requirements in this ticket, and the run did not write down which it took from the text.');
  holds.push(...(records?.signoff ?? [])); if (!said) return { lines, holds: [...holds, 'The run didn\'t say what it tested for each requirement.'] };
  const asked = new Map([...(given?.list ?? []).map((x) => [idOf(x.id), `${x.id} (${line(x.text, 120)})`]), ...[...(records?.scenarios ?? new Map()).keys()].map((id) => [idOf(id), `the scenario ${id}`])]);
  const has = new Set(said.map((x) => (word(x.id) ? idOf(x.id) : null))); const missing = [...asked].filter(([id]) => !has.has(id)).map(([, t]) => t); if (missing.length) holds.push(`The verdict says nothing about ${missing.join(', ')}.`);
  const recorded = new Map([...(records?.scenarios ?? new Map())].map(([k, r]) => [idOf(k), r])); let counted = 0;
  for (const x of said) {
    const id = word(x.id) ? idOf(x.id) : null; if (x.kind === 'extra' && !asked.has(id)) continue; counted += 1; // an extra check nobody asked for holds nothing; calling what was asked for an extra does not make it one
    const name = asked.get(id) ?? (word(x.what) ? line(x.what, 120) : line(x.id, 60)); const files = (Array.isArray(x.evidence) ? x.evidence : [x.evidence]).filter(word);
    if (!x.tested) { holds.push(`Not tested, though it was asked for: ${name}${word(x.why) ? `: ${line(x.why)}` : ''}.`); continue; }
    if (!PLAIN.test(String(x.result ?? ''))) { holds.push(`This is a pass, but the result of ${name} is "${line(x.result ?? 'none', 60)}".`); continue; }
    const why = files.map(badFile); if (!files.length || why.every(Boolean)) holds.push(`No evidence of this run for ${name}${files.length ? ` (${path.basename(files[0])}: ${why[0]})` : ''}.`);
    const bad = recorded.get(id)?.bad; if (bad) holds.push(`The verdict has ${name} as tested and passed, but ${bad}.`);
  }
  if (!counted) holds.push('The verdict lists extra checks only, and nothing the ticket asks for.');
  return { lines, holds: [...new Set(holds)] };
}
// The part of the comment that says what was tested and what was not, made from the list: the two cannot differ. open: the
// lines of what was not tested, from coverageOf and from whatever else was left open.
function testedPart(v, open, given = null, hide = (s) => s) {
  const l = (saysChecked(v) ? v.checked : []).filter((x) => x.tested).map((x) => hide(`${line(word(x.what) ? x.what : x.id)}: ${PLAIN.test(String(x.result ?? '')) ? 'pass' : line(x.result ?? 'no result', 100) || 'no result'}${word(x.why) ? ` (${line(x.why)})` : ''}`));
  const shown = []; let left = 12_000; for (const x of l) { if ((left -= x.length + 3) < 0) break; shown.push(x); } if (shown.length < l.length) shown.push(`and ${l.length - shown.length} more`);
  const part = (name, items) => (items.length ? `\n\n**${name}**\n\n${items.map((x) => `- ${x}`).join('\n')}` : ''); const both = `${part('Tested', shown)}${part('Not tested', open)}`;
  return both && given?.by === 'run' ? `\n\n${TAKEN}${both}` : both;
}
const TAKEN = 'Requirements taken from the text by the run.';
// A part of the run's own under one of these two headings is taken out of its comment: its list, or its first paragraph, and
// nothing after that. open: what it names as not tested.
const OWN = /^(?:what (?:was|is|were) )?(not )?tested\s*:?$/i; const NOTHING_LEFT = /^\W*(?:nothing|none)(?: (?:was|is|were))?(?: (?:left|skipped))?(?: (?:out|open|untested|over))?\W*$/i;
function ownParts(comment) {
  const text = String(comment ?? ''); const out = []; const open = []; let inside = null; let found = false; let item = null; let bullets = false; let gap = true;
  for (const raw of text.split(/\r?\n/)) {
    const l = plain(raw); const bullet = /^\s*(?:[-*+•]|\d+[.)])\s+/.test(raw); const own = bullet ? null : OWN.exec(l); if (own) { inside = own[1] ? 'open' : 'done'; found = true; item = null; bullets = false; gap = true; continue; }
    if (inside && l && (/^\s*#{1,6}\s/.test(raw) || /^\s*(?:\*\*|__).+(?:\*\*|__)\s*:?\s*$/.test(raw) || (gap && item !== null && !bullet && !(bullets && /^\s/.test(raw))) || (bullet && item !== null && !bullets))) inside = null;
    if (!inside) { out.push(raw); continue; } if (!l) { gap = true; continue; } gap = false;
    if (bullet || item === null) { item = open.length; bullets ||= bullet; if (inside === 'open') open.push(l.replace(/^(?:[-*+•]|\d+[.)])\s+/, '')); } else if (inside === 'open') open[item] += ` ${l}`;
  }
  return { text: found ? out.join('\n').replace(/\n{3,}/g, '\n\n').trim() : text, open: open.filter((x) => !NONE.test(x) && !NOTHING_LEFT.test(x)).map((x) => line(x, 300)) };
}
// for the brief and for asking once
const givenText = (given, scenarios = []) => { const l = [...(given?.list ?? []).map((x) => `${x.id}: ${x.text}`), ...scenarios.map((id) => `${id}: a scenario of this ticket's specs`)]; return [...(given?.list?.length ? [] : ['   (Test Lab can read no list of requirements in the ticket: use the ids of the list you write down in requirements.json)']), ...l.map((x) => `   - ${x}`)].join('\n'); };
const CHECKED = '"checked": a list with one entry for every acceptance criterion the ticket or its parent asks for, and for every scenario planned or written for this ticket, whether or not it was tested: {"id": "<the id it has below, or the scenario\'s own id>", "kind": "criterion", "scenario" or "extra" (extra: a check nobody asked for), "what": "<in a few words>", "tested": true or false, "result": exactly "pass" or "fail", nothing added ("" when not tested), "evidence": [<full paths of files of this run that show it: a screenshot, a video, a report, a log>], "why": "<why not, when it was not tested>"}. Every gap goes in this list as an entry of its own with "tested": false, however small, and also when it is only part of a criterion (one browser, one market): the ticket\'s "Tested" and "Not tested" are made from this list and from nothing else you write. Say what is true: something named as not tested is no fault, something left out makes the pass wait.';
module.exports = { understood, UNDERSTOOD, TAKEN, testedPart, ownParts, idOf, criteriaOf, recordsOf, saysChecked, coverageOf, givenText, CHECKED };
