import { getShippingAccounting } from "../../shared/shippingPayment.js";
import { PAYMENT_FILTERS, matchesOrderPaymentFilter } from "./orderPaymentFilters.js";

const STATUS_FILTERS = [
  { key: "all", label: "All orders" },
  { key: "pending", label: "Pending" },
  { key: "processing", label: "Processing" },
  { key: "delivered", label: "Delivered" },
  { key: "cancelled", label: "Cancelled" },
];

const ORDER_TYPE_FILTERS = [
  { key: "all", label: "All types" },
  { key: "preorder", label: "Pre-orders" },
  { key: "ready_stock", label: "Ready Stock" },
];

const SHIPMENT_FILTERS = [
  { key: "all", label: "All shipments" },
  { key: "air", label: "Air" },
  { key: "sea", label: "Sea" },
  { key: "both", label: "Both" },
];

const SHIPPING_PAYMENT_FILTERS = [
  { key: "all", label: "All shipping payments" },
  { key: "unpaid", label: "Unpaid (owing)" },
  { key: "partial", label: "Partially paid" },
  { key: "paid", label: "Fully paid" },
];

export const ORDER_FILTER_FIELDS = [
  { key: "status", label: "Order status", options: STATUS_FILTERS },
  { key: "orderType", label: "Order type", options: ORDER_TYPE_FILTERS },
  { key: "payment", label: "Payment", options: PAYMENT_FILTERS },
  { key: "shipment", label: "Shipment", options: SHIPMENT_FILTERS },
  { key: "shippingPayment", label: "Shipping payment", options: SHIPPING_PAYMENT_FILTERS },
];

export const DEFAULT_ORDER_FILTERS = Object.freeze({
  status: "all",
  orderType: "all",
  payment: "all",
  shipment: "all",
  shippingPayment: "all",
});

export function countActiveOrderFilters(filters) {
  return ORDER_FILTER_FIELDS.filter(({ key }) => (filters[key] ?? "all") !== "all").length;
}

function normalizeText(value) {
  return String(value ?? "").trim().toLowerCase();
}

function getOrderSearchBlob(order) {
  const items = Array.isArray(order?.items) ? order.items : [];

  return [
    order?.id,
    order?.orderNumber,
    order?.batchNumber,
    order?.customerName,
    order?.customerEmail,
    order?.total,
    order?.status,
    order?.paymentStatus,
    order?.orderType,
    order?.order_type,
    order?.shipmentType,
    ...items.flatMap((item) => [item.name, item.slug, item.brand]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function getOrderStatusValue(order) {
  const status = normalizeText(order?.status);

  if (status === "cancelled" || status === "canceled") {
    return "cancelled";
  }

  if (status === "delivered" || status === "completed") {
    return "delivered";
  }

  if (status === "pending") {
    return "pending";
  }

  if (status === "pending_payment") {
    return "pending";
  }

  if (
    status === "preorder_received" ||
    status === "processing" ||
    status === "shipped" ||
    status === "in_transit" ||
    status === "arrived_in_ghana" ||
    status === "shipping_fee_pending" ||
    status === "ready_for_delivery"
  ) {
    return status;
  }

  return "processing";
}

export function getOrderTypeValue(order) {
  return normalizeText(order?.orderType ?? order?.order_type) === "preorder" ? "preorder" : "ready_stock";
}

export function getShipmentType(order) {
  const value = normalizeText(order?.shipmentType);

  if (value === "sea" || value === "sea freight") {
    return "sea";
  }

  if (value === "both") {
    return "both";
  }

  return "air";
}

export function filterAdminOrders(orders, query, filters = DEFAULT_ORDER_FILTERS) {
  const search = normalizeText(query);
  return orders.filter((order) => {
    if (filters.status !== "all" && getOrderStatusValue(order) !== filters.status) return false;
    if (filters.orderType !== "all" && getOrderTypeValue(order) !== filters.orderType) return false;
    if (filters.shipment !== "all" && getShipmentType(order) !== filters.shipment) return false;
    if (!matchesOrderPaymentFilter(order, filters.payment)) return false;
    const shippingPayment = filters.shippingPayment ?? "all";
    // Use the same item-level accounting as the shipping status in the orders table.
    if (shippingPayment !== "all" && getShippingAccounting(order).status !== shippingPayment) return false;
    return !search || getOrderSearchBlob(order).includes(search);
  }).sort((left, right) => new Date(right.createdAt ?? 0) - new Date(left.createdAt ?? 0));
}
