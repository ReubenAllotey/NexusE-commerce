import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolveShippingPaymentSelection, validateShippingPaymentAmount } from "../src/shared/shippingPaymentSelection.js";
import { getShippingAccounting, getShippingPaymentLabel } from "../src/shared/shippingPayment.js";
const items = [
  {id:"a",line_shipping:100,shipping_paid_amount:30,shipping_fee_status:"ready"},
  {id:"b",line_shipping:80,shipping_paid_amount:0,shipping_fee_status:"ready"},
  {id:"c",line_shipping:0,shipping_paid_amount:0,shipping_fee_status:"pending"}
];
test("selected item full balance excludes other orders/items and prior payments",()=>{
  assert.equal(resolveShippingPaymentSelection(items,"a","full","").amountMinor,7000);
  assert.equal(resolveShippingPaymentSelection(items,"b","partial","25.50").amountMinor,2550);
  assert.throws(()=>resolveShippingPaymentSelection(items,"not-owned","full",""),/not part/);
  assert.throws(()=>resolveShippingPaymentSelection(items,"c","full",""),/still being calculated/);
  assert.throws(()=>resolveShippingPaymentSelection(items,"","full",""),/still being calculated/);
});
test("partial payment requires valid cent-exact amount and leaves payable remainder",()=>{
  for(const value of ["","0","0.09","-1","70","71","69.95","1.001","1e1"]) assert.throws(()=>validateShippingPaymentAmount("partial",value,7000));
  assert.equal(validateShippingPaymentAmount("partial","0.10",7000),10);
  assert.equal(validateShippingPaymentAmount("partial","69.90",7000),6990);
});
test("partial shipping displays correctly",()=>{
  const accounting=getShippingAccounting({items:items.slice(0,2)});
  assert.equal(accounting.status,"partial");
  assert.equal(getShippingPaymentLabel(accounting.status),"Partially paid");
});
test("new migration binds target to payment, protects ownership and avoids allocating across other lines",()=>{
  const sql=readFileSync(new URL("../supabase/migrations/20261217_0078_item_shipping_payments.sql",import.meta.url),"utf8");
  assert.match(sql,/shipping_order_item_id is distinct from p_item_id/);
  assert.match(sql,/id = p_item_id and order_id = p_order_id for update/);
  assert.match(sql,/v_payment.shipping_order_item_id is null or oi.id = v_payment.shipping_order_item_id/);
  assert.match(sql,/when v_outstanding_shipping > 0 then case when v_paid_shipping > 0 then 'partial'/);
  assert.match(sql,/grant execute on function public.claim_item_shipping_payment_attempt.*to service_role/);
});
test("purchase credit does not mark a shipping fee paid and guarded cancellation is ledger-backed",()=>{
  const sql=readFileSync(new URL("../supabase/migrations/20261217_0079_shipping_credit_to_order_total.sql",import.meta.url),"utf8");
  const apply=sql.slice(sql.indexOf("function private.apply_credit_to_new_order"),sql.indexOf("function private.restore_cancelled_order_credit"));
  assert.match(apply,/new.total-v_apply\/100.0/);
  assert.match(apply,/new.amount_due_now-v_apply\/100.0/);
  assert.doesNotMatch(apply,/shipping_paid_amount\s*=/);
  assert.match(sql,/v_credit_to_apply := 0/);
  assert.match(sql,/order-credit:restore:/);
  assert.match(sql,/payments_guard_restored_purchase_credit/);
});

test("purchase credit migration updates notification wording without recreating the full notification function",()=>{
  const sql=readFileSync(new URL("../supabase/migrations/20261217_0079_shipping_credit_to_order_total.sql",import.meta.url),"utf8");
  assert.match(sql,/pg_get_functiondef\('public[.]create_shipping_fee_adjustment_notification\(uuid\)'::regprocedure\)/);
  assert.match(sql,/It will be deducted from the next eligible order total[.]/);
  assert.doesNotMatch(sql,/return query/i);
});
