// Writes THIRD-PARTY-NOTICES.md from the installed production dependencies.
const fs = require('node:fs'); const path = require('node:path');
const root = path.join(__dirname, '..'); const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const rows = [];
for (const [loc, info] of Object.entries(lock.packages)) {
  if (!loc || info.dev || info.devOptional) continue;
  if (loc.endsWith('node_modules/ffmpeg-static')) continue; // GPL; left out of the built application
  let pkg; try { pkg = JSON.parse(fs.readFileSync(path.join(root, loc, 'package.json'), 'utf8')); } catch { continue; }
  const lic = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? 'see package';
  const repo = (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url ?? '').replace(/^git\+/, '').replace(/\.git$/, '');
  rows.push([pkg.name, pkg.version, lic, repo]);
}
rows.sort((a, b) => a[0].localeCompare(b[0]));
const seen = new Set(); const uniq = rows.filter((r) => { const k = `${r[0]}@${r[1]}`; if (seen.has(k)) return false; seen.add(k); return true; });
fs.writeFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), `# Third-party software in Test Lab\n\nTest Lab includes the packages below. Each stays under its own licence; the full licence text ships inside the package's folder in the application.\n\nThe Claude Agent SDK and its bundled agent runtime are (c) Anthropic PBC and are used under Anthropic's Commercial Terms of Service. Test Lab is powered by Claude; it is not an Anthropic product.\n\n| Package | Version | Licence | Source |\n|---|---|---|---|\n${uniq.map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} |`).join('\n')}\n`);
console.log(`${uniq.length} packages`, [...new Set(uniq.map((r) => r[2]))].join(', '));
