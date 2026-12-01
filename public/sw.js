// Wolf System — notificações push (chegam mesmo com o navegador fechado).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: "Wolf System", body: event.data ? event.data.text() : "" }; }
  const titulo = d.title || "Nova mensagem";
  event.waitUntil(self.registration.showNotification(titulo, {
    body: d.body || "",
    icon: "/logo.png",
    badge: "/logo.png",
    tag: d.tag || undefined,
    renotify: !!d.tag,
    data: { url: d.url || "/chatbot" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/chatbot", self.location.origin).href;
  event.waitUntil((async () => {
    const abas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const aba of abas) {
      if (aba.url.startsWith(self.location.origin)) { await aba.focus(); try { await aba.navigate(url); } catch {} return; }
    }
    await self.clients.openWindow(url);
  })());
});
