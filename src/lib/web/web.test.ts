import { expect, test } from "vitest";

import { htmlToText, webFetch, webUrl } from ".";

const signal = new AbortController().signal;

test("only public web addresses are read", () => {
  for (const bad of ["file:///etc/passwd", "http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/",
    "http://2130706433/", "https://example.com:8080/", "https://a@example.com/"]) {
    expect(() => webUrl(bad), bad).toThrow();
  }
  expect(webUrl("https://example.com/a#b").href).toBe("https://example.com/a");
});

test("a host name that resolves to a private address is refused", async () => {
  await expect(webFetch("http://localhost/", 0, async () => true, signal)).rejects.toThrow("private");
});

test("redirects are checked like the first address", async () => {
  const asked: string[] = [];
  const to = (location: string) => async () => new Response(null, { status: 302, headers: { location } });
  const allow = async (host: string) => (asked.push(host), host === "a.example");
  await expect(webFetch("https://a.example/", 0, allow, signal, to("https://b.example/"))).rejects.toThrow("not allowed");
  expect(asked).toEqual(["a.example", "b.example"]);
  await expect(webFetch("https://a.example/", 0, allow, signal, to("http://10.0.0.1/"))).rejects.toThrow("private");
});

test("pages become text with their links", async () => {
  const html = "<head><title>x</title></head><script>bad()</script><h2>Use &amp; keep</h2><p>See <a href='/docs'>docs</a></p>";
  expect(htmlToText(html, new URL("https://a.example/"))).toBe("## Use & keep\n\nSee [docs](https://a.example/docs)");
  const page = async () => new Response(html, { headers: { "content-type": "text/html" } });
  const found = await webFetch("https://a.example/p", 0, async () => true, signal, page);
  expect(found.sources).toEqual(["https://a.example/p"]);
  expect(found.output).toContain("## Use & keep");
});

test("a page of unclosed marks does not stall the server", () => {
  const started = Date.now();
  for (const mark of ["<", "<!--", "<a ", "<script>"]) htmlToText(mark.repeat(2_000_000 / mark.length), new URL("https://example.com"));
  expect(Date.now() - started).toBeLessThan(10_000);
});
