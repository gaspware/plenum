import { describe, expect, it } from "vitest";

import { parseUploads } from "./index";
import { fit, imageTokens, MAX_IMAGE_BYTES } from "./shared";

const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(33);
  bytes.write("89504e470d0a1a0a", "hex");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString("base64");
};

describe("images", () => {
  it("reads type and size from the bytes", () => {
    expect(parseUploads([{ name: "a [b]\n.png", data: png(800, 600), mediaType: "text/html" }]))
      .toEqual([{ name: "a b .png", mediaType: "image/png", width: 800, height: 600, data: png(800, 600) }]);
    const jpeg = Buffer.from("ffd8ffe000040000ffc0000b080258032001012200", "hex").toString("base64");
    expect(parseUploads([{ data: jpeg }])).toMatchObject([{ name: "image", mediaType: "image/jpeg", width: 800, height: 600 }]);
  });

  it("refuses what is not a small enough PNG or JPEG", () => {
    expect(parseUploads([{ data: Buffer.from("<svg/>").toString("base64") }])).toBeNull();
    expect(parseUploads([{ data: png(8000, 10) }])).toBeNull();
    expect(parseUploads([{ data: "A".repeat(MAX_IMAGE_BYTES * 2) }])).toBeNull();
    expect(parseUploads(Array(5).fill({ data: png(1, 1) }))).toBeNull();
    expect(parseUploads(undefined)).toEqual([]);
  });

  it("scales the long edge and estimates tokens", () => {
    expect(fit(3000, 1500)).toEqual({ width: 1568, height: 784 });
    expect(fit(100, 50)).toEqual({ width: 100, height: 50 });
    expect(imageTokens({ width: 750, height: 100 })).toBe(100);
  });
});
