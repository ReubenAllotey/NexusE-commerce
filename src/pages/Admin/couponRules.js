export const blankCoupon = () => ({
  code: "", name: "", discountType: "percentage", discount: "20",
  minimumTotal: "", maximumDiscount: "", maxUses: "5", maxUsesPerCustomer: "2",
  startsAt: "", endsAt: "", enabled: false,
});

export function generateCouponCode(random = globalThis.crypto) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const values = random.getRandomValues(new Uint8Array(8));
  return "NEXUS-" + Array.from(values, (n) => chars[n % chars.length]).join("");
}

function minor(value, label, optional = false) {
  const text = String(value ?? "").trim();
  if (!text && optional) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error(label + " must have at most two decimal places.");
  const result = Math.round(Number(text) * 100);
  if (!Number.isSafeInteger(result) || result < 0 || result > 100000000) throw new Error(label + " is out of range.");
  return result;
}

function limit(value, label) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 1000000) throw new Error(label + " must be a whole number from 1 to 1,000,000.");
  return Number(text);
}

function accraTimestamp(value, label) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error(label + " is invalid.");
  const date = new Date(value + ":00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,16) !== value) throw new Error(label + " is invalid.");
  return date.toISOString();
}

export function requiredCouponErrors(draft) {
  const errors = {};
  if (!String(draft.name ?? "").trim()) errors.name = "Enter a campaign name.";
  if (!String(draft.code ?? "").trim()) errors.code = "Enter or generate a coupon code.";
  if (!["percentage", "fixed"].includes(draft.discountType)) errors.discountType = "Select a discount type.";
  if (!String(draft.discount ?? "").trim()) {
    errors.discount = draft.discountType === "fixed" ? "Enter a discount amount in GHS." : "Enter a discount percentage.";
  }
  return errors;
}

export function normalizeCoupon(draft) {
  const requiredError = Object.values(requiredCouponErrors(draft))[0];
  if (requiredError) throw new Error(requiredError);
  const code = String(draft.code ?? "").trim().toUpperCase();
  const name = String(draft.name ?? "").trim();
  if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)) throw new Error("Enter a coupon code of 3–32 letters, numbers, hyphens or underscores.");
  if (!name || name.length > 100) throw new Error("Enter a campaign name (up to 100 characters).");
  if (!["percentage", "fixed"].includes(draft.discountType)) throw new Error("Select a discount type.");
  const discount = minor(draft.discount, "Discount");
  if (discount <= 0 || (draft.discountType === "percentage" && discount > 10000)) throw new Error("Enter a positive discount; percentage discounts cannot exceed 100%.");
  const maxUses = limit(draft.maxUses, "Total usage limit");
  const perCustomer = limit(draft.maxUsesPerCustomer, "Per-customer limit");
  if (maxUses !== null && perCustomer !== null && perCustomer > maxUses) throw new Error("The per-customer limit cannot exceed the total usage limit.");
  const starts = accraTimestamp(draft.startsAt, "Start date");
  const ends = accraTimestamp(draft.endsAt, "End date");
  if (starts && ends && ends <= starts) throw new Error("The end date must be after the start date.");
  const cap = minor(draft.maximumDiscount, "Maximum discount", true);
  if (cap === 0) throw new Error("Maximum discount must be greater than zero.");
  return {
    id: draft.id || null, revision: draft.revision || null, code, name,
    discount_type: draft.discountType, discount_value: discount,
    minimum_total_minor: minor(draft.minimumTotal || "0", "Minimum product subtotal"),
    maximum_discount_minor: cap, max_uses: maxUses, max_uses_per_customer: perCustomer,
    starts_at: starts, ends_at: ends, enabled: Boolean(draft.enabled),
  };
}

export function couponToDraft(row) {
  const asMoney = (n) => n == null ? "" : String(n / 100);
  return { id: row.id, revision: row.revision, code: row.code, name: row.name,
    discountType: row.discount_type, discount: asMoney(row.discount_value),
    minimumTotal: asMoney(row.minimum_total_minor), maximumDiscount: asMoney(row.maximum_discount_minor),
    maxUses: String(row.max_uses ?? ""), maxUsesPerCustomer: String(row.max_uses_per_customer ?? ""),
    startsAt: row.starts_at ? new Date(row.starts_at).toISOString().slice(0,16) : "",
    endsAt: row.ends_at ? new Date(row.ends_at).toISOString().slice(0,16) : "", enabled: row.enabled };
}

export function couponExample(coupon, totalMinor) {
  if (!coupon || !Number.isSafeInteger(totalMinor) || totalMinor < coupon.minimum_total_minor) return null;
  const discount = coupon.discount_type === "percentage" ? Math.round(totalMinor * coupon.discount_value / 10000) : coupon.discount_value;
  const amount = Math.min(totalMinor, discount, coupon.maximum_discount_minor ?? Number.MAX_SAFE_INTEGER);
  return { discountMinor: amount, totalMinor: totalMinor - amount };
}
