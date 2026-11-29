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
    const { fav } = await res.json();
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
