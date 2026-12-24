/**
 * Keeps a project's windows in step: the workspace and popped-out editors. File changes reach all
 * of them, and a question asked in an editor goes to one workspace showing the same checkout.
 */
import { ASK_AI, FILES_CHANGED } from "./signals";

type Message =
  | { type: "files-changed" }
  | { type: "find-chat"; id: string; scope: string }
  | { type: "chat-here"; id: string; chat: string }
  | { type: "ask"; chat: string; text: string };

/** Marks a change that came from another window, so it is not sent back. */
const REMOTE = "remote";
const ANSWER_MS = 700;

/** Not crypto.randomUUID, which a browser lacks over plain http on any host but localhost. */
const newId = () => Math.random().toString(36).slice(2);

const channelName = (projectId: string) => `plenum:${projectId}`;

/** `chatScope` is the checkout this window's chat works on; leave it out in a window without chat. */
export function linkWindows(projectId: string, chatScope?: string) {
  const channel = new BroadcastChannel(channelName(projectId));
  const self = newId();
  const send = (message: Message) => channel.postMessage(message);
  const changed = (event: Event) => {
    if ((event as CustomEvent).detail !== REMOTE) send({ type: "files-changed" });
  };
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.type === "files-changed") {
      window.dispatchEvent(new CustomEvent(FILES_CHANGED, { detail: REMOTE }));
    } else if (chatScope === undefined) {
      return;
    } else if (data.type === "find-chat" && data.scope === chatScope) {
      send({ type: "chat-here", id: data.id, chat: self });
    } else if (data.type === "ask" && data.chat === self) {
      window.dispatchEvent(new CustomEvent(ASK_AI, { detail: data.text }));
    }
  };
  window.addEventListener(FILES_CHANGED, changed);
  return () => {
    window.removeEventListener(FILES_CHANGED, changed);
    channel.close();
  };
}

/** Sends a question to the first workspace that answers. False when none shows this checkout. */
export function askOtherWindow(projectId: string, scope: string, text: string) {
  const channel = new BroadcastChannel(channelName(projectId));
  const id = newId();
  return new Promise<boolean>((resolve) => {
    const done = (sent: boolean) => {
      clearTimeout(timer);
      channel.close();
      resolve(sent);
    };
    const timer = setTimeout(() => done(false), ANSWER_MS);
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.type !== "chat-here" || data.id !== id) return;
      channel.postMessage({ type: "ask", chat: data.chat, text } satisfies Message);
      done(true);
    };
    channel.postMessage({ type: "find-chat", id, scope } satisfies Message);
  });
}
