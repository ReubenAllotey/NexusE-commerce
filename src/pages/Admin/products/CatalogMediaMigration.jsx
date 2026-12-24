import { useState } from "react";
import { supabase } from "../../../lib/supabaseClient";

const labels = { main: "Main images", gallery: "Gallery images", option: "Variation options", combination: "Variation combinations" };
const endpoint = "/api/admin/media/catalog-migration";

async function request(method) {
  const { data } = await supabase.auth.getSession();
  if (!data?.session?.access_token) throw new Error("Please sign in again.");
  const response = await fetch(endpoint, { method, headers: { Authorization: `Bearer ${data.session.access_token}` } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || "Catalog media migration is unavailable.");
  return result;
}

export default function CatalogMediaMigration({ onComplete }) {
  const [inventory, setInventory] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [batch, setBatch] = useState(null);
  const total = (inventory ?? []).reduce((sum, row) => sum + Number(row.image_count), 0);
  const bytes = (inventory ?? []).reduce((sum, row) => sum + Number(row.embedded_bytes), 0);
  const run = async (method) => {
    setBusy(true);
    setError("");
    try {
      if (method === "POST") {
        const result = await request("POST");
        setBatch(result.batch);
      }
      const result = await request("GET");
      setInventory(result.inventory);
      if (method === "POST" && !result.inventory.length) await onComplete?.();
    } catch (err) {
      setError(err.message);
      // Require a fresh inventory after an uncertain response.
      setInventory(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="admin-products-media-migration">
      <summary>Catalog image migration</summary>
      <p>Move embedded catalog images to Hostinger. Products, prices, inventory and historical orders are not recreated or modified beyond catalog image references.</p>
      <div className="admin-products-media-migration__actions">
        <button type="button" className="admin-products-header__button admin-products-header__button--ghost" disabled={busy} onClick={() => run("GET")}>Check remaining images</button>
        {inventory && total > 0 ? <button type="button" className="admin-products-header__button" disabled={busy} onClick={() => run("POST")}>Migrate next 5 images</button> : null}
      </div>
      {busy ? <p role="status">Working…</p> : null}
      {error ? <p role="alert" className="admin-products-stock-error">{error}</p> : null}
      {inventory ? <div role="status">
        <strong>{total} embedded references remaining · {(bytes / 1048576).toFixed(2)} MB</strong>
        {!total ? <p>Catalog image migration is complete.</p> : <ul>
          {inventory.map((row) => <li key={`${row.source}-${row.deleted}`}>{labels[row.source] ?? row.source} ({row.deleted ? "deleted products" : "current products"}): {row.image_count}</li>)}
        </ul>}
      </div> : null}
      {batch ? <div role="status">
        <p>Last batch: {batch.migrated} migrated, {batch.skipped} changed concurrently, {batch.failed.length} failed.</p>
        {batch.failed.length ? <p>Failed references were left unchanged. If a failure keeps recurring, stop and report it before continuing.</p> : null}
      </div> : null}
    </details>
  );
}
