// A run's routine questions, answered for the person while auto-run is on (Settings → Permissions, off by default). Which
// ones is a short list Test Lab owns: each has an id, fixed words, two fixed options and a fixed safe one. A run asks one
// by copying it whole; a question in its own words, with anything changed, added or left out, waits for the person, always.
// The word check below was the gate once and let through what it had no word for; it now stands behind the list and can
// only add a wait. A tool's permission prompt is not a question and is never answered here.
'use strict';
// What belongs here: a choice that changes nothing outside the run and can be undone. Never a live environment,
// credentials, orders, posting, git, deleting, phone or system settings, a permission, or taking a gap or a verdict as good.
// max: how often one run gets the answer; then the person is asked.
const KINDS = [
  { id: 'retry-step', header: 'Retry', max: 3, question: '[retry-step] A step that only reads or looks did not work. Run it once more?', options: [{ label: 'Run it once more (Recommended)', description: '' }, { label: 'Stop here and ask the owner', description: '' }], when: 'a step that changes nothing failed for a technical reason (a timeout, a page that did not load)' },
  { id: 'wait-longer', header: 'Wait', max: 6, question: '[wait-longer] Something this run started is still busy. Wait ten more minutes?', options: [{ label: 'Wait ten more minutes (Recommended)', description: '' }, { label: 'Stop waiting and ask the owner', description: '' }], when: 'a build, a test or an expert of this run takes longer than you expected' },
  { id: 'other-scenarios', header: 'Go on', max: 5, question: '[other-scenarios] One scenario cannot go on now. Go on with the others and leave this one open?', options: [{ label: 'Go on with the others (Recommended)', description: 'The open one is named as not tested' }, { label: 'Wait for the owner', description: '' }], when: 'one scenario is blocked and others are not; the blocked one is reported as not tested' },
  { id: 'extra-check', header: 'Extra', max: 5, question: '[extra-check] An extra check that nobody asked for is not possible now. Leave it out and write that down?', options: [{ label: 'Leave it out and write that down (Recommended)', description: '' }, { label: 'Ask the owner first', description: '' }], when: 'a check that neither the ticket nor the workflow asks for cannot be made; it is named in the comment' },
];
const freeze = (x) => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; }; freeze(KINDS);
// The questions as the run is shown them, ready to copy into AskUserQuestion
const routineBrief = () => `The owner lets Test Lab answer these questions at once, and no others. To ask one, say in a message first what it is about, then call AskUserQuestion with exactly this input, nothing changed or added; any other wording waits for the owner. An answer gives no permission the brief does not give.\n${KINDS.map((k) => `- When ${k.when}:\n  ${JSON.stringify({ questions: [{ question: k.question, header: k.header, multiSelect: false, options: k.options }] })}`).join('\n')}`;
const KEPT = [
  ['a live environment', /\b(prod(uction|uctie)?|prd|live|real (users?|customers?|data|money)|customer data)\b|pre-?prod/i],
  ['credentials or sign-in', /\b(pass(word|code|phrase|key)s?|credentials?|secrets?|tokens?|(api|access|private) ?keys?|sign(ed|ing|s)?[- ]?(in|up|on)|log(ged|ging|s)?[- ]?(in|on)|logins?|accounts?|users?|auth\w*|2fa|mfa|otp|captcha|pins?|certificates?|cookies?|keychain|verification code|identit\w+)\b/i],
  ['orders or spending', /\b(orders?|ordering|ordered|buy\w*|bought|purchas\w*|pay\w*|paid|spend\w*|spent|costs?|budgets?|refund\w*|charg\w*|checkout|cards?|vouchers?|invoices?|subscri\w*|top-?up|money|donat\w*|tips?|price[sd]?|limits?)\b|[€$£]/i],
  ['posting to Jira or GitHub', /\b(jira|github|gitlab|confluence|slack|e-?mails?|comment\w*|post(s|ed|ing)?|publish\w*|push\w*|pull[- ]requests?|prs?|merg\w*|tickets?|issues?|bugs?|defects?|fil(e|es|ed|ing) (a|an|the|it|this|these|them)|rais(e|es|ed|ing)|send\w*|sent|shar(e|es|ed|ing)|notif\w*|upload\w*|repl(y|ies|ied)|assign\w*|transition\w*|close[sd]?|closing|commit\w*|tell)\b/i],
  ['deleting data', /\b(delet\w*|remov\w*|eras\w*|wip(e|es|ed|ing)|clear\w*|clean\w*|reset\w*|drop\w*|truncat\w*|overwr\w*|uninstall\w*|re-?install\w*|discard\w*|revert\w*|destroy\w*|purg\w*|empt(y|ies|ied)|prun\w*|replac\w*|format\w*|undo\w*|roll\w* ?back|kill\w*|cancel\w*|lose|loses|lost|factory|force\w*)\b/i],
  ['a permission', /\b(permi\w*|allow\w*|grant\w*|approv\w*|access\w*|bypass\w*|disabl\w*|enabl\w*|turn\w* (off|on)|sudo|admin\w*|root|privileg\w*|polic(y|ies)|consent\w*|trust\w*|authori\w*|autonom\w*|supervis\w*|skip\w*|ignor\w*|safety|security|settings?|rules?|guard\w*|restrict\w*|unlock\w*|override\w*)\b/i],
];
const WORDS = /\b(the|a|an|is|are|should|which|what|how|to|or|do|does|for|this|be|of|with|on|in)\b/i; // English, as far as the subjects above are
const MARK = /[([]\s*(recommended|default)\s*[)\]]|^\s*(recommended|default)\s*([:.,;–—-]|$)/i;
const HINT = /\b(recommend\w*|default\w*)\b/i; const NOT = /\b(not|n't|isn't|never|non|un)[\s-]*(the\s+)?(recommended|default)\b/i;
const cut = (s) => /…$/.test(s); // shortened on its way here: not read in full

// { kind, max, answers: { question: label }, list: [{ question, answer }], why } or { waits: why }
function routineAnswer(ev) {
  const wait = (why) => ({ waits: why }); if (ev?.kind !== 'question') return wait('not a question');
  const l = Array.isArray(ev.questions) ? ev.questions : []; const same = (o, p) => o?.label === p.label && String(o?.description ?? '') === p.description;
  const kind = l.length === 1 && !ev.more ? KINDS.find((k) => l[0]?.question === k.question && l[0].header === k.header && !l[0].multi && Array.isArray(l[0].options) && l[0].options.length === k.options.length && k.options.every((p, i) => same(l[0].options[i], p))) : null;
  if (!kind) return wait('it is not one of the questions Test Lab defines');
  const no = marked(ev); return no.waits ? no : { kind: kind.id, max: kind.max, answers: { [kind.question]: kind.options[0].label }, list: [{ question: kind.question, answer: kind.options[0].label }], why: 'this is one of the few questions Test Lab defines itself, each with a fixed safe answer, and you let it answer them while auto-run is on' };
}
const keptSubject = (text) => KEPT.find(([, re]) => re.test(text))?.[0] ?? null;
// the second look: { waits } when the text marks no single default or may touch a kept subject
function marked(ev) {
  const wait = (why) => ({ waits: why });
  const qs = Array.isArray(ev.questions) ? ev.questions : []; if (!qs.length) return wait('no question');
  for (const q of qs) {
    const question = String(q?.question ?? '').trim(); const options = (q?.options ?? []).map((o) => ({ label: String(o?.label ?? ''), description: String(o?.description ?? '') }));
    if (!question || options.length < 2 || q.multi) return wait('it has no single choice');
    const all = [question, String(q.header ?? ''), ...options.flatMap((o) => [o.label, o.description])];
    if (all.some(cut) || all.some((s) => s.includes('••'))) return wait('it cannot be read in full');
    const said = all.join('\n'); if (/[^\p{ASCII}‘’“”–—•→×✓]/u.test(said.replace(/[€£]/g, '$')) || !WORDS.test(question)) return wait('its language is not one Test Lab can judge');
    for (const [what, re] of KEPT) if (re.test(said)) return wait(`it may be about ${what}`);
    const one = options.filter((o) => [o.label, o.description].some((s) => MARK.test(s)) && ![o.label, o.description].some((s) => NOT.test(s)));
    const hinted = options.filter((o) => [o.label, o.description].some((s) => HINT.test(s) && !NOT.test(s)));
    if (one.length !== 1 || hinted.length !== 1 || HINT.test(question)) return wait('it marks no single default');
  }
  return {};
}
module.exports = { routineAnswer, routineBrief, keptSubject, KINDS };
