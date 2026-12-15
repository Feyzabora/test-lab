// Used by CI: started through the installed `test-lab` command, it checks the window's libraries load, then quits.
module.exports = (win, app) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await new Promise((r) => setTimeout(r, 2500));
      const libs = await win.webContents.executeJavaScript(`JSON.stringify({ Terminal: typeof window.Terminal, Fit: typeof window.FitAddon, marked: typeof window.marked, DOMPurify: typeof window.DOMPurify })`, true);
      const ok = !/undefined/.test(libs);
      console.log(`[smoke] ${ok ? 'ok' : 'FAILED'} ${libs} from ${app.getAppPath()}`);
    } catch (e) { console.log('[smoke] FAILED', e.message); }
    app.quit();
  });
};
