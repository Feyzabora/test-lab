// A run's routine question, answered for the person while auto-run is on (Settings → Permissions, off by default): only
// with the option the question itself marks as the default or recommended one, and only when nothing in it, not the
// question, its heading nor any option, touches a subject the person keeps. What is not clear waits. A tool's permission
// prompt is not a question and is never answered here.
'use strict';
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

// { answers: { question: label }, list: [{ question, answer }], why } or { waits: why }
function routineAnswer(ev) {
  const wait = (why) => ({ waits: why }); if (ev?.kind !== 'question') return wait('not a question');
  const qs = Array.isArray(ev.questions) ? ev.questions : []; if (!qs.length) return wait('no question');
  const answers = {}; const list = [];
  for (const q of qs) {
    const question = String(q?.question ?? '').trim(); const options = (q?.options ?? []).map((o) => ({ label: String(o?.label ?? ''), description: String(o?.description ?? '') }));
    if (!question || options.length < 2 || q.multi) return wait('it has no single choice');
    const all = [question, String(q.header ?? ''), ...options.flatMap((o) => [o.label, o.description])];
    if (all.some(cut) || all.some((s) => s.includes('••'))) return wait('it cannot be read in full');
    const said = all.join('\n'); if (/[^\p{ASCII}‘’“”–—•→×✓]/u.test(said.replace(/[€£]/g, '$')) || !WORDS.test(question)) return wait('its language is not one Test Lab can judge');
    for (const [what, re] of KEPT) if (re.test(said)) return wait(`it may be about ${what}`);
    const marked = options.filter((o) => [o.label, o.description].some((s) => MARK.test(s)) && ![o.label, o.description].some((s) => NOT.test(s)));
    const hinted = options.filter((o) => [o.label, o.description].some((s) => HINT.test(s) && !NOT.test(s)));
    if (marked.length !== 1 || hinted.length !== 1 || HINT.test(question)) return wait('it marks no single default');
    answers[q.question] = marked[0].label; list.push({ question, answer: marked[0].label });
  }
  return { answers, list, why: 'the question marks this option as its default, and you let Test Lab answer routine questions while auto-run is on' };
}
module.exports = { routineAnswer };
