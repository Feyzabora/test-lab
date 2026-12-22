// The one check for secrets in anything Test Lab sends: comments, bugs, pull-request comments and the text files that go
// along. It returns what to say about each find, naming the key and never the value; [] when there is nothing. Images,
// videos, PDFs and archives (a zipped trace, say) are not read.
const fs = require('node:fs');
const path = require('node:path');

const TEXT_FILE = /\.(?:log|json|har|txt|md|csv|tsv|xml|html?|ya?ml)$/i;
const SHAPES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'], [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, 'an AWS key'], [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/, 'a GitHub token'], [/\bglpat-[\w-]{16,}/, 'a GitLab token'],
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|\bwhsec_[A-Za-z0-9+/]{16,}/, 'a payment provider key'], [/\bsk-[A-Za-z0-9_-]{20,}/, 'an API key'], [/\bnpm_[A-Za-z0-9]{30,}/, 'an npm token'], [/\bxox[abeprs]-[\w-]{10,}|hooks\.slack\.com\/services\/\w+\/\w+\/\w{8,}/, 'a Slack token'],
  [/\bATATT[\w=-]{20,}/, 'an Atlassian token'], [/\bAIza[\w-]{30,}|\bya29\.[\w-]{20,}|\bGOCSPX-[\w-]{20,}/, 'a Google key'], [/\bSG\.[\w-]{16,}\.[\w-]{16,}/, 'a mail service key'], [/\bshp(?:at|ss|ca|pa)_[a-f0-9]{24,}/i, 'a shop token'],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/, 'a signed token (JWT)'], [/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]{1,200}:(?!\*+@|•+@|\$|<)[^\s/@]{1,200}@/i, 'a sign-in inside a URL'], [/\bcurl\b[^\n]{0,2000}?\s(?:-u|--user)[ =]+["']?[^\s:"']+:(?!\$|<|\*|•)[^\s"']{3,}/i, 'a sign-in for curl'],
];

// A key's name in its parts: WALLET_PASSWORD_EU, accessToken and x-api-key alike.
const partsOf = (key) => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const PASS = /passw(?:or)?d|passcode|passphrase|^pwd$|wachtwoord|passwort|contrase|secret/;
const NOT_KEY = /^(?:monkey|turkey|hockey|jockey|donkey|whiskey|turnkey|hotkey|okey|passkey)$/;
// keys that open something, by the word before them; any other "…Key" is a name for a thing (sortKey, translationKey)
const OPENS = /^(?:api|app|access|secret|private|auth|client|encryption|signing|signature|license|licence|service|master|ssh|account|subscription|shared|admin|server|security|webhook)$/;
// words after the secret's own that make the value something about it, not the secret
const ABOUT = /^(?:type|types|status|state|method|mode|name|names|username|user|users|email|banner|consent|policy|settings|preferences|field|fields|input|label|button|placeholder|text|title|message|error|errors|reset|count|counts|length|size|limit|ttl|timeout|expiry|expires|expired|expiration|expire|url|uri|endpoint|file|path|dir|host|domain|enabled|disabled|required|valid|step|page|flow|provider|version|check|result|id|ids|index|number|at|in|storage|store|refresh|rotation|usage|screen|dialog|form|link|show|visible|strength|rule|rules|format|algorithm|scope|scopes|issuer|audience|duration|age|menu|wait|ms|millis|seconds|minutes|until|states|jar|sheet)$/;
// what kind of key this is: 'pass' a password (any value counts), 'open' another secret, 'weak' only a value that looks
// random counts, null not one
function kindOf(key) {
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z0-9-]+\.[a-z]{2,6}$/.test(key)) return 'weak'; // a host's or a package's name
  const p = partsOf(key); let kind = null; let at = -1;
  p.forEach((w, i) => {
    let k = null;
    if (PASS.test(w)) k = 'pass'; else if (w === 'pin' || w === 'otp' || w === 'cvc' || w === 'cvv') k = 'pin';
    else if (w === 'pass' && i > 0) k = 'pass';
    else if (/tokens?$|cookies?$|^session$|session$|^sid$|^jsessionid$|^o?auth\d?$|^authorization$|^authentication$|^credentials?$/.test(w)) k = 'open';
    else if (/keys?$/.test(w) && !NOT_KEY.test(w)) k = OPENS.test(w.replace(/keys?$/, '')) || (/^keys?$/.test(w) && i > 0 && OPENS.test(p[i - 1])) ? 'open' : 'weak';
    if (k && !(kind && k === 'weak')) { kind = k; at = i; }
  });
  if (!kind) return null;
  if (kind === 'open' && p.length === 1 && /^(?:tokens|cookies|sessions)$/.test(p[0])) return 'weak';
  return p.slice(at + 1).some((w) => ABOUT.test(w)) ? 'weak' : kind;
}
// a value that says something about the secret, or stands for it
const WORDS = new Set(('true false null undefined none nil empty blank yes no on off ok okay unset set missing absent present required optional needed valid invalid correct incorrect wrong right expired active inactive refreshed renewed revoked rejected accepted declined allowed denied refused enabled disabled shown hidden visible invisible masked redacted removed filtered secret password token cookie session key string number boolean object array any unknown default production staging development test local prod dev '
  + 'passed failed pass fail works working broken blocked skipped pending done success successful error unauthorized authorized forbidden kept saved stored cleared deleted reset changed unchanged updated same different new old bearer basic digest cookies tokens sessions n/a tbd todo free strong weak short long once twice card').split(' '));
const PLACEHOLDER = /^(?:\$\{.*|\$\(.*|\$[A-Z_][A-Z0-9_]*$|%[A-Z_]\w*%?$|\{\{.*|<.*|\[.*|\(.*|process\.env\b.*|os\.environ\b.*|import\.meta\b.*|secrets\.[A-Za-z_]+$|(?:your|the|example|put|insert|replace|redacted|masked|removed|placeholder)[-_ ].*|\.{2,}|…+)$/i;
const isDate = (v) => /^\d{4}-\d\d-\d\d(?:T[\d:.]+Z?)?$/.test(v);
const code = (v) => /^[A-Za-z_$][\w$.]*\(/.test(v) || (/^[a-z]\w*(?:\.[A-Za-z_]+)+$/.test(v) && !/\d/.test(v)); // getToken(user), user.token
const nothing = (v) => code(v) || hollow(v);
const hollow = (v) => v.length < 4 || WORDS.has(v.toLowerCase().replace(/[.,;:!?]+$/, '')) || PLACEHOLDER.test(v) || /^(.)\1*$/.test(v) || /^[*•x.\-_=]+$/i.test(v) || /••|\*\*\*/.test(v)
  || /^[A-Z][A-Z0-9]+-\d+$/.test(v) || isDate(v) || /^(?:https?|file):\/\/[^?]*$/i.test(v) || /^(?:~|\.{1,2})?\/[\w.-]+\//.test(v) && !/[A-Za-z0-9+/]{32,}/.test(v) && !/\d/.test(v);
const mixed = (v) => /\d/.test(v) && /[A-Za-z]/.test(v);
const randomish = (v) => !nothing(v) && ((v.length >= 8 && v.split(/[-_./:%]+/).some((x) => x.length >= 8 && mixed(x) && !/^[a-z]+\d{1,4}$/i.test(x))) || (v.length >= 20 && mixed(v) && !/\s/.test(v) && v.split(/[-_./:%]+/).filter((x) => /^[a-z]+$/i.test(x) || /^\d+$/.test(x)).length === 0) || (/^[A-Za-z0-9+/]{32,}={0,2}$/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v)));

// kind and value -> a secret. exact: the value is clearly the key's (quoted, KEY=value, a flag); otherwise it stands in a
// sentence or a YAML line, where a word that follows is usually prose. alone: nothing follows it on its line.
function counts(kind, value, { exact = false, alone = false } = {}) {
  let v = value.trim().replace(/^(?:bearer|basic|digest|token)\s+/i, ''); if (/\s/.test(v)) return v.split(/[\s;,]+/).some((x) => { const m = x.split('='); return randomish(m[m.length - 1]) || randomish(x); });
  if (!exact) v = v.replace(/[.,;:!?)]+$/, '');
  if (kind === 'pin') return /^\d{3,12}$/.test(v) && !/^(.)\1*$/.test(v);
  if (nothing(v)) return false;
  if (kind === 'weak') return randomish(v) && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v);
  if (kind === 'open') { if (/^[\d.,]+$/.test(v)) return v.length >= 6 && exact; return exact ? true : randomish(v) || (v.length >= 6 && mixed(v) && alone); }
  if (/^\d{1,3}$/.test(v)) return false;
  return exact || alone || (v.length >= 6 && (mixed(v) || /[^A-Za-z0-9'’"-]/.test(v)));
}

const PAIR = /(?<![A-Za-z0-9_.-])(--?)?([A-Za-z_][\w.-]{0,80})(\\?["'])?([ \t]*)(:=|=>|[:=|])([ \t]*)(\\?["'])?/g;
function pairs(text, found) {
  for (const m of text.matchAll(PAIR)) {
    const kind = kindOf(m[2]); if (!kind) continue;
    const from = m.index + m[0].length; const eol = text.indexOf('\n', from); const line = text.slice(from, Math.min(eol < 0 ? text.length : eol, from + 4000));
    const table = m[5] === '|'; const quote = m[7]; let v; let exact = false; let alone = false;
    if (quote) { const end = line.indexOf(quote); v = end < 0 ? line : line.slice(0, end); exact = true; }
    else if (table) { v = line.split('|')[0].trim(); if (!/\d|[^\w\s-]/.test(v)) continue; exact = !/\s/.test(v); }
    else {
      const rest = line.replace(/\s+#\s.*$/, '').trim(); alone = !/\s/.test(rest);
      if (/cookie|authorization/i.test(m[2]) && m[5] === ':') { v = rest; } else v = rest.split(/[\s&;,"'<>)\]}|]/)[0];
      exact = (m[5] !== ':' && !m[4] && !m[6]) || (partsOf(m[2]).length > 1 && alone) || (m[5] === ':' && !m[6] && !!m[3]);
    }
    if (counts(kind, v, { exact, alone })) found.add(m[2]);
  }
  // --password value, "password is value", "the password value works"
  for (const m of text.matchAll(/(?<![\w-])--([A-Za-z][\w-]{0,60})[ \t]+(["']?)([^\s"']+)\2/g)) { const kind = kindOf(m[1]); if (kind && !m[3].startsWith('-') && counts(kind, m[3], { exact: kind !== 'weak' && (m[2] || mixed(m[3])) })) found.add(m[1]); }
  for (const m of text.matchAll(/\b(password|passcode|passwd|secret|token|api key|pin)\s+(?:is\s+|was\s+)?["']?([^\s"',;]{4,200})/gi)) if (/^pin$/i.test(m[1]) ? /^\d{4,8}\W?$/.test(m[2]) : mixed(m[2]) && (randomish(m[2].replace(/[.)]+$/, '')) || (PASS.test(m[1].toLowerCase()) && /^[A-Za-z]+[^A-Za-z\s]*\d+\W?$/.test(m[2]) && m[2].length >= 7))) found.add(m[1]);
  // a header or cookie kept as {"name": …, "value": …}, an XML element
  for (const m of text.matchAll(/\\?"name\\?"\s*:\s*\\?"([\w.-]{1,80})\\?"\s*,\s*\\?"value\\?"\s*:\s*\\?"([^"\\\n]{1,4000})/g)) { const k = kindOf(m[1]); if (k && counts(k, m[2], { exact: true })) found.add(m[1]); }
  for (const m of text.matchAll(/\\?"value\\?"\s*:\s*\\?"([^"\\\n]{1,4000})\\?"\s*,\s*\\?"name\\?"\s*:\s*\\?"([\w.-]{1,80})/g)) { const k = kindOf(m[2]); if (k && counts(k, m[1], { exact: true })) found.add(m[2]); }
  for (const m of text.matchAll(/<([A-Za-z_][\w:.-]{0,80})(?:\s[^<>]{0,500})?>([^<>\n]{4,1000})<\/\1>/g)) { const k = kindOf(m[1]); if (k && counts(k, m[2], { exact: true })) found.add(m[1]); }
}
const INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

// known: values that are secret in this project, [{ name, value }], matched as they are.
function secretsIn(text, known = []) {
  const raw = String(text ?? '').replace(INVISIBLE, ''); if (!raw) return [];
  const out = new Set();
  for (const k of known) for (let i = raw.indexOf(k.value); i >= 0; i = raw.indexOf(k.value, i + 1)) if (!/[A-Za-z0-9]/.test(raw[i - 1] ?? '') && !/[A-Za-z0-9]/.test(raw[i + k.value.length] ?? '')) { out.add(`the value of ${k.name}`); break; }
  for (const [re, what] of SHAPES) if (re.test(raw)) out.add(what);
  for (const m of raw.matchAll(/\bbearer\s+([\w.~+/-]{8,}=*)/gi)) if (randomish(m[1])) { out.add('a bearer token'); break; }
  for (const m of raw.matchAll(/\bbasic\s+([A-Za-z0-9+/]{8,}={0,2})/gi)) if (/^[\x20-\x7e]+:[\x20-\x7e]+$/.test(Buffer.from(m[1], 'base64').toString('latin1'))) { out.add('a basic sign-in'); break; }
  const keys = new Set(); pairs(raw.replace(/\*\*|`/g, ''), keys);
  for (const k of keys) { const name = known.reduce((t, x) => t.split(x.value).join('••••••'), k).slice(0, 80); if (!secretsNamed(name)) out.add(`a value for ${name}`); }
  return [...out].slice(0, 10);
}
// a "key" that is itself a token (a long random run before "=") is not repeated
const secretsNamed = (name) => name.length > 40 && randomish(name);

function secretsInFile(file, known = []) {
  if (!TEXT_FILE.test(file)) return [];
  let b; try { b = fs.readFileSync(file); } catch { return ['it could not be read to look for secrets']; }
  let t = b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b.toString('utf8').replace(/\0/g, '');
  if (/\.(?:html?|xml)$/i.test(file)) t = t.replace(/&quot;|&#34;|&#x22;/gi, '"').replace(/&amp;/g, '&');
  const out = secretsIn(t, known);
  if (/\.(?:csv|tsv)$/i.test(file)) { // a column of secrets: the key is the heading
    const rows = t.split(/\r?\n/).filter(Boolean); const by = ['\t', ';', ','].find((x) => rows[0]?.includes(x)) ?? ','; const cells = (r) => r.split(by).map((x) => x.trim().replace(/^"|"$/g, ''));
    cells(rows[0] ?? '').forEach((h, i) => { const k = kindOf(h); if (k && rows.slice(1).some((r) => counts(k, cells(r)[i] ?? '', { exact: true }))) out.push(`a value for ${h}`); });
  }
  return [...new Set(out)];
}

// The values of a project's own env files that are secrets: by the variable's name, or because the value looks random.
// Addresses, names, modes and numbers are left out, or an ordinary comment would be held. Read each time, kept nowhere.
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'test-results', 'playwright-report']);
function envSecrets(repo) {
  const files = []; const look = (dir, depth) => {
    let list = []; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (/^\.env(?:\.|$)/.test(e.name) && !e.isDirectory()) { if (!/\.(?:example|sample|template|dist)$/i.test(e.name)) files.push(path.join(dir, e.name)); }
      else if (depth > 0 && e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name)) look(path.join(dir, e.name), depth - 1);
    }
  };
  if (repo) look(repo, 2);
  const out = new Map();
  for (const f of files) {
    let t = ''; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of t.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/.exec(line); if (!m) continue;
      const q = /^(['"])(.*?)\1(?:\s+#.*)?$/.exec(m[2]); let value = q ? q[2] : m[2].replace(/\s+#.*$/, '');
      const inUrl = /^[a-z][\w+.-]*:\/\/[^\s/:@]+:([^\s/@]+)@/i.exec(value); if (inUrl) value = inUrl[1]; else if (/^[a-z]+:\/\//i.test(value)) continue;
      const kind = inUrl ? 'pass' : kindOf(m[1]);
      if (value.length < 6 || hollow(value) || /^[\d.,:]+$/.test(value) || /^[^\s@]+@[^\s@]+$/.test(value) && kind !== 'pass') continue;
      if (kind === 'pass' || kind === 'open' ? true : randomish(value) && !/_ID$/i.test(m[1])) if (![...out.values()].includes(value)) out.set(`${m[1]}\n${value}`, value);
    }
  }
  return [...out].map(([k, value]) => ({ name: k.split('\n')[0], value }));
}

module.exports = { secretsIn, secretsInFile, envSecrets, TEXT_FILE };
