// Where an installed package lives: this app's own node_modules when run from the repository or a built app,
// a parent node_modules when installed from npm (npm hoists dependencies). Walks up like Node's resolver, without
// relying on a package's "exports", which may not list package.json.
const fs = require('node:fs');
const path = require('node:path');

const unpacked = (p) => p.replace(/app\.asar(?!\.unpacked)/, 'app.asar.unpacked');

function pkgDir(name, from = path.join(__dirname, '..')) {
  let dir = path.resolve(from);
  for (;;) {
    const candidate = path.join(dir, 'node_modules', ...name.split('/'));
    if (fs.existsSync(path.join(unpacked(candidate), 'package.json'))) return unpacked(candidate);
    const up = path.dirname(dir);
    if (up === dir) return unpacked(path.join(from, 'node_modules', ...name.split('/'))); // not found: the old place, so errors name it
    dir = up;
  }
}

module.exports = { pkgDir };
