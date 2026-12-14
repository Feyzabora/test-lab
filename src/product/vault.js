// Secrets (Claude API key, Jira token, test-account passwords) encrypted with the operating system's keychain
// through Electron safeStorage. Values never leave the main process; the window only learns which names are set.
const fs = require('node:fs');
const path = require('node:path');

function createVault({ file, safeStorage }) {
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  const write = (all) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
    fs.renameSync(tmp, file);
  };
  const ready = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
  return {
    ready,
    has: (name) => typeof read()[name] === 'string',
    names: () => Object.keys(read()),
    set(name, value) {
      if (!/^[a-z0-9:_.-]{1,120}$/i.test(name)) throw new Error('Bad secret name');
      if (typeof value !== 'string' || !value) throw new Error('Empty value');
      if (!ready()) throw new Error('This computer has no keychain Test Lab can use, so the secret was not stored');
      const all = read(); all[name] = safeStorage.encryptString(value).toString('base64'); write(all);
    },
    get(name) {
      const v = read()[name];
      if (typeof v !== 'string') return null;
      try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return null; }
    },
    delete(name) { const all = read(); if (name in all) { delete all[name]; write(all); } },
  };
}

module.exports = { createVault };
