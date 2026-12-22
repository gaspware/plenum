/** The service worker: shows push alerts and opens what they are about. Served from the root for its scope. */
const WORKER = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));

const windows = () => clients.matchAll({ type: "window", includeUncontrolled: true });
const at = (client, url) => new URL(client.url).pathname === url.pathname;

self.addEventListener("push", (event) => {
  const { title, body, url, tag } = event.data.json();
  const target = new URL(url);
  event.waitUntil((async () => {
    // No alert for what is already on screen. Safari drops subscriptions that stay silent, so it always shows.
    const safari = /^((?!chrome|android).)*safari|iphone|ipad/i.test(navigator.userAgent);
    const watching = (await windows()).some((c) => c.focused && at(c, target));
    if (watching && !safari && tag !== "test") return;
    await self.registration.showNotification(title, {
      body, tag, renotify: true, icon: "/apple-icon.png", data: { url },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data.url);
  event.waitUntil((async () => {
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
