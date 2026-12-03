// Family home page: "More from our kitchen" polaroids drift past endlessly, in sequence: photos
// added in the last week first, then the rest, then round again (Jason 29 Nov: shuffling showed
// close repeats with 10 or fewer photos). Pauses on hover, while a photo is zoomed, when the tab is
// hidden, and with the "Pause the photos" button (WCAG 2.2.2). "Reduce motion" settings: the strip
// stays still and can be scrolled by hand (no JavaScript needed).
(() => {
  const strip = document.querySelector('.strip[data-roll]');
  if (!strip || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const pool = [...strip.children];
  if (pool.length < 2) return;
  const SPEED = 40; // pixels per second: about one photo every 5 to 6 seconds
  const order = [...pool.filter((f) => f.hasAttribute('data-new')), ...pool.filter((f) => !f.hasAttribute('data-new'))];
  let i = 0;
  let alt = false;
  const next = () => {
    const fig = order[i].cloneNode(true);
    i = (i + 1) % order.length;
    fig.querySelector('img').loading = 'eager';
    fig.classList.toggle('alt', (alt = !alt));
    return fig;
  };
  strip.replaceChildren();
  strip.classList.add('rolling', 'js-roll');
  const fill = () => { while (strip.scrollWidth < innerWidth + 900) strip.append(next()); };
  fill();

  let x = 0, last = performance.now(), hover = false, paused = false;
  strip.addEventListener('mouseenter', () => { hover = true; });
  strip.addEventListener('mouseleave', () => { hover = false; });
  const frame = (t) => {
    const dt = Math.min((t - last) / 1000, 0.1);
    last = t;
    if (!paused && !hover && !document.hidden && !document.body.classList.contains('lb-open')) {
      x -= SPEED * dt;
      const first = strip.firstElementChild;
      const step = first.offsetWidth + parseFloat(getComputedStyle(first).marginRight);
      if (-x >= step) { x += step; first.remove(); strip.append(next()); fill(); }
      strip.style.transform = `translateX(${x.toFixed(1)}px)`;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-ghost btn-sm rollpause';
  const set = (p) => { paused = p; btn.setAttribute('aria-pressed', String(p)); btn.textContent = p ? 'Play the photos' : 'Pause the photos'; };
  btn.addEventListener('click', () => set(!paused));
  set(false);
  strip.after(btn);
})();
