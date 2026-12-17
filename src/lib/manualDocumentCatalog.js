import { moneyMinor } from "./manualDocuments.js";

export const CUSTOM_ITEM = "__custom__";
export const newDocumentItem = () => ({ productId: "", combinationId: "", options: {}, description: "", quantity: "1", price: "", shippingPerUnit: "" });
const decimal = (value) => Number.isFinite(Number(value)) && value != null && value !== "" && Number(value) >= 0 ? Number(value).toFixed(2) : "";
export const combinationLabel = (combination) => (combination.selectedOptions ?? []).map(option => `${option.groupName}: ${option.label || option.value}`).join(" / ");

export function resolveDocumentItem(item, products, resolvePrice) {
  if (item.productId === CUSTOM_ITEM) return { ...item, shippingPerUnit: item.shippingPerUnit, shippingPending: false };
  const product = products.find(p => String(p.id) === item.productId);
  if (!product) return { ...item, description: "", price: "", shippingPerUnit: "", problem: "Select a catalogue product or a custom item." };
  const groups = product.variationGroups ?? [];
  const combinations = product.variationCombinations ?? [];
  let label = "", price = "";
  let problem = "";
  if (combinations.length) {
    const combination = combinations.find(c => c.isActive && String(c.id) === item.combinationId);
    if (!combination) problem = "Select an available variation.";
    else { label = combinationLabel(combination); price = decimal(combination.price); }
  } else {
    const selected = groups.flatMap(group => {
      const option = group.options.find(o => String(o.id) === item.options?.[group.id]);
      return option ? [{ ...option, groupId: group.id, groupName: group.groupName, optionId: option.id }] : [];
    });
    if (groups.some(group => group.isRequired && !selected.some(o => o.groupId === group.id))) problem = "Select all required variations.";
    else { label = selected.map(o => `${o.groupName}: ${o.label || o.value}`).join(" / "); price = decimal(resolvePrice(product, selected)); }
  }
  const shippingPending = product.shippingFeeStatus !== "ready" || decimal(product.shippingFee) === "";
  return { ...item, description: label ? `${product.name} — ${label}` : product.name, price, shippingPerUnit: shippingPending ? item.shippingPerUnit : decimal(product.shippingFee), shippingPending, problem };
}

export function prepareDocumentDraft(draft, products, resolvePrice) {
  let shippingMinor = moneyMinor(draft.legacyShipping || "0");
  const items = draft.items.map((item, index) => {
    const resolved = resolveDocumentItem(item, products, resolvePrice);
    if (resolved.problem) throw new Error(`Item ${index + 1}: ${resolved.problem}`);
    const quantity = Number(resolved.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) throw new Error(`Item ${index + 1}: enter a valid item quantity.`);
    if (resolved.lineShipping == null && resolved.shippingPerUnit === "") throw new Error("Enter a shipping fee for each item with an unconfirmed or custom fee (enter 0 only if shipping is free).");
    shippingMinor += resolved.lineShipping != null ? moneyMinor(resolved.lineShipping) : moneyMinor(resolved.shippingPerUnit) * quantity;
    return { description: resolved.description, quantity: resolved.quantity, price: resolved.price, ...(resolved.lineShipping != null ? { lineShipping: resolved.lineShipping } : { shippingPerUnit: resolved.shippingPerUnit }) };
  });
  return { ...draft, items, shipping: (shippingMinor / 100).toFixed(2) };
}
