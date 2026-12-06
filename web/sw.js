/* DOLLAIR web app: the game works only online (the server owns the state), so the
 * service worker just makes the app installable and opens instantly.
 * Own files: network first, the cached copy only when offline, so a deploy is live
 * on the next load. Fonts/motion use the browser's native HTTP cache: worker
 * fetches would be blocked by the site's narrower connect-src CSP. /api is never touched. */
const CACHE = 'dollair-app-v13';
const SHELL = ['/assets/fonts/game.css',...['pressstart','onest','pixelify'].flatMap(name=>['latin'].map(part=>'/assets/fonts/'+name+'-'+part+'.woff2')),'/', '/play', '/papers/papers.css', '/papers/papers.js', '/landing/landing.css', '/landing/landing.js', '/landing/motion-14.3.0.js', '/landing/site-motion.js', 'support.js', 'voxel.js', 'atmosphere.js', 'lab/catalog.js', 'lab/domain.js', 'lab/motion.js', 'lab/control-channel.js', 'lab/season.js', 'lab/breach.js', 'lab/consumables.js', 'lab/chess.js', 'lab/bot-service.js', 'lab/wheel.js',
  'manifest.webmanifest', 'assets/dollair-emblem.svg', 'assets/dollair-wordmark.svg', 'assets/app/icon-192.png'];

// Landing and game have separate offline navigation shells. Unknown routes may
// use only their own cached response; never replace /play with the landing.
const navigationShell = pathname => {
  try { pathname = decodeURIComponent(pathname); } catch { return null; }
  if (pathname === '/' || pathname === '/index.html') return '/';
  if (pathname === '/play' || pathname === '/play/' || pathname === '/DOLLAIR Game.dc.html') return '/play';
  return null;
};

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => Promise.all(SHELL.map(url => cache.add(url).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET') return;
  if (url.origin === self.location.origin) {
    // the owner panel is never cached: it shows live data and must not outlive a sign-out
    if (/^\/(api|audio|vendor|deploy|admin)\//.test(url.pathname) || url.pathname === '/deploy-store.html' || url.pathname === '/admin' ||
        (url.pathname === '/play' && url.searchParams.get('market') === 'demo')) return;
    event.respondWith(fetch(request).then(response => {
      if (response.ok && response.type === 'basic') { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(request, copy)); }
      return response;
    }).catch(() => caches.open(CACHE).then(cache => cache.match((request.mode === 'navigate' && navigationShell(url.pathname)) || request, { ignoreSearch: true })).then(hit => hit || Response.error())));
    return;
  }
  // External styles, fonts and scripts retain their native request destination
  // and use style-src/font-src/script-src, without a worker connect-src request.
});
