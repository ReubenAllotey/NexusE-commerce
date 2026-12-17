export function moneyMinor(value) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(text)) throw new Error("Enter valid non-negative amounts with up to two decimal places.");
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export const documentMoney = (minor) => `GH₵${(minor / 100).toFixed(2)}`;
export const PAYMENT_METHODS = ["Cash", "Mobile money", "Bank transfer", "Card", "Other"];
export function paymentInstructions(method) {
  if (method === "Mobile money") return ["Mobile money number: 055 642 8948", "Name: Nexus hub / Elizabeth Glender Tetteh"];
  if (method === "Bank transfer") return ["Account Name: Elizabeth Glender Tetteh", "Bank Name: Ecobank Ghana", "Account Number: 1441004648542", "Branch: Tema Comm 25"];
  return [];
}
function field(value, max, label, required = false) {
  const text = String(value ?? "").trim();
  if (required && !text) throw new Error(`${label} is required.`);
  if (text.length > max) throw new Error(`${label} must be at most ${max} characters.`);
  return text;
}
function date(value, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "") || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error(`Enter a valid ${label}.`);
  return value;
}
function amount(value, label) {
  try { return moneyMinor(value); } catch { throw new Error(`${label}: enter a non-negative amount with up to two decimal places.`); }
}
// Old documents contain only an aggregate shipping fee. Never guess its allocation across multiple items.
export function documentLines(d) {
  const items = d.items.map(item => ({ ...item, shippingMinor: item.shippingMinor ?? 0 }));
  const unallocated = d.shippingMinor - items.reduce((sum, item) => sum + item.shippingMinor, 0);
  if (unallocated > 0 && items.length === 1) items[0].shippingMinor += unallocated;
  else if (unallocated > 0) items.push({ description: "Shipping (original document, unallocated)", quantity: null, unitMinor: null, amountMinor: 0, shippingMinor: unallocated });
  return items.map(item => ({ ...item, totalMinor: item.amountMinor + item.shippingMinor }));
}
export function normalizeManualDocument(input) {
  const kind = input.kind;
  if (!["invoice", "receipt"].includes(kind)) throw new Error("Choose invoice or receipt.");
  const issueDate = date(input.issueDate, "issue date");
  const dueDate = kind === "invoice" ? date(input.dueDate, "due date") : null;
  if (dueDate && dueDate < issueDate) throw new Error("Due date cannot precede issue date.");
  const customerName = field(input.customerName, 120, "Customer name", true);
  const email = field(input.email, 160, "Email");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid customer email address.");
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 30) throw new Error("Add between 1 and 30 items.");
  const allocated = input.items.some(item => item.shippingPerUnit != null || item.lineShipping != null);
  const items = input.items.map((item, index) => {
    const label = `Item ${index + 1}`;
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) throw new Error(`${label}: quantity must be a whole number between 1 and 9999.`);
    const unitMinor = amount(item.price, `${label} unit price`);
    const shippingMinor = allocated ? item.lineShipping != null ? amount(item.lineShipping, `${label} shipping`) : amount(item.shippingPerUnit, `${label} shipping per unit`) * quantity : 0;
    return { description: field(item.description, 180, `${label} description`, true), quantity, unitMinor, amountMinor: quantity * unitMinor, shippingMinor };
  });
  const subtotalMinor = items.reduce((sum, item) => sum + item.amountMinor, 0);
  const legacyShipping = amount(allocated ? input.legacyShipping || "0" : input.shipping || "0", "Unallocated shipping");
  const shippingMinor = items.reduce((sum, item) => sum + item.shippingMinor, legacyShipping);
  const discountMinor = amount(input.discount || "0", "Discount");
  const totalMinor = subtotalMinor + shippingMinor - discountMinor;
  if (totalMinor <= 0 || totalMinor > 9999999999) throw new Error("Total must be positive and below GHS 100 million.");
  const paidMinor = amount(input.paid || "0", "Amount received");
  if (paidMinor > totalMinor) throw new Error("Amount received cannot exceed the total.");
  if (kind === "receipt" && paidMinor === 0) throw new Error("A receipt requires an amount received greater than zero.");
  const paymentMethod = field(input.paymentMethod, 60, "Payment method", true);
  if (!PAYMENT_METHODS.includes(paymentMethod)) throw new Error("Select a valid payment method.");
  const reference = field(input.reference, 120, "Payment reference");
  return { kind, issueDate, dueDate, customerName, email, phone: field(input.phone, 40, "Phone"), address: field(input.address, 240, "Address"), items, subtotalMinor, shippingMinor, discountMinor, totalMinor, paidMinor, balanceMinor: totalMinor - paidMinor, paymentMethod, reference, notes: field(input.notes, 500, "Notes"), status: paidMinor === totalMinor ? "Paid" : paidMinor > 0 ? "Partially paid" : "Unpaid" };
}
