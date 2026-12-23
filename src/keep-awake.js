// Keeps this computer from going to sleep by itself while Test Lab has work: polling, runs and phones all stop in sleep.
// It is the system's own idle-sleep hold, on power and on battery, and it belongs to this process: it ends with it, also
// after a crash. The screen may still go dark, and closing the lid still puts a laptop to sleep.
'use strict';
const L = require('./device-leases');

// What work there is now, in a few words, or null
function workNow({ projects, pipeline, leaseDir }) {
  for (const p of projects) { const co = pipeline.auto(p.id); if (co ? co.on : pipeline.isOn(p.id)) return 'auto-run is on'; }
  for (const p of projects) { const key = pipeline.busy(p.id); if (key) return `${key} is being tested`; }
  if (leaseDir) for (const e of Object.values(L.read(leaseDir).leases ?? {})) if (L.stateOf(e) === 'held') return 'a phone is in use';
  return null;
}
// blocker: Electron's powerSaveBlocker. work(): workNow's answer
function createKeepAwake({ blocker, work }) {
  let id = null; let why = null; let closed = false;
  const drop = () => { if (id !== null) { try { blocker.stop(id); } catch { /* gone */ } } id = null; why = null; };
  return {
    update() {
      if (closed) return; let w; try { w = work(); } catch { return; } // cannot be read now: as it was
      if (!w) { drop(); return; }
      try { if (id === null || !blocker.isStarted(id)) id = blocker.start('prevent-app-suspension'); why = w; } catch { id = null; why = null; }
    },
    why: () => why, close() { closed = true; drop(); },
  };
}
module.exports = { createKeepAwake, workNow };
