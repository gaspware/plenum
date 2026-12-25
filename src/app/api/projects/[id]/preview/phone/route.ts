import { cookies } from "next/headers";
import QRCode from "qrcode";

import { SESSION_COOKIE } from "@/lib/auth/session";
import { previewConfig } from "@/lib/preview/config";
import { phoneKey, phoneUrl } from "@/lib/preview/phone";
import { ownCheckout } from "@/lib/runs/own-project";

/** A QR code that opens the running Expo app in Expo Go. POST, so that no link or image can ask for one. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/preview/phone">) {
  const own = await ownCheckout((await params).id, request, "editor");
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  const config = previewConfig();
  if (!own || !session || "problem" in config) return new Response("Not found", { status: 404 });
  const url = phoneUrl(config.origin, phoneKey({ session, projectId: own.project.id, workspace: own.project.workspace }));
  return Response.json({ url, qr: await QRCode.toDataURL(url, { width: 320, margin: 1 }) },
    { headers: { "cache-control": "no-store" } });
}
