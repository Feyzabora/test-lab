// macOS shows the app's name in the menu bar, the Dock and the app switcher. In development (npm start, npx) the
// app runs from node_modules/electron's bundle, "Electron.app"; the Dock takes the name from that folder, so it is
// renamed to "Test Lab.app" (and electron's path.txt follows it), and the names inside its Info.plist too.
// Packaged builds need none of this. Safe to run any number of times.
const fs = require('node:fs');
const path = require('node:path');
if (process.platform === 'darwin') {
  try {
    // electron may sit in this package's node_modules or, when installed from npm, in a parent one
    const dir = path.dirname(require.resolve('electron/package.json', { paths: [path.join(__dirname, '..')] }));
    const from = path.join(dir, 'dist', 'Electron.app');
    const to = path.join(dir, 'dist', 'Test Lab.app');
    const pathTxt = path.join(dir, 'path.txt');
    if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to);
    if (fs.existsSync(to)) {
      const want = 'Test Lab.app/Contents/MacOS/Electron';
      try { if (fs.readFileSync(pathTxt, 'utf8').trim() !== want) fs.writeFileSync(pathTxt, want); } catch { fs.writeFileSync(pathTxt, want); }
      const plist = path.join(to, 'Contents', 'Info.plist');
      const before = fs.readFileSync(plist, 'utf8');
      const after = before.replace(/(<key>CFBundle(?:Display)?Name<\/key>\s*<string>)Electron(<\/string>)/g, '$1Test Lab$2');
      if (after !== before) fs.writeFileSync(plist, after);
      // tell Launch Services the bundle moved, so the Dock does not keep a stale name
      try { require('node:child_process').execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', to], { stdio: 'ignore', timeout: 10000 }); } catch { /* cosmetic */ }
    }
  } catch { /* electron is not installed yet */ }
}

// The terminal's helper program loses its execute bit when package scripts are skipped at install.
for (const arch of ['arm64', 'x64']) {
  try { fs.chmodSync(path.join(path.dirname(require.resolve('node-pty/package.json', { paths: [path.join(__dirname, '..')] })), 'prebuilds', `darwin-${arch}`, 'spawn-helper'), 0o755); } catch { /* another platform, or not installed yet */ }
}
