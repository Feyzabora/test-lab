// What this computer has for the QA loop, and what is missing. Reading only: files, and the few questions that change
// nothing (is Claude Code signed in, which phones adb lists). No repository code runs, no .env value leaves this file.
// ctx: { repo, cwd (the coordinator's folder), home, claudeDir, claudeConfig, coordDir, env, which(tool) → path | null,
//        claude() → { installed, version, old, signedIn }, devices() → [{ udid, state }], coordinatorUp(), achillesVersion }
'use strict';
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto'); const { createRequire } = require('node:module');
const { trusted, trustRecord } = require('../coordinator'); const { envNames } = require('./env-names'); const { UDID } = require('./commands');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const json = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };
const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
const real = (f) => { try { return fs.realpathSync(f); } catch { return path.resolve(f); } };
const within = (f, d) => { const a = real(f); const b = real(d); return a === b || a.startsWith(b + path.sep); };
const older = (a, b) => { const x = String(a ?? '').split('.').map(Number); const y = String(b ?? '').split('.').map(Number); if ([...x, ...y].some(Number.isNaN)) return false; for (let i = 0; i < 3; i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0); return false; };

/* ---------- the repository's dependencies ---------- */
const LOCKS = [['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn']];
const STEERS = ['package.json', 'npm-shrinkwrap.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', '.npmrc', '.yarnrc', '.yarnrc.yml', 'pnpm-workspace.yaml', '.pnpmfile.cjs']; // what decides what an install does
function found(repo, name) { for (let d = repo; ; d = path.dirname(d)) { const f = path.join(d, 'node_modules', name, 'package.json'); if (fs.existsSync(f)) return f; if (fs.existsSync(path.join(d, '.git')) || path.dirname(d) === d) return null; } }
function dependencies(repo, pkg, which) {
  const wanted = Object.keys({ ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) }); const [lock, tool] = LOCKS.find(([n]) => fs.existsSync(path.join(repo, n))) ?? [null, null];
  const locked = tool === 'npm' ? json(path.join(repo, lock))?.packages ?? {} : {}; const pnp = fs.existsSync(path.join(repo, '.pnp.cjs'));
  const missing = pnp ? [] : wanted.filter((n) => { const f = found(repo, n); const want = locked[`node_modules/${n}`]; return !f || (want?.version && !want.link && json(f)?.version !== want.version); });
  const command = tool === 'npm' ? 'npm-ci' : tool === 'pnpm' ? 'pnpm-install' : tool === 'yarn' ? (fs.existsSync(path.join(repo, '.yarnrc.yml')) ? 'yarn-immutable' : 'yarn-install') : null;
  const steers = crypto.createHash('sha256').update(JSON.stringify(STEERS.map((n) => [n, read(path.join(repo, n))]))).digest('hex');
  return { known: !!pkg, wanted: wanted.length, missing, lock, tool, hasTool: !!tool && !!which(tool), command, steers, achilles: wanted.some((n) => n.startsWith('@civitas-cerebrum/')) };
}

/* ---------- Playwright's browsers: read from its own list, without starting it ---------- */
const CONFIG = /^playwright(\.[\w-]+)?\.config\.(ts|js|mjs|cjs|mts)$/;
function browsersDir({ env, home }) { const p = env.PLAYWRIGHT_BROWSERS_PATH; if (p && p !== '0') return p; if (process.platform === 'darwin') return path.join(home, 'Library', 'Caches', 'ms-playwright'); if (process.platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'ms-playwright'); return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'ms-playwright'); }
function coreOf(repo) {
  let from = repo; for (const n of ['@playwright/test', 'playwright', 'playwright-core']) { try { const f = createRequire(path.join(from, 'x.js')).resolve(`${n}/package.json`); from = path.dirname(real(f)); if (n === 'playwright-core') return from; } catch { /* the next one */ } } return null;
}
function browsers(repo, deps, ctx) {
  if (!('@playwright/test' in deps || 'playwright' in deps)) return { used: false, wanted: [], missing: [] };
  let text = ''; try { text = fs.readdirSync(repo).filter((n) => CONFIG.test(n)).map((n) => read(path.join(repo, n)) ?? '').join('\n'); } catch { /* none */ }
  text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const wanted = [[/firefox/i, 'firefox'], [/webkit|safari|iphone|ipad/i, 'webkit']].filter(([re]) => re.test(text)).map(([, n]) => n);
  if (!wanted.length || /chrom|desktop edge|msedge|pixel|galaxy/i.test(text)) wanted.unshift('chromium');
  const core = coreOf(repo); const list = core ? json(path.join(core, 'browsers.json'))?.browsers : null; const inside = ctx.env.PLAYWRIGHT_BROWSERS_PATH === '0'; const shown = inside ? null : browsersDir(ctx);
  if (!Array.isArray(list)) return { used: true, wanted, missing: wanted, dir: shown }; const dir = shown ?? path.join(core, '.local-browsers');
  const has = (name) => { const b = list.find((x) => x.name === name); return !b || [b.revision, ...Object.values(b.revisionOverrides ?? {})].some((r) => fs.existsSync(path.join(dir, `${name.replace(/-/g, '_')}-${r}`, 'INSTALLATION_COMPLETE'))); };
  const parts = (n) => (n === 'chromium' ? ['chromium', 'chromium-headless-shell', 'ffmpeg'] : [n, 'ffmpeg']);
  const lacks = (n) => !parts(n).every(has); return { used: true, wanted, missing: wanted.filter(lacks), dir: shown, lacks: ['chromium', 'firefox', 'webkit'].filter(lacks) };
}

/* ---------- Claude Code: the Achilles plugin and the message hook, from its own files ---------- */
const PLUGIN = 'achilles@achilles'; const HOOK = 'lets-code-claude-inbox';
function plugin({ claudeDir, cwd, repo, achillesVersion }) {
  const list = json(path.join(claudeDir, 'plugins', 'installed_plugins.json'))?.plugins?.[PLUGIN]; const here = (Array.isArray(list) ? list : []).filter((x) => x?.scope === 'user' || (x?.projectPath && within(cwd, x.projectPath)));
  const own = here.find((x) => x.scope !== 'user') ?? here[0] ?? null; let on; for (const f of [path.join(claudeDir, 'settings.json'), path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')]) { const v = json(f)?.enabledPlugins?.[PLUGIN]; if (v !== undefined) on = v; }
  const src = json(path.join(claudeDir, 'plugins', 'known_marketplaces.json'))?.achilles?.source; // the project's own Achilles registers its folder in node_modules under this name when it is installed
  const fromProject = src?.source === 'directory' && typeof src.path === 'string' && fs.existsSync(src.path) && within(src.path, path.join(repo, 'node_modules', '@civitas-cerebrum', 'achilles'));
  const market = !src ? 'none' : fromProject ? 'project' : (src.repo === 'civitas-cerebrum/achilles' || /github\.com[/:]civitas-cerebrum\/achilles(\.git)?$/.test(src.url ?? '')) ? 'known' : 'other';
  return { installed: !!own, enabled: !!own && on !== false && on !== undefined, version: own?.version ?? null, user: own?.scope === 'user', market, older: !!own && older(own.version, achillesVersion), wants: achillesVersion ?? null };
}
const hook = ({ claudeDir, which }) => ({ letsCode: !!which('lets-code'), installed: JSON.stringify(json(path.join(claudeDir, 'settings.json'))?.hooks ?? {}).includes(HOOK) });

/* ---------- a phone, when the project tests an app ---------- */
async function phone(repo, deps, env, ctx) {
  const dir = path.join(repo, 'tests', 'capabilities'); let caps = []; try { caps = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => json(path.join(dir, n))).filter((c) => c && typeof c === 'object'); } catch { /* none */ }
  const example = env.example ? read(path.join(repo, env.example)) ?? '' : ''; const needed = caps.length > 0 || ['appium', 'webdriverio'].some((n) => n in deps) || Object.keys(deps).some((n) => n.startsWith('@wdio/')) || /^\s*(ANDROID_SERIAL|APPIUM_URL|E2E_PLATFORM)\s*=/m.test(example);
  if (!needed) return { needed: false };
  const platforms = [...new Set(caps.map((c) => String(c.platformName ?? '').toLowerCase()).filter((p) => ['android', 'ios'].includes(p)))]; if (!platforms.length) platforms.push('android');
  const android = platforms.includes('android'); const named = caps.filter((c) => String(c.platformName ?? '').toLowerCase() !== 'ios').map((c) => c['appium:udid'] ?? c.udid ?? c['appium:options']?.udid).filter((u) => typeof u === 'string' && UDID.test(u));
  const appiumHome = ctx.env.APPIUM_HOME || path.join(ctx.home, '.appium'); const adb = !!ctx.which('adb');
  return { needed: true, platforms, android, adb, appium: !!ctx.which('appium') || fs.existsSync(path.join(repo, 'node_modules', '.bin', 'appium')), driver: isDir(path.join(appiumHome, 'node_modules', 'appium-uiautomator2-driver')) || !!found(repo, 'appium-uiautomator2-driver'), named, devices: android && adb ? await ctx.devices() : [] };
}

async function readFacts(ctx) {
  const { repo, cwd } = ctx; const pkg = json(path.join(repo, 'package.json')); const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) }; const env = envNames(repo);
  const claude = await ctx.claude(); const up = await ctx.coordinatorUp();
  const runner = [['@playwright/test', 'playwright'], ['vitest', 'vitest'], ['jest', 'jest'], ['cypress', 'cypress']].find(([n]) => n in deps)?.[1] ?? null;
  return { claude, deps: dependencies(repo, pkg, ctx.which), browsers: browsers(repo, deps, ctx), plugin: plugin(ctx), hook: hook(ctx), phone: await phone(repo, deps, env, ctx), env, folder: { path: ctx.coordDir, exists: !!ctx.coordDir && isDir(ctx.coordDir) }, trust: { folder: cwd, trusted: !!cwd && trusted(ctx.claudeConfig, cwd), at: cwd ? trustRecord(cwd) : null }, coordinator: { up }, runner };
}
module.exports = { readFacts, PLUGIN, HOOK };
