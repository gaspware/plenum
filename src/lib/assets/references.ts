/**
 * What a model file's reference to another file may load: a file beside it in the repository, or its own
 * embedded data. Anything else, such as another site's address, becomes empty.
 */
export function resolveReference(model: string, requested: string, paths: string[], url: (path: string) => string) {
  if (/^(data|blob):/i.test(requested)) return requested;
  const EMPTY = "data:,";
  // Loaders prefix the model's own folder, which here is the asset route's.
  const relative = requested.replace(/^\/api\/projects\/[^/?#]+\//, "");
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|^\//i.test(relative)) return EMPTY;
  let decoded = relative;
  try {
    decoded = decodeURIComponent(relative);
  } catch {}
  const parts = model.split("/").slice(0, -1);
  for (const part of decoded.replaceAll("\\", "/").split("/")) {
    if (part === "..") {
      if (!parts.length) return EMPTY;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  const path = parts.join("/");
  return paths.includes(path) ? url(path) : EMPTY;
}
