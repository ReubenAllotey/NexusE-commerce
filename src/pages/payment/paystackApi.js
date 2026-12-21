import { compactGuestCheckoutRows } from "../../shared/guestCheckoutPayload.js";

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    ...options,
  });

  const body = await readJson(response);

  if (!response.ok || body?.ok === false || body?.status === false) {
    const fallbackMessage = response.status >= 500
      ? "The payment service is temporarily unavailable. Please try again shortly."
      : "Unable to prepare this payment. Please review the payment details and try again.";
    const error = new Error(body?.error || body?.message || fallbackMessage);
    error.status = response.status;
    error.code = body?.errorCode || body?.code || "";
    error.paymentVerified = body?.paymentVerified === true;
    error.orderSynchronization = body?.orderSynchronization || "";
    throw error;
  }

  return body;
}

// Keep a random attempt key for identical checkout inputs across refreshes and tabs.
async function getGuestCheckoutAttemptKey(payload) {
  // A changed payment method or coupon must not silently create a competing
  // charge for the same guest/cart while the earlier attempt is unresolved.
  const identity = {email:String(payload.guestCheckoutEmail ?? "").trim().toLowerCase(),
    cartRows:payload.cartRows};
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(identity)));
  const fingerprint = Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  const storageKey = `nexus-guest-attempt:${fingerprint}`;
  const reserve = () => {
    const key = localStorage.getItem(storageKey) || crypto.randomUUID();
    localStorage.setItem(storageKey,key);
    return {key,storageKey};
  };
  // Browsers supporting Web Locks also serialize the first click across tabs.
  return globalThis.navigator?.locks ? navigator.locks.request(storageKey,reserve) : reserve();
}

export function clearGuestCheckoutAttempt(storageKey) {
  if (typeof storageKey === "string" && /^nexus-guest-attempt:[0-9a-f]{64}$/.test(storageKey)) {
    localStorage.removeItem(storageKey);
  }
}

export async function initializePaystackCheckout(payload, { accessToken = "" } = {}) {
  const requestPayload = payload?.guestCheckout && Array.isArray(payload.cartRows)
    ? { ...payload, cartRows: compactGuestCheckoutRows(payload.cartRows) }
    : payload;
  const attempt = requestPayload?.guestCheckout ? await getGuestCheckoutAttemptKey(requestPayload) : null;
  const result = await requestJson("/api/paystack/initialize", {
    method: "POST",
    headers: accessToken
      ? {
          Authorization: `Bearer ${accessToken}`,
        }
      : undefined,
    body: JSON.stringify(attempt ? {...requestPayload,guestCheckoutAttemptKey:attempt.key} : requestPayload ?? {}),
  });
  return attempt ? {...result,guestAttemptStorageKey:attempt.storageKey} : result;
}

export async function resumeGuestCheckout(reference,storageKey) {
  const key = /^nexus-guest-attempt:[0-9a-f]{64}$/.test(String(storageKey)) ? localStorage.getItem(storageKey) : null;
  if (!key) throw new Error("The original checkout session is not available. Use your account or contact support.");
  return requestJson("/api/paystack/guest-resume",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({reference,guestCheckoutAttemptKey:key}),
  });
}

export function loadOrderBalancePaymentContext(orderId, paymentToken) {
  const normalizedOrderId = String(orderId ?? "").trim();
  const normalizedToken = String(paymentToken ?? "").trim();

  return requestJson(`/api/payments/order-balance?orderId=${encodeURIComponent(normalizedOrderId)}`, {
    headers: normalizedToken
      ? { "X-Payment-Reminder-Token": normalizedToken }
      : undefined,
  });
}

export function loadShippingBalancePaymentContext(orderId, paymentToken, accessToken = "", selection = {}) {
  const normalizedOrderId = String(orderId ?? "").trim();
  const normalizedToken = String(paymentToken ?? "").trim();

  const params = new URLSearchParams({orderId: normalizedOrderId});
  if (selection.itemId) { params.set("itemId", selection.itemId); params.set("shippingMode", selection.shippingMode || "full"); params.set("amount", String(selection.amount ?? "")); }
  return requestJson(`/api/payments/shipping-balance?${params}`, {
    headers: {
      ...(normalizedToken ? { "X-Shipping-Payment-Token": normalizedToken } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
  });
}

export function verifyPaystackTransaction(reference, { accessToken = "", guestAccessToken = "", paymentReminderToken = "", shippingPaymentToken = "" } = {}) {
  return requestJson(`/api/paystack/verify/${encodeURIComponent(String(reference ?? "").trim())}`, {
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(guestAccessToken ? { "X-Guest-Checkout-Token": guestAccessToken } : {}),
      ...(paymentReminderToken ? { "X-Payment-Reminder-Token": paymentReminderToken } : {}),
      ...(shippingPaymentToken ? { "X-Shipping-Payment-Token": shippingPaymentToken } : {}),
    },
  });
}
