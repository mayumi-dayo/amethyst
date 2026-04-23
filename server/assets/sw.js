const SHELL_CACHE_NAME = 'amethyst-shell-v20260422j';
const IMAGE_CACHE_NAME = 'amethyst-images-v20260422a';
const APP_SHELL = [
  '/',
  '/index.html',
  '/lib.js',
  '/css/styles.shared.css',
  '/css/styles.desktop.css',
  '/css/styles.mobile.css',
  '/css/themes.css',
  '/desktop/core.desktop.js?v=20260422h',
  '/mobile/core.mobile.js?v=20260422h',
  '/i18n/en.json',
  '/socket.io/socket.io.js',
  '/import/defaultProfile.jpg'
];

self.addEventListener('install', event=>{
  event.waitUntil((async ()=>{
    const cache = await caches.open(SHELL_CACHE_NAME);
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event=>{
  event.waitUntil((async ()=>{
    const keys = await caches.keys();
    const validKeys = new Set([SHELL_CACHE_NAME, IMAGE_CACHE_NAME]);
    await Promise.all(keys.map(key=> validKeys.has(key) ? Promise.resolve() : caches.delete(key)));
    await self.clients.claim();
  })());
});

async function staleWhileRevalidate(request, cacheName = SHELL_CACHE_NAME){
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request).then(response=>{
    if(response && response.ok){
      cache.put(request, response.clone()).catch(()=>{});
    }
    return response;
  }).catch(()=> null);
  if(cached) return cached;
  const networkResponse = await networkPromise;
  if(networkResponse) return networkResponse;
  return Response.error();
}

self.addEventListener('fetch', event=>{
  const { request } = event;
  if(request.method !== 'GET') return;
  const url = new URL(request.url);
  if(url.origin !== self.location.origin) return;
  if(url.pathname.startsWith('/api/')) return;

  if(request.mode === 'navigate'){
    event.respondWith((async ()=>{
      try{
        const response = await fetch(request);
        const cache = await caches.open(SHELL_CACHE_NAME);
        cache.put('/index.html', response.clone()).catch(()=>{});
        return response;
      }catch(err){
        return (await caches.match('/index.html')) || Response.error();
      }
    })());
    return;
  }

  if(request.destination === 'image'){
    event.respondWith(staleWhileRevalidate(request, IMAGE_CACHE_NAME));
    return;
  }

  const isShellAsset = request.destination === 'script'
    || request.destination === 'style'
    || request.destination === 'font'
    || url.pathname === '/'
    || url.pathname === '/index.html'
    || url.pathname === '/lib.js'
    || url.pathname === '/css/styles.shared.css'
    || url.pathname === '/css/styles.desktop.css'
    || url.pathname === '/css/styles.mobile.css'
    || url.pathname === '/css/themes.css'
    || url.pathname === '/desktop/core.desktop.js'
    || url.pathname === '/mobile/core.mobile.js'
    || url.pathname.startsWith('/i18n/');

  if(isShellAsset){
    event.respondWith(staleWhileRevalidate(request));
  }
});