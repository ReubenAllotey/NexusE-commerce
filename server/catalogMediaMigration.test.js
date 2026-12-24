import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { catalogMediaInventory, migrateCatalogMediaBatch } from "./services/catalogMediaMigration.js";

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
