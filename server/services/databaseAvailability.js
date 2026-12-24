// Passive, process-local backoff. No extra Supabase requests or quota assumptions.
export function createDatabaseAvailability({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  let until = 0;
  let failures = 0;
  const retryAfterMs = () => Math.max(0, until - now());

  async function observedFetch(input, init) {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input?.url;
    let isDatabase = false;
    try { isDatabase = new URL(url).pathname.startsWith("/rest/v1/"); } catch { /* unknown */ }
    // Observe actual REST responses; auth rate limits may be user-specific.
    const response = await fetchImpl(input, init);
    if (isDatabase) {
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

  return { fetch: observedFetch, retryAfterMs };
}
