// Recipe page: Serves − / + (scales the amounts) and "Keep screen on" while cooking.
// Without JavaScript the page still shows the recipe as written.
import { scaleLine } from '/scale.js';

const out = document.getElementById('serves');
const box = document.getElementById('scaler');
if (out && box) {
  const base = Number(out.dataset.base) || 1;
  let serves = base;
  const lines = [...document.querySelectorAll('[data-ing]')].map((el) => ({ el, text: el.textContent }));
  const minus = document.getElementById('minus');
  const plus = document.getElementById('plus');
  const render = () => {
    out.textContent = String(serves);
    const fact = document.getElementById('servesfact');
    if (fact) fact.textContent = String(serves);
    const ls = document.getElementById('listserves');
    if (ls) ls.value = String(serves);
    lines.forEach(({ el, text }) => { el.textContent = scaleLine(text, serves / base); });
    minus.disabled = serves <= 1;
    plus.disabled = serves >= 48;
    document.getElementById('scalenote').hidden = serves === base;
    const mnote = document.getElementById('methodnote');
    if (mnote) mnote.hidden = serves === base;
  };
  minus.addEventListener('click', () => { if (serves > 1) { serves--; render(); } });
  plus.addEventListener('click', () => { if (serves < 48) { serves++; render(); } });
  document.getElementById('scalereset').addEventListener('click', () => { serves = base; render(); out.focus(); });
  document.getElementById('servesstatic').hidden = true;
  box.hidden = false;
  render();
}

const wake = document.getElementById('wake');
if (wake && 'wakeLock' in navigator) {
  wake.hidden = false;
  let lock = null;
  const label = () => { wake.textContent = lock ? 'Screen stays on ✓' : 'Keep screen on'; wake.setAttribute('aria-pressed', lock ? 'true' : 'false'); };
  wake.addEventListener('click', async () => {
    if (lock) { await lock.release(); lock = null; label(); return; }
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; label(); });
    } catch { lock = null; }
    label();
  });
}
