const productId = "00000000-0000-4000-8000-000000000001";
const colorGroupId = "00000000-0000-4000-8000-000000000002";
const sizeGroupId = "00000000-0000-4000-8000-000000000003";
const redId = "00000000-0000-4000-8000-000000000004";
const whiteId = "00000000-0000-4000-8000-000000000005";
const size40Id = "00000000-0000-4000-8000-000000000006";
const size42Id = "00000000-0000-4000-8000-000000000007";
const baseImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23cbd5e1'/%3E%3C/svg%3E";
const redImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23ef4444'/%3E%3C/svg%3E";
const redAltImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23f97316'/%3E%3C/svg%3E";
const whiteImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23f8fafc'/%3E%3C/svg%3E";
const whiteAltImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23e2e8f0'/%3E%3C/svg%3E";

const product = {
  id: productId,
  slug: "synthetic-variation-shoe",
  name: "Synthetic Variation Shoe",
  category_id: "00000000-0000-4000-8000-000000000010",
  price: 100,
  compare_at: 120,
  primary_image_url: baseImage,
  status: "active",
  deleted_at: null,
  stock_status: "in_stock",
  availability_type: "ready_stock",
  shipping_fee: 1,
};

const category = { id: product.category_id, name: "Synthetic", slug: "synthetic", parent_id: null };
const groups = [
  { id: colorGroupId, product_id: productId, group_name: "Color", kind: "color", is_required: true, display_order: 1 },
  { id: sizeGroupId, product_id: productId, group_name: "Size", kind: "size", is_required: true, display_order: 2 },
];
const options = [
  { id: redId, group_id: colorGroupId, option_label: "Red", option_value: "red", image_url: redImage, display_order: 1 },
  { id: whiteId, group_id: colorGroupId, option_label: "White", option_value: "white", image_url: whiteImage, display_order: 2 },
  { id: size40Id, group_id: sizeGroupId, option_label: "40", option_value: "40", display_order: 1 },
  { id: size42Id, group_id: sizeGroupId, option_label: "42", option_value: "42", display_order: 2 },
];
const combinations = [
  { id: "00000000-0000-4000-8000-000000000011", product_id: productId, combination_key: "color=red::size=40", selected_options: [{ group_id: colorGroupId, group_name: "Color", option_id: redId, value: "red", label: "Red" }, { group_id: sizeGroupId, group_name: "Size", option_id: size40Id, value: "40", label: "40" }], price: 145, compare_at: 160, sku: "SYN-RED-40", stock_quantity: 4, image_url: redAltImage, is_active: true },
  { id: "00000000-0000-4000-8000-000000000012", product_id: productId, combination_key: "color=red::size=42", selected_options: [{ group_id: colorGroupId, group_name: "Color", option_id: redId, value: "red", label: "Red" }, { group_id: sizeGroupId, group_name: "Size", option_id: size42Id, value: "42", label: "42" }], price: 150, compare_at: 165, sku: "SYN-RED-42", stock_quantity: 2, image_url: redAltImage, is_active: true },
  { id: "00000000-0000-4000-8000-000000000013", product_id: productId, combination_key: "color=white::size=40", selected_options: [{ group_id: colorGroupId, group_name: "Color", option_id: whiteId, value: "white", label: "White" }, { group_id: sizeGroupId, group_name: "Size", option_id: size40Id, value: "40", label: "40" }], price: 125, compare_at: 140, sku: "SYN-WHITE-40", stock_quantity: 3, image_url: whiteImage, is_active: true },
  { id: "00000000-0000-4000-8000-000000000014", product_id: productId, combination_key: "color=white::size=42", selected_options: [{ group_id: colorGroupId, group_name: "Color", option_id: whiteId, value: "white", label: "White" }, { group_id: sizeGroupId, group_name: "Size", option_id: size42Id, value: "42", label: "42" }], price: 130, compare_at: 145, sku: "SYN-WHITE-42", stock_quantity: 0, image_url: whiteAltImage, is_active: true },
];

function rowsFor(table) {
  if (table === "products") return [product];
  if (table === "categories") return [category];
  if (table === "product_variation_groups") return groups;
  if (table === "product_variation_options") return options;
  if (table === "product_variation_combinations") return combinations;
  return [];
}

function query(table) {
  const state = { rows: rowsFor(table) };
  const builder = {
    select() { return builder; },
    eq() { return builder; },
    is() { return builder; },
    in() { return builder; },
    order() { return builder; },
    limit() { return builder; },
    range(from, to) { state.rows = state.rows.slice(from, to + 1); return builder; },
    then(resolve, reject) { return Promise.resolve({ data: state.rows, error: null }).then(resolve, reject); },
    maybeSingle() { return Promise.resolve({ data: state.rows[0] ?? null, error: null }); },
  };
  return builder;
}

export const supabase = {
  auth: { getSession: async () => ({ data: { session: null }, error: null }) },
  from(table) { return query(table); },
};
