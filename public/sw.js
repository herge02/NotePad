// Dès la première visite, conserver aussi les scripts et le CSS déjà chargés
// avant que le service worker prenne le contrôle de la page.
const PREFIX = "releve-batiment-";
const CACHE = PREFIX + "v3";
const FILES = ["/manifest.json", "/icon.svg", "/modele_releve.xlsm"];

async function storePage(cache, response) {
  const html = await response.clone().text();
  const urls = new Set();
  for (const [, path] of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) {
    urls.add(path.replaceAll("&amp;", "&"));
  }
  if (!urls.size) throw new Error("Application indisponible");
  const missing = await Promise.all([...urls].map(async url => (await cache.match(url)) ? null : url));
  await cache.addAll(missing.filter(Boolean));
  await cache.put("/", response);
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES);
    const page = await fetch("/", { cache: "reload" });
    if (!page.ok) throw new Error("Application indisponible");
    await storePage(cache, page);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === "/") {
    const cache = caches.open(CACHE);
    const network = fetch(request);
    const update = network.then(async response => {
      if (response.ok) await storePage(await cache, response.clone());
    });
    event.waitUntil(update.catch(() => {}));
    event.respondWith((async () => {
      const response = await network.catch(() => null);
      if (response?.ok) return response;
      return (await (await cache).match("/")) || response || Response.error();
    })());
  } else if (FILES.includes(url.pathname) || url.pathname.startsWith("/_next/static/")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(request)) || fetch(request);
    })());
  }
});
