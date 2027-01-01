// Uygulamanın "dosya/…" adreslerini karşılar: içeriği ağdan değil, açık sayfanın elindeki dosyadan verir.
// Böylece bütün okuyucular ve worker'lar yerel dosyayı sıradan bir adres gibi okur.
const PREFIX = new URL('dosya/', self.registration.scope).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// Önbelleksiz yenilemede (Ctrl+Shift+R) sayfa denetimsiz açılır; sahiplenmeyi kendisi ister.
self.addEventListener('message', (e) => e.data === 'claim' && e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const { url } = e.request;
  if (url.startsWith(PREFIX)) e.respondWith(serve(decodeURIComponent(url.slice(PREFIX.length)).replace(/\//g, '\\')));
  // Modeller dış kaynak isteyemez.
  else if (new URL(url).origin !== self.location.origin) e.respondWith(Response.error());
});

async function serve(path) {
  const pages = (await self.clients.matchAll({ type: 'window' })).filter((c) => !c.url.includes('thumb.html'));
  // Uygulama birkaç sekmede açık olabilir; dosyayı bilen ilk sayfa yanıtlar.
  const file = await Promise.any(pages.map((p) => ask(p, path))).catch(() => null);
  return file ? new Response(file, { headers: { 'Content-Length': file.size } }) : new Response(null, { status: 404 });
}

function ask(page, path) {
  return new Promise((ok, fail) => {
    const { port1, port2 } = new MessageChannel();
    setTimeout(fail, 30000);
    port1.onmessage = (e) => (e.data ? ok(e.data) : fail());
    page.postMessage({ path }, [port2]);
  });
}
