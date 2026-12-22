// What a command printed or the coordinator wrote, made fit to show and keep: no value of the repository's .env files, no
// secret Test Lab or this process holds, nothing that looks like a token. The values are read here only to blank them;
// they are returned to nobody.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
const { EXAMPLES } = require('./env-names');
const DOTS = '••••••'; const SECRET_NAME = /TOKEN|SECRET|PASS|PWD|KEY|PIN\b|_PIN|CREDENTIAL|AUTH/i;
const ANSI = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-_]/g;
const LOOKS = [
  [/\b(npm_[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[A-Za-z0-9_-]{16,}|xox[abprs]-[\w-]{10,}|AKIA[A-Z0-9]{12,}|ATATT[\w=-]{16,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/g, DOTS],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)[^\s/@]+@/gi, `$1${DOTS}@`],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, `$1 ${DOTS}`],
  [/((?:^|[^A-Za-z0-9_])[A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|_PIN|_KEY|_auth)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"',;]+)/gi, `$1${DOTS}`],
];
const read = (f) => { try { return fs.readFileSync(f, 'utf8').slice(0, 400_000); } catch { return ''; } };
// [name, value] pairs, a quoted value over several lines included
const pairs = (text) => [...text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*("(?:[^"\\]|\\[\s\S])*"|'[^']*'|`[^`]*`|[^\r\n]*)/gm)].map((m) => [m[1], /^(["'`])[\s\S]*\1$/.test(m[2]) ? m[2].slice(1, -1) : m[2].trim()]);
const envFiles = (repo) => { try { return fs.readdirSync(repo).filter((n) => /^\.env(\.|$)/.test(n) && !EXAMPLES.includes(n)).map((n) => path.join(repo, n)); } catch { return []; } };

function createScrub({ repo, env = process.env, secrets = () => [] }) {
  const values = () => {
    const out = new Set(); const add = (name, v) => { if (typeof v !== 'string' || !v) return; const least = SECRET_NAME.test(name) ? 3 : 4; for (const x of [v, v.replace(/\s+#.*$/, ''), ...v.split(/\\n|\r?\n/).filter((l) => l.trim().length >= 8)]) if (x.trim().length >= least) out.add(x.trim()); };
    for (const f of envFiles(repo)) for (const [n, v] of pairs(read(f))) add(n, v);
    for (const [n, v] of Object.entries(env)) if (SECRET_NAME.test(n) && !/^(SSH_AUTH_SOCK|PWD|OLDPWD)$/.test(n)) add(n, v);
    for (const v of secrets() ?? []) add('SECRET', v);
    return [...out].sort((a, b) => b.length - a.length);
  };
  let held = null; let at = 0; // read again now and then: a value may be added while a command runs
  return (text) => {
    if (typeof text !== 'string') return text; if (!held || Date.now() - at > 2000) { held = values(); at = Date.now(); }
    let t = text.replace(ANSI, ''); for (const v of held) if (t.includes(v)) t = t.split(v).join(DOTS);
    for (const [re, to] of LOOKS) t = t.replace(re, to); return t;
  };
}
const deep = (scrub, v) => (typeof v === 'string' ? scrub(v) : Array.isArray(v) ? v.map((x) => deep(scrub, x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(scrub, x)])) : v);
module.exports = { createScrub, deep };
