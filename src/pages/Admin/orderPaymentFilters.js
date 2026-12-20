export const PAYMENT_FILTERS = [
  { key: "all", label: "All payments" },
  { key: "paid", label: "Fully paid" },
  { key: "unpaid", label: "Unpaid" },
  { key: "partial", label: "Partially paid" },
];

export function getOrderPaymentStatus(order) {
  const status = String(
    order?.paymentSummary?.productPaymentStatus || order?.paymentStatus || "",
  ).trim().toLowerCase();

  if (["paid", "successful", "success"].includes(status)) return "paid";
  if (["partial", "partially_paid", "partially paid"].includes(status)) return "partial";
  if (status === "failed") return "failed";
  return "pending";
}

export function matchesOrderPaymentFilter(order, filter) {
  if (filter === "all") return true;
  const status = getOrderPaymentStatus(order);
  // Pending and failed attempts do not count as verified payments.
  if (filter === "unpaid") return status === "pending" || status === "failed";
  return status === filter;
}
