import { ownProject } from "@/lib/runs/own-project";
import { deleteSchedule, listSchedules, runNow, saveSchedule, ScheduleError, setEnabled, writeTests } from "@/lib/schedules";
import { parseSchedule } from "@/lib/schedules/rules";
import { kickSchedules } from "@/lib/schedules/runner";

type Context = RouteContext<"/api/projects/[id]/schedules">;
type Own = NonNullable<Awaited<ReturnType<typeof ownProject>>>;

/** Makes a change and answers with the new list. */
async function change({ params }: Context, task: (own: Own) => Promise<unknown>) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  try {
    await task(own);
  } catch (error) {
    if (error instanceof ScheduleError) return new Response(error.message, { status: 400 });
    throw error;
  }
  return Response.json(await listSchedules(own.db, own.project.id));
}

const body = (request: Request) => request.json().catch(() => null);

export function GET(_: Request, context: Context) {
  return change(context, async () => {});
}

/** Adds a schedule, or changes the one with `id`. */
export async function POST(request: Request, context: Context) {
  const sent = await body(request);
  const input = parseSchedule(sent);
  if (typeof input === "string") return new Response(input, { status: 400 });
  const id = typeof sent.id === "string" ? sent.id : undefined;
  return change(context, ({ db, project }) => saveSchedule(db, project, input, id));
}

/** `{ id, enabled }` pauses or resumes; `{ id, run: true }` or `{ writeTests: true }` starts a run now. */
export async function PATCH(request: Request, context: Context) {
  const { id, enabled, run, writeTests: tests } = (await body(request)) ?? {};
  if (tests === true) {
    return change(context, async ({ db, project }) => {
      await writeTests(db, project);
      kickSchedules();
    });
  }
  if (typeof id !== "string" || (run !== true && typeof enabled !== "boolean")) {
    return new Response("Invalid change", { status: 400 });
  }
  return change(context, async ({ db, project }) => {
    if (run !== true) return setEnabled(db, project, id, enabled);
    await runNow(db, project, id);
    kickSchedules();
  });
}

export async function DELETE(request: Request, context: Context) {
  const { id } = (await body(request)) ?? {};
  if (typeof id !== "string") return new Response("Invalid change", { status: 400 });
  return change(context, ({ db, project }) => deleteSchedule(db, project, id));
}
