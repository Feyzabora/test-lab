// Driven by tests/window.js; fictional data only. The coordinator is a stand-in session
// (tests/fake-claude-tui.js) read from a throwaway sessions folder, so no real loop is ever seen or attached to.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (win, app) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[h]', ...a);
  const until = async (code, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await js(code); if (v) return v; await wait(120); } throw new Error(`timed out: ${code.slice(0, 80)}`); };
    const nudges = () => js("JSON.stringify(con.nudges.slice(-4).map((x) => x.why + ' ' + x.cols + 'x' + x.rows + ' ' + (Date.now() - x.at) + 'ms'))");
  const sizes = () => { try { return fs.readFileSync(process.env.TEST_LAB_TUI_LOG, 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } };
  // the stand-in redraws on each size it is given; a repaint is a size message after `since`
  const repainted = async (since, ms = 1500) => { const t = Date.now(); while (Date.now() - t < ms) { if (sizes().length > since) return true; await wait(100); } return false; };
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log('console', e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(1500);
      await js(`openChat()`); await until(`!!chat.co?.coordinator`);
      await js(`attachConsole()`); await until(`con.attached`); await wait(900);
      // 9p Projects is home and stays open behind the console: the console is on top of it, and a key typed in the
      // console reaches the session (Projects does not take the keyboard from it)
      { await until(`studio.open`);
        const top = await js(`(() => { const r = document.querySelector('#chat-console').getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!el?.closest('#chat-console'); })()`);
        await js(`con.term.focus()`); await wait(150);
        for (const k of ['z', 'q']) { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); win.webContents.sendInputEvent({ type: 'char', keyCode: k }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); }
        let got = ''; for (let i = 0; i < 30 && !/zq/.test(got); i++) { await wait(100); try { got = fs.readFileSync(process.env.TEST_LAB_TUI_KEYS, 'utf8'); } catch { /* not yet */ } }
        log('9p console over Projects on top:', top, '| keys reached the session:', JSON.stringify(got));
        if (!top || !/zq/.test(got)) throw new Error(`the console opened from Projects is not on top, or its keys do not reach the session: top=${top} keys=${JSON.stringify(got)}`); }
      const first = sizes(); log('9a attached, the session drew at:', first.at(-1), '| console', await js(`con.term.cols + 'x' + con.term.rows`));
      if (!first.length) throw new Error('the stand-in session never drew');
      // 9b hidden and shown again: the session repaints, though the size is the same
      let n = sizes().length;
      await js(`(() => { chat.open = false; renderChat(); })()`); await wait(400); await js(`(() => { chat.open = true; renderChat(); })()`);
      const shown = await repainted(n); log('9b shown again → repaint:', shown);
      if (!shown) throw new Error('showing the console again did not repaint the session');
      // 9c a local resize that ends where it began (a banner coming and going) still repaints
      await wait(500); n = sizes().length;
      await js(`(() => { const c = con.term.cols, r = con.term.rows; con.term.resize(c - 6, r - 2); setTimeout(() => con.term.resize(c, r), 40); })()`);
      const back = await repainted(n); log('9c resize and back → repaint:', back);
      if (!back) throw new Error(`a local resize that ended at the same size left the rewrapped text: ${await nudges()}`);
      // 9d back to the window after a while away repaints; a quick click away and back does not
      await js(`window.dispatchEvent(new Event('focus'))`); await wait(700); n = sizes().length; // settle any real focus change first
      await js(`(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); })()`);
      const quick = await repainted(n, 800); if (quick) log('   sizes the session got:', sizes().slice(n).join(' '), '| host', await js(`JSON.stringify([document.querySelector('#chat-console').style.width, document.querySelector('#chat-console').style.height, !!document.querySelector('#chat .c-banner')])`)); log('9d quick blur and focus → repaint:', quick);
      if (quick) throw new Error(`a quick click away and back repainted the session: ${await nudges()}`);
      await js(`window.dispatchEvent(new Event('blur'))`); await wait(1200); n = sizes().length;
      await js(`window.dispatchEvent(new Event('focus'))`);
      const focus = await repainted(n); log('9d back after a second away → repaint:', focus);
      if (!focus) throw new Error('coming back to the window did not repaint the session');
      // 9e a steady console sends nothing on its own
      await wait(600); n = sizes().length; await wait(1200);
      log('9e idle → size messages:', sizes().length - n);
      if (sizes().length !== n) throw new Error(`the console resized the session while nothing changed: ${await nudges()} | session sizes ${sizes().slice(n - 1).join(' ')} | banner ${await js(`document.querySelector('#chat .c-banner')?.className ?? 'none'`)}`);
      await js(`detachConsole()`);
    } catch (err) { log('FAILED', err.message); }
    app.quit();
  });
};
