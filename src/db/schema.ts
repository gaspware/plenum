import { bigint, bigserial, index, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

const id = () => uuid().primaryKey().defaultRandom();
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum("user_role", ["owner", "member"]);
export const agentSlot = pgEnum("agent_slot", ["orchestrator", "scout", "builder", "reviewer"]);

export const users = pgTable("users", {
  id: id(),
  githubId: bigint({ mode: "number" }).notNull().unique(),
  login: text().notNull(),
  role: userRole().notNull().default("member"),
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

/** GitHub users who are not on the allowlist, waiting for or given the owner's approval. */
export const accessRequests = pgTable("access_requests", {
  githubId: bigint({ mode: "number" }).primaryKey(),
  login: text().notNull(),
  approvedAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
});

export const projects = pgTable("projects", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  repository: text().notNull(),
  baseBranch: text().notNull(),
  workingBranch: text().notNull(),
  createdAt: createdAt(),
});

export const agentSettings = pgTable(
  "agent_settings",
  {
    id: id(),
    projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
    slot: agentSlot().notNull(),
    name: text().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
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

export const conversations = pgTable("conversations", {
  id: id(),
  projectId: uuid().notNull().references(() => projects.id, { onDelete: "cascade" }),
  title: text().notNull(),
  createdAt: createdAt(),
});

export const plans = pgTable("plans", {
  id: id(),
  conversationId: uuid().notNull().references(() => conversations.id, { onDelete: "cascade" }),
  content: text().notNull(),
  createdAt: createdAt(),
});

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
