// The throwaway computer of the guided window checks: its own home, Claude Code folder, repository and stand-in programs.
'use strict';
const fs = require('node:fs'); const path = require('node:path'); const SECRET = 'window-guided-secret-88';
const fake = path.join(__dirname, '..', 'fake-guided.js');
function program(dir, name) {
  fs.mkdirSync(dir, { recursive: true }); const body = `require(${JSON.stringify(fake)})(${JSON.stringify(name)});\n`;
  if (process.platform !== 'win32') { fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env node\n${body}`, { mode: 0o755 }); return; }
  fs.writeFileSync(path.join(dir, `${name}.js`), body); fs.writeFileSync(path.join(dir, `${name}.cmd`), `@node "%~dp0\\${name}.js" %*\r\n`);
}
const bin = (dir, name) => path.join(dir, process.platform === 'win32' ? `${name}.cmd` : name);
// → the environment for the two launches (guided, guided-again), which share this computer
// phone: a computer that has everything but the phone's tools, and a project that tests an app
function make(T, { phone = false } = {}) {
  const at = path.join(T, phone ? 'guided-phone' : 'guided'); const repo = path.join(at, 'work', 'shop-tests'); const claude = path.join(at, 'claude'); const tools = path.join(at, 'bin'); const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
  for (const d of ['case', 'home', 'userdata', 'browsers']) fs.mkdirSync(path.join(at, d), { recursive: true }); fs.mkdirSync(path.join(at, 'sessions', '.claude', 'jobs'), { recursive: true }); for (const n of ['npm', 'claude', 'lets-code']) program(tools, n);
  put(path.join(repo, 'package.json'), { name: 'shop-tests', devDependencies: { '@playwright/test': '1.62.0' } }); put(path.join(repo, 'package-lock.json'), { lockfileVersion: 3, packages: { 'node_modules/@playwright/test': { version: '1.62.0' } } });
  put(path.join(repo, 'playwright.config.ts'), "export default { use: { baseURL: 'https://staging.shop.example.test' } }"); put(path.join(repo, '.env.example'), 'SHOP_URL=\nSHOP_USER=\nSHOP_PASSWORD=\n'); put(path.join(repo, '.env'), `SHOP_URL=https://staging.shop.example.test\nSHOP_PASSWORD=${SECRET}\n`);
  put(path.join(claude, 'settings.json'), { theme: 'dark', permissions: { allow: ['Read'] } }); put(path.join(claude, '.claude.json'), { projects: {} });
  if (phone) {
    put(path.join(repo, 'tests', 'capabilities', 'pixel.json'), { platformName: 'Android', 'appium:udid': 'FAKE123' }); put(path.join(repo, '.env'), `SHOP_URL=https://staging.shop.example.test\nSHOP_USER=tess@example.test\nSHOP_PASSWORD=${SECRET}\n`); const nm = path.join(repo, 'node_modules');
    put(path.join(nm, '@playwright', 'test', 'package.json'), { name: '@playwright/test', version: '1.62.0' }); put(path.join(nm, 'playwright-core', 'package.json'), { name: 'playwright-core', version: '1.62.0' }); put(path.join(nm, 'playwright-core', 'browsers.json'), { browsers: [{ name: 'chromium', revision: '1232' }] }); program(path.join(nm, '.bin'), 'playwright'); put(path.join(at, 'browsers', 'chromium-1232', 'INSTALLATION_COMPLETE'), '');
    put(path.join(claude, 'settings.json'), { enabledPlugins: { 'achilles@achilles': true }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'lets-code-claude-inbox' }] }] } }); put(path.join(claude, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'achilles@achilles': [{ scope: 'user', version: '99.0.0' }] } });
  }
  return { ...(phone ? { TEST_LAB_GUIDED_PHONE: '1' } : {}), TEST_LAB_USERDATA: path.join(at, 'userdata'), TEST_LAB_GUIDED_HOME: at, TEST_LAB_GUIDED_BIN: tools, TEST_LAB_GUIDED_LOG: path.join(at, 'calls.log'), TEST_LAB_GUIDED_CASE: path.join(at, 'case'), TEST_LAB_GUIDED_SECRET: SECRET, TEST_LAB_GUIDED_TIMING: JSON.stringify({ answer: 8000, poll: 100 }), HOME: path.join(at, 'home'), CLAUDE_CONFIG_DIR: claude, TEST_LAB_CLAUDE_CONFIG: path.join(claude, '.claude.json'), PLAYWRIGHT_BROWSERS_PATH: path.join(at, 'browsers'), TEST_LAB_SESSIONS_HOME: path.join(at, 'sessions'), TEST_LAB_LETS_CODE_BIN: bin(tools, 'lets-code'), TEST_LAB_CLAUDE_LOG: path.join(at, 'claude.log'), TEST_LAB_HEALTH_MS: '500' };
}
module.exports = { make, program, SECRET };
