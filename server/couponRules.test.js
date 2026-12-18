import test from "node:test";
import assert from "node:assert/strict";
import { blankCoupon, normalizeCoupon, couponExample, couponToDraft, generateCouponCode, requiredCouponErrors } from "../src/pages/Admin/couponRules.js";

const sample = (extra = {}) => ({ ...blankCoupon(), name: "December promotion", code: " nexus20 ", ...extra });

test("normalizes campaign defaults, global and per-customer limits", () => {
  const c = normalizeCoupon(sample());
  assert.equal(c.code, "NEXUS20");
  assert.equal(c.discount_value, 2000);
  assert.equal(c.max_uses, 5);
  assert.equal(c.max_uses_per_customer, 2);
  assert.equal(c.enabled, false);
});

test("product subtotal receives the discount; shipping remains unchanged", () => {
  const c = normalizeCoupon(sample());
  const result = couponExample(c, 45000);
  assert.deepEqual(result, { discountMinor: 9000, totalMinor: 36000 });
  assert.equal(result.totalMinor + 5000, 41000);
});

test("honors discount caps, minimum total, and fixed discounts", () => {
  const c = normalizeCoupon(sample({minimumTotal:"100", maximumDiscount:"30"}));
  assert.equal(couponExample(c,9999),null);
  assert.deepEqual(couponExample(c,50000),{discountMinor:3000,totalMinor:47000});
  const fixed = normalizeCoupon(sample({discountType:"fixed",discount:"50",maxUses:"",maxUsesPerCustomer:""}));
  assert.deepEqual(couponExample(fixed,3000),{discountMinor:3000,totalMinor:0});
  assert.equal(fixed.max_uses,null);
  assert.equal(fixed.max_uses_per_customer,null);
});

test("rejects invalid codes, percentages, amounts, usage limits, and dates", () => {
  for (const fields of [
    {code:"a"}, {name:" "}, {discount:"100.01"}, {discount:"0"}, {discount:"1.123"},
    {maxUses:"0"}, {maxUses:"1.2"}, {maxUses:"1",maxUsesPerCustomer:"2"},
    {maximumDiscount:"0"}, {minimumTotal:"-1"},
    {startsAt:"2026-12-31T12:00",endsAt:"2026-12-30T12:00"},
    {startsAt:"2026-02-30T12:00"},
  ]) assert.throws(() => normalizeCoupon(sample(fields)), Error, JSON.stringify(fields));
});

test("dates round trip in Accra time and edits preserve revision", () => {
  const c = normalizeCoupon(sample({startsAt:"2026-12-18T08:00",endsAt:"2026-12-20T22:30"}));
  assert.equal(c.starts_at,"2026-12-18T08:00:00.000Z");
  const edited = normalizeCoupon(couponToDraft({...c,id:"example-id",revision:3}));
  assert.deepEqual(edited,{...c,id:"example-id",revision:3});
});

test("generated code uses the expected safe characters", () => {
  assert.match(generateCouponCode(), /^NEXUS-[A-HJ-NP-Z2-9]{8}$/);
});

test("reports every missing required coupon field and ignores optional blanks", () => {
  assert.deepEqual(requiredCouponErrors(sample({name:" ",code:"",discountType:"",discount:" "})), {
    name:"Enter a campaign name.",
    code:"Enter or generate a coupon code.",
    discountType:"Select a discount type.",
    discount:"Enter a discount percentage.",
  });
  assert.deepEqual(requiredCouponErrors(sample({discountType:"fixed",discount:""})), {
    discount:"Enter a discount amount in GHS.",
  });
  assert.deepEqual(requiredCouponErrors(sample({minimumTotal:"",maximumDiscount:"",maxUses:"",maxUsesPerCustomer:"",startsAt:"",endsAt:""})), {});
  assert.throws(() => normalizeCoupon(sample({discount:""})), /Enter a discount percentage/);
  assert.throws(() => normalizeCoupon(sample({code:""})), /Enter or generate a coupon code/);
});
