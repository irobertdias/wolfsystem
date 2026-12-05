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

// 6.2: "Compartilhar → Wolf" no celular (foto/PDF do contrato que o cliente mandou no WhatsApp).
// Guarda o arquivo no cache do aparelho e abre a nova simulação, que lê o contrato sozinha.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== "/compartilhar") return;
  event.respondWith((async () => {
    try {
      const form = await event.request.formData();
      const arq = form.getAll("arquivo").find((f) => f && typeof f === "object" && f.size > 0);
      if (!arq) return Response.redirect("/crm/propostas-revisional?compartilhado=vazio", 303);
      const cache = await caches.open("wolf-compartilhado");
      await cache.put("/compartilhado/arquivo", new Response(arq, { headers: { "Content-Type": arq.type || "application/octet-stream", "X-Nome": encodeURIComponent(arq.name || "contrato") } }));
      return Response.redirect("/crm/propostas-revisional?compartilhado=1", 303);
    } catch {
      return Response.redirect("/crm/propostas-revisional?compartilhado=erro", 303);
    }
  })());
});