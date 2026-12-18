import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeGuestCheckoutPhone, guestShippingAddressWithContact } from "../src/shared/guestCheckoutPayload.js";

const source = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("guest checkout normalizes contact numbers and preserves leading zeros", () => {
  assert.equal(normalizeGuestCheckoutPhone("055 123 4567"), "0551234567");
  assert.equal(normalizeGuestCheckoutPhone("+233 (55) 123-4567"), "+233551234567");
  for (const invalid of ["", "ABC0551234567", "055", "++233551234567", "1234567890123456"]) {
    assert.equal(normalizeGuestCheckoutPhone(invalid), "");
  }
});

test("checkout contact takes precedence over a stale delivery phone without mutating original address", () => {
  const address = { region: "Greater Accra", phoneNumber: "0201234567" };
  assert.deepEqual(guestShippingAddressWithContact(address, "055 123 4567"), { ...address, phoneNumber: "0551234567" });
  assert.equal(address.phoneNumber, "0201234567");
  assert.equal(guestShippingAddressWithContact({ phone_number: "0201234567" }, "").phoneNumber, "0201234567");
  assert.equal(guestShippingAddressWithContact(address, "wrong"), null);
  assert.equal(guestShippingAddressWithContact({}, ""), null);
});

test("paid guest account setup and admin customer list use the persisted checkout contact", () => {
  const server = source("server.js");
  const payment = source("src/pages/payment/payment.jsx");
  const customers = source("src/pages/Admin/customers/customers.jsx");
  assert.match(payment, /guestCheckoutPhone: checkoutCustomerPhone/);
  assert.match(server, /shippingAddress = guestShippingAddressWithContact\(shippingAddress, body.guestCheckoutPhone\)/);
  assert.match(server, /shipping_address_snapshot: shippingAddress/);
  assert.match(server, /persistedGuestOrder\.order\.shipping_address_snapshot\?\.phoneNumber/);
  assert.match(server, /result\.created && !result\.profile\?\.phone_number/);
  assert.match(customers, /order\.shippingAddress\?\.phoneNumber/);
});

test("product edit redirects protected fee changes into the existing audited preview, not a direct write", () => {
  const editor = source("src/pages/Admin/products/ProductEditorForm.jsx");
  const shipment = source("src/pages/Admin/shipment/shipment.jsx");
  assert.match(editor, /existing shipping obligations require an audited shipping fee adjustment/i);
  assert.match(editor, /\/admin\/shipment\?\$\{adjustmentParams\.toString\(\)\}/);
  assert.match(shipment, /productId: requestedProductId/);
  assert.match(shipment, /shippingParams\.get\("newShippingFee"\)/);
  assert.match(shipment, /!clean\(feeDraft\.newShippingFee\)/);
  assert.match(shipment, /\/api\/admin\/shipping-fee-adjustment\/preview/);
  assert.match(shipment, /\/api\/admin\/shipping-fee-adjustment\/apply/);
});
