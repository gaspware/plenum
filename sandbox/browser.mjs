// The agents' browser. A call takes one request as its argument and prints one JSON reply. It talks to a
// daemon that keeps Chromium and the open page between calls, and that exits when unused.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { delimiter, join } from "node:path";

const DIR = process.env.PLENUM_BROWSER_DIR || "/tmp/plenum-browser";
const SOCKET = join(DIR, "sock");
const IDLE_MS = 5 * 60_000;
const VIEW_CHARS = 4000;
const SCREENS = {
  desktop: { width: 1024, height: 640, mobile: false },
  phone: { width: 390, height: 844, mobile: true },
};
const KEYS = {
  Enter: [13, "\r"], Escape: [27], Tab: [9], Backspace: [8], ArrowLeft: [37], ArrowUp: [38],
  ArrowRight: [39], ArrowDown: [40],
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---- Runs in the page ---- */

/** The page as text, in reading order, with a number on everything that can be used. */
function view(limit) {
  const refs = (window.__plenumRefs = []);
  const lines = [];
  let text = "";
  const clean = (value, max = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const flush = () => {
    if (clean(text)) lines.push(clean(text, 400));
    text = "";
  };
  const USABLE = "a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab]," +
    "[role=checkbox],[role=switch],[role=menuitem],[role=option],[contenteditable=true],[onclick]";
  const label = (el) => clean(
    el.getAttribute("aria-label") || (el.labels?.[0] && el.labels[0].innerText) ||
    el.getAttribute("placeholder") || (el.tagName !== "SELECT" && el.innerText) ||
    el.querySelector?.("img[alt]")?.alt || el.getAttribute("title") || el.getAttribute("name") || "",
  );
  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const type = tag === "input" ? el.type : "";
    const role = el.getAttribute("role") ||
      (tag === "a" ? "link" : ["button", "submit", "reset"].includes(type) || tag === "summary" ? "button"
        : ["checkbox", "radio"].includes(type) ? type : tag === "input" || tag === "textarea" ? "textbox" : tag);
    let out = `[${refs.push(el)}] ${role} "${label(el) || (role === "button" ? clean(el.value) : "")}"`;
    if (["checkbox", "radio"].includes(type)) out += el.checked ? " (checked)" : " (not checked)";
    else if (tag === "select") {
      out += ` value="${clean(el.selectedOptions[0]?.text)}" options: ${clean([...el.options].map((o) => o.text).join(" | "), 200)}`;
    } else if (role === "textbox" && el.value) out += ` value="${type === "password" ? "•••" : clean(el.value)}"`;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") out += " (disabled)";
    return out;
  };
  const walk = (node) => {
    if (node.nodeType === 3) return void (text += node.data);
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(node.tagName)) return;
    const style = getComputedStyle(node);
    if (style.display === "none" || node.getAttribute("aria-hidden") === "true") return;
    const shown = style.visibility !== "hidden";
    if (shown && node.matches(USABLE)) return void (flush(), lines.push(describe(node)));
    if (node.tagName === "IMG") return void (shown && node.alt && (text += ` [image: ${node.alt}] `));
    if (node.tagName === "IFRAME") return void (flush(), lines.push("(embedded frame)"));
    const block = !style.display.startsWith("inline") && style.display !== "contents";
    if (block) flush();
    if (/^H[1-6]$/.test(node.tagName)) text += "#".repeat(Number(node.tagName[1])) + " ";
    for (const child of node.shadowRoot?.childNodes ?? node.childNodes) if (shown || child.nodeType === 1) walk(child);
    if (block) flush();
  };
  if (document.body) walk(document.body);
  flush();
  let out = lines.join("\n");
  if (out.length > limit) out = `${out.slice(0, limit)}\n[cut: ${out.length - limit} more characters]`;
  return { url: location.pathname + location.search + location.hash, title: document.title, text: out || "(the page is empty)" };
}

/** Brings an element into view and says where to click it. */
function locate(ref) {
  const el = window.__plenumRefs?.[ref - 1];
  if (!el?.isConnected) return null;
  el.scrollIntoView({ block: "center", inline: "center" });
  const box = el.getBoundingClientRect();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const at = document.elementFromPoint(x, y);
  const name = (e) => `${e.tagName.toLowerCase()} "${(e.getAttribute("aria-label") || e.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60)}"`;
  return { x, y, name: name(el), covered: at && !el.contains(at) && !at.contains(el) ? name(at) : "" };
}

/** Focuses a field with its content selected, so that typing replaces it. */
function prepare(ref, value) {
  const el = window.__plenumRefs?.[ref - 1];
  if (!el?.isConnected) return "stale";
  if (el.tagName === "SELECT") {
    const option = [...el.options].find((o) => o.text.trim() === value || o.value === value);
    if (!option) return "no-option";
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, option.value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return "selected";
  }
  el.focus();
  if (el.select) el.select();
  else document.getSelection().selectAllChildren(el);
  return "ready";
}

/** Load times of the page as it is, then the accessibility rules of axe-core. */
async function measure(axeSource) {
  const lcp = await new Promise((resolve) => {
    let last = 0;
    new PerformanceObserver((list) => (last = list.getEntries().at(-1).startTime))
      .observe({ type: "largest-contentful-paint", buffered: true });
    setTimeout(() => resolve(last), 500);
  });
  const load = performance.getEntriesByType("navigation")[0]?.loadEventEnd ?? 0;
  const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
  (0, eval)(axeSource);
  const { violations } = await window.axe.run(document, { resultTypes: ["violations"] });
  return {
    load: Math.round(load), fcp: Math.round(fcp), lcp: Math.round(lcp),
    violations: violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length })),
  };
}

/* ---- The daemon ---- */

function findChromium() {
  if (process.env.PLENUM_CHROMIUM) return process.env.PLENUM_CHROMIUM;
  for (const name of ["chromium-headless-shell", "chromium"]) {
    for (const dir of (process.env.PATH || "").split(delimiter)) if (existsSync(join(dir, name))) return join(dir, name);
  }
  throw new Error("No browser is installed in the sandbox image.");
}

async function launch() {
  const child = spawn(findChromium(), [
    "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--remote-debugging-pipe",
    `--user-data-dir=${join(DIR, "profile")}`, "--no-first-run", "--disable-extensions",
    "--disable-background-networking", "--disable-sync", "--mute-audio", "--hide-scrollbars",
    "--renderer-process-limit=2",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const [, , , input, output] = child.stdio;
  const pending = new Map();
  let id = 0;
  let buffer = "";
  const browser = { child, on: () => {} };
  output.setEncoding("utf8");
  output.on("data", (chunk) => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf("\0")) >= 0; buffer = buffer.slice(end + 1)) {
      const message = JSON.parse(buffer.slice(0, end));
      const waiting = pending.get(message.id);
      if (!waiting) browser.on(message);
      else {
        pending.delete(message.id);
        if (message.error) waiting.reject(new Error(message.error.message));
        else waiting.resolve(message.result);
      }
    }
  });
  browser.send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  return browser;
}

async function daemon() {
  mkdirSync(DIR, { recursive: true });
  const browser = await launch();
  let session;
  let screen = "desktop";
  const problems = [];
  const inflight = new Set();
  let traffic = { requests: 0, bytes: 0 };
  const note = (line) => {
    if (problems.length < 20) problems.push(line.replace(/\s+/g, " ").slice(0, 300));
  };
  const send = (method, params) => browser.send(method, params, session);
  const run = async (fn, ...args) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? "The page script failed");
    return result.value;
  };
  const resize = async (name) => {
    screen = SCREENS[name] ? name : screen;
    const { width, height, mobile } = SCREENS[screen];
    await send("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 1 });
    await send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
  };
  const attach = async (targetId) => {
    session = (await browser.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    inflight.clear();
    for (const domain of ["Page", "Runtime", "Network"]) await send(`${domain}.enable`);
    await resize();
  };
  browser.on = ({ method, params, sessionId }) => {
    // A link or script opened a new tab: follow it.
    if (method === "Target.targetCreated" && params.targetInfo.type === "page" && params.targetInfo.openerId) {
      void attach(params.targetInfo.targetId).catch(() => {});
    }
    if (sessionId !== session) return;
    if (method === "Runtime.consoleAPICalled" && ["error", "warning", "assert"].includes(params.type)) {
      note(`console ${params.type}: ${params.args.map((a) => a.value ?? a.description ?? a.type).join(" ")}`);
    } else if (method === "Runtime.exceptionThrown") {
      const { exception, text } = params.exceptionDetails;
      note(`uncaught: ${exception?.description ?? text}`);
    } else if (method === "Network.requestWillBeSent" && params.type !== "EventSource") {
      inflight.add(params.requestId);
      traffic.requests++;
    } else if (method === "Network.loadingFinished") {
      inflight.delete(params.requestId);
      traffic.bytes += params.encodedDataLength;
    }
    else if (method === "Network.loadingFailed") {
      inflight.delete(params.requestId);
      if (!params.canceled) note(`request failed: ${params.errorText}`);
    } else if (method === "Network.responseReceived" && params.response.status >= 400) {
      note(`HTTP ${params.response.status}: ${params.response.url}`);
    } else if (method === "Page.javascriptDialogOpening") {
      note(`dialog (accepted): ${params.message}`);
      void send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    }
  };
  await browser.send("Target.setDiscoverTargets", { discover: true });
  await attach((await browser.send("Target.createTarget", { url: "about:blank" })).targetId);

  /** Until the page has loaded and the network has been quiet for a moment, or five seconds. */
  const settle = async () => {
    const end = Date.now() + 5000;
    for (let quiet = 0; quiet < 3 && Date.now() < end;) {
      await sleep(100);
      const ready = await run(() => document.readyState === "complete").catch(() => false);
      quiet = ready && inflight.size === 0 ? quiet + 1 : 0;
    }
  };
  const stale = () => new Error("That number is no longer on the page. Read the page again.");
  const click = async (ref) => {
    const found = await run(locate, ref);
    if (!found) throw stale();
    const at = { x: found.x, y: found.y, button: "left", clickCount: 1 };
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: found.x, y: found.y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
    return found;
  };
  const press = async (key) => {
    if (!KEYS[key]) throw new Error(`"key" must be one of ${Object.keys(KEYS).join(", ")}`);
    const [code, text] = KEYS[key];
    const event = { key, code: key, windowsVirtualKeyCode: code };
    await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", text, ...event });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  };

  const NAMED = {
    Up: [38, "ArrowUp"], Down: [40, "ArrowDown"], Left: [37, "ArrowLeft"], Right: [39, "ArrowRight"],
    Space: [32, " ", "Space"], Enter: [13, "Enter"], Escape: [27, "Escape"], Tab: [9, "Tab"],
    Shift: [16, "Shift", "ShiftLeft"], Control: [17, "Control", "ControlLeft"],
  };
  /** Holds keys down together, as a game expects. */
  const hold = async (names, ms) => {
    const events = names.map((name) => {
      if (NAMED[name]) {
        const [code, key, physical = key] = NAMED[name];
        return { key, code: physical, windowsVirtualKeyCode: code, text: name === "Space" ? " " : name === "Enter" ? "\r" : undefined };
      }
      const upper = name.toUpperCase();
      return { key: name, code: /\d/.test(name) ? `Digit${name}` : `Key${upper}`, windowsVirtualKeyCode: upper.charCodeAt(0), text: name };
    });
    for (const event of events) await send("Input.dispatchKeyEvent", { type: event.text ? "keyDown" : "rawKeyDown", ...event });
    await sleep(ms);
    for (const event of events) await send("Input.dispatchKeyEvent", { ...event, type: "keyUp", text: undefined });
  };
  /** Frames per second over one second, and the longest gap between two frames. */
  const frames = () => new Promise((resolve) => {
    let count = 0, worst = 0, last = performance.now();
    const end = last + 1000;
    const tick = (now) => {
      worst = Math.max(worst, now - last);
      last = now;
      count++;
      if (now < end) requestAnimationFrame(tick);
      else resolve(`${count} frames in a second, longest ${Math.round(worst)} ms`);
    };
    requestAnimationFrame(tick);
    setTimeout(() => resolve(`${count} frames in three seconds: the page is stalled or does not draw`), 3000);
  });

  const act = async (input) => {
    let done = "";
    const game = ["point", "hold", "look"].includes(input.action);
    if (input.screen) await resize(input.screen);
    if (input.action === "audit") {
      await send("Network.setCacheDisabled", { cacheDisabled: true });
      traffic = { requests: 0, bytes: 0 };
      const { errorText } = await send("Page.navigate", { url: input.url });
      if (errorText) throw new Error(`Could not open the page: ${errorText}`);
      // A development server can take far longer than one wait on its first load.
      for (let i = 0; i < 4; i++) await settle();
      const axe = readFileSync(process.env.PLENUM_AXE || "/usr/local/lib/plenum/ts/node_modules/axe-core/axe.min.js", "utf8");
      const counted = { ...traffic };
      return { ok: true, ...counted, ...(await run(measure, axe)) };
    }
    if (input.action === "open") {
      problems.length = 0;
      const { errorText } = await send("Page.navigate", { url: input.url });
      if (errorText) throw new Error(`Could not open the page: ${errorText}`);
    } else if ((await run(() => location.href)) === "about:blank") {
      throw new Error('No page is open. Use the "open" action first.');
    } else if (input.action === "point") {
      const at = { x: input.x, y: input.y, button: "left", clickCount: 1 };
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: input.x, y: input.y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
      await sleep(80);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
      done = `Clicked at ${input.x},${input.y}.`;
    } else if (input.action === "hold") {
      await hold(input.keys, input.ms);
      done = `Held ${input.keys.join("+")} for ${input.ms} ms.`;
    } else if (input.action === "look") {
      await sleep(input.ms);
      done = `Waited ${input.ms} ms. ${await run(frames)}.`;
    } else if (input.action === "click") {
      const found = await click(input.ref);
      done = `Clicked ${found.name}.${found.covered ? ` It was covered by ${found.covered}, which got the click.` : ""}`;
    } else if (input.action === "type") {
      const state = await run(prepare, input.ref, input.text);
      if (state === "stale") throw stale();
      if (state === "no-option") throw new Error("The list has no such option.");
      if (state === "ready") {
        if (input.text) await send("Input.insertText", { text: input.text });
        else await press("Backspace");
      }
      if (input.key) await press(input.key);
      done = state === "selected" ? "Selected." : "Typed.";
    } else if (input.action === "press") {
      await press(input.key);
      done = `Pressed ${input.key}.`;
    } else if (input.action === "scroll") {
      await run((up) => window.scrollBy(0, (up ? -0.8 : 0.8) * innerHeight), input.direction === "up");
    }
    if (!game) await settle();
    const page = await run(view, VIEW_CHARS);
    const reply = { ok: true, done, screen, ...page, problems: problems.splice(0) };
    if (game || input.action === "screenshot") {
      const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
      const { width, height } = SCREENS[screen];
      reply.shot = { data, width, height };
    }
    return reply;
  };

  let idle;
  const quit = () => {
    browser.child.kill("SIGKILL");
    rmSync(SOCKET, { force: true });
    process.exit(0);
  };
  const rest = () => (idle = setTimeout(quit, IDLE_MS));
  browser.child.on("exit", quit);
  let queue = Promise.resolve();
  rmSync(SOCKET, { force: true });
  createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      queue = queue.then(async () => {
        clearTimeout(idle);
        // A page stuck in a script must not take the browser with it for good.
        const stuck = setTimeout(quit, 40_000);
        try {
          res.end(JSON.stringify(await act(JSON.parse(body))));
        } catch (error) {
          res.end(JSON.stringify({ ok: false, error: error.message }));
        }
        clearTimeout(stuck);
        rest();
      });
    });
  }).listen(SOCKET);
  rest();
}

/* ---- The call ---- */

const ask = (body) => new Promise((resolve, reject) => {
  request({ socketPath: SOCKET, method: "POST", path: "/" }, (res) => {
    let reply = "";
    res.setEncoding("utf8");
    res.on("data", (chunk) => (reply += chunk));
    res.on("end", () => resolve(reply));
  }).on("error", reject).end(body);
});

async function call() {
  const body = process.argv[2];
  try {
    return await ask(body);
  } catch (error) {
    if (!["ENOENT", "ECONNREFUSED"].includes(error.code)) throw error;
  }
  const child = spawn(process.execPath, [process.argv[1], "--daemon"], { detached: true, stdio: "ignore" });
  let exited = false;
  child.on("exit", () => (exited = true));
  child.unref();
  for (let attempt = 0; attempt < 100 && !exited; attempt++) {
    await sleep(100);
    try {
      return await ask(body);
    } catch {
      // Not listening yet.
    }
  }
  findChromium(); // Says so if that is why.
  throw new Error("The browser did not start.");
}

if (process.argv[2] === "--daemon") await daemon();
else {
  const reply = await call().catch((error) => JSON.stringify({ ok: false, error: error.message }));
  process.stdout.write(reply);
}
