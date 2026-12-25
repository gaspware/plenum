import { expect, test, vi } from "vitest";

import { admit, isPublic } from "./proxy.mjs";

const auth = `Basic ${Buffer.from("checkout:secret").toString("base64")}`;
const at = (address: string) => (async () => ({ address, family: 4 })) as never;

test("asks the app, then refuses private addresses and other ports", async () => {
  const yes = vi.fn(async () => true);
  expect(await admit(auth, "Example.COM.", 443, yes, at("93.184.216.34"))).toEqual({ address: "93.184.216.34" });
  expect(yes).toHaveBeenCalledWith("checkout", "secret", "example.com");
  expect((await admit(auth, "db", 443, yes, at("172.18.0.2"))).status).toBe(403);
  expect((await admit(auth, "example.com", 5432, yes, at("93.184.216.34"))).status).toBe(403);
  expect((await admit(auth, "example.com", 443, async () => false, at("93.184.216.34"))).status).toBe(403);
  expect((await admit(undefined, "example.com", 443, yes)).status).toBe(407);
  expect(isPublic("169.254.169.254")).toBe(false);
});
