/**
 * One writer per project at a time. In memory: the app runs as a single instance.
 * Not re-entrant: do not take a project's lock again inside `task`.
 */
const tails = new Map<string, Promise<unknown>>();

export async function withWriteLock<T>(projectId: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(projectId) ?? Promise.resolve();
  const result = previous.then(task);
  const tail = result.catch(() => {});
  tails.set(projectId, tail);
  try {
    return await result;
  } finally {
    if (tails.get(projectId) === tail) tails.delete(projectId);
  }
}
