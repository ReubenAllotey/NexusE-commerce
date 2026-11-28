import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const serverSource = await readFile(new URL("../server.js", import.meta.url), "utf8");
const migrationSource = await readFile(
  new URL("../supabase/migrations/20261130_0071_shipping_payment_notification_coordination_fix.sql", import.meta.url),
  "utf8",
);

test("shipping initialization logs sanitized lease RPC failures", () => {
  assert.match(serverSource, /shipping_initialization_unavailable/);
  assert.match(serverSource, /error\?\.code/);
  assert.match(serverSource, /error\?\.status/);
  assert.match(serverSource, /error\?\.message/);
  assert.doesNotMatch(serverSource, /shippingInitializationLease.*paymentToken/);
});

test("0071 bypasses ordinary payment-status notifications", () => {
  assert.match(migrationSource, /if not v_shipping_request and not v_adjustment_request then\s+return new;/);
  assert.match(migrationSource, /coalesce\(new\.source_type, ''\) <> 'payment_status'/);
  assert.match(migrationSource, /coalesce\(new\.source_key, ''\)/);
  assert.match(migrationSource, /coalesce\(new\.source_key, ''\) = 'shipping-payment-request:'/);
  assert.match(migrationSource, /coalesce\(new\.source_key, ''\) like 'shipping-payment-request:'.*:reminder:%/);
  assert.match(migrationSource, /coalesce\(new\.source_key, ''\) like 'shipping-fee-adjustment:%'/);
});

test("0071 preserves coordination for active shipping notices", () => {
  assert.match(migrationSource, /pg_advisory_xact_lock/);
  assert.match(migrationSource, /d\.status in \('pending', 'processing'\)/);
  assert.match(migrationSource, /using errcode = '40001'/);
  assert.match(migrationSource, /d\.sent_at > clock_timestamp\(\) - interval '48 hours'/);
  assert.match(migrationSource, /revoke all on function private\.coordinate_shipping_payment_notification_insert\(\)/);
});

test("0071 keeps the migration transaction bounded", () => {
  assert.match(migrationSource, /^begin;\s*\r?\n\s*set local lock_timeout = '5s';/);
  assert.match(migrationSource, /set local statement_timeout = '60s';/);
  assert.match(migrationSource, /\r?\ncommit;\s*$/);
});
