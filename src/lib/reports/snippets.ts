/** The code a user's app loads to send reports. Served as they are: the address and key come from the app. */

/**
 * For web pages. Sends uncaught errors. With `data-button`, adds a button for testers that sends a
 * description, recent console lines and a screenshot.
 */
export const WIDGET = String.raw`(() => {
  const script = document.currentScript;
  const key = script && script.dataset.key;
  if (!key) return;
  const to = new URL("../report", script.src).href;
  const logs = [];
  const text = (v) => {
    if (v instanceof Error) return v.stack || String(v);
    if (typeof v !== "object" || v === null) return String(v);
    try { return JSON.stringify(v); } catch { return String(v); }
  };
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level];
    console[level] = function (...args) {
      try { logs.push(level + ": " + args.map(text).join(" ").slice(0, 500)); if (logs.length > 50) logs.shift(); } catch {}
      return original.apply(this, args);
    };
  }
  const send = (report) => fetch(to, {
    method: "POST",
    // Plain text needs no preflight request.
    headers: { "content-type": "text/plain" },
    body: JSON.stringify({ key, url: location.origin + location.pathname, logs, ...report }),
  });

  const seen = new Set();
  const failed = (message, stack) => {
    if (!message || seen.has(message) || seen.size >= 10) return;
    seen.add(message);
    send({ kind: "error", message: String(message), stack: String(stack || "") }).catch(() => {});
  };
  addEventListener("error", (e) => failed(e.message, e.error && e.error.stack || (e.filename + ":" + e.lineno)));
  addEventListener("unhandledrejection", (e) => failed(String(e.reason && e.reason.message || e.reason), e.reason && e.reason.stack));
  window.plenumReport = (error) => failed(String(error && error.message || error), error && error.stack);

  if (!("button" in script.dataset)) return;
  const jpeg = (source, width, height) => {
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.7);
  };
  const capture = async () => {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, preferCurrentTab: true });
    try {
      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      await new Promise((done) => setTimeout(done, 300));
      return jpeg(video, video.videoWidth, video.videoHeight);
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }
  };

  const start = () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = '<style>' +
      ':host{all:initial;position:fixed;right:12px;bottom:12px;z-index:2147483647;font:14px system-ui,sans-serif}' +
      'button,textarea,input{font:inherit}button{cursor:pointer;border:1px solid #c7c7d1;border-radius:8px;background:#fff;color:#111;padding:6px 12px}' +
      '.go{background:#4f46e5;border-color:#4f46e5;color:#fff}form{display:none;width:min(300px,80vw);gap:8px;flex-direction:column;background:#fff;color:#111;border:1px solid #c7c7d1;border-radius:12px;padding:12px;box-shadow:0 8px 30px #0003}' +
      'form.open{display:flex}textarea{min-height:80px;border:1px solid #c7c7d1;border-radius:8px;padding:6px}input{max-width:100%}' +
      '</style><button type="button" class="go">Report a bug</button><form>' +
      '<textarea required maxlength="2000" placeholder="What went wrong?" aria-label="What went wrong?"></textarea>' +
      '<button type="button" data-capture>Capture the screen</button>' +
      '<label>Or attach a screenshot <input type="file" accept="image/*"></label>' +
      '<span role="status"></span><button type="submit" class="go">Send</button><button type="button" data-close>Cancel</button></form>';
    const $ = (s) => root.querySelector(s);
    const open = $("button.go"), form = $("form"), words = $("textarea"), file = $("input"), status = $("[role=status]");
    let shot;
    const show = (yes) => { form.classList.toggle("open", yes); open.style.display = yes ? "none" : ""; };
    open.onclick = () => { status.textContent = ""; show(true); words.focus(); };
    $("[data-close]").onclick = () => show(false);
    if (!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)) $("[data-capture]").remove();
    else $("[data-capture]").onclick = async () => {
      host.style.visibility = "hidden";
      try { shot = await capture(); status.textContent = "Screen captured."; }
      catch { status.textContent = "No screen was captured."; }
      host.style.visibility = "";
    };
    file.onchange = async () => {
      if (!file.files[0]) return;
      try {
        const image = await createImageBitmap(file.files[0]);
        shot = jpeg(image, image.width, image.height);
        status.textContent = "Screenshot attached.";
      } catch { status.textContent = "That file is not a picture."; }
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      status.textContent = "Sending…";
      const response = await send({ kind: "bug", message: words.value, screenshot: shot }).catch(() => null);
      if (!response || !response.ok) { status.textContent = "Could not send. Try again later."; return; }
      form.reset();
      shot = undefined;
      status.textContent = "Sent. Thank you!";
      setTimeout(() => show(false), 1500);
    };
    document.body.append(host);
  };
  if (document.body) start(); else addEventListener("DOMContentLoaded", start);
})();
`;

/** For PHP apps: require the file, then call plenum_init once. */
export const PHP = String.raw`<?php
/** Sends errors to Plenum. Usage: require 'plenum.php'; plenum_init('https://your-plenum/api/report', 'plr_...'); */

function plenum_report($message, $stack = '', $kind = 'error')
{
    $config = isset($GLOBALS['plenum']) ? $GLOBALS['plenum'] : null;
    if (!$config || $config['sent'] >= 5) {
        return;
    }
    $GLOBALS['plenum']['sent']++;
    $path = isset($_SERVER['REQUEST_URI']) ? strtok($_SERVER['REQUEST_URI'], '?') : (isset($_SERVER['SCRIPT_NAME']) ? $_SERVER['SCRIPT_NAME'] : '');
    $host = isset($_SERVER['HTTP_HOST']) ? $_SERVER['HTTP_HOST'] : 'cli';
    $body = json_encode(array(
        'key' => $config['key'],
        'kind' => $kind,
        'message' => (string) $message,
        'stack' => (string) $stack,
        'url' => $host . $path,
    ), JSON_PARTIAL_OUTPUT_ON_ERROR);
    // A short wait, so that Plenum being away does not hang the app.
    @file_get_contents($config['url'], false, stream_context_create(array('http' => array(
        'method' => 'POST',
        'header' => "Content-Type: application/json\r\n",
        'content' => $body,
        'timeout' => 2,
        'ignore_errors' => true,
    ))));
}

function plenum_init($url, $key)
{
    $GLOBALS['plenum'] = array('url' => $url, 'key' => $key, 'sent' => 0, 'thrown' => false);

    $previous = set_exception_handler(function ($e) use (&$previous) {
        plenum_report(get_class($e) . ': ' . $e->getMessage(), $e->getFile() . ':' . $e->getLine() . "\n" . $e->getTraceAsString());
        $GLOBALS['plenum']['thrown'] = true;
        if ($previous) {
            call_user_func($previous, $e);
            return;
        }
        throw $e;
    });

    register_shutdown_function(function () {
        $error = error_get_last();
        $fatal = E_ERROR | E_PARSE | E_CORE_ERROR | E_COMPILE_ERROR | E_USER_ERROR;
        if ($error && ($error['type'] & $fatal) && !$GLOBALS['plenum']['thrown']) {
            plenum_report($error['message'], $error['file'] . ':' . $error['line']);
        }
    });
}
`;
