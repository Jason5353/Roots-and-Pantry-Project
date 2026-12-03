// Lets the family app install on a phone (so it can appear in the Share menu).
// Nothing is cached: family pages are private, and phones are often shared.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
const OFFLINE = '<!doctype html><html lang="en-GB"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>You\'re offline</title><body style="font-family:system-ui,sans-serif;padding:24px;color:#1E2A4A"><h1>You\'re offline</h1><p>Check your Wi-Fi or mobile data, then try again.</p></body></html>';
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } })));
});
