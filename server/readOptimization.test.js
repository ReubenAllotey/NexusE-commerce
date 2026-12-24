import test from "node:test";
import assert from "node:assert/strict";
import { createReadCache } from "../src/shared/readCache.js";
import { readAllPages, readByIds } from "../src/shared/pagedReads.js";
import { createRequestDiagnostics } from "../src/shared/requestDiagnostics.js";

test("concurrent catalog reads coalesce; cache expires and manual refresh bypasses settled cache", async () => {
  let now = 0;
  let calls = 0;
  const cache = createReadCache({ ttlMs: 30_000, now: () => now });
  const loader = async () => ({ ok: true, products: [++calls] });
  const results = await Promise.all([1, 2, 3].map(() => cache.read("catalog", loader)));
  assert.equal(calls, 1);
  assert.deepEqual(results.map((result) => result.products), [[1], [1], [1]]);
  assert.deepEqual((await cache.read("catalog", loader)).products, [1]);
  now = 30_001;
  assert.deepEqual((await cache.read("catalog", loader)).products, [2]);
  assert.deepEqual((await cache.read("catalog", loader, { force: true })).products, [3]);
});

test("failures are not cached; separate cache keys and invalidation are respected", async () => {
  const cache = createReadCache();
  let calls = 0;
  await cache.read("catalog", async () => ({ ok: false }));
  assert.equal((await cache.read("catalog", async () => ({ ok: true, count: ++calls }))).count, 1);
  assert.equal((await cache.read("admin:deleted", async () => ({ ok: true, count: ++calls }))).count, 2);
  cache.invalidate("auth");
  assert.equal((await cache.read("catalog", async () => ({ ok: true, count: ++calls }))).count, 3);
});

test("invalidating a pending read prevents old data replacing fresh cached data", async () => {
  const cache = createReadCache();
  let resolveOld;
  const old = cache.read("catalog", () => new Promise((resolve) => { resolveOld = resolve; }));
  await Promise.resolve();
  cache.invalidate();
  await cache.read("catalog", async () => ({ value: "fresh" }));
  resolveOld({ value: "old" });
  await old;
  assert.equal((await cache.read("catalog", () => { throw new Error("unexpected"); })).value, "fresh");
});

test("page reads include rows beyond the default cap and bound ID chunks", async () => {
  const source = Array.from({ length: 1_021 }, (_, id) => ({ id }));
  let queries = 0;
  const build = (rows) => ({ range: async (from, to) => {
    queries += 1;
    return { data: rows.slice(from, to + 1), error: null };
  } });
  assert.deepEqual(await readAllPages(() => build(source)), source);
  assert.equal(queries, 6);
  const ids = source.slice(1).map((row) => row.id);
  const result = await readByIds([...ids, ids[0]], (chunk) => {
    assert.ok(chunk.length <= 75);
    return build(source.filter((row) => chunk.includes(row.id)));
  });
  assert.deepEqual(result, source.slice(1));
  await assert.rejects(readAllPages(() => ({ range: async () => ({ error: new Error("denied") }) })), /denied/);
});

test("diagnostics use aggregate categories, preserve response and exclude credentials and query strings", async () => {
  const response = new Response("data", { headers: { "content-length": "4" } });
  const diagnostics = createRequestDiagnostics({ fetchImpl: async () => response });
  assert.equal(await diagnostics.fetch("https://example.test/rest/v1/profiles?email=secret@example.test", {
    headers: { Authorization: "Bearer secret" },
  }), response);
  assert.equal(await response.text(), "data");
  const snapshot = diagnostics.snapshot();
  assert.equal(snapshot.requests, 1);
  assert.equal(snapshot.buckets["database:GET"].knownResponseBytes, 4);
  assert.doesNotMatch(JSON.stringify(snapshot), /secret|profiles|example\.test/);
});

test("auth-scoped cache rejects an old account's in-flight read and never serves it to another account", async () => {
  const { createSessionReadCache } = await import("../src/shared/readCache.js");
  let session = { access_token: "first-synthetic-token" };
  let listener;
  const auth = {
    getSession: async () => ({ data: { session }, error: null }),
    onAuthStateChange: (callback) => { listener = callback; },
  };
  const cache = createSessionReadCache(auth);
  let resolveOld;
  const old = cache.read("catalog", () => new Promise((resolve) => { resolveOld = resolve; }));
  while (!resolveOld) await Promise.resolve();
  session = { access_token: "second-synthetic-token" };
  listener("SIGNED_IN", session);
  const next = await cache.read("catalog", async () => ({ ok: true, records: ["new"] }));
  resolveOld({ ok: true, records: ["old-private"] });
  assert.deepEqual(next.records, ["new"]);
  assert.equal((await old).ok, false);
  assert.deepEqual((await cache.read("catalog", async () => { throw new Error("unexpected read"); })).records, ["new"]);
  session = null;
  listener("SIGNED_OUT", null);
  assert.deepEqual((await cache.read("catalog", async () => ({ ok: true, records: ["guest"] }))).records, ["guest"]);
});
