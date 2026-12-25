import { SHARE_CACHE } from "@/lib/share-target";

/** The service worker: shows push alerts, and keeps what other apps share. Served from the root for its scope. */
const WORKER = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));

const windows = () => clients.matchAll({ type: "window", includeUncontrolled: true });
const at = (client, url) => new URL(client.url).pathname === url.pathname;

// A share from another app. It never reaches the server: it waits in the cache until a project is chosen.
async function receive(request) {
  const form = await request.formData();
  await caches.delete("${SHARE_CACHE}");
  const cache = await caches.open("${SHARE_CACHE}");
  const parts = ["title", "text", "url"].map((name) => String(form.get(name) || "").trim()).filter(Boolean);
  // Android often puts a link in the text, and a page's title beside it.
  const text = [...new Set(parts)].join("\\n").slice(0, 10000);
  await cache.put("/shared/text", new Response(JSON.stringify({ text })));
  const images = form.getAll("images").filter((file) => file.type && file.type.startsWith("image/")).slice(0, 8);
  for (const [i, file] of images.entries()) {
    await cache.put("/shared/image/" + i, new Response(file, {
      headers: { "content-type": file.type, "x-name": encodeURIComponent(file.name) },
    }));
  }
  return Response.redirect("/receive", 303);
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.pathname !== "/receive" || url.origin !== location.origin) return;
  event.respondWith(receive(event.request));
});

self.addEventListener("push", (event) => {
  const { title, body, url, tag, actions, reply } = event.data.json();
  const target = new URL(url);
  event.waitUntil((async () => {
    // No alert for what is already on screen. Safari drops subscriptions that stay silent, so it always shows.
    const safari = /^((?!chrome|android).)*safari|iphone|ipad/i.test(navigator.userAgent);
    const watching = (await windows()).some((c) => c.focused && at(c, target));
    if (watching && !safari && tag !== "test") return;
    await self.registration.showNotification(title, {
      body, tag, renotify: true, icon: "/apple-icon.png", actions: actions || [], data: { url, reply, title },
    });
  })());
});

// Sends the answer given on the notification, and says how it went. False opens Plenum instead.
async function answer(notification, text, planId) {
  const { url, reply, title } = notification.data;
  try {
    const response = await fetch("/api/alerts/reply", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: reply.conversationId, planId, text }),
    });
    if (!response.ok) return false;
    const { message } = await response.json();
    await self.registration.showNotification(title, {
      body: message, tag: notification.tag, icon: "/apple-icon.png", data: { url },
    });
    return true;
  } catch {
    return false;
  }
}

self.addEventListener("notificationclick", (event) => {
  const { action, notification } = event;
  const data = notification.data;
  const text = action === "approve" ? "approve" : action === "reply" ? (event.reply || "").trim() : "";
  notification.close();
  const target = new URL(data.url);
  event.waitUntil((async () => {
    if (data.reply && text && await answer(notification, text, data.reply.planId)) return;
    const open = (await windows()).find((c) => at(c, target));
    if (!open) return clients.openWindow(target.href);
    // A message, not a reload, so that unsaved work in the page survives.
    open.postMessage({ type: "plenum:alert", conversation: target.searchParams.get("conversation") });
    return open.focus();
  })());
});
`;

export function GET() {
  return new Response(WORKER, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
  });
}
