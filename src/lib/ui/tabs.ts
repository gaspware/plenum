/** The editor's open files: their order and which one shows. */
export type Tabs = { paths: string[]; active: string };

export const NO_TABS: Tabs = { paths: [], active: "" };

/** Opens `path` after the active tab, or switches to it. */
export function openTab({ paths, active }: Tabs, path: string): Tabs {
  if (paths.includes(path)) return { paths, active: path };
  const at = paths.indexOf(active) + 1 || paths.length;
  return { paths: [...paths.slice(0, at), path, ...paths.slice(at)], active: path };
}

/** Closing the active tab shows its right neighbour, or the left one at the end. */
export function closeTab({ paths, active }: Tabs, path: string): Tabs {
  const at = paths.indexOf(path);
  if (at < 0) return { paths, active };
  const left = paths.filter((p) => p !== path);
  return { paths: left, active: active === path ? (left[at] ?? left[at - 1] ?? "") : active };
}

/** Whether `path` is `target` or lies in that folder. */
export const within = (path: string, target: string) => path === target || path.startsWith(`${target}/`);

/** Follows a renamed file or folder. */
export function moveTabs({ paths, active }: Tabs, from: string, to: string): Tabs {
  const moved = (path: string) => (within(path, from) ? to + path.slice(from.length) : path);
  return { paths: [...new Set(paths.map(moved))], active: active && moved(active) };
}

/** File names, with the folder added where two tabs share a name. */
export function tabLabels(paths: string[]) {
  const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  return paths.map((path) => {
    if (paths.filter((other) => name(other) === name(path)).length === 1) return name(path);
    return path.split("/").slice(-2).join("/");
  });
}
