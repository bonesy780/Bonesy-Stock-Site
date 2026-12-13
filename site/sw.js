// Service worker: makes TopTicker installable and quick to open, and shows push price alerts.
//
// Caching, so the app opens fast and still opens with a weak signal, without ever showing stale prices:
//   - pages: fetched fresh every time; the saved copy is used only when the network is down or very slow
//   - prices, news and other data (.json, .csv): always fetched fresh; the saved copy only when offline
//   - CSS and JS: each deploy gives them a new ?v= tag, so a saved copy is never out of date
//   - images and fonts: shown from the saved copy and refreshed in the background
// Each deploy writes its commit into VERSION below, which installs this worker again and clears the old copies.
const VERSION = "__V__";
const LIVE = "__LIVE_API__";
const API = /^https:\/\//.test(LIVE) ? LIVE : (new URL(self.location.href).searchParams.get("api") || "");

const SHELL = "tt-shell-" + VERSION;
const PAGES = "tt-pages";
const DATA = "tt-data";
const STATIC = "tt-static";
const KEEP = { [PAGES]: 60, [DATA]: 120, [STATIC]: 150 };
const PAGE_WAIT = 3500; // ms to wait for a fresh page before showing the saved one

const v = (f) => f + "?v=" + VERSION;
const CORE = ["./", "manifest.webmanifest", "logo.svg", "icon-192.png", "apple-touch-icon.png",
  v("styles.css"), v("choose.css"), v("choose.js"), v("theme.js"), v("common.js"), v("live.js")];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  // Best effort: a file that fails to load mustn't stop the worker from installing
  e.waitUntil(caches.open(SHELL).then((c) => Promise.all(CORE.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {})))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith("tt-shell-") && k !== SHELL) await caches.delete(k);
    }
    // CSS and JS from older deploys are never asked for again
    const st = await caches.open(STATIC);
    for (const r of await st.keys()) {
      const tag = new URL(r.url).searchParams.get("v");
      if (tag && tag !== VERSION) await st.delete(r);
    }
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => {});
    await self.clients.claim();
  })());
});

async function put(name, req, res) {
  if (!res || (!res.ok && !(res.type === "opaque" && name === STATIC))) return;
  const c = await caches.open(name);
  await c.put(req, res);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - KEEP[name]; i++) await c.delete(keys[i]);
}
const match = (req, opts) => caches.match(req, opts);

async function page(e) {
  const req = e.request;
  const net = (async () => {
    const pre = await e.preloadResponse;
    const res = pre || await fetch(req);
    if (res.ok) put(PAGES, req, res.clone()).catch(() => {});
    return res;
  })();
  e.waitUntil(net.then(() => new Promise((ok) => setTimeout(ok, 500)), () => {}));
  const saved = match(req, { ignoreSearch: false });
  try {
    // Fresh when it comes in time; after PAGE_WAIT the saved copy, if there is one
    return await Promise.race([net, new Promise((ok, no) => setTimeout(async () => {
      const s = await saved; s ? ok(s) : net.then(ok, no);
    }, PAGE_WAIT))]);
  } catch (err) {
    return (await saved) || (await match("./")) || new Response(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · TopTicker</title>' +
      '<body style="font:16px system-ui;background:#0e1116;color:#e8ebf0;display:grid;place-items:center;height:90vh;text-align:center">' +
      "<div><h1>You're offline</h1><p>Connect to the internet to see the latest prices.</p><button onclick=location.reload()>Try again</button></div>",
      { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}

async function fresh(e) {
  try {
    const res = await fetch(e.request);
    if (res.ok) e.waitUntil(put(DATA, stripTime(e.request), res.clone()).catch(() => {}));
    return res;
  } catch (err) {
    const s = await match(stripTime(e.request));
    if (s) return s;
    throw err;
  }
}
// Some data requests add ?t=<now> to skip caches; save them under one key so the offline copy is found
function stripTime(req) {
  const u = new URL(req.url);
  if (!u.searchParams.has("t") || !/^\d{10,}$/.test(u.searchParams.get("t"))) return req;
  u.searchParams.delete("t");
  return new Request(u.href);
}

async function saved(e) {
  const s = await match(e.request);
  const net = fetch(e.request).then(async (res) => { await put(STATIC, e.request, res.clone()).catch(() => {}); return res; });
  e.waitUntil(net.catch(() => {}));
  return s || net;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same) {
    // Web fonts change rarely; the live price service and everything else always goes straight to the network
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) e.respondWith(saved(e));
    return;
  }
  if (req.mode === "navigate") return e.respondWith(page(e));
  if (/\.(json|csv|xml|txt)$/i.test(url.pathname) && !url.pathname.endsWith(".webmanifest")) return e.respondWith(fresh(e));
  if (/\.(css|js)$/i.test(url.pathname) && url.searchParams.has("v")) return e.respondWith(saved(e));
  if (/\.(png|jpe?g|svg|webp|gif|ico|woff2?|webmanifest)$/i.test(url.pathname)) return e.respondWith(saved(e));
  // Anything else (CSS or JS without a version tag, odd files): fresh, with the saved copy when offline
  e.respondWith(fresh(e));
});

// ---- push price alerts. The live service (worker/extras.js) sends an empty push when one of this browser's
// alerts goes off; this asks the service which ones fired and shows them as notifications.
self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let items = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      const res = await fetch(`${API}/push/inbox?read=1&ep=${encodeURIComponent(sub.endpoint)}`);
      const d = await res.json();
      items = (d.fired || []).slice(0, Math.max(1, Math.min(3, d.unread || 1)));
    } catch (err) { /* fall back to a general notice */ }
    if (!items.length) {
      return self.registration.showNotification("Price alert", { body: "One of your price alerts went off. Open Watchlists & Alerts to see it.", tag: "price-alert", icon: "icon-192.png", data: { url: "watchlist.html#alerts" } });
    }
    for (const a of items) {
      await self.registration.showNotification("🔔 Price alert", {
        body: a.text + (a.note ? " " + a.note : ""), tag: a.id || a.t, icon: "icon-192.png", badge: "icon-192.png",
        data: { url: "stock.html?t=" + encodeURIComponent(a.t) },
      });
    }
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "watchlist.html#alerts", self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) if (w.url === url && "focus" in w) return w.focus();
    return self.clients.openWindow(url);
  })());
});
