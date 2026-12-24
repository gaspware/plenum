/**
 * Added to previewed HTML pages: tells Plenum the current path, obeys back, forward and reload, and lets
 * the user click an element to ask for a change. The app's own code shares this page and can forge any
 * of it, so Plenum treats what arrives as text to show the user, never as a command.
 */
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

  let picking = false, box = null;
  const clip = (text, max) => String(text || "").replace(/\\s+/g, " ").trim().slice(0, max);
  const step = (el) => {
    const tag = el.localName;
    if (el.id) return tag + "#" + el.id;
    const classes = [...el.classList].slice(0, 2).map((c) => "." + c).join("");
    const same = el.parentElement ? [...el.parentElement.children].filter((c) => c.localName === tag) : [];
    return tag + classes + (same.length > 1 ? ":nth-of-type(" + (same.indexOf(el) + 1) + ")" : "");
  };
  const describe = (el) => {
    const parts = [];
    for (let node = el; node && node !== document.body && parts.length < 4; node = node.parentElement) {
      parts.unshift(step(node));
      if (node.id) break;
    }
    const hints = ["data-testid", "aria-label", "alt", "placeholder", "title", "name", "href", "src"]
      .filter((name) => el.getAttribute(name)).map((name) => name + "=" + clip(el.getAttribute(name), 80));
    // Never what was typed into a field.
    const text = /^(input|textarea|select)$/.test(el.localName) ? "" : clip(el.innerText || el.textContent, 120);
    return { tag: el.localName, selector: clip(parts.join(" > ") || el.localName, 200), text, hints: clip(hints.join(", "), 200) };
  };
  const stopPicking = () => { picking = false; if (box) box.remove(); box = null; };
  const outline = (el) => {
    if (!box) {
      box = document.createElement("div");
      box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #6366f1;background:rgba(99,102,241,.15);border-radius:3px";
      document.documentElement.append(box);
    }
    const at = el.getBoundingClientRect();
    Object.assign(box.style, { left: at.left + "px", top: at.top + "px", width: at.width + "px", height: at.height + "px" });
  };
  // Added first, at the start of the head, so that the app does not also act on the click.
  for (const type of ["pointerover", "pointerdown", "mousedown", "pointerup", "mouseup", "click", "submit", "keydown"]) {
    addEventListener(type, (event) => {
      if (!picking) return;
      if (type === "keydown") {
        if (event.key !== "Escape") return;
        stopPicking();
        return window.parent.postMessage({ plenum: "pick-cancelled" }, app);
      }
      const el = event.target instanceof Element ? event.target : null;
      if (type === "pointerover") return el && outline(el);
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type !== "click" || !el) return;
      stopPicking();
      window.parent.postMessage({ plenum: "picked", element: describe(el) }, app);
    }, true);
  }
  addEventListener("hashchange", tell);
  addEventListener("message", (event) => {
    if (event.origin !== app || event.source !== window.parent) return;
    if (event.data?.plenum === "back") history.back();
    if (event.data?.plenum === "forward") history.forward();
    if (event.data?.plenum === "reload") location.reload();
    if (event.data?.plenum === "pick") picking = true;
    if (event.data?.plenum === "pick-cancel") stopPicking();
  });
  tell();
})();`;

export const BRIDGE_PATH = "/__plenum/bridge.js";
