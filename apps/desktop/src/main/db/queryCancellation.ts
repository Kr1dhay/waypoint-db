// Registry of in-flight queries' AbortControllers, keyed by a queryId the
// renderer generates per run. db:runQuery (ipc.ts) is a pending invoke() for
// the whole lifetime of the query, so the fire-and-forget db:cancelQuery
// message — sent while that promise is still unresolved — has to reach it
// through a side channel rather than a second argument on the same call.
// Same shape as ipc.ts's pendingApprovals map for ai:approveSql, for the same
// reason.
const controllers = new Map<string, AbortController>();

export function registerQuery(queryId: string): AbortSignal {
  const controller = new AbortController();
  controllers.set(queryId, controller);
  return controller.signal;
}

// Always pair with a `finally` at the call site — an uncleared entry would
// sit in this map for the rest of the app's lifetime.
export function unregisterQuery(queryId: string): void {
  controllers.delete(queryId);
}

export function cancelQuery(queryId: string): void {
  controllers.get(queryId)?.abort();
}
