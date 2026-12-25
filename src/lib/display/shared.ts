/** What the `show` tool puts in the chat. All of it comes from the sandbox, so none of it is trusted. */
export type Block =
  /** A data: URL, drawn with <img>, where an SVG cannot run scripts. */
  | { kind: "image"; src: string }
  | { kind: "table"; columns: string[]; rows: string[][]; total: number }
  | { kind: "markdown" | "text" | "code"; text: string }
  /** Shown only in a frame that runs no scripts and loads nothing. */
  | { kind: "html"; html: string };
