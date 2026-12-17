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

export function initializePaystackCheckout(payload, { accessToken = "" } = {}) {
  const requestPayload = payload?.guestCheckout && Array.isArray(payload.cartRows)
    ? { ...payload, cartRows: compactGuestCheckoutRows(payload.cartRows) }
    : payload;
  return requestJson("/api/paystack/initialize", {
    method: "POST",
    headers: accessToken
      ? {
          Authorization: `Bearer ${accessToken}`,
        }
      : undefined,
    body: JSON.stringify(requestPayload ?? {}),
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
