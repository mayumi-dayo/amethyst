const IMAGE_CACHE_NAME = 'amethyst-images-v20260422b';

self.addEventListener('install', event=>{
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event=>{
  event.waitUntil((async ()=>{
    const keys = await caches.keys();
    await Promise.all(keys.map(key=> key === IMAGE_CACHE_NAME ? Promise.resolve() : caches.delete(key)));
    await self.clients.claim();
  })());
});

function isImageRequest(request, url){
  if(request.destination === 'image') return true;
  return /\.(?:png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i.test(url.pathname);
}

async function loadCachedImage(request){
  const cache = await caches.open(IMAGE_CACHE_NAME);
  const cached = await cache.match(request);
  const networkPromise = fetch(request).then(response=>{
    if(response && response.ok){
      cache.put(request, response.clone()).catch(()=>{});
    }
    return response;
  }).catch(()=> null);
  if(cached) return cached;
  const networkResponse = await networkPromise;
  return networkResponse || Response.error();
}

self.addEventListener('fetch', event=>{
  const { request } = event;
  if(request.method !== 'GET') return;
  const url = new URL(request.url);
  if(url.origin !== self.location.origin) return;
  if(!isImageRequest(request, url)) return;
  event.respondWith(loadCachedImage(request));
});

async function hasVisibleAppClient(){
  const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return clientList.some(client=>{
    try{
      const clientUrl = new URL(client.url);
      return clientUrl.origin === self.location.origin && (client.visibilityState === 'visible' || client.focused);
    }catch(e){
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
    }catch(e){
      try{ payload = { body: event.data ? event.data.text() : '' }; }catch(err){ payload = {}; }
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
      }catch(e){}
    }
    await self.clients.openWindow(targetUrl);
  })());
});