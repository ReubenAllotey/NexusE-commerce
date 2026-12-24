import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { catalogMediaInventory, migrateCatalogMediaBatch, historicalOrderMediaInventory, migrateHistoricalOrderMediaBatch } from "./services/catalogMediaMigration.js";

const image = "data:image/png;base64,AQID";
const row = { source: "main", row_id: "product-1", image };
const bytes = Buffer.from("verified compressed image");
const asset = { assetId: createHash("sha256").update(bytes).digest("hex"), contentType: "image/webp", byteLength: bytes.length, content: bytes };
function setup(rows, { corrupt = false, changed = false } = {}) {
  const calls = [];
  const client = { rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === "catalog_media_candidates") return { data: rows };
    if (name === "catalog_media_replace") return { data: !changed };
    if (name === "catalog_media_inventory") return { data: [{ source: "main", image_count: 2 }] };
    throw Error("unexpected RPC");
  } };
  const database = {
    storeAsset: async () => calls.push({ name: "store" }),
    getAsset: async () => { calls.push({ name: "read" }); return { content_type: "image/webp", byte_length: bytes.length, content: corrupt ? Buffer.alloc(bytes.length) : bytes }; },
  };
  const optimize = async (input) => { assert.deepEqual(input, Buffer.from([1, 2, 3])); calls.push({ name: "optimize" }); return asset; };
  return { client, database, optimize, calls };
}

test("catalog migration verifies durable bytes before updating image and deduplicates a batch", async () => {
  const context = setup([row, { ...row, source: "gallery", row_id: "image-1" }]);
  const result = await migrateCatalogMediaBatch(context);
  assert.equal(result.migrated, 2);
  assert.deepEqual(context.calls.map(c => c.name), ["catalog_media_candidates", "optimize", "store", "read", "catalog_media_replace", "catalog_media_replace"]);
  const args = context.calls[4].args;
  assert.equal(args.p_original, image);
  assert.equal(args.p_replacement, `/api/media/${asset.assetId}.webp`);
});

test("corrupt storage leaves original unchanged; invalid and historical inputs are never written", async () => {
  const context = setup([row, { ...row, source: "order" }, { ...row, image: "data:image/svg+xml;base64,AAAA" }], { corrupt: true });
  const result = await migrateCatalogMediaBatch(context);
  assert.equal(result.migrated, 0);
  assert.equal(result.failed.length, 3);
  assert.equal(context.calls.some(c => c.name === "catalog_media_replace"), false);
  assert.equal(JSON.stringify(result).includes(image), false);
});

test("concurrent changes are skipped and inventory never reads image bodies", async () => {
  const context = setup([row], { changed: true });
  assert.deepEqual(await catalogMediaInventory(context.client), [{ source: "main", image_count: 2 }]);
  const result = await migrateCatalogMediaBatch(context);
  assert.equal(result.skipped, 1);
  assert.equal(result.migrated, 0);
});

test("migration SQL limits RPCs to service_role, audits successful updates and excludes order items", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261224_0087_catalog_media_migration.sql", import.meta.url), "utf8");
  assert.match(sql, /where id = \$2 and %I = \$3/);
  assert.match(sql, /insert into private.catalog_media_migration_audit/);
  assert.match(sql, /revoke all on function public.catalog_media_replace\(text,uuid,text,text\) from public, anon, authenticated/);
  assert.doesNotMatch(sql, /public\.order_items/);
});

test("pricing-guard failures are reported without exposing raw database text or image data", async () => {
  const context = setup([row]);
  const originalRpc = context.client.rpc;
  context.client.rpc = async (name, args) => {
    if (name === "catalog_media_replace") return { error: { code: "42501", message: image } };
    return originalRpc(name, args);
  };
  const result = await migrateCatalogMediaBatch(context);
  assert.equal(result.migrated, 0);
  assert.match(result.failed[0].reason, /pricing guard/);
  assert.doesNotMatch(JSON.stringify(result), /data:image/);
});

test("combination media migration exception requires an embedded-to-canonical image-only update", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261224_0088_allow_catalog_combination_media_migration.sql", import.meta.url), "utf8");
  assert.match(sql, /if tg_op = 'UPDATE' then/);
  assert.match(sql, /old\.image_url ilike 'data:image\/%'/);
  assert.match(sql, /new\.image_url ~ '\^\/api\/media\//);
  assert.match(sql, /\(to_jsonb\(new\) - 'image_url' - 'updated_at'\)\s*=\s*\(to_jsonb\(old\) - 'image_url' - 'updated_at'\)/);
  assert.match(sql, /CNY-managed variation prices must be changed through the currency pricing workflow/);
  assert.doesNotMatch(sql, /disable trigger/i);
});

test("historical migration uses only fixed order RPCs and verifies snapshot bytes first", async () => {
  const historical = { ...row, source: "order", row_id: "order-item-1" };
  const context = setup([]);
  context.client.rpc = async (name, args) => {
    context.calls.push({ name, args });
    if (name === "historical_order_media_inventory") return { data: [{ source: "order", image_count: 1 }] };
    if (name === "historical_order_media_candidates") return { data: [historical, { ...row, source: "main" }] };
    if (name === "historical_order_media_replace") return { data: true };
    throw Error("unexpected RPC");
  };
  assert.equal((await historicalOrderMediaInventory(context.client))[0].image_count, 1);
  const result = await migrateHistoricalOrderMediaBatch(context);
  assert.equal(result.migrated, 1);
  assert.equal(result.failed.length, 1);
  assert.deepEqual(context.calls.map(c => c.name), [
    "historical_order_media_inventory", "historical_order_media_candidates", "optimize", "store", "read", "historical_order_media_replace",
  ]);
  assert.deepEqual(context.calls.at(-1).args, {
    p_source: "order", p_row_id: "order-item-1", p_original: image, p_replacement: `/api/media/${asset.assetId}.webp`,
  });
});

test("historical storage verification failure does not modify order items", async () => {
  const context = setup([], { corrupt: true });
  context.client.rpc = async (name) => {
    context.calls.push({ name });
    if (name === "historical_order_media_candidates") return { data: [{ ...row, source: "order" }] };
    throw Error("unexpected RPC");
  };
  const result = await migrateHistoricalOrderMediaBatch(context);
  assert.equal(result.migrated, 0);
  assert.match(result.failed[0].reason, /verified/);
  assert.equal(context.calls.some(c => c.name === "historical_order_media_replace"), false);
});

test("historical migration SQL updates only matching image_url and protects recovery records", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261224_0089_historical_order_media_migration.sql", import.meta.url), "utf8");
  assert.match(sql, /update public\.order_items\s+set image_url = p_replacement\s+where id = p_row_id and image_url = p_original/);
  assert.match(sql, /p_source is distinct from 'order'/);
  assert.match(sql, /insert into private\.historical_order_media_migration_audit/);
  assert.match(sql, /alter table private\.historical_order_media_migration_audit enable row level security/);
  assert.match(sql, /revoke all on function public\.historical_order_media_replace\(text,uuid,text,text\) from public, anon, authenticated/);
  assert.doesNotMatch(sql, /update public\.(orders|payments|shipping)/);
  assert.doesNotMatch(sql, /disable trigger/i);
});
