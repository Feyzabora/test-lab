// Keeps this computer from going to sleep by itself while Test Lab has work: polling, runs and phones all stop in sleep.
// It is the system's own idle-sleep hold, on power and on battery, and it belongs to this process: it ends with it, also
// after a crash. On battery it lets go below 20 %, whatever runs, and while auto-run has nothing to test and nothing runs.
// The screen may still go dark, and closing the lid still puts a laptop to sleep.
'use strict';
const L = require('./device-leases');

const LOW = 20; // percent
// What work there is now, in a few words, or null. power: readPower's answer; coordinatorWorks(): it is busy at this moment
function workNow({ projects, pipeline, leaseDir, power = null, coordinatorWorks = () => false }) {
  if (power?.battery && power.percent !== null && power.percent < LOW) return null;
  for (const p of projects) { const co = pipeline.auto(p.id); if ((co ? co.on : pipeline.isOn(p.id)) && (!power?.battery || pipeline.waits(p.id) || (co && coordinatorWorks()))) return 'auto-run is on'; }
  for (const p of projects) { const key = pipeline.busy(p.id); if (key) return `${key} is being tested or sent`; }
  if (leaseDir) for (const e of Object.values(L.read(leaseDir).leases ?? {})) if (L.stateOf(e) === 'held') return 'a phone is in use';
  return null;
}
// what `pmset -g batt` says: { battery, percent }, or null when it cannot be read
function readPower(text) { const from = /drawing from '([^']+)'/.exec(String(text)); const left = /\s(\d{1,3})%/.exec(String(text)); return from ? { battery: /battery/i.test(from[1]), percent: left ? Number(left[1]) : null } : null; }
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
module.exports = { createKeepAwake, workNow, readPower };
