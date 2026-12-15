// On Windows a program installed with npm (Claude Code, for one) is a .cmd shim. Node will not start a .cmd without a
// shell, node-pty cannot start one either, and a shell would re-read the arguments, which may hold text a person typed.
// So a shim is resolved to what it runs: a native .exe, or a .js file run with Node. Elsewhere nothing changes.
const fs = require('node:fs');
const path = require('node:path');

function onPath(name, exts) {
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) for (const e of exts) {
    const p = path.join(d, name + e);
    try { if (d && fs.statSync(p).isFile()) return p; } catch { /* next */ }
  }
  return null;
}

// { file, pre, kind }: start `file` with `pre` before the program's own arguments.
//   kind 'direct': the program itself · 'node': a script run with Node · 'shell': cmd.exe as a last resort
function launcher(bin, { platform = process.platform } = {}) {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(String(bin ?? ''))) return { file: bin, pre: [], kind: 'direct' };
  let text = '';
  try { text = fs.readFileSync(bin, 'utf8'); } catch { /* unreadable: fall through */ }
  // npm's cmd-shim names its target relative to the shim's folder: "%dp0%\node_modules\...\cli.js" or "%~dp0\...exe"
  // every path the shim names; the target is the last one that is not Node itself
  const targets = [...text.matchAll(/"%~?dp0%?\\([^"%]+?\.(exe|js|cjs|mjs))"/gi)]
    .map((m) => path.join(path.dirname(bin), ...m[1].split(/[\\/]+/)))
    .filter((t) => !/(^|[\\/])node\.exe$/i.test(t) && fs.existsSync(t));
  const target = targets.at(-1);
  if (target) {
    if (/\.exe$/i.test(target)) return { file: target, pre: [], kind: 'direct' };
    const node = fs.existsSync(path.join(path.dirname(bin), 'node.exe')) ? path.join(path.dirname(bin), 'node.exe') : onPath('node', ['.exe']);
    if (node) return { file: node, pre: [target], kind: 'node', script: target };
  }
  return { file: process.env.ComSpec || 'cmd.exe', pre: ['/d', '/s', '/c', bin], kind: 'shell' };
}

module.exports = { launcher, onPath };
