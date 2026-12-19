// All arguments and results are integer pesewas; only currently payable shipping
// participates in the credit capacity. Coupons remain product-subtotal discounts.
export function estimateCheckoutCreditMinor(groups, shippingPaymentPreference, couponDiscountMinor, availableCreditMinor) {
  const minor = (value) => Math.max(0, Math.round(Number(value) || 0));
  const capacity = groups.reduce((sum, group) => {
    const payable = minor(group.subtotal) + (shippingPaymentPreference === "pay_now" ? minor(group.shipping) : 0);
    return sum + Math.max(0, payable - 10);
  }, 0);
  return Math.min(minor(availableCreditMinor), Math.max(0, capacity - minor(couponDiscountMinor)));
}
