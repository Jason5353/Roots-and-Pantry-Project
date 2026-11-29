// Family home page: "More from our kitchen" polaroids drift past endlessly, in a random order.
// Every photo gets a turn before any repeats, then the order is shuffled again; photos added in
// the last week come first. Pauses on hover, while a photo is zoomed, when the tab is hidden, and
// with the "Pause the photos" button (WCAG 2.2.2). "Reduce motion" settings: the strip stays
// still and can be scrolled by hand (the server's own random order, no JavaScript needed).
(() => {
  const strip = document.querySelector('.strip[data-roll]');
  if (!strip || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const pool = [...strip.children];
  if (pool.length < 2) return;
  const SPEED = 40; // pixels per second: about one photo every 5 to 6 seconds
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const fresh = pool.filter((f) => f.hasAttribute('data-new'));
  let bag = [...shuffle(fresh), ...shuffle(pool.filter((f) => !fresh.includes(f)))];
  let alt = false;
  const next = () => {
    if (!bag.length) {
      const showing = new Set([...strip.children].map((f) => f.dataset.src));
      const rest = shuffle(pool.filter((f) => !showing.has(f.querySelector('img').src)));
      bag = rest.length ? [...rest, ...shuffle(pool.filter((f) => showing.has(f.querySelector('img').src)))] : shuffle([...pool]);
    }
    const fig = bag.shift().cloneNode(true);
    fig.dataset.src = fig.querySelector('img').src;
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
