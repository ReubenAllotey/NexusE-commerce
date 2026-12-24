// Automatic refresh only; explicit user refreshes bypass the cooldown.
export function createAutomaticRefreshPolicy({ now = Date.now, baseMs = 90_000, maxMs = 360_000 } = {}) {
  let nextAt = 0;
  let startedAt = 0;
  let failures = 0;
  return {
    canRefresh: () => now() >= nextAt,
    started: () => { startedAt = now(); nextAt = startedAt + baseMs; },
    finished: (ok) => {
      failures = ok ? 0 : Math.min(failures + 1, 4);
      nextAt = startedAt + Math.min(baseMs * 2 ** failures, maxMs);
    },
  };
}
