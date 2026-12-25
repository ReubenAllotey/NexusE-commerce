// Passive cycle outcomes, never message contents, recipients, job IDs or secrets.
export function createWorkerActivity({ now = Date.now } = {}) {
  const state = {
    email: { lastCycleAt: null, lastOutcome: "not_observed", lastProcessed: null },
    push: { lastCycleAt: null, lastOutcome: "not_observed", lastProcessed: null },
  };
  return {
    record(kind, outcome, processed = null) {
      if (!Object.hasOwn(state, kind)) return;
      if (!["completed", "failed", "deferred", "disabled"].includes(outcome)) return;
      state[kind] = {
        lastCycleAt: new Date(now()).toISOString(), lastOutcome: outcome,
        lastProcessed: Number.isSafeInteger(processed) && processed >= 0 ? processed : null,
      };
    },
    snapshot: () => ({ email: { ...state.email }, push: { ...state.push } }),
  };
}
