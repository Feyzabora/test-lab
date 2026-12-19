// macOS shows the app's name in the menu bar, the Dock and the app switcher. In development (npm start, npx) the
// app runs from node_modules/electron's bundle, "Electron.app"; the Dock takes the name from that folder, so it is
// renamed to "Test Lab.app" (and electron's path.txt follows it), and the names inside its Info.plist too.
// It also gets its own bundle identity: macOS keeps notification permission (and other per-app settings) by bundle
// id, and Electron's own, com.github.Electron, is shared by every Electron app in development. With its own id macOS
// lists and asks about "Test Lab" itself. Packaged builds need none of this. Safe to run any number of times.
const fs = require('node:fs');
const path = require('node:path');
const BUNDLE_ID = 'com.civitas-cerebrum.testlab.dev';
// The names and the id in an Info.plist (text), as Test Lab's; anything else is left as it is.
function brandPlist(text, id = BUNDLE_ID) {
  let out = text
    .replace(/(<key>CFBundle(?:Display)?Name<\/key>\s*<string>)Electron(<\/string>)/g, '$1Test Lab$2')
    .replace(/(<key>CFBundleIdentifier<\/key>\s*<string>)com\.github\.Electron(<\/string>)/, `$1${id}$2`);
  // the name Notification Center and System Settings show: added when the bundle has none
  if (!out.includes('<key>CFBundleDisplayName</key>')) out = out.replace(/(<key>CFBundleName<\/key>\s*<string>Test Lab<\/string>)/, '$1\n\t<key>CFBundleDisplayName</key>\n\t<string>Test Lab</string>');
  return out;
}
// The setup step: on macOS the renamed bundle with its own id (re-signed ad hoc, re-registered); everywhere the
// terminal helper's execute bit. Run by npm (postinstall, prestart) as a script and by bin/test-lab.js (npx, the
// launcher) as a function. electronDir, ptyDir: where those packages are (found from this package by default);
// sign: false skips codesign and Launch Services (tests on a stand-in bundle).
const resolveDir = (name) => { try { return path.dirname(require.resolve(`${name}/package.json`, { paths: [path.join(__dirname, '..')] })); } catch { return null; } };
function prepare({ electronDir = resolveDir('electron'), ptyDir = resolveDir('node-pty'), sign = true } = {}) {
  const done = { renamed: false, id: null, helper: false };
  if (process.platform === 'darwin' && electronDir) {
    try {
      const from = path.join(electronDir, 'dist', 'Electron.app');
      const to = path.join(electronDir, 'dist', 'Test Lab.app');
      const pathTxt = path.join(electronDir, 'path.txt');
      if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to);
      if (fs.existsSync(to)) {
        done.renamed = true;
        const want = 'Test Lab.app/Contents/MacOS/Electron';
        try { if (fs.readFileSync(pathTxt, 'utf8').trim() !== want) fs.writeFileSync(pathTxt, want); } catch { fs.writeFileSync(pathTxt, want); }
        const plist = path.join(to, 'Contents', 'Info.plist');
        const before = fs.readFileSync(plist, 'utf8');
        const after = brandPlist(before);
        if (after !== before) {
          fs.writeFileSync(plist, after);
          // seal the changed Info.plist into the bundle's (ad hoc) signature, so macOS takes the new id as the app's own
          if (sign) { try { require('node:child_process').execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', to], { stdio: 'ignore', timeout: 60000 }); } catch { /* unsigned is still runnable */ } }
        }
        done.id = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]*)/.exec(after)?.[1] ?? null;
        // tell Launch Services the bundle moved, so the Dock does not keep a stale name
        if (sign) { try { require('node:child_process').execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', to], { stdio: 'ignore', timeout: 10000 }); } catch { /* cosmetic */ } }
      }
    } catch { /* electron is not installed yet */ }
  }
  // the terminal's helper program loses its execute bit when package scripts are skipped at install
  if (ptyDir) for (const arch of ['arm64', 'x64']) { try { fs.chmodSync(path.join(ptyDir, 'prebuilds', `darwin-${arch}`, 'spawn-helper'), 0o755); done.helper = true; } catch { /* another platform, or not installed yet */ } }
  return done;
}

module.exports = { brandPlist, BUNDLE_ID, prepare };
if (require.main === module) prepare();
