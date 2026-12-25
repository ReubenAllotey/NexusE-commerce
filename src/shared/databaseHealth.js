export function summarizeDiagnostics(diagnostics) {
  const rows = Object.values(diagnostics?.buckets ?? {});
  const sum = key => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
  const requests = sum("requests");
  const failures = sum("failures");
  return {
    requests, failures, failureRate: requests ? (failures / requests) * 100 : null,
    knownResponseBytes: sum("knownResponseBytes"), responsesWithLength: sum("responsesWithLength"),
  };
}

// Manual readings only; these are not sourced from the application's transport
// counters. Use decimal GB to match the supplied dashboard values.
export function calculateEgressReading({ usedGb, limitGb, resetDate }, now = new Date()) {
  if (usedGb === "" || limitGb === "" || !/^\d{4}-\d{2}-\d{2}$/.test(resetDate)) return null;
  const used = Number(usedGb), limit = Number(limitGb);
  const reset = Date.parse(resetDate + "T00:00:00Z");
  if (!Number.isFinite(reset) || new Date(reset).toISOString().slice(0, 10) !== resetDate) return null;
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (!Number.isFinite(used) || used < 0 || !Number.isFinite(limit) || limit <= 0) return null;
  // A cycle ending today or earlier cannot support a current daily allowance.
  const days = Math.ceil((reset - day) / 86_400_000);
  const percent = Number((100 * used / limit).toFixed(9));
  const remainingGb = Math.max(0, limit - used);
  const level = percent >= 100 ? "exhausted" : percent >= 98 ? "critical" : percent >= 95 ? "high" : percent >= 90 ? "watch" : "normal";
  return { used, limit, percent, remainingGb, days, level, dailyMb: days > 0 ? remainingGb * 1000 / days : null };
}
