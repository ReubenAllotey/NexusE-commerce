import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAYMENT_FILTERS, getOrderPaymentStatus, matchesOrderPaymentFilter } from "../src/pages/Admin/orderPaymentFilters.js";
import { DEFAULT_ORDER_FILTERS, ORDER_FILTER_FIELDS, countActiveOrderFilters, filterAdminOrders } from "../src/pages/Admin/orderFilters.js";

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

test("order filters combine all four criteria with search, preserving newest-first ordering", () => {
  const matching = { status: "processing", orderType: "preorder", shipmentType: "sea", paymentStatus: "paid", customerName: "Nexus Customer" };
  const orders = [
    { ...matching, id: "older", createdAt: "2026-12-18" },
    { ...matching, id: "newer", createdAt: "2026-12-19" },
    { ...matching, id: "wrong-shipment", shipmentType: "air" },
    { ...matching, id: "wrong-payment", paymentSummary: { productPaymentStatus: "partial" } },
    { ...matching, id: "wrong-order-type", orderType: "ready_stock" },
    { ...matching, id: "wrong-status", status: "pending_payment" },
    { ...matching, id: "wrong-search", customerName: "Other Customer" },
  ];
  const filters = { status: "processing", orderType: "preorder", shipment: "sea", payment: "paid" };
  assert.deepEqual(filterAdminOrders(orders, "nexus", filters).map(({ id }) => id), ["newer", "older"]);
  assert.equal(filterAdminOrders(orders, "", DEFAULT_ORDER_FILTERS).length, orders.length);
  assert.equal(filterAdminOrders(orders, "nexus", DEFAULT_ORDER_FILTERS).length, orders.length - 1);
  assert.equal(orders[0].id, "older");
});

test("active filter count tracks each non-default criterion and resets to zero", () => {
  assert.equal(countActiveOrderFilters(DEFAULT_ORDER_FILTERS), 0);
  assert.equal(countActiveOrderFilters({ ...DEFAULT_ORDER_FILTERS, payment: "partial", shipment: "air" }), 2);
  assert.equal(countActiveOrderFilters({ status: "pending", orderType: "preorder", payment: "paid", shipment: "sea" }), 4);
  assert.deepEqual(ORDER_FILTER_FIELDS.map(({ key }) => key), ["status", "orderType", "payment", "shipment"]);
});

test("Orders page keeps draft edits separate until apply and resets both filter states", () => {
  const source = readFileSync(new URL("../src/pages/Admin/AdminOrdersPage.jsx", import.meta.url), "utf8");
  assert.match(source, /filterAdminOrders\(orders, query, appliedFilters\)/);
  assert.match(source, /if \(!isFilterMenuOpen\) setDraftFilters\(appliedFilters\)/);
  assert.match(source, /setAppliedFilters\(draftFilters\)/);
  assert.match(source, /setDraftFilters\(DEFAULT_ORDER_FILTERS\);\s+setAppliedFilters\(DEFAULT_ORDER_FILTERS\)/);
  assert.match(source, /ORDER_FILTER_FIELDS\.map/);
  assert.match(source, /value=\{draftFilters\[key\]\}/);
  assert.match(source, /onSubmit=\{applyOrderFilters\}/);
  assert.match(source, /onClick=\{resetOrderFilters\}/);
});
