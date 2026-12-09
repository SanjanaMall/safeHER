/* SafeHer service worker: shows SOS push notifications, even when the dashboard tab is closed. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: "SafeHer", body: event.data ? event.data.text() : "" };
  }

  const isSos = data.type === "SOS";
  const title = data.title || "SafeHer";
  const options = {
    body: data.body || "",
    tag: data.tag || (isSos ? "safeher-sos" : "safeher"),
    renotify: isSos,
    requireInteraction: isSos,
    vibrate: isSos ? [300, 150, 300, 150, 600] : undefined,
    data: { url: data.url || "/", alertId: data.alertId || null },
  };

  const work = [self.registration.showNotification(title, options)];

  // Tell the server this device really received the push (used for delivery timing).
  if (data.deliveryId && data.receiptToken) {
    work.push(
      fetch("/api/push/receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryId: data.deliveryId, receiptToken: data.receiptToken }),
        keepalive: true,
      }).catch(() => {})
    );
  }

  event.waitUntil(Promise.all(work));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes(target) && "focus" in client) return client.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : undefined;
    })
  );
});
