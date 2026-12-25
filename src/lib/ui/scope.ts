/** Points a panel's request at a task's checkout. An empty scope is the project's first checkout. */
export const scoped = (url: string, scope: string) =>
  scope ? `${url}${url.includes("?") ? "&" : "?"}conversation=${scope}` : url;

/** The same for one of the project's further repositories. An empty folder is the main one. */
export const inRepo = (url: string, repo: string) =>
  repo ? `${url}${url.includes("?") ? "&" : "?"}repo=${encodeURIComponent(repo)}` : url;
