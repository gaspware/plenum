import type { IncomingMessage } from "node:http";
import { beforeAll, describe, expect, it } from "vitest";

import { pairings, phoneAddress, phoneKey, readPhoneKey } from "./phone";

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY ??= Buffer.alloc(32, 1).toString("base64");
});

const request = (url: string, headers: Record<string, string> = {}, remoteAddress = "10.0.0.2") =>
  ({ url, headers, socket: { remoteAddress } }) as unknown as IncomingMessage;
const grant = { session: "s", projectId: "p", workspace: "w" };
const origin = "https://preview.example.com";

describe("opening on a phone", () => {
  it("lets only the address that showed the key in, and no browser", () => {
    const paired = pairings();
    const key = encodeURIComponent(phoneKey(grant));
    const from = (ip: string) => ({ "x-forwarded-for": `9.9.9.9, ${ip}` });
    expect(paired(request("/", from("1.1.1.1")), origin)).toBeNull();
    expect(paired(request(`/?plenum=${key}`, from("1.1.1.1")), origin)).toMatchObject(grant);
    expect(paired(request("/index.bundle", from("1.1.1.1")), origin)).toMatchObject(grant);
    expect(paired(request("/index.bundle", from("2.2.2.2")), origin)).toBeNull();
    expect(paired(request("/", { ...from("1.1.1.1"), "sec-fetch-site": "cross-site" }), origin)).toBeNull();
    expect(paired(request("/hot", { ...from("1.1.1.1"), origin: "https://evil.example" }), origin)).toBeNull();
  });

  it("forgets an expired key", () => {
    expect(readPhoneKey(phoneKey(grant, 0))).toBeNull();
    expect(readPhoneKey("nonsense")).toBeNull();
  });

  it("believes a forwarded address only from a private proxy", () => {
    expect(phoneAddress(request("/", { "x-forwarded-for": "1.1.1.1" }, "8.8.8.8"))).toBe("8.8.8.8");
    expect(phoneAddress(request("/", { "x-forwarded-for": "1.1.1.1" }, "::ffff:172.18.0.3"))).toBe("1.1.1.1");
  });
});
