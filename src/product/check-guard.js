// What a check starts or loads while it runs. The scripts of a check are followed beforehand, but a name it puts together
// itself shows only then. So the interpreters are watched from inside: each refuses a file of the project that is not one
// of the approved ones, and writes its name down. A file that is only read (a tree that is hashed, a stamp) is not code
// and is never in the way.
const fs = require('node:fs'); const path = require('node:path');

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// files: the approved ones, whole paths. root: the private project; live: the real one. Written into dir. -> what a check needs in its environment
function writeGuard({ dir, bin, root, live, files, words, inSystem }) {
  const made = []; const put = (name, text, mode = 0o400) => { const at = path.isAbsolute(name) ? name : path.join(dir, name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text, { mode }); made.push(at); return at; };
  const packs = `${root}/node_modules/`; const list = files.filter((f) => !f.startsWith(packs));
  const node = put('node.cjs', `const fs = require('node:fs'), path = require('node:path'), M = require('node:module'), { fileURLToPath } = require('node:url');
const roots = ${JSON.stringify([root, live])}, ok = new Set(${JSON.stringify(list)}), packs = ${JSON.stringify(packs)}, seen = process.env.TL_SEEN;
const see = (f) => { if (typeof f !== 'string' || !path.isAbsolute(f) || !roots.some((r) => f.startsWith(r + '/')) || ok.has(f) || f.startsWith(packs)) return; try { fs.appendFileSync(seen, f + '\\n'); } catch {} throw new Error('not an approved file: ' + f); };
const load = M.prototype.load; M.prototype.load = function (f) { see(f); return load.apply(this, arguments); };
if (M.registerHooks) M.registerHooks({ load(url, ctx, next) { if (url.startsWith('file:')) see(fileURLToPath(url)); return next(url, ctx); } });
else if (process.argv[1]) see(path.resolve(process.argv[1]));
`);
  // bash 3.2, bash 5 and zsh
  const see = put('see.sh', `__tl_see() {
  case "$1" in */*) ;; *) [ -e "./$1" ] || return 0; set -- "./$1";; esac
  set -- "$(builtin cd -P "\${1%/*}/" 2>/dev/null && builtin pwd -P)/\${1##*/}"
  case "$1" in ${q(root)}/*|${q(live)}/*) ;; *) return 0;; esac
  case "$1" in ${q(packs)}*) return 0;; esac
  case "$__tl_ok" in *"|$1|"*) return 0;; esac
  printf '%s\\n' "$1" >> "$TL_SEEN"; return 1
}
__tl_ok=${q(`|${list.join('|')}|`)}
`);
  // source FILE ARGS becomes source THIS n (the n words the script was started with) FILE ARGS: without ARGS the file sees those n
  const src = put('source.sh', '__tl_n=$1; shift; __tl_a=("${@:1:$__tl_n}"); shift $__tl_n; __tl_f=$1; shift; [ $# -gt 0 ] || set -- ${__tl_a[@]+"${__tl_a[@]}"}\n__tl_see "$__tl_f" || exit 97\n\\builtin \\. "$__tl_f"\n');
  const bash = put('bash.sh', `. ${q(see)}
[ -z "$TL_SH" ] || { unset TL_SH; set -o posix; }
shopt -s expand_aliases; alias builtin='builtin ' command='command '; alias source=${q(`source ${q(src)} "$#" "$@"`)}; alias .=${q(`. ${q(src)} "$#" "$@"`)}
trap 'trap - DEBUG; [ -z "\${BASH_SOURCE[0]}" ] || __tl_see "\${BASH_SOURCE[0]}" || exit 97' DEBUG
`);
  put('zsh/.zshenv', `. ${q(see)}\nalias builtin='builtin ' command='command '; alias source=${q(`source ${q(src)} "$#" "$@"`)}; alias .=${q(`. ${q(src)} "$#" "$@"`)}\n`);
  put('py/sitecustomize.py', `import sys, os
_ok = set(${JSON.stringify(list)}); _roots = tuple(r + '/' for r in ${JSON.stringify([root, live])}); _seen = os.environ.get('TL_SEEN')
def _see(event, args):
    if event != 'exec': return
    f = getattr(args[0], 'co_filename', '')
    if not f or f[0] == '<': return
    f = os.path.realpath(f)
    if f.startswith(_roots) and f not in _ok:
        try:
            with open(_seen, 'a') as o: o.write(f + '\\n')
        except Exception: pass
        raise RuntimeError('not an approved file: ' + f)
if hasattr(sys, 'addaudithook'): sys.addaudithook(_see)
`);
  const shim = (name, text) => { const at = path.join(bin, name); if (!fs.existsSync(at)) put(at, `#!/bin/bash -p\n${text}`, 0o500); };
  // the script a shell is started with, also one with nothing in it
  const named = `. ${q(see)}\ni=1; while [ $i -le $# ]; do a="\${!i}"; case "$a" in --) i=$((i + 1)); [ $i -le $# ] && { __tl_see "\${!i}" || exit 97; }; break;; -o|-O|+O|+o|--rcfile|--init-file) i=$((i + 2));; --*) i=$((i + 1));; -*[cs]*) break;; -*|+*) i=$((i + 1));; *) __tl_see "$a" || exit 97; break;; esac; done\n`;
  shim('sh', `${named}TL_SH=1 exec /bin/bash "$@"\n`); shim('bash', `${named}exec /bin/bash "$@"\n`); if (words.has('zsh')) shim('zsh', `${named}exec /bin/zsh "$@"\n`);
  for (const name of ['perl', 'ruby', 'php', 'osascript', 'tclsh']) if (words.has(name) && inSystem(name)) shim(name, `. ${q(see)}\nfor a in "$@"; do case "$a" in *.pl|*.pm|*.rb|*.php|*.scpt|*.applescript|*.tcl) __tl_see "$a" || exit 97;; esac; done\nexec /usr/bin/${name} "$@"\n`);
  return { made, env: (seen) => ({ TL_SEEN: seen, BASH_ENV: bash, ZDOTDIR: path.join(dir, 'zsh'), NODE_OPTIONS: `--require=${node}`, PYTHONPATH: path.join(dir, 'py') }) };
}

module.exports = { writeGuard };
