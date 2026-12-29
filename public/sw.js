// Deixa a tela do JARVIS abrir mesmo com a internet ruim. As conversas nunca passam por aqui.
const CACHE = "jarvis-v2";
const ARQUIVOS = ["./", "app.js", "extras.js", "estilo.css", "manifest.webmanifest", "icone-192.png"];

self.addEventListener("install", (evento) => {
  evento.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((nome) => nome !== CACHE).map((nome) => caches.delete(nome))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (evento) => {
  const url = new URL(evento.request.url);
  const daTela = ARQUIVOS.some((arquivo) => new URL(arquivo, self.registration.scope).pathname === url.pathname);
  if (evento.request.method !== "GET" || url.origin !== location.origin || !daTela) return;

  // Primeiro a versão nova; a guardada só serve se a internet falhar
  evento.respondWith(
    fetch(evento.request).then((resposta) => {
      if (resposta.ok) {
        const copia = resposta.clone();
        evento.waitUntil(caches.open(CACHE).then((cache) => cache.put(url.pathname, copia)));
      }
      return resposta;
    }).catch(async () => (await caches.match(url.pathname)) || Response.error())
  );
});
