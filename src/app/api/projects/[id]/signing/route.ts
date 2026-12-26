import { createKey, deleteKey, importKey, keyAlias, loadKey, MAX_KEYSTORE_BYTES, signOutput } from "@/lib/android/signing";
import { recordAudit } from "@/lib/audit";
import { ownCheckout, ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { androidConfig } from "@/sandbox/config";
import { SigningError } from "@/sandbox/signer";
import { msg } from "@/lib/i18n";

/** The owner only: who holds the key can publish updates of the app. */
type Context = RouteContext<"/api/projects/[id]/signing">;

/** Whether there is a key. With `?download`, the keystore and its passwords, for the owner's backup. */
export async function GET(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const download = new URL(request.url).searchParams.get("download");
  if (download === null) {
    return Response.json({ enabled: androidConfig().enabled, alias: await keyAlias(own.db, own.project.id) });
  }
  const key = await loadKey(own.db, own.project.id);
  if (!key) return new Response("Not found", { status: 404 });
  await recordAudit(own.db, own.project, "key", "Downloaded the Android signing key", own.user.login);
  const [name, body] = download === "passwords"
    ? ["passwords.txt", `alias: ${key.alias}\nstore password: ${key.storePassword}\nkey password: ${key.keyPassword}\n`]
    : ["upload-keystore.p12", new Uint8Array(key.data)];
  return new Response(body, {
    headers: {
      "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store", "x-content-type-options": "nosniff",
    },
  });
}

/** `{action: "create"}`, `{action: "import", keystore, alias, storePassword, keyPassword}` or `{action: "sign", path}`. */
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (Number(request.headers.get("content-length")) > MAX_KEYSTORE_BYTES * 2) return new Response("Too large", { status: 413 });
  const own = await ownProject(id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const audit = (type: "key" | "sign", detail: string) => recordAudit(own.db, own.project, type, detail, own.user.login);
  try {
    if (body?.action === "create") {
      await createKey(own.db, own.project.id);
      await audit("key", "Created the Android signing key");
    } else if (body?.action === "import") {
      const [keystore, alias, storePassword, keyPassword] =
        [body.keystore, body.alias, body.storePassword, body.keyPassword].map((v) => (typeof v === "string" ? v : ""));
      await importKey(own.db, own.project.id,
        { data: Buffer.from(keystore, "base64"), alias, storePassword, keyPassword: keyPassword || storePassword });
      await audit("key", "Imported an Android signing key");
    } else if (body?.action === "sign" && typeof body.path === "string") {
      const checkout = await ownCheckout(id, request);
      if (!checkout) return new Response("Not found", { status: 404 });
      const sandbox = new Sandboxes();
      await sandbox.ensure(checkout.project.workspace);
      const path = await signOutput(own.db, sandbox, own.project.id, checkout.project.workspace, body.path);
      await audit("sign", `Signed ${path}`);
      return Response.json({ path });
    } else {
      return new Response("Invalid action", { status: 400 });
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof SigningError) return new Response(error.message, { status: 400 });
    console.error("Signing:", (error as Error).message);
    return new Response(msg("Signing is not available. The server log says why."), { status: 502 });
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  await deleteKey(own.db, own.project.id);
  await recordAudit(own.db, own.project, "key", "Deleted the Android signing key", own.user.login);
  return new Response(null, { status: 204 });
}
