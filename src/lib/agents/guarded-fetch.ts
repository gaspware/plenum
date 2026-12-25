import { lookup } from "node:dns";
import { lookup as resolve } from "node:dns/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";

import { Agent, fetch as undiciFetch } from "undici";

// The URL is typed by a user and called from inside the Docker network, so only public
// addresses are reachable unless the operator lists the host in MODEL_ALLOWED_HOSTS.
const reserved4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) reserved4.addSubnet(net, bits);

const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const reserved6 = new BlockList();
for (const [net, bits] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) {
  reserved6.addSubnet(net, bits, "ipv6");
}

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !reserved4.check(address);
  return family === 6 && global6.check(address, "ipv6") && !reserved6.check(address, "ipv6");
}

export class BlockedAddressError extends Error {
  constructor(host: string) {
    super(`${host} is a private address. The server's operator can allow it with MODEL_ALLOWED_HOSTS.`);
    this.name = "BlockedAddressError";
  }
}

const bare = (hostname: string) => hostname.replace(/^\[|\]$/g, "");

/** A private address the operator has allowed. */
export function isAllowed(url: URL) {
  const target = `${url.hostname}:${url.port || (url.protocol === "https:" ? 443 : 80)}`;
  return (process.env.MODEL_ALLOWED_HOSTS ?? "").toLowerCase().split(",").some((entry) => entry.trim() === target);
}

/** Throws if the URL may not be called, or its host does not resolve. */
export async function assertReachable(url: URL) {
  if (isAllowed(url)) return;
  const host = bare(url.hostname);
  const addresses = isIP(host) ? [{ address: host }] : await resolve(host, { all: true });
  if (!addresses.every(({ address }) => isPublicAddress(address))) throw new BlockedAddressError(url.host);
}

// Checked at connect time, so a DNS answer cannot change between the check and the request.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (!error && !addresses.every(({ address }) => isPublicAddress(address))) {
      error = new BlockedAddressError(hostname);
    }
    if (error) return callback(error, "");
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

export const publicOnly = new Agent({ connect: { lookup: publicLookup } });

const guarded = (redirect: "error" | "manual"): typeof fetch => async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (isAllowed(url)) return fetch(input, { ...init, redirect });
  const host = bare(url.hostname);
  // A literal address is never looked up.
  if (isIP(host) && !isPublicAddress(host)) throw new BlockedAddressError(url.host);
  const request = undiciFetch as unknown as (input: unknown, init: object) => Promise<Response>;
  return request(input, { ...init, redirect, dispatcher: publicOnly });
};

/** `fetch` for user-supplied URLs. Redirects are refused, as they could lead anywhere. */
export const guardedFetch = guarded("error");

/** The same, but a redirect is returned as the answer, still not followed. */
export const guardedProbe = guarded("manual");
