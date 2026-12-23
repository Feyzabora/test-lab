// Where a project's own checks run (project-rules.js): never in the project folder. Each run gets a private folder made of
//   what the person approved   the checks, what they load and the programs they use, taken from a store by content
//   the project as it is now   everything else, copied as plain data: no file of it can be started as a program
// with its own home folder, temp folder, PATH and git settings. So nothing a run writes into the project, the home folder
// or a folder on the PATH is ever a program, an option or a part of a check. What a check writes goes back to the project.
'use strict';
const fs = require('node:fs'); const fsp = fs.promises; const path = require('node:path'); const os = require('node:os'); const crypto = require('node:crypto'); const { execFile, execFileSync } = require('node:child_process');

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex'); const inside = (p, root) => p === root || p.startsWith(root + path.sep);
const realOf = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const SYSTEM = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']; // belong to the system; a run cannot write there
const CLONE = fs.constants.COPYFILE_FICLONE; const PREFIX = 'tl-checks-';
const sigOf = (st) => [st.ino, st.size, st.mtimeMs, st.ctimeMs].join(':');

const { writeGuard } = require('./check-guard');

// ---- the store: files by content, so every approved state keeps what it needs and shares what is the same ----
function createStore(dir) {
  const file = (id) => path.join(dir, id.slice(0, 2), id); const good = new Map();
  const has = (id) => { try { return /^[0-9a-f]{64}$/.test(id) && fs.statSync(file(id)).isFile(); } catch { return false; } };
  // its content, or null when it is gone or not what its name says
  const get = (id) => { try { const b = fs.readFileSync(file(id)); return sha(b) === id ? b : null; } catch { return null; } };
  // whole: a large program is read once, then only looked at
  const whole = (id) => { try { const s = sigOf(fs.statSync(file(id))); if (good.get(id) === s) return true; if (!get(id)) return false; good.set(id, s); return true; } catch { return false; } };
  const keep = (id, make) => { if (whole(id)) return id; const at = file(id); fs.mkdirSync(path.dirname(at), { recursive: true, mode: 0o700 }); const tmp = `${at}.${crypto.randomBytes(4).toString('hex')}`; make(tmp); if (sha(fs.readFileSync(tmp)) !== id) { fs.rmSync(tmp, { force: true }); throw new Error('a file changed while it was copied'); } fs.chmodSync(tmp, 0o500); fs.renameSync(tmp, at); return id; };
  return { dir, file, has, get, whole, put: (bytes) => { const b = Buffer.from(bytes); return keep(sha(b), (tmp) => fs.writeFileSync(tmp, b, { mode: 0o600 })); }, copy: (from, id) => keep(id, (tmp) => fs.copyFileSync(from, tmp, CLONE)),
    // what the checks of a project were seen to use, beyond what following their scripts finds
    uses(root) { try { const l = JSON.parse(fs.readFileSync(path.join(dir, 'uses', `${sha(root)}.json`), 'utf8')); return Array.isArray(l) ? l.filter((x) => typeof x === 'string' && x && !path.isAbsolute(x) && !x.split('/').includes('..')).slice(0, 200) : []; } catch { return []; } },
    learn(root, names) { const had = this.uses(root); const l = [...new Set([...had, ...names])]; if (l.length === had.length) return false; fs.mkdirSync(path.join(dir, 'uses'), { recursive: true, mode: 0o700 }); const at = path.join(dir, 'uses', `${sha(root)}.json`); fs.writeFileSync(`${at}.new`, JSON.stringify(l)); fs.renameSync(`${at}.new`, at); return true; },
    // drops what none of these states needs
    sweep(metas) { const need = new Set(metas); for (const m of metas) { try { for (const x of blobsOf(JSON.parse(get(m)))) need.add(x); } catch { return; } } let l = []; try { l = fs.readdirSync(dir); } catch { return; } for (const d of l) if (/^[0-9a-f]{2}$/.test(d)) for (const f of fs.readdirSync(path.join(dir, d))) if (!need.has(f)) fs.rmSync(path.join(dir, d, f), { force: true }); } };
}
const blobsOf = (m) => [...m.files, ...m.packages.flatMap((p) => p.files), ...m.programs.flatMap((p) => p.files ?? [p])].map((x) => x.sha).filter(Boolean);

// ---- processes a check left running, also those in a session of their own: they still stand in its private folder ----
const out = (bin, args) => new Promise((resolve) => { execFile(bin, args, { timeout: 20e3, maxBuffer: 32e6, env: { PATH: SYSTEM.join(':'), LC_ALL: 'C' } }, (_, o) => resolve(String(o ?? ''))); });
async function standingIn(base) {
  const found = new Map(); // pid -> process group
  if (process.platform === 'linux') { for (const d of fs.readdirSync('/proc')) if (/^\d+$/.test(d)) { try { const env = fs.readFileSync(`/proc/${d}/environ`, 'utf8'); if (inside(fs.readlinkSync(`/proc/${d}/cwd`), base) || env.includes(base)) found.set(Number(d), Number(fs.readFileSync(`/proc/${d}/stat`, 'utf8').replace(/^.*\) /, '').split(' ')[2])); } catch { /* gone, or not ours */ } } return found; }
  const uid = String(process.getuid()); const [ps, ls] = await Promise.all([out('/bin/ps', ['-U', uid, '-ww', '-o', 'pid=,pgid=,command=']), out('/usr/sbin/lsof', ['-a', '-u', uid, '-d', 'cwd', '-w', '-F', 'pgn'])]); const groups = new Map();
  for (const l of ps.split('\n')) { const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(l); if (!m) continue; groups.set(Number(m[1]), Number(m[2])); if (m[3].includes(base)) found.set(Number(m[1]), Number(m[2])); }
  let pid = 0; for (const l of ls.split('\n')) { if (l[0] === 'p') pid = Number(l.slice(1)); else if (l[0] === 'n' && inside(l.slice(1), base) && groups.has(pid)) found.set(pid, groups.get(pid)); }
  found.delete(process.pid); return found;
}

// Names as the check knows them and as the person knows them: the private home stands for the home folder, and in it (or
// beside it) the private project for the project, so ~, $HOME and whole paths all lead to the same place.
function mapping(root, base, typed) {
  const home = realOf(process.env.HOME || os.homedir()) ?? path.join(base, 'nohome'); const H = path.join(base, 'home'); const own = inside(root, home); const R = own ? path.join(H, path.relative(home, root)) : path.join(base, 'p', root);
  const names = new Map(); const add = (from, to) => { for (const f of [from, from.replace(/^\/private(?=\/(var|tmp|etc)\/)/, '')]) if (f.length > 1) names.set(f, to); }; add(home, H); if (process.env.HOME) add(path.resolve(process.env.HOME), H); add(root, R); if (typed) add(path.resolve(typed), R);
  const rx = (l) => new RegExp(`(${l.sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=$|[^\\w.@+-])`, process.platform === 'darwin' ? 'gi' : 'g'); const low = process.platform === 'darwin' ? (s) => s.toLowerCase() : (s) => s; const by = new Map([...names].map(([k, v]) => [low(k), v])); const there = rx([...names.keys()]); const back = rx([R, H, path.join(base, 'abs')]);
  return { home, H, R, to: (s) => String(s).replace(there, (x) => by.get(low(x)) ?? x), from: (s) => String(s).replace(back, (x) => ({ [low(R)]: root, [low(H)]: home })[low(x)] ?? ''), place: (name) => (!path.isAbsolute(name) ? path.join(R, name) : inside(name, home) ? path.join(H, path.relative(home, name)) : path.join(base, 'abs', name)) };
}

const script = (at) => { const fd = fs.openSync(at, 'r'); try { const b = Buffer.alloc(2); fs.readSync(fd, b, 0, 2, 0); return b.toString('latin1') === '#!'; } finally { fs.closeSync(fd); } };
const SKIP = new Set(['node_modules', '.git']); const BIG = 1000; const MOST = 60_000; const LARGE = 200e6;
async function openView({ store, pin, repo, writeBack = true, onWrote = () => {} }) {
  const root = realOf(repo); if (!root) throw new Error('the project folder is not there'); const raw = store.get(pin.meta); if (!raw) throw new Error('the copy of the checks is not as you approved it, or is gone'); const meta = JSON.parse(raw);
  const tmp = realOf(os.tmpdir()) ?? os.tmpdir(); for (const d of fs.readdirSync(tmp)) { const m = new RegExp(`^${PREFIX}(\\d+)-`).exec(d); if (m && Number(m[1]) !== process.pid) { try { process.kill(Number(m[1]), 0); } catch (e) { if (e.code !== 'ESRCH') continue; for (const [pid] of await standingIn(path.join(tmp, d)).catch(() => [])) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } fs.rmSync(path.join(tmp, d), { recursive: true, force: true }); } } } // left by a Test Lab that was cut off
  const base = fs.mkdtempSync(path.join(tmp, `${PREFIX}${process.pid}-`)); const M = mapping(root, base, repo); const fixed = new Map(); const far = new Map(); let guard = null; let gone = false; // fixed: the approved files, as they were laid out
  const close = () => { gone = true; try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the next start clears it */ } };
  try {
    // whole paths in a check: to a folder of the PATH they lead to the private programs, to the project or the home folder into the private ones
    const dirs = new RegExp(`(${[...meta.binDirs].sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=$|[/:"'\\s;)])`, 'g'); const bin = path.join(base, 'bin');
    const own = (t) => M.to(t.replace(/^#!\s*(\/\S+)/, (all, x) => (SYSTEM.includes(path.dirname(x)) ? all : `#!${path.join(bin, path.basename(x))}`)).replace(dirs, bin));
    const suit = (at, x) => { if (x.link != null || x.shown || /\.(json|jsonc|ya?ml|toml|ini|txt|csv|list|conf|cfg)$/i.test(x.name ?? '')) return; const st = fs.statSync(at); if (st.size > 1e6) return; const b = fs.readFileSync(at); if (b.subarray(0, 4096).includes(0)) return; const t = b.toString('utf8'); const y = own(t); if (y !== t) { fs.chmodSync(at, 0o700); fs.writeFileSync(at, y); fs.chmodSync(at, x.exec ? 0o500 : 0o400); } };
    const lay = (at, x) => { fs.mkdirSync(path.dirname(at), { recursive: true }); if (x.link != null) fs.symlinkSync(x.link, at); else { if (!store.whole(x.sha)) throw new Error(`the copy of ${x.name ?? 'the checks'} is not as you approved it`); fs.copyFileSync(store.file(x.sha), at, CLONE); fs.chmodSync(at, x.exec ? 0o500 : 0o400); } fixed.set(at, null); };
    for (const d of [M.R, M.H, path.join(base, 'bin'), path.join(base, 'tmp')]) fs.mkdirSync(d, { recursive: true });
    for (const x of meta.files) if (!x.shown) { lay(M.place(x.name), x); suit(M.place(x.name), x); }
    for (const p of meta.packages) for (const x of p.files) lay(path.join(M.R, x.name), x);
    const progs = []; for (const p of meta.programs) { const at = path.join(base, 'bin', p.name); if (p.files) { const same = progs.find((x) => x.k === JSON.stringify(p.files)); const d = same?.d ?? path.join(base, 'prog', p.name); if (!same) { progs.push({ k: JSON.stringify(p.files), d }); for (const x of p.files) lay(path.join(d, x.name), x); } fs.symlinkSync(path.join(d, p.start), at); fixed.set(at, null); } else if (!store.whole(p.sha)) throw new Error(`the copy of ${p.name} is not as you approved it`); else if (script(store.file(p.sha))) { lay(at, { ...p, exec: true }); suit(at, { name: '', exec: true }); } else { fs.symlinkSync(store.file(p.sha), at); fixed.set(at, null); far.set(store.file(p.sha), sigOf(fs.statSync(store.file(p.sha)))); } } // a built program runs from the store: the system checks each new copy of it for seconds
    fs.mkdirSync(path.join(base, 'seen')); guard = writeGuard({ dir: path.join(base, 'guard'), bin: path.join(base, 'bin'), root: M.R, live: root, files: [...fixed.keys()].filter((at) => inside(at, M.R)), words: new Set(meta.words ?? []), inSystem }); for (const at of guard.made) fixed.set(at, null);
    for (const at of fixed.keys()) fixed.set(at, sigOf(fs.lstatSync(at)));
  } catch (err) { close(); throw err; }
  // the folders laid out: nothing may be added to them. Those of programs and packages also by their time, so what was there only for a moment shows too
  const known = new Set([base, M.R, M.H, path.join(base, 'bin')]); const still = new Map();
  for (const at of fixed.keys()) for (let d = path.dirname(at); inside(d, base) && !(known.has(d) && d !== path.join(base, 'bin')); d = path.dirname(d)) { known.add(d); if (/\/node_modules(\/|$)/.test(d.slice(base.length)) || inside(d, path.join(base, 'bin')) || inside(d, path.join(base, 'prog')) || inside(d, path.join(base, 'guard'))) still.set(d, null); if (d === base || d === path.join(base, 'bin')) break; }
  for (let d = M.R; inside(d, base); d = path.dirname(d)) { known.add(d); if (d === base) break; }
  for (const d of still.keys()) if (path.basename(d) === 'node_modules') fs.mkdirSync(path.join(d, '.cache'), { recursive: true }); 
  for (const d of meta.folders) if (fs.existsSync(path.join(M.R, d))) still.set(path.join(M.R, d), null); // and where a file of the checks could appear: the nearest folder that is there
  const nearest = () => [...meta.absent, ...(meta.python ? ['x.py'] : []), 'node_modules/x'].map((x) => { let d = path.dirname(path.join(M.R, x)); while (!fs.existsSync(d)) d = path.dirname(d); return d; });
  for (const d of nearest()) still.set(d, null);
  const sigAt = (d) => { try { return sigOf(fs.statSync(d)); } catch { return null; } }; for (const d of [base, path.join(base, 'bin'), ...still.keys()]) still.set(d, sigAt(d));
  let asking = 0; // checks at work. Test Lab itself writes in such a folder: noted, unless something else did too or a check is at work
  const writing = new Set(); const mine = (d) => { for (let x = d; ; x = path.dirname(x)) { if (still.has(x)) writing.add(x); if (x === base || fs.existsSync(x)) return; } }; const settle = () => { for (const d of writing) { if (sigAt(d) === still.get(d)) continue; if (asking) stain ??= d; still.set(d, sigAt(d)); } writing.clear(); }; 
  // trying the checks out, a folder or file a check makes for itself the first time is fine; in a run it is asked again, with that there
  const had = new Map(); const namesOf = (d) => { try { return fs.readdirSync(d); } catch { return []; } }; const note = () => { if (!writeBack) for (const d of still.keys()) had.set(d, new Set(namesOf(d))); };
  const moved = () => { for (const [d, sig] of still) if (sigAt(d) !== sig) { if (!writeBack && had.has(d) && namesOf(d).some((n) => !had.get(d).has(n))) { still.set(d, sigAt(d)); had.set(d, new Set(namesOf(d))); continue; } return d; } return null; };
  const CACHES = new Set(['.cache', '.npm', 'Library']); let stain = null;
  function stranger() { // what stands in the private folder outside the project's plain data and was not laid out
    const stack = [base]; while (stack.length) { const d = stack.pop(); let l; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { return d; } for (const e of l) { const at = path.join(d, e.name); if (d === base && (e.name === 'tmp' || e.name === 'seen')) continue; if (at === M.R) continue; if (fixed.has(at)) continue; if (e.isDirectory() && known.has(at)) { stack.push(at); continue; } if ((d === M.H && CACHES.has(e.name)) || (e.name === '.cache' && path.basename(d) === 'node_modules')) continue; return at; } }
    const m = moved(); if (m) return m; for (const d of still.keys()) { if (/\/node_modules(\/|$)/.test(d.slice(base.length))) for (const e of fs.readdirSync(d, { withFileTypes: true })) { const at = path.join(d, e.name); if (!fixed.has(at) && !known.has(at) && !(e.name === '.cache' && path.basename(d) === 'node_modules')) return at; } }
    for (const rel of absent) { try { fs.lstatSync(path.join(M.R, rel)); return path.join(M.R, rel); } catch { /* not there, as it should be */ } }
    const hooks = path.join(M.R, '.git', 'hooks'); if (fs.existsSync(hooks)) return hooks;
    // a package the checks name and that was not installed: nowhere above the private folder either
    for (let d = path.dirname(base); ; d = path.dirname(d)) { for (const n of meta.bare ?? []) if (fs.existsSync(path.join(d, 'node_modules', n))) return path.join(d, 'node_modules', n); if (d === path.dirname(d)) break; }
    return null;
  }
  const changed = () => { for (const [at, sig] of fixed) { let now; try { now = sigOf(fs.lstatSync(at)); } catch { now = null; } if (now !== sig) return at; } for (const [at, sig] of far) if (sigAt(at) !== sig) return at; return null; };
  const names = new Set([...meta.files.filter((x) => !x.shown).map((x) => x.name), ...meta.packages.flatMap((p) => p.files.map((x) => x.name))]); const absent = new Set(meta.absent); const python = meta.python;
  // not shown to the checks: what would become part of them only by being there now
  const planted = (rel) => absent.has(rel) || meta.folders.some((d) => rel.startsWith(`${d}/`) && !meta.loose.some((l) => rel === l || (l.endsWith('/') && rel.startsWith(l)))) || (python && /^([^/]+\.py|[^/]+\/__init__\.py)$/.test(rel));
  const synced = new Map(); const linked = new Set(); let left = ''; // rel -> { live, mine }: how a copied file looked on both sides
  const pool = async (list, fn) => { let i = 0; await Promise.all(Array.from({ length: Math.min(24, list.length) }, async () => { while (i < list.length) { const x = list[i]; i += 1; await fn(x); } })); };
  // another checkout inside the project has a .git file and perhaps a link to the packages: shown, where no file of the checks would find them
  const aside = (rel) => { const d = `${path.posix.dirname(rel)}/`; return ![...names, ...absent].some((x) => x.startsWith(d)); };
  async function walk(top) { // rel -> { st, dir }
    const files = []; const dirs = []; let level = ['']; while (level.length) { const next = []; await pool(level, async (d) => { let l; try { l = await fsp.readdir(path.join(top, d), { withFileTypes: true }); } catch { return; } for (const e of l) { const rel = d ? `${d}/${e.name}` : e.name; if (top !== root && e.name === 'node_modules' && !synced.has(rel) && !known.has(path.join(top, rel))) stain ??= path.join(top, rel); if (linked.has(rel) || (SKIP.has(e.name) && !(d && ((e.name === '.git' && e.isFile()) || (e.name === 'node_modules' && e.isSymbolicLink() && aside(rel)))))) continue; if (e.isDirectory()) { next.push(rel); dirs.push(rel); } else if (e.isFile() || e.isSymbolicLink()) files.push(rel); } }); if (files.length > MOST) throw new Error(`the project has too many files (over ${MOST}) to show to its checks`); level = next; }
    return { files, dirs };
  }
  // large folders git ignores (reports, recordings) are not copied: a link shows them as they are
  async function linkLarge({ files }) {
    if (files.length < BIG) return; const n = new Map(); for (const f of files) { const p = f.split('/'); for (let i = 1; i < p.length; i += 1) { const d = p.slice(0, i).join('/'); n.set(d, (n.get(d) ?? 0) + 1); } }
    const big = [...n].filter(([, c]) => c >= BIG).map(([d]) => d); if (!big.length || !fs.existsSync(path.join(M.R, '.git'))) return; const ignored = await new Promise((resolve) => { const p = execFile('/usr/bin/git', ['check-ignore', '--stdin'], { cwd: M.R, env: env(), timeout: 20e3, maxBuffer: 8e6 }, (_, o) => resolve(String(o ?? '').split('\n').filter(Boolean).map((x) => x.replace(/\/$/, '')))); p.stdin.on('error', () => {}); p.stdin.end(big.map((d) => `${d}/`).join('\n')); /* the slash: a rule may be for folders only */ });
    const ours = [...names, ...absent]; for (const d of ignored.sort((a, b) => a.length - b.length)) if (big.includes(d) && ![...linked].some((x) => d.startsWith(`${x}/`)) && !ours.some((x) => x.startsWith(`${d}/`)) && !fs.existsSync(path.join(M.R, d))) { fs.mkdirSync(path.dirname(path.join(M.R, d)), { recursive: true }); fs.symlinkSync(path.join(root, d), path.join(M.R, d)); linked.add(d); fixed.set(path.join(M.R, d), sigOf(fs.lstatSync(path.join(M.R, d)))); }
  }
  // git's own folder, without its settings: those can name programs. Its objects, branches and index are the project's
  function git() {
    let at = path.join(root, '.git'); let st; try { st = fs.lstatSync(at); } catch { return; } if (st.isFile()) { const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(at, 'utf8')); if (!m) return; at = path.resolve(root, m[1].trim()); } const real = realOf(at); if (!real) return; let common = real; try { common = path.resolve(real, fs.readFileSync(path.join(real, 'commondir'), 'utf8').trim()); } catch { common = real; }
    const to = path.join(M.R, '.git'); fs.mkdirSync(path.join(to, 'info'), { recursive: true }); const NOT = /^(config.*|hooks|worktrees|info|commondir|gitdir|HEAD|.*\.lock|modules)$/; const want = new Map(); for (const d of new Set([common, real])) { let l = []; try { l = fs.readdirSync(d); } catch { l = []; } for (const f of l) if (!NOT.test(f)) want.set(f, path.join(d, f)); }
    for (const f of fs.readdirSync(to)) if (!NOT.test(f) && !want.has(f)) fs.rmSync(path.join(to, f), { recursive: true, force: true }); for (const [f, x] of want) { const l = path.join(to, f); let is = null; try { is = fs.readlinkSync(l); } catch { is = null; } if (is !== x) { fs.rmSync(l, { recursive: true, force: true }); fs.symlinkSync(x, l); } }
    fs.writeFileSync(path.join(to, 'HEAD'), fs.readFileSync(path.join(real, 'HEAD'))); try { fs.writeFileSync(path.join(to, 'info', 'exclude'), fs.readFileSync(path.join(common, 'info', 'exclude'))); } catch { /* none */ }
    let c = ''; try { c = fs.readFileSync(path.join(common, 'config'), 'utf8'); } catch { c = ''; } const ext = [['objectformat', /^\s*objectformat\s*=\s*(sha1|sha256)\s*$/im], ['refstorage', /^\s*refstorage\s*=\s*(files|reftable)\s*$/im]].map(([k, r]) => [k, r.exec(c)?.[1]]).filter(([, v]) => v);
    const cf = path.join(to, 'config'); const text = `[core]\n\trepositoryformatversion = ${ext.length ? 1 : 0}\n\tbare = false\n\tfilemode = false\n\tlogallrefupdates = true\n${process.platform === 'darwin' ? '\tignorecase = true\n\tprecomposeunicode = true\n' : ''}${ext.length ? `[extensions]\n${ext.map(([k, v]) => `\t${k} = ${v}\n`).join('')}` : ''}`; if (!fixed.has(cf)) { fs.writeFileSync(cf, text); fixed.set(cf, sigOf(fs.lstatSync(cf))); }
  }
  const env = () => { const e = {}; for (const k of ['USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ']) if (process.env[k]) e[k] = process.env[k];
    return { ...e, HOME: M.H, TMPDIR: path.join(base, 'tmp'), PATH: [path.join(base, 'bin'), ...SYSTEM].join(path.delimiter), TERM: 'dumb', CLAUDE_PROJECT_DIR: M.R, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', NPM_CONFIG_USERCONFIG: path.join(base, 'npmrc'), NPM_CONFIG_GLOBALCONFIG: '/dev/null', NPM_CONFIG_UPDATE_NOTIFIER: 'false', NPM_CONFIG_CACHE: path.join(base, 'tmp', 'npm') }; };
  const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  // the link's own words when they lead to the same place here, else a way that does
  const linkText = (from, at, t) => { const w = fs.readlinkSync(from); const to = path.join(M.R, path.relative(root, t)); return !path.isAbsolute(w) && path.resolve(path.dirname(at), w) === to ? w : path.relative(path.dirname(at), to) || '.'; };
  async function bring(rel) {
    const from = path.join(root, rel); const at = path.join(M.R, rel); if (names.has(rel) || planted(rel)) return; let st; try { st = await fsp.lstat(from); } catch { return; } const sig = sigOf(st); const was = synced.get(rel); if (was?.live === sig) return;
    try {
      mine(path.dirname(at)); await fsp.mkdir(path.dirname(at), { recursive: true }); let link = null; let loose = false; if (st.isSymbolicLink()) { const t = real(from); if (!t) { link = fs.readlinkSync(from); loose = true; } // leads nowhere: shown as it is, and looked at again each time
        else if (inside(t, root)) link = linkText(from, at, t); else if (path.basename(rel) !== 'node_modules' && !fs.statSync(t).isFile()) return; } // a folder outside the project is not shown
      if (link && path.basename(rel) === 'node_modules') link = fs.readlinkSync(from); if (!link && st.size > LARGE) return; const n = was || fs.existsSync(at) ? `${at}.tl-${crypto.randomBytes(4).toString('hex')}` : at; if (link) await fsp.symlink(link, n); else { await fsp.copyFile(from, n, CLONE); await fsp.chmod(n, 0o600); await fsp.utimes(n, 0, st.mtime); } if (n !== at) await fsp.rename(n, at); synced.set(rel, { live: loose ? null : sig, mine: sigOf(await fsp.lstat(at)) });
    } catch (e) { if (e.code === 'ENOSPC') throw e; if (was) { synced.delete(rel); await fsp.rm(at, { force: true }).catch(() => {}); } }
  }
  let first = true;
  // what stands among the plain data and did not come from the project: a program voids the copy; other data goes, unless a check may be writing it now
  async function tidy() {
    stain ??= moved();
    const now = await walk(M.R); await pool(now.files, async (rel) => { const at = path.join(M.R, rel); if (fixed.has(at)) return; let st; try { st = await fsp.lstat(at); } catch { return; } if (synced.get(rel)?.mine === sigOf(st)) return;
      if (planted(rel) || (st.isFile() && st.mode & 0o111)) { stain ??= at; return; } if (asking || !writeBack) return; synced.delete(rel); mine(path.dirname(at)); await fsp.rm(at, { force: true }).catch(() => {}); });
  }
  // about: the calls the checks are asked about; a file named there is what they judge. -> this turn, for keep()
  async function sync(about = '') { // the project as it is now
    if (gone) throw new Error('the run has ended'); await tidy(); if (stain) return null; if (!fs.existsSync(path.join(M.R, '.git'))) mine(M.R); git(); let now = await walk(root); if (first) { first = false; await pool(now.files.filter((f) => /(^|\/)\.gitignore$/.test(f)), bring); await linkLarge(now); if (linked.size) now = { files: now.files.filter((f) => ![...linked].some((d) => f.startsWith(`${d}/`))), dirs: now.dirs.filter((x) => ![...linked].some((d) => x === d || x.startsWith(`${d}/`))) }; }
    for (const d of now.dirs) if (!meta.folders.some((f) => d.startsWith(`${f}/`)) && !fs.existsSync(path.join(M.R, d))) { mine(path.dirname(path.join(M.R, d))); fs.mkdirSync(path.join(M.R, d), { recursive: true }); }
    await pool(now.files, bring); const there = new Set(now.files); for (const rel of [...synced.keys()]) if (!there.has(rel)) { synced.delete(rel); mine(path.dirname(path.join(M.R, rel))); await fsp.rm(path.join(M.R, rel), { force: true }).catch(() => {}); }
    // a folder on the way to such a file that is new: the project's own is watched from now on, another came from elsewhere
    settle(); for (const d of nearest()) if (!still.has(d)) { if (now.dirs.includes(path.relative(M.R, d))) still.set(d, sigAt(d)); else stain ??= d; }
    note(); asking += 1; const turn = { about, read: new Set() }; turns.add(turn); return turn;
  }
  // Which files were read, by whatever program: each was laid out as not read since 1970. A check that goes through the
  // whole project judges it; one that reads a few files decides by them. The suite, notes, hidden folders (its own state)
  // and what the call is about are what it judges
  const shown = new Set(meta.files.filter((x) => x.shown).map((x) => x.name)); const turns = new Set(); const FEW = 20; const JUDGED = (rel) => /(^|\/)(package\.json|\.git[^/]*|\.DS_Store)$|\.(mdx?|log)$/i.test(rel) || rel.split('/').slice(0, -1).some((d) => /^(tests?|e2e|specs?|__tests__|docs?|evidence)$/i.test(d) || (d.startsWith('.') && d !== '.claude'));
  const unread = async (at, st) => { await fsp.utimes(at, 0, st.mtime); return fsp.lstat(at); };
  async function keep(turn = null) { // what a check wrote is the project's: its counts and notes go back there
    asking = Math.max(0, asking - 1); if (gone) return []; const read = []; const now = await walk(M.R); await pool(now.files, async (rel) => {
      const at = path.join(M.R, rel); if (names.has(rel)) return; if (planted(rel)) { stain ??= at; return; } let st; try { st = await fsp.lstat(at); } catch { return; } let sig = sigOf(st); if (st.isFile() && st.atimeMs > 1e9 && synced.get(rel)?.mine === sig) { read.push(rel); st = await unread(at, st); sig = sigOf(st); synced.get(rel).mine = sig; } if (st.isFile() && st.mode & 0o111 && synced.get(rel)?.mine !== sig) { stain ??= at; return; } if (!st.isFile() || synced.get(rel)?.mine === sig || !writeBack) return; const to = path.join(root, rel); const dir = path.dirname(to);
      try { await fsp.mkdir(dir, { recursive: true }); if (!inside(real(dir) ?? '/', root)) return; const n = `${to}.tl-${crypto.randomBytes(4).toString('hex')}`; const mode = await fsp.stat(to).then((x) => x.mode & 0o777, () => 0o644); await fsp.copyFile(at, n, CLONE); await fsp.chmod(n, mode); const before = await fsp.lstat(to).catch(() => null); await fsp.rename(n, to); const after = await fsp.lstat(to); synced.set(rel, { live: sigOf(after), mine: sig }); onWrote(rel, before, after); } catch { left = rel; }
    });
    const most = read.length > FEW || (read.length > 2 && read.length >= 0.8 * [...synced.keys()].filter((x) => !JUDGED(x)).length); if (!most) for (const rel of read) if (!JUDGED(rel) && !shown.has(rel)) for (const t of turns) if (!t.about.includes(path.basename(rel))) t.read.add(rel);
    turns.delete(turn); return turn ? [...turn.read] : [];
  }
  let line = Promise.resolve(); const turn = (fn) => { const p = line.then(fn); line = p.catch(() => {}); return p; }; // one at a time: copying in, copying back
  // for one check at a time: its environment, and afterwards what it used of the project that is not approved
  // null: the note itself was touched by something else
  let turnNo = 0; const watch = () => { turnNo += 1; const d = path.join(base, 'seen', String(turnNo)); fs.mkdirSync(d); const at = path.join(d, 'note'); fs.writeFileSync(at, ''); const was = [sigAt(d), sigAt(at), fs.statSync(at).ino]; return { env: { ...env(), ...guard.env(at) }, used: () => { if (gone) return []; let t; try { if (sigAt(d) !== was[0] || fs.statSync(at).ino !== was[2]) return null; if (sigAt(at) === was[1]) return []; t = fs.readFileSync(at, 'utf8'); } catch { return null; } if (!t.trim()) return null; return [...new Set(t.split('\n').filter(Boolean).map((f) => path.relative(inside(f, M.R) ? M.R : root, f)))].slice(0, 20); } }; };
  return { base, root, meta, map: M, env, watch, cwd: M.R, sync: (about) => turn(() => sync(about)), keep: (x) => turn(() => keep(x)), close,
    // before each use: is every approved file, and every folder they stand in, as it was laid out? What stands beside them is looked at afterwards
    broken: () => gone || !!(stain ??= changed() ?? moved()),
    // the first approved file that is not as it was laid out: a check, or something else, wrote there. Asked after each use: an answer from before counts only then
    touched() { if (gone) return base; const odd = stain ?? stranger() ?? changed(); return odd ? M.from(odd) : null; },
    // stops what stands in the private folder and is in none of these process groups
    async sweep(but = () => false) { for (const [pid, group] of await standingIn(base)) if (!but(group)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } } };
}

// ---- the programs the checks use that are not the system's own ----
const seen = new Map(); // folder -> its names, as long as it has not changed
const namesIn = (dir) => { try { const s = sigOf(fs.statSync(dir)); const had = seen.get(dir); if (had?.s === s) return had.l; const l = new Set(fs.readdirSync(dir)); seen.set(dir, { s, l }); return l; } catch { return new Set(); } };
const isProgram = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };
const inSystem = (name) => SYSTEM.some((d) => namesIn(d).has(name));
const shims = new Map();
// words: every word of the checks that could be a program. -> [{ name, at }], by the PATH a terminal has, never from inside the project
function programsOf(words, root) {
  const dirs = String(process.env.PATH ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d) && !SYSTEM.includes(d) && !inside(path.resolve(d), root) && !inside(realOf(d) ?? d, root)); const found = [];
  for (const name of [...words].sort()) { if (inSystem(name)) continue; const dir = dirs.find((d) => namesIn(d).has(name) && isProgram(path.join(d, name))); if (!dir) continue; let at = realOf(path.join(dir, name));
    // a version manager's stand-in finds the real one by settings in the home folder: take what it starts
    if (name === 'node') { if (!shims.has(at)) { let x = null; try { x = execFileSync(path.join(dir, name), ['-p', 'process.execPath'], { cwd: '/', timeout: 10e3, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { HOME: process.env.HOME, PATH: process.env.PATH } }).trim(); } catch { x = null; } shims.set(at, x && isProgram(x) ? realOf(x) : at); } at = shims.get(at); }
    found.push({ name, at }); }
  return found;
}

module.exports = { createStore, openView, programsOf, inSystem, SYSTEM };
