// The trial takes the phone the way a run does: with the lease of src/device-leases.js, which the QA coordinator keeps to as
// well (device-lease.cjs). A phone somebody holds is left alone. The holder's name is this Test Lab's own, so what a crash
// left behind is found again at the next start.
'use strict';
const fs = require('node:fs'); const crypto = require('node:crypto'); const L = require('../device-leases');
function createLease({ dir, dataDir }) {
  const holder = `guided-setup-${crypto.createHash('sha256').update(String(dataDir)).digest('hex').slice(0, 8)}`; const held = new Map(); // udid → the folder its lease is in
  return {
    async take(udid) { const at = dir(); if (!at) return { ok: false, text: 'There is no exchange folder yet, so Test Lab cannot tell whether the phone is free.' }; fs.mkdirSync(at, { recursive: true }); const r = await L.take(at, udid, { holder, ticket: 'the guided setup' }); if (r.ok) held.set(udid, at); return r; },
    async release(udid) { const at = held.get(udid); if (!at) return; held.delete(udid); await L.release(at, udid, { holder }); },
    close() { for (const [udid, at] of held) L.releaseNow(at, udid, { holder }); held.clear(); },
    leftovers: async () => { const at = dir(); return at ? L.releaseMine(at, (h) => h === holder && !held.size).catch(() => []) : []; },
  };
}
module.exports = { createLease };
