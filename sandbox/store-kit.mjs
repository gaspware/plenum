#!/usr/bin/env node
// Draws an app's store graphics and checks its store texts. Reads store/kit.json:
//   {"name": "My app", "tagline": "…", "icon": "assets/icon.svg", "background": "#ffffff",
//    "url": "http://localhost:3000", "screens": ["/", "/settings"]}
// and store/listing/<locale>/{title,short_description,full_description}.txt (the fastlane layout).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const OUT = "outputs/store-kit";
const LIMITS = { "title.txt": 30, "short_description.txt": 80, "full_description.txt": 4000 };
const BROWSER = process.env.PLENUM_CHROMIUM || "chromium-headless-shell";

const problems = [];
const fail = (text) => { console.error(text); process.exit(2); };
if (!existsSync("store/kit.json")) fail('Write store/kit.json first: {"name", "icon", "background", "tagline", "url", "screens"}.');
const kit = JSON.parse(readFileSync("store/kit.json", "utf8"));
if (!kit.name || !kit.icon || !existsSync(kit.icon)) fail("store/kit.json needs a name, and an icon that exists (SVG or PNG, square).");
const background = /^#[0-9a-f]{3,8}$/i.test(kit.background ?? "") ? kit.background : "#ffffff";

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const type = extname(kit.icon).toLowerCase() === ".svg" ? "image/svg+xml" : "image/png";
const icon = `data:${type};base64,${readFileSync(kit.icon).toString("base64")}`;
const work = mkdtempSync(join(tmpdir(), "store-kit-"));

function shoot(target, file, width, height, scale = 1) {
  mkdirSync(join(OUT, file, ".."), { recursive: true });
  execFileSync(BROWSER, [
    "--headless", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--hide-scrollbars", "--default-background-color=00000000",
    `--window-size=${width},${height}`, `--force-device-scale-factor=${scale}`, "--virtual-time-budget=5000",
    `--screenshot=${join(OUT, file)}`, target,
  ], { stdio: "ignore", timeout: 60_000 });
}

/** A square or wide canvas with the icon at `part` of its height. */
function draw(file, width, height, { fill, part, round = 0, text = false }) {
  const size = Math.round(height * part);
  const words = text
    ? `<div><h1 style="margin:0;font:700 ${height / 8}px sans-serif">${escape(kit.name)}</h1>` +
      `<p style="margin:.3em 0 0;font:${height / 18}px sans-serif">${escape(kit.tagline ?? "")}</p></div>`
    : "";
  writeFileSync(join(work, "page.html"),
    // The body's own background would cover the whole picture, rounded corners included.
    `<!doctype html><meta charset="utf-8"><body style="margin:0"><div style="width:${width}px;height:${height}px;display:flex;` +
    `align-items:center;justify-content:center;gap:${height / 12}px;border-radius:${round};overflow:hidden;` +
    `background:${fill ?? "transparent"}"><img src="${icon}" style="width:${size}px;height:${size}px;object-fit:contain">${words}</div>`);
  shoot(pathToFileURL(join(work, "page.html")).href, file, width, height);
}

draw("play-icon-512.png", 512, 512, { fill: background, part: 0.8 });
draw("feature-graphic-1024x500.png", 1024, 500, { fill: background, part: 0.5, text: true });
draw("icon-1024.png", 1024, 1024, { fill: background, part: 0.8 });
// Android crops adaptive icons to the middle two thirds.
draw("adaptive-icon-foreground-1024.png", 1024, 1024, { part: 0.6 });
draw("splash-icon-1024.png", 1024, 1024, { part: 0.5 });
for (const [density, size] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) {
  draw(`res/mipmap-${density}/ic_launcher.png`, size, size, { fill: background, part: 0.8, round: "18%" });
  draw(`res/mipmap-${density}/ic_launcher_round.png`, size, size, { fill: background, part: 0.8, round: "50%" });
}

if (kit.url) {
  const screens = (Array.isArray(kit.screens) && kit.screens.length ? kit.screens : ["/"]).slice(0, 8);
  for (const [folder, width, height, scale] of [["phone", 360, 640, 3], ["tablet-7", 600, 960, 2], ["tablet-10", 800, 1280, 2]]) {
    screens.forEach((path, i) => {
      try {
        shoot(new URL(path, kit.url).href, `screenshots/${folder}/${i + 1}.png`, width, height, scale);
      } catch {
        problems.push(`No screenshot of ${path} for ${folder}. Is the app running at ${kit.url}?`);
      }
    });
  }
}

const locales = existsSync("store/listing") ? readdirSync("store/listing") : [];
if (!locales.length) problems.push("No store texts: write store/listing/en-US/title.txt, short_description.txt and full_description.txt.");
for (const locale of locales) {
  for (const [file, limit] of Object.entries(LIMITS)) {
    const path = join("store/listing", locale, file);
    const length = existsSync(path) ? [...readFileSync(path, "utf8").trim()].length : 0;
    if (!length) problems.push(`${path} is missing or empty.`);
    else if (length > limit) problems.push(`${path} has ${length} characters; Google Play allows ${limit}.`);
    else {
      mkdirSync(join(OUT, "listing", locale), { recursive: true });
      writeFileSync(join(OUT, "listing", locale, file), readFileSync(path));
    }
  }
}
rmSync(work, { recursive: true, force: true });
console.log(`Store kit written to ${OUT}/.`);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
