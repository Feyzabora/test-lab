// Builds "Test Lab Launcher.app" and its drag-to-Applications .dmg in dist/ (macOS only).
// The launcher is a small app that always opens the latest published Test Lab: see launcher/launch.sh.
// The release workflow attaches every dist/*.dmg, so it ships next to the full app's .dmg.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

if (process.platform !== 'darwin') { console.error('The launcher .dmg is built on macOS only.'); process.exit(1); }
const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const dist = path.join(root, 'dist');
const stage = path.join(dist, 'launcher');
const app = path.join(stage, 'Test Lab Launcher.app');
const dmg = path.join(dist, `Test-Lab-Launcher-${version}.dmg`);

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
fs.mkdirSync(path.join(app, 'Contents', 'Resources'), { recursive: true });
fs.copyFileSync(path.join(root, 'launcher', 'launch.sh'), path.join(app, 'Contents', 'MacOS', 'launch'));
fs.chmodSync(path.join(app, 'Contents', 'MacOS', 'launch'), 0o755);
fs.copyFileSync(path.join(root, 'build', 'icon.icns'), path.join(app, 'Contents', 'Resources', 'AppIcon.icns'));
fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Test Lab Launcher</string>
  <key>CFBundleDisplayName</key><string>Test Lab Launcher</string>
  <key>CFBundleIdentifier</key><string>dev.testlab.launcher</string>
  <key>CFBundleExecutable</key><string>launch</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSUIElement</key><true/>
</dict></plist>
`);
// Ad-hoc signed like the main app (no Apple Developer ID yet): macOS asks once at first launch.
execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'inherit' });
fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
fs.rmSync(dmg, { force: true });
execFileSync('hdiutil', ['create', '-volname', 'Test Lab Launcher', '-srcfolder', stage, '-ov', '-format', 'UDZO', dmg], { stdio: 'inherit' });
fs.rmSync(stage, { recursive: true, force: true });
console.log(`built ${path.relative(root, dmg)}`);
