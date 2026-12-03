// Forms with Cloudflare's robot check: keep the submit button greyed out until the check has passed,
// so nobody gets a "couldn't confirm you're not a robot" error just for being quick.
// Loaded (not deferred) before Cloudflare's script, so the callbacks exist when it calls them.
(() => {
  let ok = false;
  const WAIT = "Checking you're not a robot…";
  const buttons = () => [...document.querySelectorAll('.cf-turnstile')]
    .map((w) => w.closest('form')?.querySelector('button[type="submit"]'))
    .filter(Boolean);
  const show = () => buttons().forEach((b) => {
    if (!b.dataset.label) b.dataset.label = b.textContent;
    b.disabled = !ok;
    b.textContent = ok ? b.dataset.label : WAIT;
  });
  window.rpTurnstileOk = () => { ok = true; show(); };
  window.rpTurnstileWait = () => { ok = false; show(); };
  // If the check itself fails, let people press the button: the server then explains what to do.
  window.rpTurnstileError = () => { ok = true; show(); };
  document.addEventListener('DOMContentLoaded', () => {
    show();
    // Never leave a button stuck: after 20 seconds, let people try anyway.
    setTimeout(() => { if (!ok) { ok = true; show(); } }, 20000);
  });
})();
