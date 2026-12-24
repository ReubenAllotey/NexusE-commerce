const product = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Synthetic Variation Shoe",
  price: 100,
  compareAt: 120,
  pricingCurrency: "GHS",
  variationGroups: [
    { id: "color", groupName: "Color", kind: "color", isRequired: true, options: [{ id: "red", label: "Red", value: "red" }, { id: "white", label: "White", value: "white" }] },
    { id: "size", groupName: "Size", kind: "size", isRequired: true, options: [{ id: "40", label: "40", value: "40" }, { id: "42", label: "42", value: "42" }] },
  ],
  variationCombinations: [
    { id: "red-40", combinationKey: "color=red::size=40", selectedOptions: [{ groupName: "Color", value: "red", label: "Red" }, { groupName: "Size", value: "40", label: "40" }], price: 145, compareAt: 160, sku: "SYN-RED-40", stockQuantity: 4, isActive: true },
    { id: "red-42", combinationKey: "color=red::size=42", selectedOptions: [{ groupName: "Color", value: "red", label: "Red" }, { groupName: "Size", value: "42", label: "42" }], price: 150, compareAt: 165, sku: "SYN-RED-42", stockQuantity: 2, isActive: true },
    { id: "white-40", combinationKey: "color=white::size=40", selectedOptions: [{ groupName: "Color", value: "white", label: "White" }, { groupName: "Size", value: "40", label: "40" }], price: 125, compareAt: 140, sku: "SYN-WHITE-40", stockQuantity: 3, isActive: true },
    { id: "white-42", combinationKey: "color=white::size=42", selectedOptions: [{ groupName: "Color", value: "white", label: "White" }, { groupName: "Size", value: "42", label: "42" }], price: 130, compareAt: 145, sku: "SYN-WHITE-42", stockQuantity: 0, isActive: true },
  ],
};

const records = [
  { id: "flashy-1", productId: product.id, name: product.name, slug: "synthetic-variation-shoe", image: "", price: 100, rating: 4.8, group: "flashy", order: 1 },
  { id: "best-1", productId: "product-2", name: "Synthetic Best Seller", slug: "synthetic-best-seller", image: "", price: 50, rating: 4.6, group: "best-selling", order: 2 },
  { id: "flashy-2", productId: "product-3", name: "Synthetic Camera", slug: "synthetic-camera", image: "", price: 80, rating: 4.2, group: "flashy", order: 3 },
  { id: "best-2", productId: "product-4", name: "Synthetic Chair", slug: "synthetic-chair", image: "", price: 40, rating: 4.9, group: "best-selling", order: 4 },
];

export const syntheticProduct = product;

export const DEFAULT_AVAILABILITY_TYPE = "ready_stock";
export const PRODUCT_SHIPPING_METHOD_OPTIONS = [];
export function getAvailabilityMeta(value) { return { label: value || "Ready Stock" }; }
export function normalizeVariationGroups(groups = []) { return groups; }
export function slugify(value = "") { return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }

export function loadAdminSession() {
  return { user: { id: "synthetic-admin" }, role: "admin" };
}

export function useProducts() {
  return { products: [product, ...records.slice(1)], loading: false, error: "" };
}

export function useFlashySalesCatalog() {
  return { records, loading: false, error: "", refresh: async () => ({ ok: true }) };
}

export function getFlashySalesMetrics(items = []) {
  const flashyItems = items.filter((item) => item.group === "flashy").length;
  const bestSellingItems = items.filter((item) => item.group === "best-selling").length;
  return { totalItems: items.length, flashyItems, bestSellingItems, averageRating: items.reduce((sum, item) => sum + Number(item.rating || 0), 0) / Math.max(1, items.length) };
}

export async function saveFlashySalesRecord() { return { ok: true }; }
export async function deleteFlashySalesRecord() { return { ok: true }; }

export const supabase = {
  auth: { getSession: async () => ({ data: { session: null }, error: null }) },
  from() {
    const builder = {
      select() { return builder; },
      eq() { return builder; },
      is() { return builder; },
      in() { return builder; },
      order() { return builder; },
      limit() { return builder; },
      range() { return builder; },
      then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); },
      maybeSingle() { return Promise.resolve({ data: null, error: null }); },
    };
    return builder;
  },
};

export const getSupabaseRequestDiagnostics = () => ({ startedAt: new Date().toISOString(), requests: 0, buckets: {} });

export const invalidateProductCache = () => {};
