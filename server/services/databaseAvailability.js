// Passive, process-local backoff. No extra Supabase requests or quota assumptions.
export function createDatabaseAvailability({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  let until = 0;
  let failures = 0;
  let lastRest = null;
  let lastSuccessAt = null;
  const retryAfterMs = () => Math.max(0, until - now());

  async function observedFetch(input, init) {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input?.url;
    let isDatabase = false;
    try { isDatabase = new URL(url).pathname.startsWith("/rest/v1/"); } catch { /* unknown */ }
    // Observe actual REST responses; auth rate limits may be user-specific.
    let response;
    try {
      response = await fetchImpl(input, init);
    } catch (error) {
      if (isDatabase) lastRest = { at: new Date(now()).toISOString(), outcome: "transport_error", status: null };
      throw error;
    }
    if (isDatabase) {
      const at = new Date(now()).toISOString();
      lastRest = { at, outcome: response.ok ? "success" : "http_error", status: response.status };
      if (response.ok) lastSuccessAt = at;
      if ([402, 429, 502, 503, 504].includes(response.status)) {
        // Do not extend an active window on every in-flight response.
        if (!retryAfterMs()) {
          failures++;
          const base = response.status === 402 ? 60_000 : 30_000;
          until = now() + Math.min(base * 2 ** Math.min(failures - 1, 4), 300_000);
        }
      } else if (response.ok && !retryAfterMs()) {
        failures = 0;
      }
    }
    return response;
  }

  return {
    fetch: observedFetch, retryAfterMs,
    snapshot: () => ({
      retryAfterMs: retryAfterMs(),
      lastRest: lastRest ? { ...lastRest } : null,
      lastSuccessAt,
    }),
  };
}
