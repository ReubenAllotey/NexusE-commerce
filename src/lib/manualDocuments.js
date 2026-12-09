export function moneyMinor(value) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(text)) throw new Error("Enter valid non-negative amounts with up to two decimal places.");
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export const documentMoney = (minor) => `GH₵${(minor / 100).toFixed(2)}`;
function field(value, max, required = false) {
  const text = String(value ?? "").trim();
  if (text.length > max || (required && !text)) throw new Error("Complete required fields and keep text within the allowed length.");
  return text;
}
function date(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "") || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error("Enter a valid date.");
  return value;
}
export function normalizeManualDocument(input) {
  const kind = input.kind;
  if (!["invoice", "receipt"].includes(kind)) throw new Error("Choose invoice or receipt.");
  const issueDate = date(input.issueDate);
  const dueDate = kind === "invoice" ? date(input.dueDate) : null;
  if (dueDate && dueDate < issueDate) throw new Error("Due date cannot precede issue date.");
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 30) throw new Error("Add between 1 and 30 items.");
  const items = input.items.map(item => {
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) throw new Error("Quantity must be a whole number between 1 and 9999.");
    const unitMinor = moneyMinor(item.price);
    return { description: field(item.description, 180, true), quantity, unitMinor, amountMinor: quantity * unitMinor };
  });
  const subtotalMinor = items.reduce((sum, item) => sum + item.amountMinor, 0);
  const shippingMinor = moneyMinor(input.shipping || "0");
  const discountMinor = moneyMinor(input.discount || "0");
  const totalMinor = subtotalMinor + shippingMinor - discountMinor;
  if (totalMinor <= 0 || totalMinor > 9999999999) throw new Error("Total must be positive and below GHS 100 million.");
  const paidMinor = moneyMinor(input.paid || "0");
  if (paidMinor > totalMinor || (kind === "receipt" && paidMinor === 0)) throw new Error("Enter an amount received within the total, above zero for receipts.");
  const paymentMethod = field(input.paymentMethod, 60, paidMinor > 0);
  const reference = field(input.reference, 120);
  return { kind, issueDate, dueDate, customerName: field(input.customerName, 120, true), email: field(input.email, 160), phone: field(input.phone, 40), address: field(input.address, 240), items, subtotalMinor, shippingMinor, discountMinor, totalMinor, paidMinor, balanceMinor: totalMinor - paidMinor, paymentMethod, reference, notes: field(input.notes, 500), status: paidMinor === totalMinor ? "Paid" : paidMinor > 0 ? "Partially paid" : "Unpaid" };
}
