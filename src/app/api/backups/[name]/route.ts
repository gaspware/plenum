import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";

import { getOwner } from "@/lib/auth/current-user";
import { backupPath, deleteBackup } from "@/lib/backups";
import { currentJob, startTest } from "@/lib/backups/jobs";
import { BACKUP_NAME } from "@/lib/backups/names";
import { appUrl } from "@/lib/config";

/** The file's size, or null when there is no such backup. */
const sizeOf = (name: string) =>
  BACKUP_NAME.test(name) ? stat(backupPath(name)).then((s) => s.size, () => null) : null;

export async function GET(_request: Request, { params }: RouteContext<"/api/backups/[name]">) {
  if (!await getOwner()) return new Response("Forbidden", { status: 403 });
  const { name } = await params;
  const size = await sizeOf(name);
  if (size === null) return new Response("Not found", { status: 404 });
  return new Response(Readable.toWeb(createReadStream(backupPath(name))) as ReadableStream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(request: Request, { params }: RouteContext<"/api/backups/[name]">) {
  if (!await getOwner()) return new Response("Forbidden", { status: 403 });
  const { name } = await params;
  if (await sizeOf(name) === null) return new Response("Not found", { status: 404 });
  const action = (await request.formData()).get("action");
  let done = "";
  if (action === "test") {
    if (!startTest(name)) done = "?error=busy";
  } else if (action === "delete") {
    if (currentJob()) done = "?error=busy";
    else {
      await deleteBackup(name);
      done = "?deleted";
    }
  } else return new Response("Unknown action", { status: 400 });
  return NextResponse.redirect(appUrl(`/backups${done}`), 303);
}
