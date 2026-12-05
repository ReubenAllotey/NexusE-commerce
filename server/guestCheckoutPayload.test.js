import test from "node:test";
import assert from "node:assert/strict";
import { compactGuestCheckoutRows } from "../src/shared/guestCheckoutPayload.js";
import { initializePaystackCheckout } from "../src/pages/payment/paystackApi.js";

const image = "data:image/webp;base64," + "A".repeat(300_000);
const option = { groupId: "g", groupName: "Color", optionId: "o", label: "White", value: "white", combinationId: "c", combinationKey: "color=white", imageUrl: image, priceDelta: 1 };
const row = { quantity: 2, product: { id: "p", slug: "shoe", image, variationCombinations: [{ imageUrl: image }] }, item: { productId: "p", selectedOptions: [option], image }, variant: { options: [option] } };
test("guest checkout request strips large catalog snapshots and preserves selected identities", async () => {
  const original = globalThis.fetch;
  const input = { guestCheckout: true, cartRows: [row], totals: { totalPrice: 2 }, shippingAddress: { city: "Accra" } };
  assert.ok(Buffer.byteLength(JSON.stringify(input)) > 200_000);
  globalThis.fetch = async (url, request) => {
    assert.equal(url, "/api/paystack/initialize");
    assert.ok(Buffer.byteLength(request.body) < 2000);
    const payload = JSON.parse(request.body);
    assert.deepEqual(payload.cartRows, [{ productId: "p", productSlug: "shoe", quantity: 2, selectedOptions: [{ groupId: "g", groupName: "Color", optionId: "o", label: "White", value: "white", combinationId: "c", combinationKey: "color=white" }] }]);
    assert.deepEqual(payload.totals, input.totals);
    assert.deepEqual(payload.shippingAddress, input.shippingAddress);
    return { ok: true, json: async () => ({ ok: true }) };
  };
  try { await initializePaystackCheckout(input); } finally { globalThis.fetch = original; }
  assert.equal(row.product.image, image);
});
test("server metadata projection keeps canonical variant and legacy options without images", () => {
  const [item] = compactGuestCheckoutRows([{ productId: "p", productSlug: "shoe", quantity: 1, selectedColor: "White", selectedOptions: [option], combinationId: "c", combinationKey: "color=white", imageUrl: image }]);
  assert.equal(item.combinationId, "c");
  assert.equal(item.selectedColor, "White");
  assert.equal(item.selectedOptions[0].optionId, "o");
  assert.ok(JSON.stringify(item).length < 1000);
});
