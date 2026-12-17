export const SHIPPING_PAYMENT_MINIMUM_MINOR = 10;
export function shippingMinor(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100)) : 0;
}
export function shippingItemBalance(item) {
  return Math.max(0, shippingMinor(item?.lineShipping ?? item?.line_shipping) - shippingMinor(item?.shippingPaidAmount ?? item?.shipping_paid_amount));
}
export function validateShippingPaymentAmount(mode, value, balanceMinor) {
  if (!Number.isSafeInteger(balanceMinor) || balanceMinor < SHIPPING_PAYMENT_MINIMUM_MINOR) throw new Error("No payable shipping balance is available (minimum GHS 0.10).");
  if (mode === "full") return balanceMinor;
  if (mode !== "partial") throw new Error("Select full or partial payment.");
  const text = String(value ?? "").trim();
  if (!text) throw new Error("Enter the amount you want to pay.");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) throw new Error("Enter a valid amount with up to two decimal places.");
  const minor = shippingMinor(text);
  if (minor < SHIPPING_PAYMENT_MINIMUM_MINOR) throw new Error("The minimum payment is GHS 0.10.");
  if (minor >= balanceMinor) throw new Error("Partial payment must be less than the outstanding balance. Select full payment to settle it.");
  if (balanceMinor - minor < SHIPPING_PAYMENT_MINIMUM_MINOR) throw new Error("Leave at least GHS 0.10 outstanding, or select full payment.");
  return minor;
}
export function resolveShippingPaymentSelection(items, itemId, mode, value) {
  const selected = itemId ? items.find(i => String(i.id) === itemId) : null;
  if (itemId && !selected) throw new Error("The selected item is not part of this order.");
  if (selected && String(selected.shipping_fee_status ?? selected.shippingFeeStatus).toLowerCase() !== "ready") throw new Error("Shipping for this item is still being calculated.");
  const lines = selected ? [selected] : items;
  if (!selected && lines.some(i => String(i.shipping_fee_status ?? i.shippingFeeStatus).toLowerCase() === "pending")) throw new Error("Shipping is still being calculated for this order.");
  const balanceMinor = lines.reduce((sum, item) => sum + shippingItemBalance(item), 0);
  return { selected, balanceMinor, amountMinor: validateShippingPaymentAmount(mode, value, balanceMinor) };
}
