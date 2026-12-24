// Records aggregate transport statistics only. No URL paths, query values,
// headers (except response length), tokens, bodies or user identifiers.
export function createRequestDiagnostics({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const totals = new Map();
  const startedAt = now();

  function bucket(input, init) {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input?.url;
    let service = "other";
    try {
      const path = new URL(url).pathname;
      if (path.startsWith("/rest/v1/rpc/")) service = "rpc";
      else if (path.startsWith("/rest/v1/")) service = "database";
      else if (path.startsWith("/auth/v1/")) service = "auth";
      else if (path.startsWith("/storage/v1/")) service = "storage";
      else if (path.startsWith("/functions/v1/")) service = "functions";
    } catch { /* Keep unknown URLs in the fixed other bucket. */ }
    const method = String(init?.method ?? input?.method ?? "GET").toUpperCase();
    return `${service}:${["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"].includes(method) ? method : "OTHER"}`;
  }

  async function measuredFetch(input, init) {
    const key = bucket(input, init);
    const row = totals.get(key) ?? { requests: 0, failures: 0, knownResponseBytes: 0, responsesWithLength: 0, durationMs: 0 };
    totals.set(key, row);
    row.requests += 1;
    const start = now();
    try {
      const response = await fetchImpl(input, init);
      if (!response.ok) row.failures += 1;
      const rawLength = response.headers?.get("content-length");
      if (rawLength != null && /^\d+$/.test(rawLength)) {
        row.knownResponseBytes += Number(rawLength);
        row.responsesWithLength += 1;
      }
      return response;
    } catch (error) {
      row.failures += 1;
      throw error;
    } finally {
      row.durationMs += Math.max(0, now() - start);
    }
  }

  const snapshot = () => ({
    startedAt: new Date(startedAt).toISOString(),
    requests: [...totals.values()].reduce((sum, row) => sum + row.requests, 0),
    buckets: Object.fromEntries([...totals].map(([key, row]) => [key, { ...row }])),
  });
  return { fetch: measuredFetch, snapshot };
}
