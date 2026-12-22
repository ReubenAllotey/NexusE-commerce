import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const appSource = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const paymentSource = await readFile(new URL("../src/pages/payment/payment.jsx", import.meta.url), "utf8");
const paymentStorageSource = await readFile(new URL("../src/pages/payment/paymentStorage.js", import.meta.url), "utf8");
const receiptSource = await readFile(new URL("../src/pages/receipt/receipt.jsx", import.meta.url), "utf8");
const serverSource = await readFile(new URL("../server.js", import.meta.url), "utf8");

function extractFunction(source, name) {
  const marker = `export async function ${name}`;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `Expected ${name} in source`);
  if (name === "loadPaymentReceipt") {
    const end = source.indexOf("\nexport {", start);
    assert.ok(end > start, `Expected the end of ${name}`);
    return source.slice(start, end).replace(/^export\s+/, "");
  }
  const openBrace = source.indexOf("{", start);
  let depth = 0;
  for (let index = openBrace; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}" && --depth === 0) {
      return source.slice(start, index + 1).replace(/^export\s+/, "");
    }
  }
  throw new Error(`Could not extract ${name}`);
}

test("payment confirmation waits for Supabase auth restoration before verification and receipt loading", () => {
  assert.match(paymentSource, /authReady = false/);
  assert.match(paymentSource, /if \(!authReady \|\| !reference \|\| \(!authUser\?\.id && !guestAccessToken && !activeShippingReceiptToken && verificationState !== "success"\)\)/);
  assert.match(paymentSource, /if \(!authReady \|\| !reference\)/);
  assert.match(appSource, /authReady=\{authReady\}/);
  assert.doesNotMatch(appSource, /clearPaymentSession\(\);[\s\S]{0,80}setAuthSession\(null\)/);
});

test("shipping payment context defers until auth restoration and retries for the restored session", () => {
  const start = paymentSource.indexOf("export function canLoadPaymentContext");
  const end = paymentSource.indexOf("\nfunction isReasonableEmail", start);
  assert.ok(start >= 0 && end > start, "Expected the payment context readiness helper");
  const context = {
    clean: (value) => String(value ?? "").trim(),
  };
  vm.runInNewContext(
    `${paymentSource.slice(start, end).replace(/^export /gm, "")}\nthis.canLoadPaymentContext = canLoadPaymentContext;\nthis.canSubmitPayment = canSubmitPayment;`,
    context,
  );

  assert.equal(context.canLoadPaymentContext({ authReady: false, orderId: "order-1", purpose: "shipping-balance" }), false);
  assert.equal(context.canLoadPaymentContext({ authReady: true, orderId: "order-1", purpose: "shipping-balance" }), true);
  assert.equal(context.canLoadPaymentContext({ authReady: true, orderId: "order-1", purpose: "order-balance" }), false);
  assert.equal(context.canSubmitPayment({ authReady: false }), false);
  assert.equal(context.canSubmitPayment({ authReady: true, orderBalanceLoading: true }), false);
  assert.equal(context.canSubmitPayment({ authReady: true }), true);
  assert.match(paymentSource, /if \(!authReady\) \{[\s\S]*setOrderBalanceLoading\(true\)/);
  assert.match(paymentSource, /\}, \[authReady, authUser\?\.id, paymentIntent\?\.orderId, paymentIntent\?\.purpose, paymentIntent\?\.token, paymentIntent\?\.itemId, paymentIntent\?\.shippingMode, paymentIntent\?\.amount\]\);/);
  assert.match(paymentSource, /const canSubmit = canSubmitPayment\(\{ authReady, orderBalanceLoading, isSubmitting, processing \}\);/);
  assert.match(paymentSource, /function PaymentCheckout\(\{[\s\S]*authReady = false/);
  assert.match(appSource, /<PaymentPage[\s\S]*authReady=\{authReady\}/);
});

test("payment sign-in recovery validates the internal return path and preserves token state", () => {
  const start = paymentSource.indexOf("export function buildPaymentSignInReturnTo");
  const end = paymentSource.indexOf("\nfunction isReasonableEmail", start);
  const context = { clean: (value) => String(value ?? "").trim() };
  vm.runInNewContext(
    `${paymentSource.slice(start, end).replace(/^export /gm, "")}\nthis.buildPaymentSignInReturnTo = buildPaymentSignInReturnTo;`,
    context,
  );

  assert.equal(
    context.buildPaymentSignInReturnTo("/payment", "?purpose=shipping-balance&orderId=order-1&token=signed-token"),
    "/payment?purpose=shipping-balance&orderId=order-1&token=signed-token",
  );
  assert.equal(context.buildPaymentSignInReturnTo("https://evil.example", "?token=stolen"), "/payment");
  assert.match(paymentSource, /shipping_auth_required/);
  assert.match(paymentSource, /Sign In and Continue Payment/);
  assert.match(paymentSource, /returnTo: buildPaymentSignInReturnTo\(location\.pathname, location\.search\)/);
  assert.match(paymentSource, /error\?\.status === 401 && accessToken/);
  assert.match(paymentSource, /if \(!authUser && !isShippingBalancePayment && !isOrderBalancePayment\)/);
  assert.match(paymentSource, /initializationError\?\.status !== 401 \|\| !authUser\?\.id/);
  assert.match(paymentSource, /supabase\.auth\.refreshSession\(\)/);
  assert.match(paymentSource, /setPaymentAuthRequired\(true\)/);
  assert.match(paymentSource, /retryError\?\.status === 401/);
});

test("registered confirmation actions continue to use the authenticated account", () => {
  assert.match(paymentSource, /if \(!authUser\?\.id\) \{\s*handleGuestNext\(\);/);
  assert.match(paymentSource, /navigate\(paymentPurpose === "shipping-balance" \? "\/profile\/shipments" : "\/profile\/orders"\)/);
  assert.match(paymentSource, /Authorization: `Bearer \$\{accessToken\}`/);
});

test("guest receipt access remains order-scoped and token protected", () => {
  assert.match(paymentSource, /"X-Guest-Checkout-Token": renewedGuestAccessToken \|\| session\.guestAccessToken/);
  assert.match(paymentSource, /verifiedOrderStatus/);
  assert.match(paymentSource, /orderStatus \? getOrderStatusLabel\(orderStatus\) : "Awaiting confirmation"/);
  assert.match(paymentSource, /setResolvedVariant\("success"\)/);
  assert.match(serverSource, /verifyGuestCheckoutAccessToken\(guestCheckoutToken, cleanReference, paymentRow\.order_id\)/);
  assert.match(serverSource, /paymentRow\.payment_purpose === "order"/);
  assert.match(serverSource, /!guestShippingAccess && !guestCheckoutAccess/);
  assert.match(serverSource, /clean\(paymentRow\.user_id\) !== clean\(authResult\.user\?\.id\)/);
  assert.match(serverSource, /async function handleReceiptJson/);
  assert.match(serverSource, /guestProfile\.profile\?\.account_type !== "guest"/);
  assert.match(serverSource, /async function handleReceiptPdf[\s\S]*profileResult,\s*isAdmin/);
});

test("expired or invalid guest access remains rejected by the existing backend guard", () => {
  assert.match(serverSource, /Please sign in to view this receipt\./);
  assert.match(serverSource, /verifyGuestCheckoutAccessToken\(guestCheckoutToken, cleanReference, paymentRow\.order_id\)/);
  assert.match(serverSource, /You do not have permission to access this receipt\./);
});

test("confirmation cannot use a payment-attempt state as the persisted order status", () => {
  assert.doesNotMatch(paymentSource, /activeOrder\?\.status \?\? session\?\.status/);
  assert.match(paymentSource, /receiptRecord\?\.orderStatus \|\| verifiedOrderStatus/);
  assert.match(paymentSource, /orderStatus: serverOrder\?\.status/);
});

test("guest receipt loading uses the existing signed token without putting it in the URL", () => {
  const storageStart = paymentSource.indexOf("const guestAccessToken = paymentPurpose === \"shipping-balance\"");
  assert.ok(storageStart >= 0);
  assert.match(paymentSource, /loadPaymentReceipt\(reference, \{[\s\S]*shippingReceiptToken,[\s\S]*\}\)/);
  assert.match(paymentSource, /shippingPaymentToken: isShippingBalancePayment \? paymentIntent\.token : ""/);
  assert.match(paymentSource, /const activeShippingReceiptToken = paymentPurpose === "shipping-balance"/);
  assert.match(paymentSource, /paymentPurpose !== "shipping-balance" && \(renewedGuestAccessToken \|\| session\?\.guestAccessToken\)/);
  assert.match(paymentSource, /"X-Shipping-Receipt-Token": activeShippingReceiptToken/);
  assert.doesNotMatch(paymentSource, /shippingPaymentToken,\s*\}/);
  assert.match(serverSource, /pathname\.startsWith\("\/api\/receipts\/"\)[\s\S]*handleReceiptJson/);
  assert.doesNotMatch(paymentSource.slice(storageStart, storageStart + 1200), /searchParams\.set\([^)]*guest/i);
});

test("guest checkout has a server-managed, reference-scoped recovery cookie", () => {
  assert.match(serverSource, /GUEST_CHECKOUT_COOKIE_PREFIX/);
  assert.match(serverSource, /createHash\("sha256"\)/);
  assert.match(serverSource, /HttpOnly; Secure; SameSite=Lax/);
  assert.match(serverSource, /Max-Age=\$\{GUEST_CHECKOUT_ACCESS_TOKEN_TTL_SECONDS\}/);
  assert.match(serverSource, /getGuestCheckoutCookieToken\(req, cleanReference\)/);
  assert.match(serverSource, /Set-Cookie.*buildGuestCheckoutCookie/s);
  assert.match(serverSource, /verifyGuestCheckoutAccessToken\(guestCheckoutToken, cleanReference, paymentRow\.order_id\)/);
});

test("successful payment synchronization failures are recoverable and not reported as payment failures", () => {
  assert.match(serverSource, /paymentVerified: true/);
  assert.match(serverSource, /orderSynchronization: "pending"/);
  assert.match(serverSource, /errorCode: "order_sync_pending"/);
  assert.match(paymentSource, /verificationState === "sync_pending"/);
  assert.match(paymentSource, /No additional payment is required/);
  assert.match(paymentSource, /Check Payment Status/);
});

test("guest receipt loader executes the token-authenticated JSON path", async () => {
  const requests = [];
  const context = {
    fetch: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        async json() {
          return { ok: true, receipt: { orderId: "order-guest-001", orderStatus: "confirmed" } };
        },
      };
    },
  };
  vm.runInNewContext(`function clean(value) { return String(value ?? "").trim(); }\n${extractFunction(paymentStorageSource, "loadPaymentReceipt")}\nthis.load = loadPaymentReceipt;`, context);

  const result = await context.load("PAY-guest-001", { guestAccessToken: "signed-token" });
  assert.equal(result.ok, true);
  assert.equal(result.receipt.orderStatus, "confirmed");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/receipts/PAY-guest-001");
  assert.equal(requests[0].options.headers["X-Guest-Checkout-Token"], "signed-token");
});

test("shipping receipt loader sends only the shipping payment token", async () => {
  const requests = [];
  const context = {
    fetch: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        async json() {
          return { ok: true, receipt: { orderId: "order-shipping-001" } };
        },
      };
    },
  };
  vm.runInNewContext(`function clean(value) { return String(value ?? "").trim(); }\n${extractFunction(paymentStorageSource, "loadPaymentReceipt")}\nthis.load = loadPaymentReceipt;`, context);

  const result = await context.load("PAY-shipping-001", {
    shippingReceiptToken: "shipping-token",
  });
  assert.equal(result.ok, true);
  assert.equal(requests[0].options.headers["X-Shipping-Receipt-Token"], "shipping-token");
  assert.equal(requests[0].options.headers["X-Guest-Checkout-Token"], undefined);
});

test("guest receipt loader can defer authorization to the server-managed recovery cookie", async () => {
  const requests = [];
  const context = {
    fetch: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        async json() {
          return { ok: true, receipt: { orderId: "order-cookie-001" } };
        },
      };
    },
  };
  vm.runInNewContext(`function clean(value) { return String(value ?? "").trim(); }\n${extractFunction(paymentStorageSource, "loadPaymentReceipt")}\nthis.load = loadPaymentReceipt;`, context);

  const result = await context.load("PAY-cookie-001");
  assert.equal(result.ok, true);
  assert.equal(requests[0].url, "/api/receipts/PAY-cookie-001");
  assert.equal(requests[0].options.headers["X-Guest-Checkout-Token"], undefined);
});

test("receipt authorization failures cannot fall back to cached session details", () => {
  const normalizedReceiptSource = receiptSource.replace(/\r\n/g, "\n");
  assert.doesNotMatch(normalizedReceiptSource, /fallbackReceipt\s*=\s*authUser\?\.id/);
  assert.doesNotMatch(normalizedReceiptSource, /buildSessionReceipt\(session\)/);
  assert.match(normalizedReceiptSource, /setReceiptState\(\{[\s\S]*receipt: null[\s\S]*result\.message/);
  assert.doesNotMatch(normalizedReceiptSource, /buildReceiptText/);
  assert.match(normalizedReceiptSource, /setReceiptState\(\(current\) => \(\{[\s\S]*error: error instanceof Error/);
});
