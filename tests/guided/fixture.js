// A throwaway computer for the guided setup's checks: a home, a Claude Code folder, a test repository and Test Lab's data
// folder, all under one temporary folder. Invented data only; no real program is ever started from here.
'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const put = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body, null, 2)); return file; };
const SECRET = 'window-secret-4711'; const PIN = '8264';
function machine({ deps = true, browsers = true, plugin = true, hook = true, env = true, phone = false, folder = true, trust = true, lock = 'package-lock.json' } = {}) {
  const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testlab-guided-')));
  const home = path.join(T, 'home'); const claudeDir = path.join(home, '.claude'); const repo = path.join(T, 'work', 'shop-tests'); const data = path.join(T, 'data'); const cache = path.join(T, 'browsers');
  for (const d of [claudeDir, repo, data, cache]) fs.mkdirSync(d, { recursive: true });
  const m = { T, home, claudeDir, repo, data, cache, claudeConfig: path.join(home, '.claude.json'), settings: path.join(claudeDir, 'settings.json'), coordDir: path.join(repo, '.testlab', 'coordination'), put };
  put(path.join(repo, 'package.json'), { name: 'shop-tests', devDependencies: { '@playwright/test': '1.62.0' } });
  if (lock) put(path.join(repo, lock), { lockfileVersion: 3, packages: { 'node_modules/@playwright/test': { version: '1.62.0' } } });
  put(path.join(repo, 'playwright.config.ts'), "export default { projects: [{ name: 'web', use: { browserName: 'chromium' } }] /* , { name: 'firefox' } */ };\n");
  put(path.join(repo, '.env.example'), 'SHOP_URL=https://shop.example.test\nSHOP_USER=\nSHOP_PASSWORD=\n# SHOP_OPTIONAL=\n');
  put(path.join(repo, '.env'), env ? `SHOP_URL=https://staging.shop.example.test\nSHOP_USER=tess@example.test\nSHOP_PASSWORD=${SECRET}\nPHONE_PIN=${PIN}\n` : `SHOP_URL=https://staging.shop.example.test\nSHOP_PASSWORD=${SECRET}\nSHOP_USER=\n`);
  put(m.settings, { theme: 'dark', ...(plugin ? { enabledPlugins: { 'achilles@achilles': true } } : {}), ...(hook ? { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'python3 /x/lets-code-claude-inbox.py' }] }] } } : {}) });
  if (plugin) put(path.join(claudeDir, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'achilles@achilles': [{ scope: 'user', version: '0.2.7' }] } });
  put(m.claudeConfig, { projects: trust ? { [repo]: { hasTrustDialogAccepted: true } } : {} });
  const installDeps = () => { put(path.join(repo, 'node_modules', '@playwright', 'test', 'package.json'), { name: '@playwright/test', version: '1.62.0' }); put(path.join(repo, 'node_modules', 'playwright-core', 'package.json'), { name: 'playwright-core', version: '1.62.0' }); put(path.join(repo, 'node_modules', 'playwright-core', 'browsers.json'), { browsers: [['chromium', '1232'], ['chromium-headless-shell', '1232'], ['firefox', '1534'], ['webkit', '2327'], ['ffmpeg', '1011']].map(([name, revision]) => ({ name, revision, installByDefault: true })) }); put(path.join(repo, 'node_modules', '.bin', 'playwright'), '#!/bin/sh\nexit 9\n'); };
  const installBrowsers = (names = ['chromium-1232', 'chromium_headless_shell-1232', 'ffmpeg-1011']) => { for (const n of names) put(path.join(cache, n, 'INSTALLATION_COMPLETE'), ''); };
  Object.assign(m, { installDeps, installBrowsers }); if (deps) installDeps(); if (browsers) installBrowsers();
  if (folder) fs.mkdirSync(m.coordDir, { recursive: true });
  if (phone) put(path.join(repo, 'tests', 'capabilities', 'pixel.json'), { platformName: 'Android', 'appium:udid': 'FAKE123' });
  m.tools = { npm: '/fake/npm', claude: '/fake/claude', 'lets-code': '/fake/lets-code', ...(phone ? { adb: '/fake/adb', appium: '/fake/appium' } : {}) };
  if (phone) fs.mkdirSync(path.join(home, '.appium', 'node_modules', 'appium-uiautomator2-driver'), { recursive: true });
  // what the checks are given instead of the real computer
  m.ctx = (over = {}) => ({ repo, cwd: repo, home, claudeDir, claudeConfig: m.claudeConfig, coordDir: m.coordDir, env: { PLAYWRIGHT_BROWSERS_PATH: cache }, which: (t) => m.tools[t] ?? null, claude: async () => ({ installed: true, version: '2.1.400', signedIn: true, old: false }), devices: async () => (phone ? [{ udid: 'FAKE123', state: 'device' }] : []), coordinatorUp: async () => true, achillesVersion: '0.2.7', ...over });
  m.clean = () => fs.rmSync(T, { recursive: true, force: true });
  return m;
}
module.exports = { machine, put, SECRET, PIN };
