// Run before `npm publish` (CI does it): the npm package launches the app with Electron, so Electron has to be a
// regular dependency there. In the repository it stays a dev dependency, which electron-builder requires.
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '..', 'package.json');
const p = JSON.parse(fs.readFileSync(file, 'utf8'));
const version = p.devDependencies?.electron ?? p.dependencies?.electron;
if (!version) throw new Error('package.json names no Electron version');
p.dependencies = { ...p.dependencies, electron: version };
delete p.devDependencies.electron;
fs.writeFileSync(file, `${JSON.stringify(p, null, 2)}\n`);
console.log(`npm package: electron ${version} is now a dependency`);
