const SHELL_CACHE_NAME = 'amethyst-shell-v20260516a';
const IMAGE_CACHE_NAME = 'amethyst-images-v20260513a';
const APP_SHELL = [
  '/',
  '/index.html',
  '/lib.js',
  '/css/styles.shared.css',
  '/css/styles.desktop.css',
  '/css/styles.mobile.css',
  '/css/themes/themes.css',
  '/css/themes/dark.css',
  '/css/themes/forest.css',
  '/css/themes/pico.css',
  '/css/themes/lavender.css',
  '/css/themes/tropical.css',
  '/css/themes/deep-ocean.css',
  '/css/themes/crimson.css',
  '/css/themes/haxx0r.css',
  '/css/themes/lesbian.css',
  '/css/themes/mlm.css',
  '/css/themes/cheeto.css',
  '/css/themes/sakura.css',
  '/desktop/core.desktop.js?v=20260422h',
  '/mobile/core.mobile.js?v=20260422h',
  '/i18n/en.json',
  '/socket.io/socket.io.js',
  '/import/defaultProfile.jpg'
];

async function cacheAppShell(){
  const cache = await caches.open(SHELL_CACHE_NAME);
  await Promise.all(APP_SHELL.map(async assetUrl=>{
    try{
      const response = await fetch(assetUrl, { cache: 'no-store' });
      if(response && response.ok) await cache.put(assetUrl, response.clone());
    }catch(err){}
  }));
}

self.addEventListener('install', event=>{
  event.waitUntil((async ()=>{
    await cacheAppShell();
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

function isImageRequest(request, url){
  if(request.destination === 'image') return true;
  return /\.(?:png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i.test(url.pathname);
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

  if(isImageRequest(request, url)){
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
    || url.pathname === '/css/themes/themes.css'
    || url.pathname.startsWith('/css/themes/')
    || url.pathname === '/desktop/core.desktop.js'
    || url.pathname === '/mobile/core.mobile.js'
    || url.pathname.startsWith('/i18n/');

  if(isShellAsset){
    event.respondWith(staleWhileRevalidate(request));
  }
});

async function hasVisibleAppClient(){
  const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return clientList.some(client=>{
    try{
      const clientUrl = new URL(client.url);
      return clientUrl.origin === self.location.origin && (client.visibilityState === 'visible' || client.focused);
    }catch(err){
      return false;
    }
  });
}

function normalizePushPayload(rawPayload){
  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : 'Amethyst';
  const body = typeof payload.body === 'string' ? payload.body : '';
  const icon = typeof payload.icon === 'string' && payload.icon.trim() ? payload.icon.trim() : '/amethyst.png';
  const badge = typeof payload.badge === 'string' && payload.badge.trim() ? payload.badge.trim() : icon;
  const tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag.trim() : `amethyst:${Date.now()}`;
  const url = typeof payload.url === 'string' && payload.url.trim() ? payload.url.trim() : '/';
  return { title, body, icon, badge, tag, url };
}

self.addEventListener('push', event=>{
  event.waitUntil((async ()=>{
    if(await hasVisibleAppClient()) return;
    let payload = {};
    try{
      payload = event.data ? event.data.json() : {};
    }catch(err){
      try{ payload = { body: event.data ? event.data.text() : '' }; }catch(parseErr){ payload = {}; }
    }
    const details = normalizePushPayload(payload);
    await self.registration.showNotification(details.title, {
      body: details.body,
      icon: details.icon,
      badge: details.badge,
      tag: details.tag,
      data: { url: details.url }
    });
  })());
});

self.addEventListener('notificationclick', event=>{
  event.notification.close();
  event.waitUntil((async ()=>{
    const rawUrl = event.notification?.data?.url || '/';
    const targetUrl = new URL(rawUrl, self.location.origin).toString();
    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for(const client of clientList){
      try{
        const clientUrl = new URL(client.url);
        if(clientUrl.origin !== self.location.origin) continue;
        if('navigate' in client) await client.navigate(targetUrl);
        if('focus' in client) await client.focus();
        return;
      }catch(err){}
    }
    await self.clients.openWindow(targetUrl);
  })());
});