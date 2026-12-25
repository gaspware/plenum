/**
 * What another app shared into the installed Plenum. The service worker (app/sw.js) keeps it in the
 * browser's cache until a project is chosen; the chat of that project then takes it into its composer.
 */
export const SHARE_CACHE = "plenum-shared";

export type Shared = { text: string; files: File[]; target?: string };

export async function readShared(): Promise<Shared | null> {
  if (!("caches" in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const about = await cache.match("/shared/text");
  if (!about) return null;
  const { text } = await about.json() as { text: string };
  const files: File[] = [];
  for (let i = 0; ; i++) {
    const image = await cache.match(`/shared/image/${i}`);
    if (!image) break;
    const name = decodeURIComponent(image.headers.get("x-name") ?? "image");
    files.push(new File([await image.blob()], name, { type: image.headers.get("content-type") ?? "" }));
  }
  return { text, files, target: await (await cache.match("/shared/target"))?.text() };
}

export const setShareTarget = async (projectId: string) =>
  (await caches.open(SHARE_CACHE)).put("/shared/target", new Response(projectId));

export const dropShared = () => caches.delete(SHARE_CACHE);

/** What was shared for this project, once. */
export async function takeShared(projectId: string) {
  const shared = await readShared();
  if (shared?.target !== projectId) return null;
  // Only one caller gets it.
  return (await dropShared()) ? shared : null;
}
