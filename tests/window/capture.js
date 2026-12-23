// A picture of the window. A hidden window on a busy machine may not have drawn its next frame yet: Chromium then answers
// UnknownVizError, and the frame is asked for again, for up to ten seconds. Any other error, and one that stays, fails the check.
module.exports.capture = async (win, { tries = 20, every = 500 } = {}) => {
  for (let n = 1; ; n += 1) {
    try { return await win.webContents.capturePage(); } catch (err) { if (n >= tries || !/UnknownVizError/.test(String(err?.message ?? err))) throw err; }
    win.webContents.invalidate(); await new Promise((r) => setTimeout(r, every));
  }
};
