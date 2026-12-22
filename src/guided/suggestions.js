// The coordinator's answer, read as data: a note and at most ten steps of plain text. A step can name a command; whether
// Test Lab may run it is decided in plan.js by the fixed list, never here and never by the coordinator.
'use strict';
const line = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
function readAnswer(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 64_000) return null;
  let j; try { j = JSON.parse(text); } catch { return null; } if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const steps = (Array.isArray(j.steps) ? j.steps : []).slice(0, 10).map((s) => (s && typeof s === 'object' ? { title: line(s.title, 120), command: line(s.command, 300) || null, why: line(s.why, 300) || null } : null)).filter((s) => s?.title);
  return { answer: line(j.answer, 80) || null, note: line(j.note, 600) || null, steps };
}
module.exports = { readAnswer };
