import { expect, it } from "vitest";

import { objectUrl, sign } from "./remote";

// The "GET Object" example in AWS's Signature Version 4 documentation.
it("signs as AWS does", () => {
  const headers = sign(
    "GET", new URL("https://examplebucket.s3.amazonaws.com/test.txt"), { range: "bytes=0-9" },
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" },
    new Date("2013-05-24T00:00:00Z"),
  ) as Record<string, string>;
  expect(headers.authorization).toContain("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
});

it("puts the bucket and folder in the path", () => {
  const remote = { endpoint: "https://s3.example.com", region: "r", bucket: "b", prefix: "a/c d", accessKeyId: "k", secretAccessKey: "s" };
  expect(objectUrl(remote, "x.dump").href).toBe("https://s3.example.com/b/a/c%20d/x.dump");
});
