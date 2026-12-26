self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// No fetch listener needed — let the browser load all modules directly without Service Worker interception

// Recibe notificaciones Web Push reales (APNs en iPhone iOS y FCM en Android) incluso con la app cerrada o pantalla bloqueada
self.addEventListener('push', (event) => {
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
