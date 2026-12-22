import { PassThrough } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import { answerQuestion, ChatBusyError, chatState, resetChat, sendMessage, stopChat, type ChatSandbox } from "./chat";

function fake() {
  const streams: PassThrough[] = [];
  const sandbox = {
    ensure: vi.fn(async () => {}),
    chat: vi.fn(async () => {
      streams.push(new PassThrough());
      return streams.at(-1)!;
    }),
    answer: vi.fn(async () => {}),
    stopChat: vi.fn(async () => {}),
  } satisfies ChatSandbox;
  const say = (line: object) => streams.at(-1)!.write(`${JSON.stringify(line)}\n`);
  const end = () => new Promise<void>((done) => streams.at(-1)!.on("close", done).end());
  return { sandbox, say, end };
}

const tick = () => new Promise((done) => setImmediate(done));

describe("Claude Code chat", () => {
  it("asks before a tool runs, and resumes the conversation", async () => {
    const { sandbox, say, end } = fake();
    await sendMessage(sandbox, "claude:a", "run the tests");
    await expect(sendMessage(sandbox, "claude:a", "again")).rejects.toThrow(ChatBusyError);
    say({ type: "system", session_id: "s1" });
    say({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "npm test" } }] } });
    say({ type: "plenum_permission", id: "/tmp/q1", tool: "Bash", input: { command: "npm test" } });
    await tick();
    expect(chatState("claude:a").questions).toEqual([{ id: "/tmp/q1", tool: "Bash", detail: "npm test" }]);
    expect(await answerQuestion(sandbox, "claude:a", "/etc/passwd", true)).toBe(false);
    expect(await answerQuestion(sandbox, "claude:a", "/tmp/q1", true)).toBe(true);
    expect(sandbox.answer).toHaveBeenCalledExactlyOnceWith("claude:a", "/tmp/q1", true);
    say({ type: "assistant", message: { content: [{ type: "text", text: "Passed." }] } });
    await end();
    expect(chatState("claude:a")).toMatchObject({ running: false, questions: [] });
    expect(chatState("claude:a").entries.map((e) => e.kind)).toEqual(["user", "tool", "text"]);

    await sendMessage(sandbox, "claude:a", "thanks");
    expect(sandbox.chat).toHaveBeenLastCalledWith("claude:a", "s1", "thanks", []);
    await end();
    resetChat("claude:a");
    expect(chatState("claude:a").entries).toEqual([]);
  });

  it("shows why it failed, but not after a stop", async () => {
    const { sandbox, say, end } = fake();
    await sendMessage(sandbox, "claude:b", "hello");
    say({ type: "result", is_error: true, result: "Not logged in · Please run /login" });
    say({ type: "plenum_exit", code: 1, error: "" });
    await end();
    expect(chatState("claude:b").entries.slice(1)).toEqual([{ kind: "error", text: "Not logged in · Please run /login" }]);

    await sendMessage(sandbox, "claude:b", "hello");
    await stopChat(sandbox, "claude:b");
    say({ type: "plenum_exit", code: 1, error: "" });
    await end();
    expect(chatState("claude:b").entries.at(-1)?.kind).toBe("user");
  });
});
