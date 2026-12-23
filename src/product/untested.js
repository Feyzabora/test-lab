// Whether a run's own words (in English) say that something was not tested, and which sentence says it. It is a reading of
// free text, and it only ever makes a pass wait for the person: what the application does ("the box is not checked") is
// left out where the words tell, and in doubt the pass waits.
'use strict';
const DONE = '(?:re-?)?(?:tested|verified|validated|exercised|executed|covered|checked)'; const DO = '(?:re-?test|verify|validate|exercise|execute|cover|check(?! ?-?out\\b))'; const FILL = '(?:(?:yet|been|be|fully|separately|also|actually|even) )*';
const SAYS = [
  /\b(?:untested|unverified)\b/i,
  new RegExp(`\\bnot ${FILL}(?:re-?)?(?:tested|exercised)\\b`, 'i'),
  new RegExp(`\\b(?:(?:was|were|has|have|could|can)(?: ?not|n't)|can't) ${FILL}${DONE}\\b`, 'i'),
  new RegExp(`\\b(?:I|we)(?: (?:could|can|did|have) ?not| (?:could|ca|did|have)n't) ${FILL}(?:${DO}|${DONE})\\b`, 'i'), /\b(?:did ?not|didn't|could ?not|couldn't) (?:re-?)?test\b/i,
  /\b(?:unable|not possible|no way|impossible) to (?:re-?)?(?:test|verify|check|exercise)\b/i, /\b(?:still|yet) (?:to be|needs? to be|has to be|have to be) (?:tested|verified|checked)\b/i,
  /\b(?:I|we) (?:skipped|left out)\b/i, /\b(?:scenario|test|check|case|criterion|criteria)s?\b[^.;]{0,60} (?:was|were) (?:skipped|left out)\b/i,
  /\b(?:nothing|none|no) (?:[^.;,]{0,60} )?(?:was|were|has been|have been|could be) (?:tested|verified|checked)\b/i,
];
// "nothing was left untested", "nothing that was not tested", "no test was skipped"
const DENIES = /\b(?:nothing|none|no|neither|never) (?:[^.;,:]{0,60} )?(?:untested|unverified|skipped|left out|not (?:been )?(?:tested|verified|checked))\b/i;
const NONE = /^\W*(?:(?:none|nothing|n\/?a)(?: (?:was )?(?:left out|left|open|else))?)?\W*$/i;
const HEAD = /^\W*(?:what was )?not tested\W*?(?::\W*(.*))?$/i;
const plain = (s) => s.replace(/[*_`>]+/g, '').replace(/^\s*(?:#{1,6}|[-+•]|\d+[.)])\s+/, '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
function saysUntested(text) {
  if (typeof text !== 'string') return null; const lines = text.slice(0, 60_000).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const l = plain(lines[i]); if (!l) continue;
    const head = HEAD.exec(l);
    if (head) { // a heading: what it says is after the colon, or on the next line that has something
      let said = head[1] ?? ''; if (!/[\p{L}\p{N}]/u.test(said) && !/:\W*\S/.test(l.replace(/\s+$/, ''))) { let k = i + 1; while (k < lines.length && !lines[k].trim()) k += 1; if (k < lines.length && !/^\s*#{1,6}\s/.test(lines[k])) { said = plain(lines[k]); i = k; } }
      if (NONE.test(said)) continue; return `Not tested: ${said}`;
    }
    for (const s of l.split(/(?<=[.!?;])\s+/)) if (SAYS.some((re) => re.test(s)) && !DENIES.test(s)) return s;
  }
  return null;
}
module.exports = { saysUntested };
