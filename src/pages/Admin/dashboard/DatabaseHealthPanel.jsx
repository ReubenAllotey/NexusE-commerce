import { useRef, useState } from "react";
import { supabase, getSupabaseRequestDiagnostics } from "../../../lib/supabaseClient";
import { calculateEgressReading, summarizeDiagnostics } from "../../../shared/databaseHealth.js";
import "./databaseHealth.css";

const formatNumber = value => Number(value).toLocaleString("en-GH", { maximumFractionDigits: 1 });
const formatGb = value => Number(value).toLocaleString("en-GH", { maximumFractionDigits: 3 });
const formatTime = value => value ? new Date(value).toLocaleString("en-GH", { timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short" }) : "Not observed";
const workerLabels = { completed: "Cycle completed", failed: "Cycle failed", deferred: "Deferred", disabled: "Disabled", not_observed: "No cycle observed" };
const statusLabels = { normal: "Within allowance", watch: "Watch", high: "High usage", critical: "Critical", exhausted: "Quota exhausted" };

function CountCards({ title, diagnostics }) {
  if (!diagnostics) return null;
  const summary = summarizeDiagnostics(diagnostics);
  return <div className="database-health__counts">
    <h3>{title}</h3>
    <small>Since {formatTime(diagnostics.startedAt)}</small>
    <dl className="database-health__grid">
      <div><dt>Requests</dt><dd>{formatNumber(summary.requests)}</dd></div>
      <div><dt>Failed requests</dt><dd>{formatNumber(summary.failures)} <small>{summary.failureRate == null ? "—" : `(${summary.failureRate.toFixed(1)}%)`}</small></dd></div>
      <div><dt>Known response sizes</dt><dd>{summary.responsesWithLength ? `${formatNumber(summary.knownResponseBytes / 1024)} KB` : "Unavailable"}</dd><small>{summary.responsesWithLength} response lengths reported</small></div>
    </dl>
    <details className="database-health__details">
      <summary>Requests by service and method</summary>
      {Object.entries(diagnostics.buckets ?? {}).length ? <div className="database-health__rows">
        {Object.entries(diagnostics.buckets).map(([key, value]) => <div key={key}>
          <strong>{key.replace(":", " · ")}</strong><span>{value.requests} requests · {value.failures} failed</span>
        </div>)}
      </div> : <p>No requests observed.</p>}
    </details>
  </div>;
}

function WorkerCard({ name, worker }) {
  const status = !worker.enabled ? "Disabled" : !worker.configured ? "Configuration missing" : worker.running ? "Running" : workerLabels[worker.lastOutcome] ?? "Unknown";
  const tone = !worker.enabled ? "neutral" : !worker.configured || worker.lastOutcome === "failed" ? "danger" : worker.running || worker.lastOutcome === "completed" ? "good" : "warning";
  return <div className="database-health__worker">
    <h4>{name}</h4><span className={`database-health__badge database-health__badge--${tone}`}>{status}</span>
    <small>Last cycle: {formatTime(worker.lastCycleAt)}</small>
    {worker.lastProcessed != null && <small>Jobs processed: {worker.lastProcessed} (not delivery confirmations)</small>}
  </div>;
}

export default function DatabaseHealthPanel() {
  const [browser, setBrowser] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const [usedGb, setUsedGb] = useState("");
  const [limitGb, setLimitGb] = useState("5");
  const [resetDate, setResetDate] = useState("");
  const [reading, setReading] = useState(null);
  const [readingError, setReadingError] = useState("");

  async function refresh() {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true); setError("");
    setBrowser(getSupabaseRequestDiagnostics());
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (sessionError || !token) throw new Error("Sign in again to view server diagnostics.");
      const response = await fetch("/api/admin/database-health", {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        signal: AbortSignal.timeout(12000),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) throw new Error(response.status === 401 || response.status === 403
        ? "Administrator access could not be verified. Your last snapshot may be outdated."
        : "Server diagnostics are unavailable. Try again later.");
      setSnapshot(result);
    } catch (failure) {
      setError(failure?.name === "TimeoutError" ? "The server did not respond in time." : failure?.message || "Unable to refresh diagnostics.");
    } finally {
      setLoading(false); inFlight.current = false;
    }
  }

  function recordReading(event) {
    event.preventDefault();
    const now = new Date();
    const next = calculateEgressReading({ usedGb, limitGb, resetDate }, now);
    if (!next || next.days <= 0) {
      setReadingError("Enter valid GB amounts and a future billing reset date."); return;
    }
    setReadingError("");
    setReading({ usedGb, limitGb, resetDate, recordedAt: now.toISOString() });
  }

  const quota = reading ? calculateEgressReading(reading) : null;
  const currentSnapshot = snapshot && !error;
  const rest = snapshot?.database?.lastRest;
  const restLabel = !rest ? "Not observed" : rest.outcome === "success" ? "Last request succeeded" : rest.outcome === "transport_error" ? "Last request failed" : `Last request: HTTP ${rest.status}`;
  const checkoutLabel = snapshot?.checkout === "cooldown" ? "Temporarily blocked" : snapshot?.checkout === "unavailable" ? "Unavailable" : "Not blocked";
  return <section className="admin-dashboard-panel database-health" aria-labelledby="database-health-title">
    <header className="admin-dashboard-panel__header database-health__header">
      <div><h2 id="database-health-title">Database Health</h2><p>Monitor request activity, checkout protection and notification workers.</p></div>
      <button type="button" className="admin-button admin-button--primary" onClick={refresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh diagnostics"}</button>
    </header>
    <p className="database-health__muted">Manual refresh only. No background monitoring requests. Server refresh verifies administrator access.</p>
    {error && <p role="alert" className="database-health__error">{error}{snapshot ? " Showing the previous snapshot, not current status." : ""}</p>}
    {snapshot ? <div>
      <p className="database-health__muted" aria-live="polite">{currentSnapshot ? "Snapshot captured" : "Stale snapshot captured"} {formatTime(snapshot.capturedAt)} (Ghana time).</p>
      <div className="database-health__grid database-health__status-grid">
        <div><h3>Database REST</h3><span className={`database-health__badge database-health__badge--${rest?.outcome === "success" ? "good" : rest ? "warning" : "neutral"}`}>{restLabel}</span><small>Last successful response: {formatTime(snapshot.database.lastSuccessAt)}</small></div>
        <div><h3>Checkout protection</h3><span className={`database-health__badge database-health__badge--${snapshot.checkout === "not_blocked" ? "good" : "danger"}`}>{checkoutLabel}</span><small>{snapshot.database.retryAfterMs > 0 ? `${Math.ceil(snapshot.database.retryAfterMs / 1000)} seconds remaining at capture` : "Not a live checkout test."}</small></div>
      </div>
      <h3>Notification workers</h3>
      <div className="database-health__grid"><WorkerCard name="Email & guest follow-up" worker={snapshot.workers.email}/><WorkerCard name="Push notifications" worker={snapshot.workers.push}/></div>
      <CountCards title="Server requests (this process)" diagnostics={snapshot.diagnostics}/>
    </div> : <p className="database-health__empty">Refresh to view server status and request counts.</p>}
    <CountCards title="Browser requests (this tab)" diagnostics={browser}/>
    <p className="database-health__muted">Response lengths are partial transport measurements, not billing egress. Counters reset when the tab or server process restarts.</p>
    <div className="database-health__quota">
      <h3>Supabase egress allowance</h3>
      <p>Copy your current usage and billing reset date from the <a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">Supabase dashboard</a>. No billing API is connected.</p>
      <form className="database-health__form" onSubmit={recordReading}>
        <label>Used (GB)<input type="number" min="0" step="any" value={usedGb} onChange={e => setUsedGb(e.target.value)} required placeholder="e.g. 4.6"/></label>
        <label>Allowance (GB)<input type="number" min="0.01" step="any" value={limitGb} onChange={e => setLimitGb(e.target.value)} required/></label>
        <label>Reset date<input type="date" value={resetDate} onChange={e => setResetDate(e.target.value)} required/></label>
        <button type="submit" className="admin-button admin-button--secondary">Record reading</button>
      </form>
      {readingError && <p role="alert" className="database-health__error">{readingError}</p>}
      {quota && <div className="database-health__reading" aria-live="polite">
        <div className="database-health__reading-head"><strong>{formatGb(quota.used)} / {formatGb(quota.limit)} GB</strong><span className={`database-health__badge database-health__badge--${quota.days <= 0 ? "neutral" : quota.percent >= 95 ? "danger" : quota.percent >= 90 ? "warning" : "good"}`}>{quota.days <= 0 ? "Expired reading" : statusLabels[quota.level]}</span></div>
        <div className="database-health__progress" role="progressbar" aria-label="Manually recorded egress usage" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,quota.percent)}><span style={{width: `${Math.min(100, quota.percent)}%`}} className={quota.percent >= 95 ? "danger" : quota.percent >= 90 ? "warning" : ""}/></div>
        <p>{formatNumber(quota.percent)}% used · {formatNumber(quota.remainingGb * 1000)} MB remaining at reading{quota.days > 0 ? ` · ${formatNumber(quota.dailyMb)} MB/day across ${quota.days} days` : ""}</p>
        <small>Manually recorded {formatTime(reading.recordedAt)}; reset {reading.resetDate}. Reading is retained only on this open panel.</small>
      </div>}
    </div>
  </section>;
}
