/**
 * The editor's open files: their order and which one shows. In a split view `side` shows beside the
 * active file, and `right` says that the active one, which has the focus, is the right-hand one.
 */
export type Tabs = { paths: string[]; active: string; side?: string; right?: boolean };

export const NO_TABS: Tabs = { paths: [], active: "" };

/** Opens `path` after the active tab, or switches to it. In a split view it fills the focused pane. */
export function openTab(tabs: Tabs, path: string): Tabs {
  const { paths, active, side, right } = tabs;
  // Already in the other pane: move the focus there.
  if (side && path === side) return { paths, active: side, side: active, right: !right };
  if (paths.includes(path)) return { ...tabs, active: path };
  const at = paths.indexOf(active) + 1 || paths.length;
  return { ...tabs, paths: [...paths.slice(0, at), path, ...paths.slice(at)], active: path };
}

/** Puts the active file in a pane of its own on the right, or ends the split. */
export function splitTabs(tabs: Tabs): Tabs {
  const { paths, active, side } = tabs;
  if (side) return { paths, active };
  const at = paths.indexOf(active);
  const other = paths[at - 1] ?? paths[at + 1];
  return other ? { paths, active, side: other, right: true } : tabs;
}

/** Closing the active tab shows its right neighbour, or the left one at the end. */
export function closeTab(tabs: Tabs, path: string): Tabs {
  const { paths, active, side } = tabs;
  const at = paths.indexOf(path);
  if (at < 0) return tabs;
  const left = paths.filter((p) => p !== path);
  // Closing either shown file of a split view leaves the other one alone.
  if (side && path === side) return { paths: left, active };
  if (side && path === active) return { paths: left, active: side };
  return { ...tabs, paths: left, active: active === path ? (left[at] ?? left[at - 1] ?? "") : active };
}

/** Whether `path` is `target` or lies in that folder. */
export const within = (path: string, target: string) => path === target || path.startsWith(`${target}/`);

/** Follows a renamed file or folder. */
export function moveTabs({ paths, active, side, right }: Tabs, from: string, to: string): Tabs {
  const moved = (path: string) => (within(path, from) ? to + path.slice(from.length) : path);
  const next: Tabs = { paths: [...new Set(paths.map(moved))], active: active && moved(active) };
  return side && moved(side) !== next.active ? { ...next, side: moved(side), right } : next;
}

/** File names, with the folder added where two tabs share a name. */
export function tabLabels(paths: string[]) {
  const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  return paths.map((path) => {
    if (paths.filter((other) => name(other) === name(path)).length === 1) return name(path);
    return path.split("/").slice(-2).join("/");
  });
}
