/** Shared by the settings page and the server. Nothing here may import server code. */

export type McpTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The server's own claim. Only these tools are offered in plan mode and to read-only agents. */
  readOnly: boolean;
  on: boolean;
};

/** Safe to send to the browser: the credential is left out. */
export type McpServer = {
  id: string;
  name: string;
  url: string;
  /** Null when no credential is sent. */
  headerName: string | null;
  enabled: boolean;
  tools: McpTool[];
};

export const MAX_SERVERS = 10;
export const MAX_TOOLS_PER_SERVER = 100;
/** Over all of a project's servers: every one of them costs tokens on every agent step. */
export const MAX_TOOLS_ON = 40;
export const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,19}$/;

/** About four characters per token, as in the budget estimate. */
export const toolTokens = ({ name, description, inputSchema }: McpTool) =>
  Math.ceil((name.length + description.length + JSON.stringify(inputSchema).length) / 4);

/** A short name from a server address, such as `linear` for `https://mcp.linear.app/sse`. */
export function suggestName(address: string) {
  if (!URL.canParse(address)) return "";
  const labels = new URL(address).hostname.split(".").filter((l) => !["www", "mcp", "api"].includes(l));
  const label = labels.length > 1 ? labels[labels.length - 2] : (labels[0] ?? "");
  return label.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 20);
}
