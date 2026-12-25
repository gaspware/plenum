import { describe, expect, it } from "vitest";

import { onPhpVersions, testVersions } from "@/lib/environment/catalog";

import { changeSql, parseCsv, parseXml } from "./sql";

describe("database viewer SQL", () => {
  it("quotes names and values for each engine", () => {
    const change = { action: "update" as const, key: { id: 1 }, set: { 'na"me`': "a'b\\" } };
    expect(changeSql("postgres", { schema: "public", name: "t" }, change))
      .toBe(`UPDATE "public"."t" SET "na""me\`" = 'a''b\\' WHERE "id" = 1`);
    expect(changeSql("mariadb", { name: "t" }, change)).toBe("UPDATE `t` SET `na\"me``` = 'a''b\\\\' WHERE `id` = 1");
  });

  it("refuses to change rows without a key", () => {
    expect(() => changeSql("sqlite", { name: "t" }, { action: "delete", key: {} })).toThrow("primary key");
  });

  it("tells NULL from text", () => {
    expect(parseCsv('a,b\n\u0001NULL,"x,""y""\nz"\n', "\u0001NULL")).toEqual({ columns: ["a", "b"], rows: [[null, 'x,"y"\nz']] });
    expect(parseXml('<resultset>\n  <row>\n\t<field name="a" xsi:nil="true" />\n\t<field name="b">NULL &amp; &lt;x></field>\n  </row>\n</resultset>\n'))
      .toEqual({ columns: ["a", "b"], rows: [[null, "NULL & <x>"]] });
  });
});

describe("PHP versions", () => {
  it("wraps the command, and not for an image of the project's own", () => {
    expect(onPhpVersions("php -r 'x'", testVersions({ phpVersions: ["8.5", "8.2", "7.0"] }))).toBe(`php-each 8.2,8.5 'php -r '\\''x'\\'''`);
    expect(testVersions({ phpVersions: ["8.2"], sandboxImage: "php:8.2" })).toEqual([]);
  });
});
