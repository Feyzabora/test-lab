// Activity logs keep their place through a redraw. Panels redraw whole (innerHTML) on run events and status
// refreshes; a replaced log starts scrolled to the top, its oldest line. `holdScroll(root, draw)` notes every log
// under root first: one that was at its end (or new) follows the newest line after the redraw, one the person
// scrolled up in stays where it was.
const LOG_SEL = '.s-log, .t-log, .c-log, #t-actlog, #run-con-log';
function holdScroll(root, draw) {
  const key = (x, i) => x.id || `${x.className}#${i}`;
  const before = new Map();
  if (root) [...root.querySelectorAll(LOG_SEL)].forEach((x, i) => before.set(key(x, i), { end: x.scrollHeight - x.scrollTop - x.clientHeight < 80, top: x.scrollTop }));
  const r = draw();
  if (root) {
    [...root.querySelectorAll(LOG_SEL)].forEach((x, i) => {
      const was = before.get(key(x, i));
      x.scrollTop = !was || was.end ? x.scrollHeight : was.top;
    });
  }
  return r;
}
