import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../server.js",import.meta.url),"utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261218_0082_coupon_checkout.sql",import.meta.url),"utf8");
const checkout = readFileSync(new URL("../src/pages/payment/payment.jsx",import.meta.url),"utf8");
const migration = name=>sql.slice(sql.indexOf("create function "+name),sql.indexOf("$$;",sql.indexOf("create function "+name)));

test("coupon reservation is serialized and limits account for pending and redeemed uses",()=>{
  const q=migration("private.coupon_quote");
  assert.match(q,/for update/);
  assert.match(q,/state in \('reserved','redeemed'\)/);
  assert.match(q,/customer_email=p_email/);
  assert.match(q,/c.max_uses_per_customer/);
  assert.match(q,/c.max_uses/);
});
test("authoritative product subtotal, discount snapshot and existing credits protect shipping",()=>{
  const q=migration("private.reserve_checkout_coupon");
  assert.match(q,/sum\(subtotal\)/);
  assert.match(q,/is distinct from p_expected_subtotal/);
  assert.match(q,/is distinct from p_expected_discount/);
  assert.match(q,/allocated\/100\.0\+coalesce\(o.order_credit_applied,0\)>o.subtotal/);
  assert.match(q,/total=total-allocated\/100\.0,amount_due_now=amount_due_now-allocated\/100\.0/);
  assert.doesNotMatch(q,/shipping_total\s*=/);
  assert.match(sql,/subtotal \+ v_old_line - order_credit_applied - coupon_discount/);
});
test("guest requires verified email with limited attempts and expires token; signed checkout uses auth email",()=>{
  assert.match(migration("public.verify_coupon_guest_challenge"),/c.attempts>=5/);
  assert.match(migration("public.verify_coupon_guest_challenge"),/interval '30 minutes'/);
  assert.match(migration("public.create_coupon_guest_checkout"),/private.require_coupon_guest_email\(p_email,p_token_hash\)/);
  assert.match(migration("public.create_order_from_cart"),/auth.users where id=auth.uid\(\) and email_confirmed_at is not null/);
  assert.match(src,/createHmac\("sha256", supabaseServiceRoleKey\)/);
  assert.match(src,/crypto.randomInt\(0,1000000\)/);
  assert.match(src,/crypto.randomBytes\(32\)/);
});
test("payment counts once and cannot rotate or compete with a still chargeable coupon reference",()=>{
  const q=migration("private.coupon_payment_guard");
  assert.match(q,/new.payment_purpose<>'order'/);
  assert.match(q,/new.status='successful' and r.state='reserved'/);
  assert.match(q,/new.provider_reference is distinct from old.provider_reference/);
  assert.match(q,/p.payment_purpose='order'/);
  assert.match(q,/r.state='released'/);
  assert.match(sql,/checkout_group_id uuid not null unique/);
});
test("only a verified terminal failed attempt can release a cancelled checkout with payment history",()=>{
  assert.match(src,/data\.data\?\.status!=="failed"/);
  assert.match(migration("public.release_verified_cancelled_coupon"),/actual is distinct from p_verified_payments/);
  assert.match(migration("public.release_verified_cancelled_coupon"),/p.status='successful'/);
  assert.match(migration("private.release_cancelled_coupon"),/not exists\(select 1 from public.payments/);
});
test("UI applies discount before shipping payment, sends quote and binds guest token",()=>{
  assert.match(checkout,/couponSubtotalMinor:validCoupon.subtotalMinor/);
  assert.match(checkout,/guestCouponToken,\s*\.\.\.\(validCoupon\?\{couponCode:validCoupon.code,couponSubtotalMinor:validCoupon.subtotalMinor,couponDiscountMinor:validCoupon.discountMinor/);
  assert.match(checkout,/coupon: validCoupon/);
  assert.match(checkout,/Apply or remove the coupon before paying/);
  assert.match(checkout,/checkoutTotals.amountPayableNow-estimatedCredit-couponDiscount/);
  assert.match(src,/couponQuote.subtotalMinor !== body.couponSubtotalMinor/);
});
