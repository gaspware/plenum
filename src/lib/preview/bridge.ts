/** Added to previewed HTML pages: tells Plenum the current path and obeys back, forward and reload. */
export const bridgeScript = (appOrigin: string) => `(() => {
  if (window.parent === window) return;
  const app = ${JSON.stringify(appOrigin)};
  const tell = () => window.parent.postMessage(
    { plenum: "location", path: location.pathname + location.search + location.hash }, app);
  for (const name of ["pushState", "replaceState"]) {
    const original = history[name];
    history[name] = function (...args) { const result = original.apply(this, args); tell(); return result; };
  }
  addEventListener("popstate", tell);
  addEventListener("hashchange", tell);
  addEventListener("message", (event) => {
    if (event.origin !== app || event.source !== window.parent) return;
    if (event.data?.plenum === "back") history.back();
    if (event.data?.plenum === "forward") history.forward();
    if (event.data?.plenum === "reload") location.reload();
  });
  tell();
})();`;

export const BRIDGE_PATH = "/__plenum/bridge.js";
