// JC CONNECT offline cache + Firebase Cloud Messaging background notifications.
importScripts('https://www.gstatic.com/firebasejs/13.3.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.3.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyBy6hCKpdC5Lp9pTVbNq442pTgzbSlPj0A",
  authDomain: "jc-social-app.firebaseapp.com",
  projectId: "jc-social-app",
  storageBucket: "jc-social-app.firebasestorage.app",
  messagingSenderId: "877697842547",
  appId: "1:877697842547:web:65beeec315706380fdd906"
});
const messaging = firebase.messaging();
messaging.onBackgroundMessage(payload => {
  const title = payload.notification?.title || 'JC CONNECT';
  const options = {
    body: payload.notification?.body || 'You have a new notification.',
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    tag: payload.data?.notificationId || 'jc-connect-notification',
    renotify: true,
    data: payload.data || {}
  };
  self.registration.showNotification(title, options);
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = new URL(data.url || './', self.location.origin).href;
  event.waitUntil((async () => {
    const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientsList) {
      if ('navigate' in client && target !== new URL('./', self.location.origin).href) {
        try { await client.navigate(target); } catch (_) {}
      }
      if ('focus' in client) {
        await client.focus();
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

const CACHE_NAME = "jc-connect-v3";
const APP_FILES = ["./", "./index.html", "./manifest.webmanifest"];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith("jc-connect-") && key !== CACHE_NAME).map(key => caches.delete(key))
  )));
  self.clients.claim();
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.includes("/.netlify/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("./index.html")));
    return;
  }
  if (APP_FILES.includes(url.pathname)) {
    event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
  }
});
