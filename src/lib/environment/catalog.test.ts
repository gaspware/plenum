import { describe, expect, it } from "vitest";

import { IMAGE_PRESETS, imageProblem, serviceEnv } from "./catalog";

describe("imageProblem", () => {
  it("allows the presets and known registries", () => {
    for (const image of [...IMAGE_PRESETS.map((p) => p.image), "php:8.4-cli", "library/golang", "ghcr.io/a/b@sha256:" + "0".repeat(64)]) {
      expect(imageProblem(image), image).toBeNull();
    }
    expect(imageProblem("registry.example.com:5000/app:1", "registry.example.com:5000")).toBeNull();
  });
  it("refuses other registries and malformed names", () => {
    for (const image of ["10.0.0.1:5000/x", "localhost/x", "evil.example/x", "a b", "-x", "x?y=1", "../x"]) {
      expect(imageProblem(image), image).not.toBeNull();
    }
  });
});

it("points DATABASE_URL at PostgreSQL when both databases run", () => {
  expect(serviceEnv(["mariadb", "postgres"]).filter((v) => v.startsWith("DATABASE_URL="))).toEqual([
    "DATABASE_URL=postgresql://app:app@postgres:5432/app",
  ]);
  expect(serviceEnv([])).toEqual([]);
});
