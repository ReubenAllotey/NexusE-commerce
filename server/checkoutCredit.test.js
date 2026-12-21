import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estimateCheckoutCreditMinor } from "../src/shared/checkoutCredit.js";

const groups = [{subtotal: 10000, shipping: 5000}];
test("credit can exceed the product subtotal when shipping is payable now", () => {
  assert.equal(estimateCheckoutCreditMinor(groups, "pay_now", 0, 12000), 12000);
  assert.equal(15000 - estimateCheckoutCreditMinor(groups, "pay_now", 0, 12000), 3000);
});
test("shipping paid later is excluded and the remaining credit stays available", () => {
  assert.equal(estimateCheckoutCreditMinor(groups, "pay_later", 0, 12000), 9990);
  assert.equal(12000 - estimateCheckoutCreditMinor(groups, "pay_later", 0, 12000), 2010);
});
test("coupon is deducted first; preserve the minimum payable and never consume excess credit", () => {
  assert.equal(estimateCheckoutCreditMinor(groups, "pay_now", 2000, 15000), 12990);
  assert.equal(estimateCheckoutCreditMinor(groups, "pay_later", 2000, 15000), 7990);
  assert.equal(estimateCheckoutCreditMinor(groups, "pay_now", 2000, 0), 0);
  assert.equal(estimateCheckoutCreditMinor(groups, "pay_now", 2000, 5000), 5000);
});
test("mixed checkout shares one credit balance and retains minimum cash per order", () => {
  const mixed = [{subtotal: 5000, shipping: 3000}, {subtotal: 8000, shipping: 2000}];
  assert.equal(estimateCheckoutCreditMinor(mixed, "pay_now", 1000, 99999), 16980);
  assert.equal(estimateCheckoutCreditMinor(mixed, "pay_later", 1000, 99999), 11980);
  assert.equal(estimateCheckoutCreditMinor(mixed, "pay_now", 0, 10000), 10000);
  assert.equal(estimateCheckoutCreditMinor([], "pay_now", 0, 10000), 0);
});
test("database reserves coupon before consuming credit and uses persisted payable amount", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261219_0083_credit_against_checkout_payable.sql", import.meta.url), "utf8");
  assert.match(sql, /pg_catalog.pg_constraint/);
  assert.match(sql, /order_credit_applied>=0andorder_credit_applied<=subtotal/);
  assert.match(sql, /drop constraint %I/);
  assert.match(sql, /Unexpected credit constraint/);
  assert.match(sql, /check \(order_credit_applied >= 0\)/);
  assert.match(sql, /drop trigger orders_apply_purchase_credit/);
  assert.match(sql, /least\(greatest\(v_available,0\), greatest\(round\(v_order.amount_due_now \/ 0.01\)-10,0\)::bigint\)/);
  assert.match(sql, /v_order.user_id is distinct from auth.uid\(\)/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /'order-credit:'\|\|v_order.id::text/);
  assert.match(sql, /private.reserve_checkout_coupon[\s\S]*perform private.apply_credit_to_checkout_order/);
  assert.match(sql, /'amountDueNow',sum\(o.amount_due_now\)/);
  assert.doesNotMatch(sql, /shipping_paid_amount\s*=/);
  assert.match(sql, /revoke all on function private.apply_credit_to_checkout_order\(uuid\) from public,anon,authenticated,service_role/);
});
test("successful linked coupon or credit checkout settles both orders and reports allocated cash", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(server, /discountedGroup = orderRows.some\(order=>order.coupon_redemption_id \|\| Number\(order.order_credit_applied\)>0\)/);
  assert.match(server, /discountedGroupPaid = \(discountedGroup \|\| guestGroup\) && groupPaidMinor>=groupDueMinor/);
  assert.match(server, /!discountedGroupPaid && orderAmountDue > verifiedOrderPayments/);
  assert.match(server, /discountGroups.get\(order.checkout_group_id\)/);
  assert.match(server, /orderPaymentStatus === "paid" && order.shipping_payment_mode === "pay_now"/);
});
