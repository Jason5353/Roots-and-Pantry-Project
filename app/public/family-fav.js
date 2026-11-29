// Hearts: save a favourite without reloading the page. Without JavaScript the form posts normally.
document.addEventListener('submit', async (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || !form.matches('[data-fav]')) return;
  e.preventDefault();
  const btn = form.querySelector('button');
  btn.disabled = true;
  try {
    const res = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)), headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    // Shopping list: tick / untick, or remove.
    if ('removed' in data || 'done' in data) {
      const li = form.closest('li');
      const wasOpen = li && !li.classList.contains('done');
      // Keep the red "to get" count on the List tab in step.
      const bump = (d) => document.querySelectorAll('.count').forEach((c) => {
        const n = Math.max(0, Number(c.textContent) + d);
        c.textContent = String(n);
        c.hidden = n === 0;
        const sr = c.nextElementSibling;
        if (sr?.classList.contains('sr-only')) sr.textContent = n ? ` (${n} to get)` : '';
      });
      if (data.removed) { if (wasOpen) bump(-1); li?.remove(); return; }
      if (wasOpen === data.done) bump(data.done ? -1 : 1);
      li?.classList.toggle('done', data.done);
      btn.setAttribute('aria-pressed', data.done ? 'true' : 'false');
      li?.querySelector('.who')?.remove();
      if (data.done && li) { const w = document.createElement('span'); w.className = 'who'; w.textContent = `${data.by} got it`; form.after(w); }
      return;
    }
    const { fav } = data;
    btn.setAttribute('aria-pressed', fav ? 'true' : 'false');
    const icon = btn.querySelector('[data-icon]') || btn.querySelector('[aria-hidden]');
    if (icon) icon.textContent = fav ? '❤️' : '🤍';
    const label = btn.querySelector('[data-label]');
    if (label) label.textContent = fav ? 'In your favourites' : 'Add to favourites';
    // On the Favourites page, an un-hearted recipe leaves the list.
    if (!fav && location.pathname.endsWith('/favourites')) form.closest('.cardwrap')?.remove();
  } catch {
    form.submit(); // fall back to a normal post
    return;
  } finally {
    btn.disabled = false;
  }
});

// Local deals: count "Show the code" for the producer's totals (no details about the family are sent).
document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement) || !d.open || !d.dataset.stat || d.dataset.counted) return;
  d.dataset.counted = '1';
  fetch(d.dataset.stat, { method: 'POST', body: new URLSearchParams({ ev: 'code' }), credentials: 'same-origin', keepalive: true }).catch(() => {});
}, true);

// Local deals: "Copy" puts the code on the clipboard and counts it for the producer's totals.
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copycode]');
  if (!btn) return;
  const code = btn.dataset.copycode;
  const said = btn.parentElement.querySelector('.copied');
  try { await navigator.clipboard.writeText(code); if (said) said.textContent = 'Copied'; } catch { if (said) said.textContent = `Code: ${code}`; }
  if (said) setTimeout(() => { said.textContent = ''; }, 2500);
  if (btn.dataset.stat && !btn.dataset.counted) {
    btn.dataset.counted = '1';
    fetch(btn.dataset.stat, { method: 'POST', body: new URLSearchParams({ ev: 'code' }), credentials: 'same-origin', keepalive: true }).catch(() => {});
  }
});
