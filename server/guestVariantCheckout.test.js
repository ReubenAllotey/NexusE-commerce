import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
const slice = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const sandbox = vm.createContext({});
vm.runInContext([
  slice("function clean(value)", "const GUEST_CHECKOUT_ACCESS_TOKEN_TTL_SECONDS"),
  slice("function slugifyText(", "function normalizeVariationGroupRecord("),
  slice("function resolveGuestProductSelections(", "\nfunction "),
  slice("function normalizeGuestCheckoutItem(", "async function resolveGuestCheckoutProducts("),
].join("\n"), sandbox);
const product = { id: "shoe", slug: "air-force-1-shoe" };
const groups = [{ id: "color-new", groupName: "Color", isRequired: true }, { id: "size-new", groupName: "Shoe Size", isRequired: true }];
const options = [{ groupId: "color-new", groupName: "Color", optionId: "white-new", label: "White", value: "white" }, { groupId: "size-new", groupName: "Shoe Size", optionId: "39-new", label: "39", value: "39" }];
const combination = { id: "combo", combinationKey: "color=white::shoe size=39", selectedOptions: options, isActive: true, price: 3, stockQuantity: 2 };
const variationData = {
  groupsByProductId: new Map([["shoe", groups]]),
  optionsByGroupId: new Map(groups.map((g, i) => [g.id, [{ id: options[i].optionId, optionLabel: options[i].label, optionValue: options[i].value }]])),
  combinationsByProductId: new Map([["shoe", [combination]]]),
};
const resolve = (row) => sandbox.resolveGuestProductSelections({ product, row: sandbox.normalizeGuestCheckoutItem(row), variationData });
test("guest checkout reads nested cart selections and current variant price after admin edit", () => {
  const selectedOptions = options.map(o => ({ ...o, groupId: o.groupId.replace("new", "old"), optionId: o.optionId.replace("new", "old"), combinationId: "combo", combinationKey: combination.combinationKey, priceDelta: 1 }));
  const result = resolve({ product, quantity: 1, item: { productId: "shoe", selectedOptions, price: 1 } });
  assert.equal(result.absolutePrice, 3);
  assert.equal(result.selectedOptions[0].optionId, "white-new");
  assert.equal(result.combinationId, "combo");
});
test("legacy aliases do not duplicate explicit selections", () => {
  assert.equal(resolve({ product, selectedOptions: options, selectedColor: "White", selectedSize: "39" }).absolutePrice, 3);
  assert.throws(() => resolve({ product, selectedOptions: options, selectedColor: "Black" }), /no longer available/);
});
test("missing, invalid, or inactive combination is rejected", () => {
  assert.throws(() => resolve({ product, selectedOptions: [] }));
  assert.throws(() => resolve({ product, selectedOptions: [options[0], { ...options[1], optionId: "deleted", label: "42", value: "42" }] }));
  combination.isActive = false;
  try { assert.throws(() => resolve({ product, selectedOptions: options })); }
  finally { combination.isActive = true; }
});

test("guest callback uses the persisted payment snapshot and records success before syncing", () => {
  const verify = slice("async function handleVerify(", "function mapReceiptListItem(");
  const guest = verify.slice(verify.indexOf("// The payment snapshot"), verify.indexOf("const authResult = isPaymentReminder"));
  assert.doesNotMatch(guest, /resolveGuestCheckoutProducts\(|metadata\.cartRows/);
  assert.match(verify, /validatePaystackSuccessfulTransaction\(/);
  assert.match(guest, /loadOrderBundle\(paymentRow\.order_id\)/);
  assert.ok(guest.indexOf("await updatePaymentRow(paymentRow.id, paymentUpdateValues)") < guest.indexOf('await syncCheckoutPaymentStatus(paymentRow.order_id, "paid", paymentRow.amount, false)'));
  assert.match(guest, /ensureOrderConfirmationNotification\(updatedPayment, refreshedOrder\.order\)/);
});
