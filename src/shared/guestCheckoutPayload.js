// The payment API needs selection identities, not product images, galleries,
// variant catalogs or presentation snapshots. Amounts are resolved server-side.
export function compactGuestCheckoutRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const item = row.item ?? row;
    const options = item.selectedOptions ?? item.selected_options ?? row.selectedOptions
      ?? row.selected_options ?? row.variant?.options ?? item.variant?.options ?? row.product?.selectedOptions ?? [];
    const selectedOptions = (Array.isArray(options) ? options : []).map((option) => {
      if (typeof option === "string" || typeof option === "number") return option;
      return {
        groupId: option.groupId ?? option.group_id,
        groupName: option.groupName ?? option.group_name,
        optionId: option.optionId ?? option.option_id,
        label: option.label ?? option.optionLabel ?? option.option_label,
        value: option.value ?? option.optionValue ?? option.option_value,
        kind: option.kind,
        combinationId: option.combinationId ?? option.combination_id,
        combinationKey: option.combinationKey ?? option.combination_key,
      };
    });
    return {
      productId: item.productId ?? item.product_id ?? row.productId ?? row.product_id ?? row.product?.id,
      productSlug: item.productSlug ?? item.product_slug ?? item.slug ?? row.productSlug ?? row.product_slug ?? row.slug ?? row.product?.slug,
      quantity: row.quantity ?? item.quantity,
      selectedColor: item.selectedColor ?? item.selected_color ?? row.variant?.color ?? item.variant?.color,
      selectedSize: item.selectedSize ?? item.selected_size ?? row.variant?.size ?? item.variant?.size,
      selectedOptions,
      combinationId: item.combinationId ?? item.combination_id ?? row.combinationId,
      combinationKey: item.combinationKey ?? item.combination_key ?? row.combinationKey,
    };
  });
}

// Checkout contact details are separate from the number used to authorize payment.
export function normalizeGuestCheckoutPhone(value) {
  const raw = String(value ?? "").trim();
  if (!/^[+\d\s().-]+$/.test(raw)) return "";
  const normalized = raw.replace(/[^\d+]/g, "");
  return /^\+?\d{7,15}$/.test(normalized) ? normalized : "";
}

export function guestShippingAddressWithContact(address, checkoutPhone) {
  if (!address || typeof address !== "object" || Array.isArray(address)) return null;
  const phone = normalizeGuestCheckoutPhone(String(checkoutPhone ?? "").trim() || address.phoneNumber || address.phone_number);
  return phone ? { ...address, phoneNumber: phone } : null;
}
