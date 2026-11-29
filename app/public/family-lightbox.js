// Click-to-zoom "lightbox" (same as the demo): a photo grows from where it sits to the middle of the
// screen, the page dims, and any click, Esc or scroll puts it back. Works on every polaroid (.snap)
// and the big photo on recipe pages (.rhead .big). Photos inside links or buttons keep working as links.
(() => {
  const SELECTOR = '.snap, .rhead .big';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let open = null;

  function zoom(orig) {
    if (!orig.querySelector('img')) return; // placeholder tiles have no photo to zoom
    const rect = orig.getBoundingClientRect();
    const w = orig.offsetWidth, h = orig.offsetHeight;
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    const t = getComputedStyle(orig).transform;
    const start = t === 'none' ? '' : t;
    const back = document.createElement('div');
    back.className = 'lb-back';
    const clone = orig.cloneNode(true);
    clone.classList.add('lb-photo');
    clone.removeAttribute('aria-hidden');
    Object.assign(clone.style, { left: `${cx - w / 2}px`, top: `${cy - h / 2}px`, width: `${w}px`, height: `${h}px`, transform: start, translate: 'none', animation: 'none', margin: '0' });
    clone.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; });
    document.body.append(back, clone);
    orig.style.visibility = 'hidden';
    document.body.classList.add('lb-open');
    const s = Math.min((innerWidth * 0.88) / w, (innerHeight * 0.88) / h, 4);
    const dx = innerWidth / 2 - cx, dy = innerHeight / 2 - cy;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      back.classList.add('on');
      clone.style.transform = `translate(${dx}px, ${dy}px) scale(${s})`;
    }));
    open = { orig, clone, back, start };
  }

  function close() {
    if (!open) return;
    const { orig, clone, back, start } = open;
    open = null;
    back.classList.remove('on');
    clone.style.transform = start || 'none';
    const done = () => { clone.remove(); back.remove(); orig.style.visibility = ''; document.body.classList.remove('lb-open'); };
    if (calm) done(); else { clone.addEventListener('transitionend', done, { once: true }); setTimeout(done, 600); }
  }

  document.addEventListener('click', (e) => {
    if (open) { e.preventDefault(); e.stopPropagation(); close(); return; }
    const el = e.target.closest(SELECTOR);
    if (!el || el.closest('a, button, label, details')) return;
    e.preventDefault();
    zoom(el);
  }, true);
  document.addEventListener('keydown', (e) => { if (open && (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); close(); } });
  addEventListener('resize', close);
  addEventListener('scroll', () => { if (open) close(); }, { passive: true });
})();
