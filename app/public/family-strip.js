// Family home page: the "More from our kitchen" photo strip scrolls along on a loop (like the demo).
// Two copies back to back so the loop joins up; the copy is hidden from screen readers.
// "Reduce motion" phone/computer settings: the strip stays still and can be scrolled by hand.
(() => {
  const strip = document.querySelector('.strip[data-roll]');
  if (!strip || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const n = strip.children.length;
  for (const fig of [...strip.children]) {
    const copy = fig.cloneNode(true);
    copy.setAttribute('aria-hidden', 'true');
    copy.querySelector('img').alt = '';
    strip.append(copy);
  }
  strip.style.setProperty('--roll-time', `${n * 6}s`);
  strip.style.setProperty('--roll-start', `-${(Math.random() * n * 6).toFixed(1)}s`);
  strip.classList.add('rolling');
  // Anything that moves on its own for more than 5 seconds needs a pause button (WCAG 2.2.2).
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-ghost btn-sm rollpause';
  const set = (paused) => { strip.classList.toggle('paused', paused); btn.setAttribute('aria-pressed', String(paused)); btn.textContent = paused ? 'Play the photos' : 'Pause the photos'; };
  btn.addEventListener('click', () => set(!strip.classList.contains('paused')));
  set(false);
  strip.after(btn);
})();
