// Activity logs keep their place through a redraw. Panels redraw whole (innerHTML) on run events and status
// refreshes; a replaced log starts scrolled to the top, its oldest line. `holdScroll(root, draw)` notes every log
// under root first: one that was at its end (or new) follows the newest line after the redraw, one the person
// scrolled up in stays where it was.
const LOG_SEL = '.s-log, .t-log, .c-log, #t-actlog, #run-con-log';
// A trackpad scrolls in small steps and a live run redraws every few hundred ms: "near the end" alone would read a
// small scroll up as still following and snap it back. A log the person scrolled up in (wheel up) is theirs until
// they scroll back down to its end.
document.addEventListener('wheel', (e) => { const l = e.target?.closest?.(LOG_SEL); if (l && e.deltaY < 0) l.dataset.away = '1'; }, { capture: true, passive: true });
document.addEventListener('scroll', (e) => { const l = e.target; if (l?.matches?.(LOG_SEL) && l.dataset.away && l.scrollHeight - l.scrollTop - l.clientHeight < 4) delete l.dataset.away; }, { capture: true, passive: true });
function holdScroll(root, draw) {
  const key = (x, i) => x.id || `${x.className}#${i}`;
  const before = new Map();
  if (root) [...root.querySelectorAll(LOG_SEL)].forEach((x, i) => before.set(key(x, i), { end: !x.dataset.away && x.scrollHeight - x.scrollTop - x.clientHeight < 80, top: x.scrollTop, away: !!x.dataset.away }));
  const r = draw();
  if (root) {
    [...root.querySelectorAll(LOG_SEL)].forEach((x, i) => {
      const was = before.get(key(x, i));
      if (was?.away) x.dataset.away = '1';
      x.scrollTop = !was || was.end ? x.scrollHeight : was.top;
    });
  }
  return r;
}
