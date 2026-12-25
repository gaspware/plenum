import { describe, expect, it } from "vitest";

import { displayBlocks, parseTable } from ".";

describe("displayBlocks", () => {
  it("reads quoted CSV", () => {
    expect(parseTable('a,b\r\n"x,""y""\nz",2\n', ",")).toEqual({
      kind: "table", columns: ["a", "b"], rows: [['x,"y"\nz', "2"]], total: 1,
    });
  });

  it("shows a notebook's code and outputs, scrubbed", () => {
    const notebook = JSON.stringify({ cells: [
      { cell_type: "markdown", source: ["# Sales"] },
      { cell_type: "code", source: "plot()", outputs: [
        { output_type: "stream", text: ["key hunter2\n"] },
        { output_type: "display_data", data: { "image/png": "aGk=\n", "text/plain": "<Figure>" } },
        { output_type: "execute_result", data: { "text/html": ["<table></table>"] } },
      ] },
    ] });
    expect(displayBlocks("a.ipynb", Buffer.from(notebook), (t) => t.replaceAll("hunter2", "[secret]"))).toEqual([
      { kind: "markdown", text: "# Sales" },
      { kind: "code", text: "plot()" },
      { kind: "text", text: "key [secret]\n" },
      { kind: "image", src: "data:image/png;base64,aGk=" },
      { kind: "html", html: "<table></table>" },
    ]);
  });

  it("refuses a file that is not what its name says", () => {
    expect(() => displayBlocks("a.png", Buffer.from("<script>"))).toThrow("Not a png image.");
    expect(() => displayBlocks("a.bin", Buffer.from([0, 1]))).toThrow("binary");
  });

  it("leaves out what is over the limit", () => {
    const outputs = Array.from({ length: 3 }, () => ({ output_type: "display_data", data: { "text/html": "x".repeat(1_500_000) } }));
    const blocks = displayBlocks("a.ipynb", Buffer.from(JSON.stringify({ cells: [{ cell_type: "code", outputs }] })));
    expect(blocks.map((b) => b.kind)).toEqual(["html", "html", "text"]);
  });
});
