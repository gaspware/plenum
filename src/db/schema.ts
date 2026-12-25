import { sql } from "drizzle-orm";
import { bigint, bigserial, boolean, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { Manifest } from "@/lib/plugins/rules";
import type { DoneRules } from "@/lib/done/rules";
import type { Registry } from "@/lib/packages/rules";
import type { QualityChecks } from "@/lib/quality/rules";
import type { ServiceId } from "@/lib/environment/catalog";
import type { InstructionSettings } from "../lib/agents/instructions";
import type { Provider } from "../lib/agents/models";
import type { Mode } from "@/lib/commands";
import type { DevSetup } from "../lib/devcontainer/rules";
import type { Kind } from "@/lib/memory/rules";
import type { PlanStatus } from "@/lib/plans/rules";
import type { RunStatus as ScheduleStatus } from "../lib/schedules/rules";
import type { McpTool } from "@/lib/mcp/rules";

const id = () => uuid().primaryKey().defaultRandom();
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum("user_role", ["owner", "member"]);
export const runStatus = pgEnum("run_status", ["running", "done", "stopped", "failed"]);
export const agentSlot = pgEnum("agent_slot", ["orchestrator", "scout", "builder", "reviewer"]);

export const users = pgTable("users", {
  id: id(),
  /** Null for someone who has not connected GitHub. */
  githubId: bigint({ mode: "number" }).unique(),
  /** The GitHub username once connected, otherwise a display name. */
  login: text().notNull(),
  role: userRole().notNull().default("member"),
  /** Lowercase. Used to sign in with a password. */
  email: text().unique(),
  /** When someone showed, or the owner said, that `email` is this person's. Sign-in does not depend on it. */
  emailVerifiedAt: timestamp({ withTimezone: true }),
  /** Set by the emergency stop, until this person resumes. An owner's stop covers everyone. */
  stoppedAt: timestamp({ withTimezone: true }),
  /** The interface language. Null follows the browser. */
  locale: text(),
  passwordHash: text(),
  /** Encrypted. Asked for at sign-in once `totpEnabledAt` is set. */
  totpSecret: text(),
  totpEnabledAt: timestamp({ withTimezone: true }),
  /** The last accepted time step, so a code works once. */
  totpLastStep: integer(),
  /** Hashes of the unused two-factor recovery codes. */
  recoveryCodes: jsonb().$type<string[]>(),
  /** The owner invited this person by email, which lets them in whatever the allowlists say. */
  invited: boolean().notNull().default(false),
  createdAt: createdAt(),
});

/** GitLab and Gitea accounts that sign in as a user. They outlive the tokens in `forgeAccounts`. */
export const identities = pgTable(
  "identities",
  {
    provider: text().notNull(),
    externalId: bigint({ mode: "number" }).notNull(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    login: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.externalId] }), unique().on(t.userId, t.provider)],
);

export const passkeys = pgTable("passkeys", {
  /** The credential id, base64url. */
  id: text().primaryKey(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  publicKey: text().notNull(),
  counter: bigint({ mode: "number" }).notNull().default(0),
  transports: jsonb().$type<string[]>(),
  name: text().notNull(),
  lastUsedAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
});

/** One-time links the owner makes: a new email account, or a new password for `userId`. */
export const invites = pgTable("invites", {
  tokenHash: text().primaryKey(),
  email: text().notNull(),
  userId: uuid().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable("sessions", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** Token columns are encrypted with APP_ENCRYPTION_KEY. */
export const githubTokens = pgTable("github_tokens", {
  userId: uuid().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  accessToken: text().notNull(),
  refreshToken: text().notNull(),
  accessExpiresAt: timestamp({ withTimezone: true }).notNull(),
  refreshExpiresAt: timestamp({ withTimezone: true }).notNull(),
});

/**
 * A GitLab or Gitea account a user connected. Token columns are encrypted with APP_ENCRYPTION_KEY.
 */
export const forgeAccounts = pgTable(
  "forge_accounts",
  {
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    forge: text().notNull(),
    externalId: bigint({ mode: "number" }).notNull(),
    login: text().notNull(),
    accessToken: text().notNull(),
    refreshToken: text().notNull(),
    accessExpiresAt: timestamp({ withTimezone: true }).notNull(),
    refreshExpiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  // One Plenum user per account, so that a comment there is one person's.
  (t) => [primaryKey({ columns: [t.userId, t.forge] }), unique().on(t.forge, t.externalId)],
);

/** People who are not on an allowlist, waiting for or given the owner's approval. */
export const accessRequests = pgTable(
  "access_requests",
  {
    provider: text().notNull().default("github"),
    /** The person's id at the provider; the column predates the other providers. */
    externalId: bigint("github_id", { mode: "number" }).notNull(),
    login: text().notNull(),
    approvedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.externalId] })],
);

/** No row means every kind of alert is on, by push only. See lib/alerts. */
export const alertSettings = pgTable("alert_settings", {
  userId: uuid().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  finished: boolean().notNull().default(true),
  failed: boolean().notNull().default(true),
  needsYou: boolean().notNull().default(true),
  /** Null sends no email. */
  email: text(),
  /** "HH:MM" in `summaryTimeZone`. Null sends no morning summary. */
  summaryTime: text(),
  summaryTimeZone: text(),
  summaryNextAt: timestamp({ withTimezone: true }),
});

/** One per browser that turned alerts on. The endpoint is that browser's push address. */
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text().notNull().unique(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  device: text().notNull(),
  createdAt: createdAt(),
});

/** A user's Coolify instance, for one-click deploys. The token is encrypted with APP_ENCRYPTION_KEY. */
export const coolifyConnections = pgTable("coolify_connections", {
  userId: uuid().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  url: text().notNull(),
  token: text().notNull(),
});

/** Ordinary web hosting a project is uploaded to by SFTP. `secret` is encrypted with APP_ENCRYPTION_KEY. */
/** Tokens for publishing packages, encrypted. Only the app reads them; they never reach a sandbox. */
export const registryTokens = pgTable(
  "registry_tokens",
  {
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    registry: text().$type<Registry>().notNull(),
    token: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.registry] })],
);

export const sftpTargets = pgTable("sftp_targets", {
  projectId: uuid().primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  host: text().notNull(),
  port: integer().notNull(),
  username: text().notNull(),
  auth: text().$type<"password" | "key">().notNull(),
  secret: text().notNull(),
  /** The server's key as the user confirmed it; null until then, and nothing is sent. */
  hostKey: text(),
  folder: text().notNull(),
  remoteDir: text().notNull(),
  /** Paths left out, one per line. */
  exclude: text().notNull().default(""),
});

/** Where a user's alerts also go: Slack, Discord or Telegram. See lib/chat. */
export const chatChannels = pgTable(
  "chat_channels",
  {
    /** Part of the address the service calls back. */
    id: id(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    /** JSON with the service's credentials, encrypted with APP_ENCRYPTION_KEY. */
    config: text().notNull(),
    /** Whether messages carry the agent's last words, so that they can be answered. */
    includeMessage: boolean().notNull().default(true),
  },
  (t) => [unique().on(t.userId, t.kind)],
);

export type ProjectKind = "plenum" | "terminal";

/** A computer of a user's own that runs the sandboxes of their projects; see runner/runner.mjs. */
export const runners = pgTable("runners", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text().notNull(),
  tokenHash: text().notNull().unique(),
  /** Whether editors of the owner's shared projects may run things on it. */
  allowMembers: boolean().notNull().default(false),
  /** A removed computer stays listed on its projects until they are moved. */
  revokedAt: timestamp({ withTimezone: true }),
  lastSeenAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
});

export const projects = pgTable("projects", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  repository: text().notNull(),
  /** Where the repository lives: github, gitlab or gitea. */
  forge: text().notNull().default("github"),
  /** "terminal": worked on with a terminal agent (Claude Code) alone, without Plenum's agents. Can be changed; nothing else depends on it. */
  kind: text().$type<ProjectKind>().notNull().default("plenum"),
  baseBranch: text().notNull(),
  workingBranch: text().notNull(),
  /** The project's own branch, which issue mentions return to. Null in projects older than the column. */
  homeBranch: text(),
  /** Null until one is suggested or the user sets one. */
  testCommand: text(),
  /** What starts the app for the live preview, and the port it listens on. */
  previewCommand: text(),
  previewPort: integer(),
  instructions: jsonb().$type<InstructionSettings>().notNull().default({}),
  /** Tried in this order when an agent's model fails. */
  backupModels: jsonb().$type<{ provider: Provider; model: string }[]>().notNull().default([]),
  /** Lets simple delegated tasks run on the first usable of `cheapModels`. */
  autoModels: boolean().notNull().default(false),
  cheapModels: jsonb().$type<{ provider: Provider; model: string }[]>().notNull().default([]),
  autoRepair: boolean().notNull().default(true),
  /** Keeps a checkout for the next task cloned and set up ahead of time. */
  fasterStarts: boolean().notNull().default(false),
  /** Review comments on Plenum's pull requests start runs that commit and push. */
  autopilot: boolean().notNull().default(false),
  /** The Coolify application the Deploy button deploys. */
  coolifyApp: text(),
  /** The last run of the devcontainer.json setup commands. */
  devSetup: jsonb().$type<DevSetup>(),
  /** The sandbox's Docker image. Null for Plenum's own. */
  sandboxImage: text(),
  /** A Docker daemon beside the sandbox. Only on the owner's own computer. */
  docker: boolean().notNull().default(false),
  /** Databases and the like that run beside the sandbox. */
  services: jsonb().$type<ServiceId[]>().notNull().default([]),
  /** The PHP versions the test command runs on. Empty for the sandbox's own only. */
  phpVersions: jsonb().$type<string[]>().notNull().default([]),
  /** Containers have no direct internet, and a new website waits for the owner's approval. */
  networkAsk: boolean().notNull().default(false),
  /** Checks run on the project's pull requests; all off by default. */
  qualityChecks: jsonb().$type<QualityChecks>().notNull().default({}),
    /** What a task that changes files must meet. */
    doneRules: jsonb().$type<DoneRules>().notNull().default({}),
  /** The computer the sandboxes run on. Null for the Plenum server. */
  runnerId: uuid().references(() => runners.id, { onDelete: "set null" }),
  /** Pinned projects are listed first. */
  pinned: boolean().notNull().default(false),
  createdAt: createdAt(),
});

/**
 * Further repositories a project's tasks work on, each cloned to `_repos/<dir>` in every checkout
 * on the checkout's branch. They live on the project's forge.
 */
export const projectRepositories = pgTable(
  "project_repositories",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    repository: text().notNull(),
    dir: text().notNull(),
    /** The repository's default branch when it was added; pull requests go there. */
    baseBranch: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.projectId, t.repository), unique().on(t.projectId, t.dir)],
);

/** Websites a project that asks first has tried to contact, and the answer. */
export const networkHosts = pgTable(
  "network_hosts",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    host: text().notNull(),
    status: text().$type<"pending" | "allowed" | "denied">().notNull().default("pending"),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.projectId, t.host)],
);

export const agentSettings = pgTable(
  "agent_settings",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    slot: agentSlot().notNull(),
    name: text().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    /** Null for the model's own default. */
    effort: text(),
    fast: boolean().notNull().default(false),
  },
  (t) => [unique().on(t.projectId, t.slot)],
);

export const instructionSets = pgTable("instruction_sets", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text().notNull(),
  content: text().notNull(),
  createdAt: createdAt(),
});

/**
 * Where a waiting mention was written. The run starts on the pull request's branch,
 * or for an issue, which has none, on the project's own.
 */
export type PendingPull = {
  installationId: number; repositoryId: number; number: number; branch?: string; replyTo?: number;
  /** Set when the run pushes by itself; `human` when a mention asked for it, which restarts the round count. */
  autopilot?: { human: boolean };
};

/**
 * A checkout of the project on its own branch, with its own sandbox. The project's first
 * checkout has no row: its id is the project's id and its branch is `projects.workingBranch`.
 */
export const workspaces = pgTable(
  "workspaces",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    branch: text().notNull(),
    /** A branch on GitHub to clone, when the checkout continues one. */
    startFrom: text(),
    /** False until the repository has been cloned into its volume. */
    ready: boolean().notNull().default(false),
    /** Prepared ahead of time and not yet taken by a task. */
    spare: boolean().notNull().default(false),
    /** When a spare was ready. Set on a taken one until it has caught up with the repository. */
    preparedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.projectId)],
);

export const conversations = pgTable("conversations", {
  id: id(),
  projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
  title: text().notNull(),
  /** Null uses the project's first checkout. */
  workspaceId: uuid().references(() => workspaces.id, { onDelete: "cascade" }),
  /** Every agent in this conversation runs on this model instead of its own, to compare models. */
  model: jsonb().$type<{ provider: Provider; model: string }>(),
  /** Shared by the conversations that run one task on different models. */
  compareId: uuid(),
  /** A message waiting for the project to be free, from a GitHub mention. */
  pendingMessage: text(),
  pendingPull: jsonb().$type<PendingPull>(),
  createdAt: createdAt(),
});

/**
 * Chat messages sent while the project was busy. `steer` joins the running run at its next step;
 * `next` starts a run of its own. `held` ones wait for the user, after a run that did not finish.
 */
export const queuedMessages = pgTable(
  "queued_messages",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    conversationId: uuid().notNull().references(() => conversations.id, { onDelete: "cascade" }),
    kind: text().$type<"steer" | "next">().notNull(),
    text: text().notNull(),
    mode: text().$type<Mode>().notNull(),
    imageIds: jsonb().$type<string[]>().notNull().default([]),
    held: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.projectId, t.createdAt), index().on(t.conversationId)],
);

/** Images attached to chat messages, already scaled down by the browser. `data` is base64. */
export const messageImages = pgTable(
  "message_images",
  {
    id: id(),
    conversationId: uuid().notNull().references(() => conversations.id, { onDelete: "cascade" }),
    name: text().notNull(),
    mediaType: text().notNull(),
    data: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.conversationId)],
);

export const plans = pgTable("plans", {
  id: id(),
  projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
  /** Kept when its conversation is deleted: finished plans are the record of what was built. */
  conversationId: uuid().references(() => conversations.id, { onDelete: "set null" }),
  title: text().notNull(),
  content: text().notNull(),
  status: text().$type<PlanStatus>().notNull().default("draft"),
  doneSteps: integer().array().notNull().default([]),
  builtAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index().on(t.projectId)]);

/** A short explanation of how a project works, written by a model. */
export const projectGuides = pgTable("project_guides", {
  projectId: uuid().primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  content: text().notNull().default(""),
  /** Rewrite it after changes, at most once a day. */
  auto: boolean().notNull().default(false),
  /** The language it was last written in. */
  locale: text().notNull().default("en"),
  writtenAt: timestamp({ withTimezone: true }),
});

/** A sub-agent's work, kept so that the orchestrator can send it a follow-up. */
export const threads = pgTable("threads", {
  id: id(),
  conversationId: uuid().notNull().references(() => conversations.id, { onDelete: "cascade" }),
  slot: text().$type<"scout" | "builder" | "reviewer">().notNull(),
  /** The custom agent's name. Null for a built-in helper. */
  agent: text(),
  title: text().notNull(),
  messages: jsonb().$type<unknown[]>().notNull().default([]),
  createdAt: createdAt(),
});

/** The tracked text files of a project as the last run left them, so that search needs no sandbox. */
export const indexedFiles = pgTable(
  "indexed_files",
  {
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    path: text().notNull(),
    content: text().notNull(),
    /** The task whose checkout was read. */
    conversationId: uuid().references(() => conversations.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.path] })],
);

export const runEvents = pgTable(
  "run_events",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    conversationId: uuid().notNull().references(() => conversations.id, { onDelete: "cascade" }),
    type: text().notNull(),
    payload: jsonb().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.conversationId, t.id)],
);

/** A user's own model API keys, encrypted with APP_ENCRYPTION_KEY. */
export const modelKeys = pgTable(
  "model_keys",
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    provider: text().notNull(),
    apiKey: text().notNull(),
    /** Only for openai-compatible, whose key may be empty. */
    baseUrl: text(),
    /** Model names the user typed, for APIs that cannot list them. */
    models: text().array().notNull().default([]),
  },
  (t) => [unique().on(t.userId, t.provider)],
);

/** A project's environment variables and secrets. Every value is encrypted with APP_ENCRYPTION_KEY. */
export const projectVariables = pgTable(
  "project_variables",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text().notNull(),
    value: text().notNull(),
    /** A secret is never shown again, and is removed from everything sent to a model. */
    secret: boolean().notNull(),
  },
  (t) => [unique().on(t.projectId, t.name)],
);

/** The key a project's Android builds are signed with. Encrypted with APP_ENCRYPTION_KEY, and never put in a sandbox. */
export const androidKeys = pgTable("android_keys", {
  projectId: uuid().primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  /** The keystore file as base64, and its passwords, together in one encrypted JSON value. */
  secret: text().notNull(),
  alias: text().notNull(),
});

/** What a project remembers between runs. See lib/memory. */
export const projectNotes = pgTable(
  "project_notes",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    kind: text().$type<Kind>().notNull(),
    text: text().notNull(),
    /** The name of the agent that wrote it. Null when the user wrote or last edited it. */
    agent: text(),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.projectId)],
);

/** A remote MCP server a project's agents may use. */
export const mcpServers = pgTable(
  "mcp_servers",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** Short, and part of the tool names the model sees. */
    name: text().notNull(),
    url: text().notNull(),
    transport: text().$type<"http" | "sse">().notNull(),
    /** The header that carries the credential. Null when the server needs none. */
    headerName: text(),
    /** The header's value, encrypted with APP_ENCRYPTION_KEY. */
    secret: text(),
    enabled: boolean().notNull().default(true),
    /** As listed at the last connect, so a run never picks up a changed definition unseen. */
    tools: jsonb().$type<McpTool[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.projectId, t.name)],
);

/** Plugins installed in a project: a description of tools, skills, agents and buttons. */
export const plugins = pgTable(
  "plugins",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text().notNull(),
    /** Where to update from. Null when it was uploaded. */
    source: text(),
    enabled: boolean().notNull().default(true),
    manifest: jsonb().$type<Manifest>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.projectId, t.name)],
);

/** No row means the defaults in lib/agents/budget.ts. */
export const projectLimits = pgTable("project_limits", {
  projectId: uuid().primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  runTokens: integer().notNull(),
  projectTokens: integer().notNull(),
  runUsd: doublePrecision(),
  projectUsd: doublePrecision(),
  maxSteps: integer().notNull(),
  maxSubagentCalls: integer().notNull(),
  ciRepairAttempts: integer().notNull(),
});

/** Snapshot commits of the workspace around a run. See lib/runs/checkpoints.ts. */
export type Checkpoint = {
  branch: string;
  head: string;
  before: string;
  after?: string;
  /** The workspace as it was just before the undo. */
  redo?: string;
  undone?: boolean;
  /** The same for each further repository the run changed, by its folder. */
  repos?: Record<string, { head: string; before: string; after?: string; redo?: string }>;
};

export const runs = pgTable("runs", {
  id: id(),
  projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
  conversationId: uuid().references(() => conversations.id, { onDelete: "cascade" }),
  /** Null is the project's first checkout. */
  workspaceId: uuid().references(() => workspaces.id, { onDelete: "set null" }),
  status: runStatus().notNull().default("done"),
  subagentCalls: integer().notNull().default(0),
  /** Null when the run changed nothing, or can no longer be undone. */
  checkpoint: jsonb().$type<Checkpoint>(),
  /** A limit of this run alone, within the project's, as a schedule sets. */
  maxTokens: integer(),
  maxUsd: doublePrecision(),
  /** The plan this run built, to estimate later ones from. No foreign key: a plan may be deleted. */
  planId: uuid(),
  createdAt: createdAt(),
}, (t) => [
  // One run at a time in each checkout.
  uniqueIndex("runs_running_workspace_index").on(sql`coalesce(${t.workspaceId}, ${t.projectId})`).where(sql`${t.status} = 'running'`),
]);

/**
 * How each run turned out, for the model scorecard. No foreign keys, like `modelUsage`: what was
 * deleted still counts.
 */
export const runScores = pgTable("run_scores", {
  runId: uuid().primaryKey(),
  status: runStatus().notNull(),
  /** Whether the run changed files. */
  changed: boolean().notNull(),
  /** Its changes were undone or discarded. */
  dropped: boolean().notNull().default(false),
  /** Set once a comparison it was part of is decided. */
  won: boolean(),
});

export type ReviewFinding = {
  id: number;
  path: string;
  /** In the new version of the file. */
  line: number;
  severity: "bug" | "risk" | "suggestion";
  title: string;
  detail: string;
  status: "open" | "sent" | "dismissed";
};

/** The latest AI review of each checkout's uncommitted changes. */
export const reviews = pgTable("reviews", {
  id: id(),
  projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
  /** Null is the project's first checkout. */
  workspaceId: uuid().references(() => workspaces.id, { onDelete: "cascade" }),
  /** Of the diff that was read, to tell when the review is out of date. */
  diffHash: text().notNull(),
  model: text().notNull(),
  summary: text().notNull(),
  findings: jsonb().$type<ReviewFinding[]>().notNull(),
  /** Files left out because the diff was too long. */
  skipped: jsonb().$type<string[]>().notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("reviews_checkout_index").on(sql`coalesce(${t.workspaceId}, ${t.projectId})`)]);

/**
 * One row per model call. Written with estimates before the call, then settled. Kept after its project is
 * deleted, so that deleting one does not free up the monthly cap; hence no project or run foreign key.
 */
export const modelUsage = pgTable(
  "model_usage",
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid().notNull(),
    repository: text().notNull(),
    runId: uuid().notNull(),
    slot: agentSlot().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    inputTokens: integer().notNull(),
    outputTokens: integer().notNull(),
    /** Null when the model has no price; the call then counts against token budgets only. */
    costUsd: doublePrecision(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.projectId), index().on(t.runId), index().on(t.userId, t.createdAt)],
);

/** Monthly caps over all of a user's projects. No row or null means no cap. */
export const accountLimits = pgTable("account_limits", {
  userId: uuid().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  monthlyUsd: doublePrecision(),
  monthlyTokens: bigint({ mode: "number" }),
});

/** What the server's owner allows a member. No row or null means no limit. Members cannot change these. */
export const memberLimits = pgTable("member_limits", {
  userId: uuid().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  monthlyUsd: doublePrecision(),
  monthlyTokens: bigint({ mode: "number" }),
  /** How many of the member's tasks may run at once. */
  maxTasks: integer(),
});

export const auditType = pgEnum("audit_type", ["run", "commit", "push", "pull_request", "ci_repair", "schedule", "deploy", "chat_reply", "release", "test_link", "token", "key", "sign", "stop"]);

/** Kept after its project is deleted, so the project is not a foreign key. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Null for what concerns the account and no project, as a model key does. */
    projectId: uuid(),
    repository: text().notNull().default(""),
    /** Who or what did it: a person's login, a schedule, an API token. Empty in older entries. */
    actor: text().notNull().default(""),
    type: auditType().notNull(),
    detail: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.id)],
);

/** Commits Plenum pushed. CI failures on any other commit are only shown. */
export const agentCommits = pgTable(
  "agent_commits",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    sha: text().notNull(),
    branch: text().notNull(),
    pullRequest: text(),
    /** How many automatic repairs led to this commit. A commit the user pushes starts at 0. */
    attempt: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.projectId, t.sha)],
);

/**
 * One row per failing commit, so one failure starts at most one repair. `external` commits are not ours;
 * `pending` waits for the project to be free; `pushed` waits for CI on the fix; `passed` closes it.
 */
export const ciStatus = pgEnum("ci_status", [
  "external", "pending", "repairing", "pushed", "passed", "stopped", "failed", "off", "limit", "skipped",
]);

export const ciFailures = pgTable(
  "ci_failures",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** The checkout whose branch failed. Null is the project's first. */
    workspaceId: uuid().references(() => workspaces.id, { onDelete: "cascade" }),
    sha: text().notNull(),
    check: text().notNull(),
    conclusion: text().notNull(),
    /** A short description from the event, for when GitHub has no log. */
    detail: text().notNull().default(""),
    status: ciStatus().notNull(),
    /** Why no repair happened. */
    reason: text(),
    repairSha: text(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.projectId, t.sha)],
);

/** Which conversation a sent chat message was about, so a reply to it finds its way back. */
export const chatMessages = pgTable(
  "chat_messages",
  {
    channelId: uuid().notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    messageId: text().notNull(),
    conversationId: uuid().notNull().references(() => conversations.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.messageId] })],
);

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: text().primaryKey(),
  createdAt: createdAt(),
});

/** A task that starts by itself on chosen days. See lib/schedules. */
export const schedules = pgTable(
  "schedules",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text().notNull(),
    prompt: text().notNull(),
    /** Weekdays, 0 for Sunday, and a wall-clock time in `timeZone`. */
    days: jsonb().$type<number[]>().notNull(),
    time: text().notNull(),
    timeZone: text().notNull(),
    enabled: boolean().notNull().default(true),
    /** The user's permission to push the run's branch and open a pull request. */
    openPullRequest: boolean().notNull().default(false),
    /** The run adds tests, and may change nothing else. */
    testsOnly: boolean().notNull().default(false),
    /** A package update: nothing is pushed unless the tests still pass. */
    updatesPackages: boolean().notNull().default(false),
    maxTokens: integer().notNull(),
    maxUsd: doublePrecision(),
    nextRunAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.projectId), index().on(t.nextRunAt)],
);

export const scheduleRuns = pgTable(
  "schedule_runs",
  {
    id: id(),
    scheduleId: uuid().notNull().references(() => schedules.id, { onDelete: "cascade" }),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    dueAt: timestamp({ withTimezone: true }).notNull(),
    status: text().$type<ScheduleStatus>().notNull(),
    reason: text(),
    conversationId: uuid().references(() => conversations.id, { onDelete: "set null" }),
    /** The run's own branch, which its pull request comes from. */
    branch: text(),
    pullRequest: text(),
    createdAt: createdAt(),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique().on(t.scheduleId, t.dueAt),
    index().on(t.status, t.dueAt),
    uniqueIndex("schedule_runs_unfinished_index").on(t.scheduleId).where(sql`${t.status} in ('pending', 'running')`),
  ],
);

/** Requests a user reuses: typed as `/name` in the message box. */
export const savedPrompts = pgTable(
  "saved_prompts",
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    text: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.userId, t.name)],
);

/** The user's own skills, each a SKILL.md. A repository's skills stay in the repository. */
export const skills = pgTable(
  "skills",
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    description: text().notNull(),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.userId, t.name)],
);

/** People the owner shared a project with. The owner has no row. */
export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text().$type<"viewer" | "editor">().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] }), index().on(t.userId)],
);

/** For scripts and other tools. Acts as its user; only the hash of the token is kept. */
export const apiTokens = pgTable("api_tokens", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text().notNull(),
  tokenHash: text().notNull().unique(),
  lastUsedAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
});

/** A read-only public link to a conversation as it was when shared. Deleting the row revokes it. */
export const shareLinks = pgTable(
  "share_links",
  {
    id: id(),
    conversationId: uuid().notNull().references(() => conversations.id, { onDelete: "cascade" }),
    tokenHash: text().notNull().unique(),
    /** Events after this one are not shown. */
    lastEventId: bigint({ mode: "number" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.conversationId)],
);

/** Helpers the user defines. The orchestrator can delegate to them beside the built-in ones. */
export const customAgents = pgTable(
  "custom_agents",
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    description: text().notNull(),
    instructions: text().notNull(),
    /** Null uses the model of the built-in helper it stands in for. */
    model: jsonb().$type<{ provider: Provider; model: string }>(),
    tools: jsonb().$type<string[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.userId, t.name)],
);

/** A user's queue of tasks, which Plenum works through in order. See lib/board. */
export const boardTasks = pgTable(
  "board_tasks",
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    prompt: text().notNull(),
    position: integer().notNull(),
    /** "pending" is queued. */
    status: text().$type<ScheduleStatus>().notNull().default("pending"),
    reason: text(),
    /** The user's permission to push the task's branch and open a pull request. */
    openPullRequest: boolean().notNull().default(false),
    conversationId: uuid().references(() => conversations.id, { onDelete: "set null" }),
    pullRequest: text(),
    /** Started by the project's coordinator: runs whether or not the board is on, and is reported to its chat. */
    coordinator: boolean().notNull().default(false),
    /** When the coordinator's chat was told how it ended. */
    reportedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.userId, t.status, t.position)],
);

/** No row means the queue has never been started. */
export const boards = pgTable("boards", {
  userId: uuid().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  running: boolean().notNull().default(false),
  /** When to begin, as for overnight work. Null begins at once. */
  startsAt: timestamp({ withTimezone: true }),
  /** Why Plenum paused the queue by itself. */
  reason: text(),
});

export type QuickMessage = { role: "user" | "assistant"; content: string };

/** A conversation with a model and no repository. */
export const quickChats = pgTable(
  "quick_chats",
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text().notNull(),
    provider: text().$type<Provider>().notNull(),
    model: text().notNull(),
    messages: jsonb().$type<QuickMessage[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.userId, t.updatedAt)],
);

/** Inbox items the user put away. The key names the exact event, so a new one shows again. */
export const inboxDismissed = pgTable(
  "inbox_dismissed",
  {
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    key: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

/**
 * Lets an app send reports to a project. The key sits in the app's own code, so it is not a secret that
 * is kept: it can only add reports, and the owner can revoke it. See lib/reports.
 */
export const reportKeys = pgTable(
  "report_keys",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text().notNull(),
    key: text().notNull().unique(),
    /** The owner's permission to start a run that proposes a fix for a new error, without being asked. */
    autoFix: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.projectId)],
);

/** One group of like reports. Everything in it was sent by strangers, as far as Plenum knows. */
export const reports = pgTable(
  "reports",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    keyId: uuid().references(() => reportKeys.id, { onDelete: "set null" }),
    kind: text().$type<"bug" | "error">().notNull(),
    fingerprint: text().notNull(),
    message: text().notNull(),
    stack: text().notNull().default(""),
    url: text().notNull().default(""),
    logs: text().notNull().default(""),
    /** Base64 of a PNG or JPEG. */
    screenshot: text(),
    count: integer().notNull().default(1),
    status: text().$type<"new" | "sent" | "dismissed">().notNull().default("new"),
    conversationId: uuid().references(() => conversations.id, { onDelete: "set null" }),
    /** When a run started by itself, for the daily limit. */
    autoRunAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.projectId, t.fingerprint), index().on(t.projectId, t.lastSeenAt)],
);

/** Instructions and variables that apply to all of a user's projects. See lib/account-rules. */
export const accountInstructions = pgTable("account_instructions", {
  userId: uuid().primaryKey().references(() => users.id, { onDelete: "cascade" }),
  content: text().notNull(),
});

export const accountVariables = pgTable(
  "account_variables",
  {
    userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    /** Encrypted with APP_ENCRYPTION_KEY, as in project_variables. */
    value: text().notNull(),
    secret: boolean().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.name] })],
);

/** Text files imported into a project, which agents read when a task calls for them. Untrusted. */
export const projectDocuments = pgTable(
  "project_documents",
  {
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text().notNull(),
    content: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.name] })],
);

export type CoordinatorMessage = { role: "user" | "assistant" | "report"; content: string };

/** A project's one coordinator chat. See lib/coordinator. */
export const coordinatorChats = pgTable("coordinator_chats", {
  projectId: uuid().primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  messages: jsonb().$type<CoordinatorMessage[]>().notNull().default([]),
});

/** A rule drafted from the user's correction. It becomes a project instruction only if the owner accepts it. */
export const ruleSuggestions = pgTable("rule_suggestions", {
  id: id(),
  projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
  text: text().notNull(),
  /** Kept when dismissed, so the same rule is not offered again. */
  dismissed: boolean().notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index().on(t.projectId)]);

/** Lets someone without an account try the app in a checkout, with a password, until it expires. */
export const testLinks = pgTable(
  "test_links",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** The checkout whose app it shows. */
    workspace: text().notNull(),
    tokenHash: text().notNull().unique(),
    passwordHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.projectId)],
);

/** A project's published app, checked on a schedule. */
export const liveApps = pgTable("live_apps", {
  projectId: uuid().primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  url: text().notNull(),
  /** Failed checks in a row. */
  failures: integer().notNull().default(0),
  lastStatus: text(),
  lastCheckedAt: timestamp({ withTimezone: true }),
});

export const appChecks = pgTable(
  "app_checks",
  {
    id: id(),
    projectId: uuid().notNull().references(() => liveApps.projectId, { onDelete: "cascade" }),
    ok: boolean().notNull(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.projectId, t.at)],
);
