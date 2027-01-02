// Service worker de Connect Lingus: notificaciones y (28/12/2026, Oscar) abrir la app SIN COBERTURA, para las excursiones.
//   · La página se pide SIEMPRE primero a la red; solo si no contesta (o tarda más de PAGE_MS) sale la guardada. Nadie se queda con una versión vieja teniendo red.
//   · Lo guardado es de UNA versión entera: la lista la hace la compilación (offline.json) y la página guardada se cambia solo cuando están todos sus ficheros.
//   · No toca nada más: ni la base de datos, ni los vídeos, ni /index.html?vc=… (con lo que la app mira si hay versión nueva).
//   · El mapa de la excursión (src/routes/tripMap.js) se borra solo cuando caduca: al abrir la app o al llegar cualquier notificación.
const APP = 'cl-app-v1'; const MAP = 'cl-map-v1'; const SHELL = '/__app'; const META = '/__meta'; const PAGE_MS = 1500;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([self.clients.claim(), cleanMap()]));
});

/** El mapa guardado que ya ha caducado, fuera. Nunca falla. */
async function cleanMap() {
  try { if (!(await caches.has(MAP))) return; const c = await caches.open(MAP); const m = await c.match(META); const until = m ? Number((await m.json()).until) : 0; if (!(Date.now() < until)) await caches.delete(MAP); } catch (_) { /* se mira la próxima vez */ }
}

async function page(request) {
  let saved = null; try { saved = await (await caches.open(APP)).match(SHELL); } catch (_) { /* sin almacén: como siempre */ }
  if (!saved) return fetch(request);
  const net = fetch(request).then((r) => { if (r.status >= 500) throw new Error('servidor'); return r; }); net.catch(() => {});
  let t; try { return await Promise.race([net, new Promise((_, no) => { t = setTimeout(() => no(new Error('lenta')), PAGE_MS); })]); } catch (_) { return saved; } finally { clearTimeout(t); }
}
async function asset(request) {
  let hit = null; try { hit = await (await caches.open(APP)).match(request, { ignoreSearch: true }); } catch (_) { /* a la red */ }
  return hit || fetch(request);
}
async function netFirst(request) { try { return await fetch(request); } catch (e) { const hit = await (await caches.open(APP)).match(request, { ignoreSearch: true }); if (hit) return hit; throw e; } }

self.addEventListener('fetch', (event) => {
  const { request } = event; if (request.method !== 'GET') return;
  const u = new URL(request.url); if (u.origin !== self.location.origin) return;
  if (request.mode === 'navigate') { if (u.pathname === '/' || u.pathname === '/index.html') { event.respondWith(page(request)); event.waitUntil(cleanMap()); } return; }
  if (u.pathname.startsWith('/assets/')) event.respondWith(asset(request));
  else if (/^\/(icon-|favicon|apple-touch-icon|manifest\.json|logo-mural)/.test(u.pathname)) event.respondWith(netFirst(request));
});

/** Guarda la versión que se está usando. `index` = el fichero principal de la página que lo pide: si ya hay otra publicada, no se guarda nada a medias. */
let saving = null;
async function saveApp(index) {
  const r = await fetch('/offline.json', { cache: 'no-store' }); if (!r.ok) return false; const list = await r.json(); if (list.index !== index) return false;
  const c = await caches.open(APP); const have = new Set((await c.keys()).map((k) => new URL(k.url).pathname));
  for (const f of list.files) { if (have.has(f)) continue; const x = await fetch(f); if (!x.ok) return false; await c.put(f, x); }
  const html = await (await fetch('/index.html', { cache: 'no-store' })).text(); if (!html.includes(index)) return false;
  await c.put(SHELL, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  const keep = new Set([...list.files, SHELL]); for (const k of await c.keys()) if (!keep.has(new URL(k.url).pathname)) await c.delete(k);
  return true;
}
self.addEventListener('message', (event) => {
  const d = event.data; if (!d || d.type !== 'cl-save-app' || typeof d.index !== 'string') return;
  saving = saving || saveApp(d.index).catch(() => false).finally(() => { saving = null; });
  event.waitUntil(saving.then((ok) => { event.ports?.[0]?.postMessage({ ok }); }));
});

// Recibe notificaciones Web Push reales (APNs en iPhone iOS y FCM en Android) incluso con la app cerrada o pantalla bloqueada
self.addEventListener('push', (event) => {
  event.waitUntil(cleanMap());   // el mapa de la excursión que ya ha caducado
  let data = {
    title: 'Connect Lingus Community',
    body: 'Tienes un nuevo mensaje en tu buzón.',
    icon: '/icon-512.png?v=11',
    badge: '/badge-mono.png?v=4',
    tag: 'cl-push-msg'
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    } catch (_) {
      data.body = event.data.text() || data.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title || 'Connect Lingus Community', {
      body: data.body || '',
      icon: data.icon || '/icon-512.png?v=11',
      badge: '/badge-mono.png?v=4',
      tag: data.tag || `cl-push-${Date.now()}`,
      renotify: true,
      requireInteraction: false,
      silent: false,
      timestamp: Date.now(),
      vibrate: [200, 100, 200, 100, 300],
      data: { url: data.url || '/' }
    })
  );
});

// 2026-12-24: el destino se apunta (Cache API) por si la página se recarga y pierde el mensaje; lo recoge src/notifTarget.js. Solo la dirección y el id del aviso.
async function saveTarget(target) {
  try {
    const cache = await caches.open('cl-notif-target');
    await cache.put('/__cl_notif_target', new Response(JSON.stringify(target), { headers: { 'Content-Type': 'application/json' } }));
  } catch (_) {}
}

// Al tocar la notificación estilo WhatsApp en el móvil, enfoca o abre la app en la pestaña indicada (ej. /?admin_tab=requests)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // 2026-12-26 (seguridad): un aviso solo abre la propia app. Si la dirección, ya resuelta, lleva a otra web, se abre Inicio.
  let rawUrl = (event.notification.data && event.notification.data.url) || '/';
  try { if (new URL(rawUrl, self.location.origin).origin !== self.location.origin) rawUrl = '/'; } catch (_) { rawUrl = '/'; }
  const absoluteTargetUrl = new URL(rawUrl, self.location.origin).href;
  const at = Date.now();
  const target = { id: `sw-${at}`, at, url: rawUrl, tag: event.notification.tag || '' };
  const message = { type: 'CL_NOTIFICATION_CLICK', ...target };

  event.waitUntil(
    (async () => {
      await saveTarget(target);
      try {
        const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clientList) {
          try {
            client.postMessage(message);
          } catch (_) {}
          if ('focus' in client) {
            try {
              const focused = await client.focus();
              try {
                client.postMessage(message);
              } catch (_) {}
              if (focused) return focused;
            } catch (_) {}
          }
        }
      } catch (_) {}

      if (self.clients.openWindow) {
        return self.clients.openWindow(absoluteTargetUrl);
      }
    })()
  );
});
