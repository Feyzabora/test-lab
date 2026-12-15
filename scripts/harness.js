// Dev-only: drives the real window and saves screenshots. Used with
//   TEST_LAB_HARNESS=scripts/harness.js TEST_LAB_SHOTS=<dir> npm start
const fs = require('node:fs');
const path = require('node:path');
module.exports = (win, app) => {
  const out = process.env.TEST_LAB_SHOTS;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name) => fs.writeFileSync(path.join(out, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  const log = (...a) => console.log('[harness]', ...a);
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500);
      await shot('01-list');
      log('counts', await js(`JSON.stringify({rows: document.querySelectorAll('.row').length, loop: document.querySelector('#loop').innerText})`));
      await js(`setView('board')`); await wait(400); await shot('02-board'); await js(`setView('list')`);
      // tickets from whatever workspace is open: the first three that have one
      const keys = JSON.parse(await js(`JSON.stringify([...new Set((state.model?.items ?? []).map((i) => i.ticket).filter(Boolean))].slice(0, 3))`));
      if (!keys.length) throw new Error('the open workspace has no tickets');
      const [first, second = first, third = first] = keys;
      for (const [key, tabs] of [[first, ['overview', 'scenarios', 'evidence', 'bugs', 'docs', 'posts']], [second, ['overview', 'scenarios']], [third, ['bugs']]]) {
        await js(`openTicket(${JSON.stringify(key)}, state.model.items.find(i => i.ticket === ${JSON.stringify(key)})?.id)`);
        for (const tab of tabs) {
          await js(`state.tab = ${JSON.stringify(tab)}; renderDetail(); { const el = document.querySelector('#detail details:not([open])'); if (el && ${JSON.stringify(tab)} !== 'overview') el.open = true; }`);
          await wait(700); await shot(`03-${key}-${tab}`);
        }
        log(key, await js(`JSON.stringify({title: document.querySelector('.d-title')?.innerText, tabs: document.querySelector('.tabs')?.innerText.replace(/\\n/g,' ')})`));
      }
      for (const ext of ['mp4', 'webm']) {
        const r = await js(`(async () => {
          const d = await window.lab.ticket(${JSON.stringify(first)});
          const f = d.files.filter(f => f.name.endsWith('.${ext}')).sort((a, b) => b.size - a.size)[0];
          if (!f) return 'no ${ext}';
          openViewer([f], 0);
          const v = await new Promise((res) => { const t = setInterval(() => { const v = document.querySelector('#viewer video'); if (v && v.readyState >= 2) { clearInterval(t); res(v); } }, 100); setTimeout(() => { clearInterval(t); res(document.querySelector('#viewer video')); }, 8000); });
          if (!v || v.readyState < 2) return JSON.stringify({ file: f.path, error: v?.error?.message ?? 'not ready', readyState: v?.readyState });
          const target = Number.isFinite(v.duration) ? v.duration * 0.7 : 3;
          const seeked = new Promise((res) => { v.addEventListener('seeked', () => res(true), { once: true }); setTimeout(() => res(false), 6000); });
          v.currentTime = target;
          const ok = await seeked;
          return JSON.stringify({ file: f.name, size: f.size, duration: v.duration, w: v.videoWidth, h: v.videoHeight, seekTo: target, seeked: ok, at: v.currentTime });
        })()`);
        log('video', ext, r);
        await wait(500); await shot(`04-video-${ext}`);
        await js(`state.viewer = null; showViewer()`);
      }
      const md = await js(`(async () => { const ds = await Promise.all(${JSON.stringify(keys)}.map((k) => window.lab.ticket(k))); const f = ds.flatMap((d) => d.files).find((f) => /\.md$/.test(f.name)); if (!f) return "no markdown file"; openViewer([f], 0); await new Promise(r => setTimeout(r, 1200)); return document.querySelectorAll('#viewer .md table').length + ' tables, ' + document.querySelectorAll('#viewer .md h2').length + ' h2'; })()`);
      log('markdown', md); await shot('05-markdown');
      const probe = (p) => js(`new Promise((res) => { const i = new Image(); i.onload = () => res('served'); i.onerror = () => res('refused'); i.src = 'lab://file/?p=' + encodeURIComponent(${JSON.stringify(p)}); })`);
      const inside = await js(`Promise.all(${JSON.stringify(keys)}.map((k) => window.lab.ticket(k))).then((ds) => ds.flatMap((d) => d.files).find((f) => f.kind === 'image')?.path ?? '')`);
      log('image inside the roots:', await probe(inside), '| image outside the roots:', await probe(path.join(out, '01-list.png')));
      log('read-text outside the roots:', JSON.stringify(await js(`window.lab.readText('/etc/hosts')`)));
    } catch (err) { log('FAILED', err); }
    app.quit();
  });
};
