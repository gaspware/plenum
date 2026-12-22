/** Model servers on the user's own PC. Safe to import in the browser. */
export const LOCAL_PROVIDERS = ["ollama", "lmstudio"] as const;
export type LocalProvider = (typeof LOCAL_PROVIDERS)[number];

/** The only addresses the page will ever call. */
export const LOCAL_URLS: Record<LocalProvider, string> = {
  ollama: "http://127.0.0.1:11434/v1",
  lmstudio: "http://127.0.0.1:1234/v1",
};

export type LocalModelList = Partial<Record<LocalProvider, string[]>>;

/** What the server asks an open page to do. */
export type RelayMessage =
  | { relay: string }
  | { job: string; provider: LocalProvider; body: string }
  | { cancel: string };

/** What the page sends back about a job, in order. With none of these set it only says "still on it". */
export type RelayReply = { status?: number; chunk?: string; done?: boolean; error?: string };

/** localStorage: looking for local models is off until the user turns it on in this browser. */
export const LOCAL_SETTING = "plenum:local-models";

export const isLocalProvider = (value: string): value is LocalProvider =>
  (LOCAL_PROVIDERS as readonly string[]).includes(value);
