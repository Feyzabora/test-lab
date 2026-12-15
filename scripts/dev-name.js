// The macOS menu bar takes the app name from the bundle. In development that bundle is
// node_modules/electron's, named "Electron"; this renames it there. Packaged builds need none of this.
const fs = require('node:fs');
const path = require('node:path');
if (process.platform === 'darwin') {
  try {
    // electron may sit in this package's node_modules or, when installed from npm, in a parent one
    const plist = path.join(path.dirname(require.resolve('electron/package.json', { paths: [path.join(__dirname, '..')] })), 'dist', 'Electron.app', 'Contents', 'Info.plist');
    const before = fs.readFileSync(plist, 'utf8');
    const after = before.replace(/(<key>CFBundle(?:Display)?Name<\/key>\s*<string>)Electron(<\/string>)/g, '$1Test Lab$2');
    if (after !== before) fs.writeFileSync(plist, after);
  } catch { /* electron is not installed yet */ }
}

// The terminal's helper program loses its execute bit when package scripts are skipped at install.
for (const arch of ['arm64', 'x64']) {
  try { fs.chmodSync(path.join(path.dirname(require.resolve('node-pty/package.json', { paths: [path.join(__dirname, '..')] })), 'prebuilds', `darwin-${arch}`, 'spawn-helper'), 0o755); } catch { /* another platform, or not installed yet */ }
}
