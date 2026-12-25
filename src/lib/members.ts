/** The people on this server besides its owner, for the Server page. */
import { asc, eq, gte, sql, and } from "drizzle-orm";

import type { Db } from "@/db";
import { memberLimits, modelUsage, users } from "@/db/schema";
import { monthStart, type MemberLimits } from "@/lib/agents/budget";

export async function listServerMembers(db: Db) {
  const [people, used] = await Promise.all([
    db.select({
      id: users.id, login: users.login, email: users.email, emailVerifiedAt: users.emailVerifiedAt,
      monthlyUsd: memberLimits.monthlyUsd, monthlyTokens: memberLimits.monthlyTokens, maxTasks: memberLimits.maxTasks,
    }).from(users).leftJoin(memberLimits, eq(memberLimits.userId, users.id))
      .where(eq(users.role, "member")).orderBy(asc(users.login)),
    db.select({
      userId: modelUsage.userId,
      costUsd: sql<number>`coalesce(sum(${modelUsage.costUsd}), 0)`.mapWith(Number),
      tokens: sql<number>`coalesce(sum(${modelUsage.inputTokens} + ${modelUsage.outputTokens}), 0)`.mapWith(Number),
    }).from(modelUsage).where(and(gte(modelUsage.createdAt, monthStart()))).groupBy(modelUsage.userId),
  ]);
  return people.map((person) => {
    const month = used.find((u) => u.userId === person.id);
    return { ...person, usedUsd: month?.costUsd ?? 0, usedTokens: month?.tokens ?? 0 };
  });
}

/** Blank means no limit. Null when a value is not usable. */
export function parseMemberLimits(form: FormData): MemberLimits | null {
  const read = (name: string, whole: boolean) => {
    const text = String(form.get(name) ?? "").trim();
    if (!text) return null;
    const value = Number(text);
    const ok = Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
      && (!whole || Number.isInteger(value));
    return ok ? value : NaN;
  };
  const limits = {
    monthlyUsd: read("monthlyUsd", false), monthlyTokens: read("monthlyTokens", true), maxTasks: read("maxTasks", true),
  };
  const bad = Object.values(limits).some(Number.isNaN) || (limits.maxTasks ?? 0) > 1000;
  return bad ? null : limits;
}
