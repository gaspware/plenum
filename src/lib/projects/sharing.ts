/** Who besides the owner may use a project. */
import { and, asc, eq, ne } from "drizzle-orm";

import type { Db } from "@/db";
import { projectMembers, projects, runners, users } from "@/db/schema";
import { findOwnProject } from "@/lib/agents/project";
import { canReachRepositories } from "@/lib/repositories";

export type MemberRole = "viewer" | "editor";
export type ProjectRole = MemberRole | "owner";

const RANK: Record<ProjectRole, number> = { viewer: 0, editor: 1, owner: 2 };

/**
 * The project, if this user has at least the role `need`. Its `userId` stays the owner's:
 * runs by editors use the owner's model keys, limits and code host account.
 */
export async function findProject(db: Db, id: string, userId: string, need: ProjectRole) {
  const own = await findOwnProject(db, id, userId);
  if (own) return { ...own, role: "owner" as ProjectRole };
  if (need === "owner" || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db.select({ project: projects, role: projectMembers.role }).from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(and(eq(projectMembers.projectId, id), eq(projectMembers.userId, userId)));
  if (!row || RANK[row.role] < RANK[need]) return null;
  // On the owner's own computer, members only look unless the owner lets them run things there.
  if (need === "editor" && !(await membersMayRun(db, row.project))) return null;
  // The checkouts hold every repository's code, so a member needs their own access to the further ones.
  if (!(await canReachRepositories(db, row.project, userId))) return null;
  return { ...row.project, role: row.role as ProjectRole };
}

export async function membersMayRun(db: Db, { runnerId, docker }: { runnerId: string | null; docker: boolean }) {
  if (!runnerId) return true;
  // With Docker on, what runs there can reach the computer itself: that is for its owner alone.
  if (docker) return false;
  const [runner] = await db.select({ allowed: runners.allowMembers }).from(runners).where(eq(runners.id, runnerId));
  return Boolean(runner?.allowed);
}

export function listSharedProjects(db: Db, userId: string) {
  return db.select({ id: projects.id, repository: projects.repository, kind: projects.kind, role: projectMembers.role }).from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(eq(projectMembers.userId, userId)).orderBy(asc(projects.repository));
}

export function listMembers(db: Db, projectId: string) {
  return db.select({
    userId: users.id, login: users.login, email: users.email, emailVerifiedAt: users.emailVerifiedAt, role: projectMembers.role,
  })
    .from(projectMembers).innerJoin(users, eq(users.id, projectMembers.userId))
    .where(eq(projectMembers.projectId, projectId)).orderBy(asc(users.login));
}

/** Everyone on this server the project could be shared with. */
export function listPeople(db: Db, ownerId: string) {
  return db.select({ id: users.id, login: users.login, email: users.email, emailVerifiedAt: users.emailVerifiedAt }).from(users)
    .where(ne(users.id, ownerId)).orderBy(asc(users.login));
}

export async function setMember(db: Db, project: { id: string; userId: string }, userId: string, role: MemberRole) {
  if (userId === project.userId) return false;
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
  if (!user) return false;
  await db.insert(projectMembers).values({ projectId: project.id, userId, role })
    .onConflictDoUpdate({ target: [projectMembers.projectId, projectMembers.userId], set: { role } });
  return true;
}

export async function removeMember(db: Db, projectId: string, userId: string) {
  await db.delete(projectMembers).where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
}

export const hasEditors = async (db: Db, projectId: string) =>
  (await listMembers(db, projectId)).some((member) => member.role === "editor");
