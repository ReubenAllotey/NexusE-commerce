import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAYMENT_FILTERS, getOrderPaymentStatus, matchesOrderPaymentFilter } from "../src/pages/Admin/orderPaymentFilters.js";

test("payment filtering groups paid, partially paid, and unverified order payments", () => {
  const orders = ["paid", "partial", "pending", "failed", "processing", "unpaid"].map(
    (productPaymentStatus) => ({ paymentSummary: { productPaymentStatus } }),
  );
  const matching = (key) => orders.filter((order) => matchesOrderPaymentFilter(order, key));
  assert.deepEqual(PAYMENT_FILTERS.map(({ key }) => key), ["all", "paid", "unpaid", "partial"]);
  assert.equal(matching("all").length, 6);
  assert.deepEqual(matching("paid"), [orders[0]]);
  assert.deepEqual(matching("partial"), [orders[1]]);
  assert.deepEqual(matching("unpaid"), orders.slice(2));
});

test("verified payment summary takes precedence over legacy payment and shipping statuses", () => {
  const order = { paymentStatus: "paid", paymentSummary: { productPaymentStatus: "partial", shippingPaymentStatus: "paid" } };
  assert.equal(getOrderPaymentStatus(order), "partial");
  assert.equal(matchesOrderPaymentFilter(order, "paid"), false);
  assert.equal(matchesOrderPaymentFilter({ paymentStatus: "paid", shippingPaymentStatus: "unpaid" }, "paid"), true);
  assert.equal(matchesOrderPaymentFilter({ paymentStatus: "partially_paid" }, "partial"), true);
  assert.equal(matchesOrderPaymentFilter({ paymentStatus: "successful" }, "paid"), true);
});

test("Orders page applies payment filter with other filters and resets it", () => {
  const source = readFileSync(new URL("../src/pages/Admin/AdminOrdersPage.jsx", import.meta.url), "utf8");
  assert.match(source, /if \(!matchesOrderPaymentFilter\(order, paymentFilter\)\)/);
  assert.match(source, /\[orders, query, statusFilter, orderTypeFilter, shipmentFilter, paymentFilter\]/);
  assert.match(source, /setShipmentFilter\("all"\);\s+setPaymentFilter\("all"\)/);
  assert.match(source, /PAYMENT_FILTERS\.map/);
});
