/* SmartShare Classroom service worker: shows push notifications and opens the right page. */
"use strict";
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener("push", function (e) {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { title: "SmartShare Classroom", body: e.data ? e.data.text() : "" }; }
  const url = typeof data.url === "string" && data.url.indexOf(self.location.origin + "/") === 0 ? data.url : self.location.origin + "/app.html";
  e.waitUntil(self.registration.showNotification(String(data.title || "SmartShare Classroom").slice(0, 120), {
    body: String(data.body || "").slice(0, 300),
    tag: data.tag || undefined,
    icon: "assets/icon-192.png",
    badge: "assets/icon-192.png",
    data: { url: url }
  }));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.location.origin + "/app.html";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (const c of list) {
      if (c.url.indexOf(self.location.origin + "/app.html") === 0 && "focus" in c) { c.navigate(url); return c.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
