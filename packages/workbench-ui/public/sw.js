const CACHE_PREFIX = 'spine-workbench-'
const CACHE = `${CACHE_PREFIX}v2`
const LEGACY_CACHE = 'spine-workbench-v1'
const SCOPE = new URL(self.registration.scope)
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png']
  .map(path => new URL(path, SCOPE).href)
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key === LEGACY_CACHE || (key.startsWith(CACHE_PREFIX) && key !== CACHE))
      .map(key => caches.delete(key)),
  )).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (url.origin === SCOPE.origin && !url.pathname.startsWith(SCOPE.pathname)) return
  if (url.origin === SCOPE.origin && event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.open(CACHE).then(cache => cache.match(new URL('index.html', SCOPE)))))
    return
  }
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok && (url.origin === self.location.origin || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com')) {
      const copy = response.clone()
      caches.open(CACHE).then(cache => cache.put(event.request, copy))
    }
    return response
  }).catch(() => caches.open(CACHE).then(cache => cache.match(event.request))))
})
