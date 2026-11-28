import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

process.env.NEXUS_DISABLE_LISTEN = "1";

const serverSource = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
const { classifyPaystackTransactionNotFound, getShippingPaymentMinimum } = await import("../server.js");

test("shipping payments enforce Paystack's GHS minimum before initialization", () => {
  assert.equal(getShippingPaymentMinimum(), 0.1);
  assert.match(serverSource, /const belowPaystackMinimum = isShippingPayment && amount < PAYSTACK_MINIMUM_GHS/);
  assert.match(serverSource, /shipping_payment_amount_below_minimum/);

  const minimumPreflight = serverSource.slice(
    serverSource.indexOf("const belowPaystackMinimum"),
    serverSource.indexOf("const requestedProviderReference"),
  );
  assert.match(minimumPreflight, /findOpenPayment\(orderRow\.id, amount, "shipping"\)/);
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

test("shipping initialization preserves authoritative amount and Paystack channel payload", () => {
  assert.match(serverSource, /amount: Math\.round\(amount \* 100\)/);
  assert.match(serverSource, /currency: "GHS"/);
  assert.match(serverSource, /reference: providerReference/);
  assert.match(serverSource, /channels: paymentMethod === "mobile-money" \? \["mobile_money"\] : \["card"\]/);
  assert.match(serverSource, /shippingContext\.accounting\.outstandingShipping/);
});

test("frontend exposes backend payment errors instead of a generic Paystack failure", () => {
  const apiSource = fs.readFileSync(new URL("../src/pages/payment/paystackApi.js", import.meta.url), "utf8");
  assert.match(apiSource, /The payment service is temporarily unavailable/);
  assert.match(apiSource, /Unable to prepare this payment/);
});
