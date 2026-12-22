/** Points a panel's request at a task's checkout. An empty scope is the project's first checkout. */
export const scoped = (url: string, scope: string) =>
  scope ? `${url}${url.includes("?") ? "&" : "?"}conversation=${scope}` : url;
