import test from "node:test";
import assert from "node:assert/strict";
import { compactGuestCheckoutRows } from "../src/shared/guestCheckoutPayload.js";
import { initializePaystackCheckout } from "../src/pages/payment/paystackApi.js";

const image = "data:image/webp;base64," + "A".repeat(300_000);
const option = { groupId: "g", groupName: "Color", optionId: "o", label: "White", value: "white", combinationId: "c", combinationKey: "color=white", imageUrl: image, priceDelta: 1 };
const row = { quantity: 2, product: { id: "p", slug: "shoe", image, variationCombinations: [{ imageUrl: image }] }, item: { productId: "p", selectedOptions: [option], image }, variant: { options: [option] } };
test("guest checkout request strips large catalog snapshots and preserves selected identities", async () => {
  const original = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  const stored = new Map();
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)}});
  const keys = [];
  const input = { guestCheckout: true, cartRows: [row], totals: { totalPrice: 2 }, shippingAddress: { city: "Accra" } };
  assert.ok(Buffer.byteLength(JSON.stringify(input)) > 200_000);
  globalThis.fetch = async (url, request) => {
    assert.equal(url, "/api/paystack/initialize");
    assert.ok(Buffer.byteLength(request.body) < 2000);
    const payload = JSON.parse(request.body);
    keys.push(payload.guestCheckoutAttemptKey);
    assert.match(payload.guestCheckoutAttemptKey,/^[0-9a-f-]{36}$/);
    assert.deepEqual(payload.cartRows, [{ productId: "p", productSlug: "shoe", quantity: 2, selectedOptions: [{ groupId: "g", groupName: "Color", optionId: "o", label: "White", value: "white", combinationId: "c", combinationKey: "color=white" }] }]);
    assert.deepEqual(payload.totals, input.totals);
    assert.deepEqual(payload.shippingAddress, input.shippingAddress);
    return { ok: true, json: async () => ({ ok: true }) };
  };
  try {
    await initializePaystackCheckout(input);
    await initializePaystackCheckout(input);
    await initializePaystackCheckout({...input,paymentMethod:"card"});
    assert.equal(keys.length,3);
    assert.equal(new Set(keys).size,1,"same cart must reuse attempt even after changing payment method");
  } finally {
    globalThis.fetch = original;
    if (originalStorage) Object.defineProperty(globalThis,"localStorage",originalStorage);
    else delete globalThis.localStorage;
  }
  assert.equal(row.product.image, image);
});
test("server metadata projection keeps canonical variant and legacy options without images", () => {
  const [item] = compactGuestCheckoutRows([{ productId: "p", productSlug: "shoe", quantity: 1, selectedColor: "White", selectedOptions: [option], combinationId: "c", combinationKey: "color=white", imageUrl: image }]);
  assert.equal(item.combinationId, "c");
  assert.equal(item.selectedColor, "White");
  assert.equal(item.selectedOptions[0].optionId, "o");
  assert.ok(JSON.stringify(item).length < 1000);
});
