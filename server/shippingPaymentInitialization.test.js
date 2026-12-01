import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

process.env.NEXUS_DISABLE_LISTEN = "1";

const serverSource = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
const recoveryMigration = fs.readFileSync(
  new URL("../supabase/migrations/20261201_0072_shipping_payment_amount_mismatch_recovery.sql", import.meta.url),
  "utf8",
);
const { classifyPaystackTransactionNotFound, getShippingPaymentMinimum } = await import("../server.js");

test("shipping payments enforce Paystack's GHS minimum before initialization", () => {
  assert.equal(getShippingPaymentMinimum(), 0.1);
  assert.match(serverSource, /let belowPaystackMinimum = isShippingPayment && amount < PAYSTACK_MINIMUM_GHS/);
  assert.match(serverSource, /shipping_payment_amount_below_minimum/);

  const minimumPreflight = serverSource.slice(
    serverSource.indexOf("let belowPaystackMinimum"),
    serverSource.indexOf("const requestedProviderReference"),
  );
  assert.match(minimumPreflight, /findOpenShippingPayment\(orderRow\.id\)/);
  assert.doesNotMatch(minimumPreflight, /claimShippingPaymentAttempt/);

  const minimumBranch = serverSource.slice(
    serverSource.indexOf("if (belowPaystackMinimum)"),
    serverSource.indexOf("if (!paymentRow)", serverSource.indexOf("if (belowPaystackMinimum)")),
  );
  assert.doesNotMatch(minimumBranch, /transaction\/initialize/);
});

test("provider reference-not-found responses are classified without treating unknown outcomes as failed", () => {
  assert.equal(
    classifyPaystackTransactionNotFound(
      { status: 404 },
      { status: false, message: "Transaction reference not found" },
    ),
    true,
  );
  assert.equal(
    classifyPaystackTransactionNotFound(
      { status: 500 },
      { status: false, message: "Temporary provider failure" },
    ),
    false,
  );

  const recoveryBranch = serverSource.slice(
    serverSource.indexOf("if (leaseResult.recoveryRequired)"),
    serverSource.indexOf("if (!paymentRow)", serverSource.indexOf("if (leaseResult.recoveryRequired)")),
  );
  assert.match(recoveryBranch, /providerState\.state === "not_found" && belowPaystackMinimum/);
  assert.match(recoveryBranch, /shipping_initialization_unresolved/);
  assert.match(recoveryBranch, /releaseShippingPaymentInitialization\(paymentRow\.id, shippingInitializationLeaseId, true\)/);
});

test("provider verification and initialization use bounded requests and sanitized diagnostics", () => {
  assert.match(serverSource, /transaction\/verify\/\$\{encodeURIComponent\(reference\)\}[\s\S]{0,500}AbortSignal\.timeout\(10_000\)/);
  assert.match(serverSource, /Shipping payment provider verification failed/);
  assert.match(serverSource, /Shipping payment initialization request failed/);
  assert.doesNotMatch(serverSource, /console\.error\([^\n]*paystackSecret/);
});

test("amount mismatches are recovered through a fenced lease and structured errors", () => {
  assert.match(serverSource, /function isShippingPaymentAmountMismatchError/);
  assert.match(serverSource, /Shipping payment attempt claim failed/);
  assert.match(serverSource, /recoverMismatchedShippingPayment\(mismatchedPayment\)/);
  assert.match(serverSource, /buildPaymentReference\(`\$\{orderRow\.order_number\}-shipping`\)/);
  assert.match(serverSource, /The updated shipping payment could not be safely prepared/);
  assert.match(serverSource, /providerState\.state === "not_initialized"/);
  assert.match(serverSource, /\["failed", "cancelled", "abandoned"\]\.includes\(providerState\.state\)/);
  assert.doesNotMatch(serverSource, /providerState\.state === "not_found"[\s\S]{0,120}releaseShippingPaymentInitialization\(paymentRow\.id, recoveryLeaseId, true\)/);
});

test("recovery lease migration is service-role-only and handles initialized checkout attempts", () => {
  assert.match(recoveryMigration, /create or replace function public\.acquire_shipping_payment_recovery_lease\(/);
  assert.match(recoveryMigration, /v_payment\.payment_purpose <> 'shipping'/);
  assert.match(recoveryMigration, /v_payment\.initialization_lease_id <> p_lease_id/);
  assert.match(recoveryMigration, /pg_advisory_xact_lock\(hashtextextended\(v_order_id::text \|\| ':shipping-payment'/);
  assert.match(recoveryMigration, /set initialization_lease_id = p_lease_id/);
  assert.match(recoveryMigration, /grant execute on function public\.acquire_shipping_payment_recovery_lease\(uuid, uuid, integer\) to service_role/);
  assert.match(recoveryMigration, /revoke all on function public\.acquire_shipping_payment_recovery_lease\(uuid, uuid, integer\) from authenticated/);
  assert.match(recoveryMigration, /commit;/);
});

test("shipping initialization preserves authoritative amount and Paystack channel payload", () => {
  assert.match(serverSource, /amount: Math\.round\(amount \* 100\)/);
  assert.match(serverSource, /currency: "GHS"/);
  assert.match(serverSource, /reference: providerReference/);
  assert.match(serverSource, /channels: paymentMethod === "mobile-money" \? \["mobile_money"\] : \["card"\]/);
  assert.match(serverSource, /shippingContext\.accounting\.outstandingShipping/);
  assert.deepEqual([1, 50].map((amount) => Math.round(amount * 100)), [100, 5000]);
});

test("frontend exposes backend payment errors instead of a generic Paystack failure", () => {
  const apiSource = fs.readFileSync(new URL("../src/pages/payment/paystackApi.js", import.meta.url), "utf8");
  assert.match(apiSource, /The payment service is temporarily unavailable/);
  assert.match(apiSource, /Unable to prepare this payment/);
});
