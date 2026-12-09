// Para o aparelho aceitar a instalação e receber o aviso com a tela apagada (Web Push).
// Não guarda nada em cache: o coletor sempre usa a versão do servidor.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});

// Tarefa nova: mostra o aviso e confirma ao servidor que chegou (é o "entregue" da gestão)
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { t: "Coletor", b: e.data ? e.data.text() : "" }; }
  const mostrar = self.registration.showNotification(d.t || "Coletor", {
    body: d.b || "", tag: d.tag || "coletor", renotify: true, icon: "/marca/icone-192.png", badge: "/icone-192.png", vibrate: [200, 100, 200], data: { url: d.url || "/coletor" },
  });
  const confirmar = d.uid ? fetch(`/api/avisos/recebido/${encodeURIComponent(d.uid)}`, { cache: "no-store" }).catch(() => {}) : Promise.resolve();
  e.waitUntil(Promise.all([mostrar, confirmar]));
});

// Tocar no aviso: abre o coletor na tarefa (usa a janela que já estiver aberta)
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/coletor", self.location.origin).href;
  e.waitUntil((async () => {
    const janelas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of janelas) {
      try { await c.focus(); if ("navigate" in c) await c.navigate(url); return; } catch { /* tenta a próxima ou abre uma nova */ }
    }
    await self.clients.openWindow(url);
  })());
});
