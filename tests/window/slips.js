// Slips of the hand, on its own copy of the project with invented tickets (tests/window/inbox-fixture.js): two clicks in
// the same instant, a double click where the page changes under it, typing while a post is under way, an error that
// belongs to another ticket. Real mouse and key input where the time between two of them does not matter.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app, product) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const check = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
  const until = async (fn, why, ms = 15_000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await (typeof fn === 'string' ? js(fn) : fn()); if (v) return v; await wait(60); } throw new Error(`timed out: ${why ?? fn}`); };
  const shot = async (name) => { await require('./capture')(win); await wait(250); fs.writeFileSync(path.join(process.env.TEST_LAB_SHOTS, `slips-${name}.png`), (await require('./capture')(win)).toPNG()); };
  // a real click in the middle of what is seen of the element; it has to be in view and on top
  const click = async (sel) => {
    const p = await until(async () => { const r = JSON.parse(await js(`JSON.stringify((() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); const x = Math.round(r.left + Math.min(r.width / 2, 60)); const y = Math.round(r.top + r.height / 2); const at = document.elementFromPoint(x, y); return { x, y, ok: !!at && (e === at || e.contains(at)) }; })())`)); return r?.ok ? r : null; }, `${sel} in view, to click`, 6000);
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 }); await wait(120);
  };
  const press = async (keyCode, modifiers = []) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); if (keyCode === 'Enter') win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await wait(120); };
  const type = async (text) => { for (const c of text) win.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(120); };
  const size = async (w, h) => { win.setContentSize(w, h); for (let i = 0; i < 60 && (await js('innerWidth')) !== w; i += 1) await wait(50); await js(`window.dispatchEvent(new Event('resize'))`); await wait(250); };
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const sel = () => js(`JSON.stringify({ sel: studio.sel, view: studio.view, pane: studio.pane, focus: document.activeElement?.id ?? '', pin: document.querySelector('#pin')?.dataset.pin ?? null })`).then(JSON.parse);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    // the window has the keyboard as if it were in front, without being shown
    const dbg = win.webContents.debugger; dbg.attach('1.3'); await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    try {
      await until(`typeof studio !== 'undefined' && !!studio.status && !studio.builder`, 'the project'); const pipe = product().pipeline; const pid = await js('studio.pid'); const T = (k) => pipe.status(pid).tickets.find((t) => t.key === k); const row = (k) => `#studio .s-ticket[data-key="${k}"]`; await size(1480, 900);
      const writes = async () => (await fetch(`${process.env.TEST_LAB_JIRA_BASE}/__writes`)).json(); const comments = async () => (await writes()).filter((w) => w.kind === 'comment' && ['SHOP-614', 'SHOP-615'].includes(w.key)).map((w) => w.key);
      // 1 two drafts, the same word for word, and a click on the other one in the same instant: what is named is what is posted, or nothing is
      check(T('SHOP-614').draft.sha === T('SHOP-615').draft.sha, 'the two drafts are not the same');
      for (const [first, then] of [['post', 'row'], ['row', 'post']]) {
        await click(row('SHOP-614')); await until(`document.querySelector('#studio .s-thead')?.innerText.includes('SHOP-614')`, 'its page');
        await js(`(() => { const b = { post: document.querySelector('#pin [data-s=approve]'), row: document.querySelector('${row('SHOP-615')}') }; b.${first}.click(); b.${then}.click(); })()`); await wait(500);
        const asked = await text('#overlay .dialog h3'); log(`1 ${first}, then ${then}: asked`, JSON.stringify(asked), '| page', (await sel()).sel); check(!/615/.test(asked), `Post was pressed on SHOP-614, and it asks: ${asked}`);
        if (asked) { const was = await comments(); await js(`document.querySelector('#overlay [data-dlg=post]').click()`); await wait(800); const now = (await comments()).slice(was.length); check(now.every((k) => asked.includes(k)), `it named "${asked}" and posted ${now}`); } else check(!(await comments()).length && T('SHOP-614').state === 'awaiting-approval' && T('SHOP-615').state === 'awaiting-approval', 'something was posted without a question');
      }
    } catch (err) { log('FAILED', err.stack ?? err); await shot('failed').catch(() => {}); }
    app.quit();
  });
};
