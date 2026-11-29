// Grown-ups' family pages only: register the service worker so the app can be installed
// and appear in the phone's Share menu (see manifest.webmanifest).
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
