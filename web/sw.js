// Keeps a copy of the page, so the web version opens without internet. A newer version is used as soon as there is one.
const CACHE = "design-studio"
const FILES = ["./", "manifest.webmanifest", "icon-192.png", "icon-512.png"]

addEventListener("install", e => {
    skipWaiting()
    e.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)))
})
addEventListener("activate", e => e.waitUntil(clients.claim()))
addEventListener("fetch", e => {
    const url = new URL(e.request.url)
    // Only the app's own files. The AI menu talks to its service directly and is never stored.
    if (e.request.method !== "GET" || url.origin !== location.origin) return
    e.respondWith(fetch(e.request).then(answer => {
        if (answer.ok) { const copy = answer.clone(); e.waitUntil(caches.open(CACHE).then(cache => cache.put(e.request, copy))) }
        return answer
    }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) ?? Response.error()))
})
