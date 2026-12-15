"use strict";

const cacheName = "so7ba-v13-hotfix2";
const precache = [
  "./index.html", "./styles.css", "./v11.css", "./phase3.css", "./version.js", "./core.js", "./sound.js", "./motion.js", "./import.js", "./app.js", "./app2.js", "./team.js", "./crm.js",
  "./splash.js", "./dashboard.js", "./team-records.js", "./prefs.js", "./mobile.js", "./i18n-en.js", "./ops.js", "./phase3.js",
  "./supabase-config.js", "./vendor/supabase.js", "./vendor/three.min.js", "./vendor/gsap.min.js", "./vendor/lenis.min.js", "./manifest.webmanifest",
  "./assets/icon-192.png", "./assets/icon-512.png", "./assets/icon-maskable.png",
  "./assets/unlock.mp3", "./assets/win.mp3"
];
const lazyAssets = ["./vendor/xlsx.full.min.js"];
const staticUrls = new Set([...precache, ...lazyAssets].map(file => new URL(file, self.registration.scope).href));
/* shellUrlSet defined after shellFiles below */
/* Core shell: Stale-While-Revalidate (navigate stays network-first below). */
const shellFiles = ["./index.html", "./styles.css", "./v11.css", "./phase3.css", "./app.js", "./app2.js", "./crm.js", "./team-records.js", "./version.js", "./prefs.js", "./mobile.js", "./i18n-en.js", "./ops.js", "./dashboard.js", "./motion.js", "./splash.js", "./core.js", "./import.js", "./team.js", "./phase3.js"];
const shellUrlSet = new Set(shellFiles.map(file => new URL(file, self.registration.scope).href));


/* push from the site: named, personal, at most three a day */
self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; }
  catch { data = { body: event.data ? event.data.text() : "" }; }
  const title = data.title || "SO7BA";
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || "",
    icon: "./assets/icon-192.png",
    badge: "./assets/icon-192.png",
    dir: "rtl",
    lang: "ar",
    tag: data.tag || "so7ba-nudge",
    renotify: false,
    data: { url: data.url || "./#home" }
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "./#home";
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const client of list) {
      if (client.url.startsWith(self.registration.scope) && "focus" in client) return client.focus();
    }
    return self.clients.openWindow(target);
  }));
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    precache.map(file => new Request(new URL(file, self.registration.scope), { cache: "reload" }))
  )).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    /* purge every legacy so7ba-chat:* cache except this build, so Brave and mobile
       browsers drop stale shells immediately without manual clearing */
    await Promise.all(keys.filter(key => key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  if (request.mode === "navigate") {
    /* strict network-first for the document, cache only when offline */
    event.respondWith(fetch(request, { cache: "no-store" }).then(async response => {
      if (response && response.ok) {
        const cache = await caches.open(cacheName);
        await cache.put(new URL("./index.html", self.registration.scope), response.clone());
      }
      return response;
    }).catch(() => caches.match(new URL("./index.html", self.registration.scope))));
    return;
  }
  if (!staticUrls.has(request.url) && request.destination !== "image") return;
  if (shellUrlSet.has(request.url)) {
    /* core shell files: Stale-While-Revalidate */
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      const cached = await cache.match(request);
      const network = fetch(request).then(response => { if (response && response.ok) cache.put(request, response.clone()); return response; }).catch(() => null);
      if (cached) { event.waitUntil(network); return cached; }
      const response = await network;
      if (response) return response;
      const fallback = await cache.match(request);
      if (fallback) return fallback;
      throw new Error("offline");
    })());
    return;
  }
  /* stale-while-revalidate: show the cached copy, always refresh it from the network */
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    const network = fetch(request).then(response => {
      if (response && response.ok) cache.put(request, response.clone());
      return response;
    }).catch(() => null);
    if (cached) { event.waitUntil(network); return cached; }
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});
