// Starts the guided setup's commands: the exact words of the fixed list, no shell, nothing to type into (a program that
// asks for a password gets no answer), in a process group of its own so that Stop ends all of it.
'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { spawn, spawnSync, execFile } = require('node:child_process'); const { StringDecoder } = require('node:string_decoder');
const { launcher } = require('../winbin'); const { known, LOCAL } = require('./commands');
const WIN = process.platform === 'win32'; const EXTS = WIN ? ['.exe', '.cmd', ''] : [''];
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const inDir = (d, name) => EXTS.map((e) => path.join(d, name + e)).find(isFile) ?? null;
const sdks = (env, home) => [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, path.join(home, 'Library', 'Android', 'sdk'), path.join(home, 'Android', 'Sdk'), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Android', 'Sdk')].filter(Boolean).map((d) => path.join(d, 'platform-tools'));

// which(tool) → its file or null. A test run (harness) finds stand-ins only, in the folder it was given; without that
// folder there is no program at all, so no check can ever start a real install.
function createWhich({ only = null, harness = false, env = process.env, home = os.homedir(), extra = null } = {}) {
  return (name) => {
    if (!/^[a-z][a-z0-9-]*$/.test(String(name))) return null; if (only) return inDir(only, name); if (harness) return null;
    const dirs = [...(name === 'adb' ? sdks(env, home) : []), ...String(env.PATH ?? '').split(path.delimiter), ...(extra ?? [path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'])];
    for (const d of dirs) { const f = d && path.isAbsolute(d) ? inDir(d, name) : null; if (f) return f; } return null;
  };
}
function parseDevices(out) { return String(out).split(/\r?\n/).map((l) => /^(\S+)\s+(device|offline|unauthorized|authorizing|recovery|sideload|bootloader)\b/.exec(l)).filter(Boolean).map((m) => ({ udid: m[1], state: m[2] })); }

function endTree(pid, hard) { try { if (WIN) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }); else process.kill(-pid, hard ? 'SIGKILL' : 'SIGTERM'); } catch { /* gone */ } }
// When a process began, in words of its own computer's clock. The number of a process is used again after it ended; the
// number with this is not.
const ask = (file, args) => new Promise((resolve) => { execFile(file, args, { timeout: 8000, maxBuffer: 16e6, windowsHide: true, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }, (_e, out) => resolve(String(out ?? ''))); });
const beganAt = async (pid) => (await (WIN ? ask('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CreationDate.ToFileTimeUtc()`]) : ask('ps', ['-p', String(pid), '-o', 'lstart=']))).replace(/\s+/g, ' ').trim() || null;
// everything still in the group a command was started in, its own process included
const groupOf = async (pid) => (WIN ? ((await beganAt(pid)) ? [pid] : []) : (await ask('ps', ['-ax', '-o', 'pid=,pgid=,stat='])).split('\n').map((l) => l.trim().split(/\s+/)).filter((x) => x[1] === String(pid) && !/^Z/.test(x[2] ?? '')).map((x) => Number(x[0])));
// local: whether a repository's own programs (node_modules/.bin) may start; a test run without stand-ins says no
function createExec({ which, env = process.env, local = true, graceMs = 3000 }) {
  const envFor = (file) => { const e = { ...env, NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0', PATH: [path.dirname(file), env.PATH].filter(Boolean).join(path.delimiter) }; for (const k of ['ELECTRON_RUN_AS_NODE', 'FORCE_COLOR', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) delete e[k]; return e; };
  function start({ argv, repo, cwd, line, timeoutMs = 0 }) {
    if (!known(argv)) throw new Error('That is not one of the commands the setup may run'); const [tool, ...args] = argv; const file = LOCAL.includes(tool) ? local && inDir(path.join(repo, 'node_modules', '.bin'), tool) : which(tool);
    if (!file) return { osPid: null, done: Promise.resolve({ code: null, missing: tool }), kill() {} };
    const l = launcher(file); if (l.kind === 'shell') return { osPid: null, done: Promise.resolve({ code: null, missing: `the program behind ${tool}` }), kill() {} };
    const child = spawn(l.file, [...l.pre, ...args], { cwd, env: envFor(file), stdio: ['ignore', 'pipe', 'pipe'], detached: !WIN, windowsHide: true }); let killed = false; let timedOut = false; let hard = null;
    const kill = () => { if (killed || !child.pid) return; killed = true; endTree(child.pid, false); hard = setTimeout(() => endTree(child.pid, true), 3000); };
    const limit = timeoutMs ? setTimeout(() => { timedOut = true; kill(); }, timeoutMs) : null;
    for (const s of [child.stdout, child.stderr]) { const d = new StringDecoder('utf8'); let rest = ''; s.on('data', (b) => { rest += d.write(b); const parts = rest.split(/\r?\n/); rest = parts.pop(); if (rest.length > 8000) { parts.push(rest); rest = ''; } for (const p of parts) line(p); }); s.on('end', () => { rest += d.end(); if (rest) line(rest); }); }
    const done = new Promise((resolve) => {
      let over = false; const end = (r) => { if (over) return; over = true; clearTimeout(limit); if (killed && !WIN) endTree(child.pid, true); clearTimeout(hard); resolve({ killed, timedOut, ...r }); };
      child.on('error', (err) => end({ code: null, ...(err.code === 'ENOENT' ? { missing: tool } : {}) })); child.on('close', (code) => end({ code }));
      // something it started may keep its output open after it ended: do not wait for that for ever
      child.on('exit', (code) => setTimeout(() => end({ code }), 2000));
    });
    return { osPid: child.pid ?? null, started: child.pid ? beganAt(child.pid) : Promise.resolve(null), done, kill };
  }
  // whether a command from before a crash is still running: the number alone could be another program by now
  function alive(pid, command) {
    if (!Number.isInteger(pid) || pid <= 1) return false; try { process.kill(pid, 0); } catch { return false; }
    const r = WIN ? spawnSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: 'utf8', timeout: 8000, windowsHide: true }) : spawnSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5000 });
    const tool = path.basename(String(command).split(' ')[0]); return !!tool && String(r.stdout ?? '').includes(tool);
  }
  // What a command of a setup that broke off left running: ended, with all it started, when it is surely that one (its
  // number and the moment it began). In doubt nothing is ended, and the setup does not go on beside it.
  async function endLeft({ osPid, started, command } = {}) {
    if (!Number.isInteger(osPid) || osPid <= 1) return { ok: true, ended: false }; const still = { ok: false, error: `"${command}" from before is still running. Try again when it has ended.` };
    const now = await beganAt(osPid); if (now ? started && now !== started : !(await groupOf(osPid)).length) return { ok: true, ended: false }; if (!now) return still; if (!started) return alive(osPid, command) ? still : { ok: true, ended: false };
    for (const hard of [false, true]) { endTree(osPid, hard); const end = Date.now() + (hard ? 3000 : graceMs); do { if (!(await groupOf(osPid)).length) return { ok: true, ended: true }; await new Promise((r) => setTimeout(r, 100)); } while (Date.now() < end); } return still;
  }
  // the phones adb lists; asked only when the project tests an app
  const devices = () => new Promise((resolve) => { const f = which('adb'); if (!f) { resolve([]); return; } const l = launcher(f); execFile(l.file, [...l.pre, 'devices'], { timeout: 10_000, windowsHide: true, env: envFor(f) }, (err, out) => resolve(err ? [] : parseDevices(out))); });
  return { start, alive, endLeft, devices };
}
module.exports = { createExec, createWhich, parseDevices };
