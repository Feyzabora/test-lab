// The guided setup in the app: what it needs from Test Lab, and the calls the window makes. The window names a project and
// steps of the list; it never sends a command. co: { cwd(), dir(), legacyDir(), config(), up(), send(text), used() }.
'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const crypto = require('node:crypto');
const { createGuided } = require('./index'); const { createExec, createWhich } = require('./exec'); const { claudeStatus } = require('../product/claude'); const { createVault } = require('../product/vault');
// the lease per phone (src/device-leases.js), where this Test Lab has it: the try takes the phone like a run does
let leases = null; try { leases = require('../device-leases'); } catch { /* no leases in this version */ }

function setupGuided({ app, ipcMain, safeStorage, clipboard, harness, product, co, send }) {
  const dataDir = app.getPath('userData'); const dev = !app.isPackaged; const which0 = createWhich({ only: (dev && process.env.TEST_LAB_GUIDED_BIN) || null, harness });
  const which = (n) => (n === 'adb' && harness && process.env.TEST_LAB_ADB ? process.env.TEST_LAB_ADB : which0(n)); const exec = createExec({ which, local: !harness || (dev && !!process.env.TEST_LAB_GUIDED_BIN) }); const vault = createVault({ file: path.join(dataDir, 'vault.json'), safeStorage });
  // the approval is encrypted with the keychain's key; without a keychain it lives only as long as this Test Lab
  const inMemory = new Map(); const seal = { close(t) { if (vault.ready()) return safeStorage.encryptString(t).toString('base64'); const id = `memory:${crypto.randomUUID()}`; inMemory.set(id, t); return id; }, open(s) { if (typeof s !== 'string') return null; return inMemory.get(s) ?? safeStorage.decryptString(Buffer.from(s, 'base64')); } };
  const all = () => product.projects.all().projects ?? []; const project = (pid) => { const p = product.projects.get(String(pid)); return p?.repo ? { id: p.id, name: p.name, repo: p.repo } : null; };
  // settings that every session shares are changed: not beside any run, nor beside a ticket the coordinator works on
  function busy() {
    for (const p of all()) { const s = product.pipeline.status(p.id); if (s.active) return `${p.name} is testing ${typeof s.active === 'string' ? s.active : s.active.key ?? 'a ticket'}.`; }
    try { const t = JSON.parse(fs.readFileSync(path.join(co.dir(), 'held-by-coordinator.json'), 'utf8')).tickets?.[0]; if (t) return `The coordinator is working on ${t.key ?? t}.`; } catch { /* none */ } return null;
  }
  const lease = leases && { dir: null, async take(udid) { return leases.take(co.dir(), udid, { holder: 'guided-setup', ticket: 'setup' }); }, async release(udid) { await leases.release(co.dir(), udid, { holder: 'guided-setup' }); } };
  let timing = {}; if (dev && process.env.TEST_LAB_GUIDED_TIMING) try { timing = JSON.parse(process.env.TEST_LAB_GUIDED_TIMING); } catch { /* the usual */ }
  const guided = createGuided({
    file: path.join(dataDir, 'guided-setup.json'), dataDir, project, used: co.used, busy, start: exec.start, alive: exec.alive, ask: co.send, seal, lease, timing, onChange: (pid) => send('guided-changed', { pid }),
    secrets: () => vault.names().filter((n) => !n.startsWith('permissions:')).map((n) => vault.get(n)),
    context: () => { const cwd = co.cwd(); return { cwd, home: os.homedir(), claudeDir: process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), claudeConfig: co.config(), coordDir: co.dir(), legacyDir: co.legacyDir(), env: process.env, which, claude: async () => { const f = which('claude'); return f ? claudeStatus(f) : { installed: false }; }, devices: exec.devices, coordinatorUp: co.up, achillesVersion: product.achillesVersion() }; },
  });
  const call = (name, fn) => ipcMain.handle(`guided-${name}`, async (_e, pid, ...rest) => { try { return await fn(String(pid ?? ''), ...rest); } catch (err) { return { ok: false, error: String(err?.message ?? 'That did not work.').slice(0, 300) }; } });
  call('info', (pid) => ({ ok: true, used: co.used(), unfinished: co.used() && project(pid) ? guided.unfinished(pid) : null }));
  for (const n of ['view', 'open', 'recheck', 'go', 'stop']) call(n, (pid) => guided[n](pid));
  call('approve', (pid, o) => guided.approve(pid, { fingerprint: o?.fingerprint, items: o?.items })); call('explain', (pid, id) => guided.explain(pid, String(id))); call('did', (pid, id) => guided.did(pid, String(id)));
  // copies the command or the names of one line of the list, as Test Lab holds it
  call('copy', (pid, id) => { const v = guided.view(pid); const x = [...(v.result?.left ?? []), ...(v.plan?.person ?? [])].find((y) => y.id === id); const text = x?.command ?? x?.names?.map((n) => `${n}=`).join('\n'); if (!text) return { ok: false, error: 'There is nothing to copy.' }; if (harness) global.testLabCopied = text; else clipboard.writeText(text); return { ok: true }; });
  return { holding: () => { const pid = guided.running(); return pid ? guided.holding(pid) : null; }, close: guided.close };
}
module.exports = { setupGuided };
