// Family home page: the four photos at the top take turns changing, one every few seconds (like the
// demo), when the family has more home page photos than fit. Slot 1, 2, 3, 4, then round again; each
// new photo is the next one not already showing. Pauses on hover, while a photo is zoomed, when the
// tab is hidden, and with the "Pause the photos" button (WCAG 2.2.2). "Reduce motion": stays still.
(() => {
  const box = document.querySelector('.collage[data-pool]');
  if (!box || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let pool;
  try { pool = JSON.parse(box.dataset.pool); } catch { return; }
  const figs = [...box.querySelectorAll('.snap')];
  if (figs.length < 1 || pool.length <= figs.length) return;
  const showing = () => figs.map((f) => f.querySelector('img').getAttribute('src'));
  let slot = 0, next = 0, busy = false, hover = false, paused = false;
  box.addEventListener('mouseenter', () => { hover = true; });
  box.addEventListener('mouseleave', () => { hover = false; });

  const swap = async () => {
    if (busy || paused || hover || document.hidden || document.body.classList.contains('lb-open')) return;
    busy = true;
    const now = showing();
    let s, tries = 0;
    do { s = pool[next]; next = (next + 1) % pool.length; } while (now.includes(s.src) && ++tries < pool.length);
    const pre = new Image();
    pre.src = s.src;
    try { await pre.decode(); } catch { busy = false; return; }
    const f = figs[slot];
    slot = (slot + 1) % figs.length;
    const out = f.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 30px' }], { duration: 450, easing: 'ease-in', fill: 'forwards' });
    await out.finished;
    f.querySelector('img').src = s.src;
    f.querySelector('figcaption').textContent = s.caption;
    f.animate([{ opacity: 0, translate: '0 -40px' }, { opacity: 1, translate: '0 0' }], { duration: 700, easing: 'cubic-bezier(.2, .9, .3, 1.2)' });
    out.cancel();
    busy = false;
  };
  setInterval(swap, 3500);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-ghost btn-sm collagepause';
  const set = (p) => { paused = p; btn.setAttribute('aria-pressed', String(p)); btn.textContent = p ? 'Play the photos' : 'Pause the photos'; };
  btn.addEventListener('click', () => set(!paused));
  set(false);
  box.after(btn);
})();
