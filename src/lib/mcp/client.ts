/** Talks to remote MCP servers from the app server. Credentials never reach the sandbox or browser. */
import { createMCPClient } from "@ai-sdk/mcp";

import { guardedFetch } from "@/lib/agents/guarded-fetch";

import { MAX_TOOLS_PER_SERVER, type McpTool } from "./rules";
import { msg } from "@/lib/i18n";

export type Endpoint = { url: string; transport: "http" | "sse"; headers: Record<string, string> };

const CONNECT_TIMEOUT_MS = 15_000;
export const CALL_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 5_000_000;
const MAX_DESCRIPTION = 1_000;
const MAX_SCHEMA = 8_000;

/** Public addresses only, no redirects, and a bound on what one response may send. */
const cappedFetch: typeof fetch = async (input, init) => {
  const response = await guardedFetch(input, init);
  if (!response.body) return response;
  let size = 0;
  const cap = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > MAX_RESPONSE_BYTES) controller.error(new Error(msg("The MCP server's response is too large")));
      else controller.enqueue(chunk);
    },
  });
  const { status, statusText, headers } = response;
  return new Response(response.body.pipeThrough(cap), { status, statusText, headers });
};

/** The SDK does not bound every step of connecting, so this does. */
function within<T>(promise: Promise<T>, ms: number, signal?: AbortSignal) {
  const limit = AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal?.aborted ? signal.reason : new Error(msg("The MCP server did not answer in time")));
    if (limit.aborted) return abort();
    limit.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => limit.removeEventListener("abort", abort));
  });
}

export async function connect({ url, transport, headers }: Endpoint, signal?: AbortSignal) {
  const opening = createMCPClient({
    transport: { type: transport, url, headers, fetch: cappedFetch, redirect: "error" },
    clientName: "plenum",
    initializationOptions: { signal, timeout: CONNECT_TIMEOUT_MS },
  });
  try {
    return await within(opening, CONNECT_TIMEOUT_MS, signal);
  } catch (error) {
    opening.then((client) => client.close()).catch(() => {});
    throw error;
  }
}

export type Client = Awaited<ReturnType<typeof connect>>;

/** Connects and lists the tools. Without a transport, tries streamable HTTP and then SSE. */
export async function discover(url: string, headers: Record<string, string>, transport?: "http" | "sse") {
  let failure: unknown;
  for (const type of transport ? [transport] : (["http", "sse"] as const)) {
    let client: Client | undefined;
    try {
      client = await connect({ url, transport: type, headers });
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await within(
          client.listTools({ params: { cursor }, options: { timeout: CONNECT_TIMEOUT_MS } }), CONNECT_TIMEOUT_MS,
        );
        tools.push(...page.tools.map(toTool));
        cursor = page.nextCursor;
      } while (cursor && tools.length < MAX_TOOLS_PER_SERVER);
      return { transport: type, tools: tools.slice(0, MAX_TOOLS_PER_SERVER) };
    } catch (error) {
      // The first answer usually says more than the fallback's.
      failure ??= error;
    } finally {
      await client?.close().catch(() => {});
    }
  }
  throw failure;
}

type Listed = Awaited<ReturnType<Client["listTools"]>>["tools"][number];

function toTool({ name, description, inputSchema, annotations }: Listed): McpTool {
  let schema: Record<string, unknown> = { ...inputSchema, type: "object" };
  // A huge schema would be paid for on every step. The server still validates what it is sent.
  if (JSON.stringify(schema).length > MAX_SCHEMA) schema = { type: "object" };
  return {
    name,
    description: (description ?? "").slice(0, MAX_DESCRIPTION),
    inputSchema: schema,
    readOnly: annotations?.readOnlyHint === true && annotations.destructiveHint !== true,
    on: false,
  };
}
