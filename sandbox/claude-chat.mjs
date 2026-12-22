// One message to Claude Code, run by Plenum's chat view: `node claude-chat.mjs <session or ""> <message>`.
// Passes on Claude Code's stream-json lines, and asks Plenum about what it wants permission for.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SELF = process.argv[1];
const ASK_SECONDS = 1800;

if (process.argv[2] === "--ask") {
  // The PermissionRequest hook: leaves the question in a folder and waits for the answer beside it.
  const dir = process.argv[3];
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const { tool_name, tool_input } = JSON.parse(input);
  const id = `${Date.now()}-${process.pid}`;
  writeFileSync(join(dir, `${id}.tmp`), JSON.stringify({ tool: tool_name, input: tool_input }));
  renameSync(join(dir, `${id}.tmp`), join(dir, `${id}.ask`));
  const answer = join(dir, `${id}.answer`);
  while (!existsSync(answer)) await new Promise((done) => setTimeout(done, 300));
  const decision = readFileSync(answer, "utf8") === "allow"
    ? { behavior: "allow" }
    : { behavior: "deny", message: "The user did not allow this." };
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }));
} else {
  const [session, message] = process.argv.slice(2);
  const root = join(tmpdir(), "plenum-claude");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "ask-"));
  const hook = { type: "command", command: `node ${SELF} --ask ${dir}`, timeout: ASK_SECONDS };
  const child = spawn("claude", [
    "-p",
    "--output-format", "stream-json", "--verbose",
    "--permission-mode", "default",
    // The repository's own settings, hooks and MCP servers would run without any question.
    "--setting-sources", "user", "--strict-mcp-config",
    "--settings", JSON.stringify({ hooks: { PermissionRequest: [{ matcher: "*", hooks: [hook] }] } }),
    ...(session ? ["--resume", session] : []),
    "--", message,
  ], { stdio: ["ignore", "pipe", "pipe"] });

  // Whole lines only, so a question never lands inside one of Claude Code's.
  let buffered = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    const lines = (buffered + chunk).split("\n");
    buffered = lines.pop();
    for (const line of lines) process.stdout.write(`${line}\n`);
  });
  let errors = "";
  child.stderr.on("data", (chunk) => (errors = (errors + chunk).slice(-2000)));

  const asked = new Set();
  const watch = setInterval(() => {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".ask") || asked.has(name)) continue;
      asked.add(name);
      const question = JSON.parse(readFileSync(join(dir, name), "utf8"));
      console.log(JSON.stringify({ type: "plenum_permission", id: join(dir, name.slice(0, -4)), ...question }));
    }
  }, 300);
  // The proxy in front of Docker drops a stream that stays silent for 10 minutes.
  const beat = setInterval(() => process.stdout.write("\n"), 240_000);

  const finish = (code, problem) => {
    clearInterval(watch);
    clearInterval(beat);
    rmSync(dir, { recursive: true, force: true });
    console.log(JSON.stringify({ type: "plenum_exit", code, error: code ? (problem ?? errors.trim()) : "" }));
    process.stdout.write("", () => process.exit(0));
  };
  child.on("error", (error) => finish(127, error.message));
  child.on("close", (code) => finish(code ?? 1));
}
