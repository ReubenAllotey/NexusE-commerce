import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMediaDatabase, mediaDatabaseOptions, MEDIA_SCHEMA_SQL } from "./services/mediaDatabase.js";

const env = { DATABASE_URL: "mysql://test%40user:fake%3Apassword@db.example.test:3307/nexus_media" };

test("Hostinger DATABASE_URL is parsed server-side with a bounded pool", () => {
  assert.equal(mediaDatabaseOptions({}), null);
  const config = mediaDatabaseOptions(env);
  assert.equal(config.user, "test@user");
  assert.equal(config.password, "fake:password");
  assert.equal(config.database, "nexus_media");
  assert.equal(config.host, "db.example.test");
  assert.equal(config.port, 3307);
  assert.equal(config.connectionLimit, 5);
  assert.equal(config.multipleStatements, false);
  assert.equal(mediaDatabaseOptions({ ...env, MYSQL_SSL: "true" }).ssl.rejectUnauthorized, true);
  assert.equal(mediaDatabaseOptions({ DATABASE_URL: env.DATABASE_URL + "?ssl-mode=REQUIRED" }).ssl.rejectUnauthorized, true);
  for (const invalid of ["postgres://x:y@localhost/db", "mysql://user:secret@host", env.DATABASE_URL + "?multipleStatements=true", env.DATABASE_URL + "?ssl=false"]) {
    assert.throws(() => mediaDatabaseOptions({ DATABASE_URL: invalid }), { message: "Invalid MySQL media database configuration." });
  }
});

test("optional media configuration never opens a connection at startup", async () => {
  let created = 0;
  const db = createMediaDatabase({ env: {}, createPool: () => { created++; throw Error("unexpected"); } });
  assert.equal(created, 0);
  assert.equal((await db.status()).code, "media_not_configured");
  assert.equal(created, 0);
});

test("schema initialization is explicit, reusable and idempotent", async () => {
  const queries = [];
  let created = 0;
  let closed = 0;
  let table = false;
  const db = createMediaDatabase({ env, createPool: () => {
    created++;
    return { async query({ sql }) {
      queries.push(sql);
      if (sql === MEDIA_SCHEMA_SQL) table = true;
      else if (sql !== "SELECT 1" && !table) throw Error("table missing");
    }, async end() { closed++; } };
  } });
  assert.equal(created, 0);
  assert.equal((await db.status()).code, "media_schema_unavailable");
  assert.equal(queries.some(q => q.startsWith("CREATE")), false);
  assert.deepEqual(await db.initialize(), { ok: true, configured: true, connected: true, schemaReady: true });
  assert.equal((await db.initialize()).ok, true);
  assert.equal(created, 1);
  assert.match(MEDIA_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS/);
  assert.match(MEDIA_SCHEMA_SQL, /content MEDIUMBLOB NOT NULL/);
  assert.match(MEDIA_SCHEMA_SQL, /PRIMARY KEY \(asset_id\)/);
  assert.equal(readFileSync(new URL("../docs/mysql-media-schema.sql", import.meta.url), "utf8"), MEDIA_SCHEMA_SQL + ";\n");
  await db.close();
  assert.equal(closed, 1);
});

test("connection errors never disclose credentials", async () => {
  const db = createMediaDatabase({ env, createPool: () => ({ query: async () => { throw Error(env.DATABASE_URL); } }) });
  const status = await db.status();
  assert.equal(status.code, "media_connection_failed");
  assert.equal(status.connected, false);
  assert.doesNotMatch(JSON.stringify(status), /fake|password|db\.example/);
});

test("media status is admin-only and non-cacheable", () => {
  const src = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const route = src.slice(src.indexOf('if (pathname === "/api/admin/media/status"'), src.indexOf('if (pathname === "/api/runtime/database-reset-mode"'));
  assert.match(route, /getActiveAdminForRequest\(req\)/);
  assert.match(route, /if \(!admin.ok\) return sendJson/);
  assert.match(route, /mediaDatabase.status\(\)/);
  assert.match(route, /"Cache-Control": "no-store"/);
});
