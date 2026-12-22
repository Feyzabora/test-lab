// Names of environment variables, never their values: what the repository's .env.example lists and .env does not set.
'use strict';
const fs = require('node:fs'); const path = require('node:path');
const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/;
const EXAMPLES = ['.env.example', '.env.sample', '.env.template'];
const read = (f) => { try { return fs.readFileSync(f, 'utf8').slice(0, 400_000); } catch { return null; } };
function envNames(repo) { // { example, lacks }
  const example = EXAMPLES.find((n) => fs.existsSync(path.join(repo, n))) ?? null; if (!example) return { example: null, lacks: [] };
  const names = (text, set) => [...new Set((text ?? '').split(/\r?\n/).map((l) => LINE.exec(l)).filter((m) => m && (!set || m[2].replace(/^(["'])\1$/, '').replace(/^#.*/, ''))).map((m) => m[1]))];
  const have = new Set(names(read(path.join(repo, '.env')), true)); return { example, lacks: names(read(path.join(repo, example)), false).filter((n) => !have.has(n)) };
}
module.exports = { envNames, EXAMPLES };
