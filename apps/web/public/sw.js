/* One-time retirement for the old TonimPanel static-shell worker.
   The v6 application installs no worker and uses normal HTTP asset caching. */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => /^tonim-static-[0-9]+$/.test(name))
      .map((name) => caches.delete(name)));
    await self.registration.unregister();
  })());
});
