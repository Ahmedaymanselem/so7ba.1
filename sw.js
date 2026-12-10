"use strict";

const prefix = "so7ba-chat:" + self.registration.scope + ":";
const cacheName = prefix + "v4";
const files = [
  "./index.html", "./styles.css", "./core.js", "./import.js", "./app.js", "./team.js", "./supabase-config.js", "./vendor/xlsx.full.min.js", "./vendor/supabase.js", "./manifest.webmanifest",
  "./assets/icon-192.png", "./assets/icon-512.png", "./assets/icon-maskable.png",
  "./assets/arabic-regular.woff", "./assets/arabic-bold.woff"
];
const staticUrls = new Set(files.map(file => new URL(file, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    files.map(file => new Request(new URL(file, self.registration.scope), { cache: "reload" }))
  )));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(new URL("./index.html", self.registration.scope))));
    return;
  }
  if (!staticUrls.has(request.url) && request.destination !== "image") return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});
