import { Link } from "react-router-dom";
import { useMemo, useState } from "react";
import ProfileSectionShell from "./ProfileSectionShell";
import {
  getOrderStatusLabel,
  getOrderTypeLabel,
  isDeliveredOrder,
  isInTransitOrder,
  isOwnedOrder,
  isPreorderOrder,
} from "./ordersStorage";
import { useCustomerShipmentTracks } from "../../shared/shipmentStorage";
import { getShippingAccounting } from "../../shared/shippingPayment";

const PAGE_SIZE = 10;

function formatMoney(value) {
  return new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS", currencyDisplay: "symbol", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) return "Recently";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Recently" : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

function getOrderItemCount(order) {
  return (Array.isArray(order?.items) ? order.items : []).reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
}

function getShippingCreditApplied(order) {
  return Number(order?.orderCreditApplied ?? order?.shippingCreditApplied ?? order?.shipping_credit_applied ?? order?.creditApplied ?? 0) || 0;
}

function getOrderStatusClass(status) {
  const normalized = String(status ?? "").toLowerCase().replace(/[-\s]+/g, "_");
  if (["delivered", "completed"].includes(normalized)) return "is-delivered";
  if (["cancelled", "canceled", "failed"].includes(normalized)) return "is-error";
  if (["pending", "pending_payment"].includes(normalized)) return "is-pending";
  return "is-transit";
}

function getTrackForOrder(tracks, orderId) {
  return tracks.find((track) =>
    (Array.isArray(track.orders) && track.orders.some((order) => String(order?.id ?? order?.order_id) === String(orderId))) ||
    (Array.isArray(track.items) && track.items.some((item) => String(item?.orderId) === String(orderId))),
  ) ?? null;
}

function OrderFilters({ search, setSearch, status, setStatus, type, setType, from, setFrom, to, setTo, sort, setSort }) {
  return (
    <div className="profile-order-filters" aria-label="Order filters">
      <label className="profile-order-filters__search"><span>Search orders</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Order reference or product" /></label>
      <label><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All statuses</option><option value="pending_payment">Pending payment</option><option value="processing">Processing</option><option value="delivered">Delivered</option><option value="cancelled">Cancelled</option></select></label>
      <label><span>Order type</span><select value={type} onChange={(event) => setType(event.target.value)}><option value="all">All types</option><option value="preorder">Pre-order</option><option value="ready_stock">Ready stock</option></select></label>
      <label className="profile-order-filters__date"><span>From</span><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label className="profile-order-filters__date"><span>To</span><input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <label className="profile-order-filters__sort"><span>Sort</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
    </div>
  );
}

function OrderDetails({ order, accounting }) {
  const items = Array.isArray(order.items) ? order.items : [];
  const creditApplied = getShippingCreditApplied(order);
  return (
    <div className="orders-card__details">
      <div className="orders-card__details-header"><h3>Order details</h3><span>{items.length} line item{items.length === 1 ? "" : "s"}</span></div>
      <ul className="orders-items">{items.map((item) => <li className="orders-item" key={item.key ?? item.id ?? item.name}><div className="orders-item__media">{item.image ? <img src={item.image} alt="" /> : <span aria-hidden="true">N</span>}</div><div className="orders-item__details"><strong>{item.name}</strong><span>{item.brand || "Nexus product"}</span>{item.variant?.label ? <span>{item.variant.label}</span> : null}<span>Qty {item.quantity}</span></div><div className="orders-item__price"><strong>{formatMoney(item.lineSubtotal)}</strong><span>Shipping {formatMoney(item.lineShipping)}</span>{(Number(item.shippingPaidAmount) || 0) > 0 ? <span>Shipping paid {formatMoney(item.shippingPaidAmount)}</span> : null}{Math.max((Number(item.lineShipping) || 0) - (Number(item.shippingPaidAmount) || 0), 0) > 0 ? <span>Shipping remaining {formatMoney(Math.max((Number(item.lineShipping) || 0) - (Number(item.shippingPaidAmount) || 0), 0))}</span> : null}</div></li>)}</ul>
      <div className="orders-card__totals"><div><span>Product subtotal</span><strong>{formatMoney(order.subtotal ?? 0)}</strong></div>{order.couponDiscount > 0 && <div><span>Coupon ({order.couponCode})</span><strong>−{formatMoney(order.couponDiscount)}</strong></div>}<div><span>Shipping fee</span><strong>{formatMoney(accounting.knownShipping)}</strong></div><div><span>Shipping paid</span><strong>{formatMoney(accounting.paidShipping)}</strong></div><div><span>Credit deducted from order</span><strong>{formatMoney(creditApplied)}</strong></div><div><span>Shipping balance</span><strong>{accounting.outstandingShipping > 0 ? formatMoney(accounting.outstandingShipping) : "Paid"}</strong></div><div><span>Grand total</span><strong>{formatMoney(order.total ?? 0)}</strong></div></div>
      <p className="orders-card__arrival">Estimated arrival: {order.estimatedArrival || "To be confirmed"}</p>
    </div>
  );
}

function MyOrders({ orders = [], authUser = null }) {
  const [activeOrderId, setActiveOrderId] = useState(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [type, setType] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const visibleOrders = orders.filter((order) => isOwnedOrder(order, authUser));
  const { tracks, loading: shipmentsLoading, error: shipmentsError } = useCustomerShipmentTracks();

  const filteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase();
    return visibleOrders.filter((order) => {
      const date = String(order.createdAt || "").slice(0, 10);
      const haystack = [order.orderNumber, ...(Array.isArray(order.items) ? order.items : []).map((item) => item.name)].join(" ").toLowerCase();
      return (!query || haystack.includes(query)) && (status === "all" || String(order.status).toLowerCase() === status) && (type === "all" || (isPreorderOrder(order) ? "preorder" : "ready_stock") === type) && (!from || date >= from) && (!to || date <= to);
    }).sort((left, right) => {
      const difference = new Date(left.createdAt || 0) - new Date(right.createdAt || 0);
      return sort === "oldest" ? difference : -difference;
    });
  }, [visibleOrders, search, status, type, from, to, sort]);

  const pageCount = Math.max(Math.ceil(filteredOrders.length / PAGE_SIZE), 1);
  const currentPage = Math.min(page, pageCount);
  const pageOrders = filteredOrders.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const summary = { total: visibleOrders.length, inTransit: visibleOrders.filter(isInTransitOrder).length, delivered: visibleOrders.filter(isDeliveredOrder).length };

  return (
    <ProfileSectionShell eyebrow="Orders" title="My Orders" description="Search, filter and review your orders without losing the actions you need.">
      <div className="orders-summary" aria-label="Order summary"><article className="orders-summary__card"><span className="orders-summary__label">Total orders</span><strong className="orders-summary__value">{summary.total}</strong><p className="orders-summary__note">All orders placed from this account.</p></article><article className="orders-summary__card"><span className="orders-summary__label">In transit</span><strong className="orders-summary__value">{summary.inTransit}</strong><p className="orders-summary__note">Orders moving through delivery.</p></article><article className="orders-summary__card"><span className="orders-summary__label">Delivered</span><strong className="orders-summary__value">{summary.delivered}</strong><p className="orders-summary__note">Completed deliveries.</p></article></div>
      {shipmentsLoading ? <p className="orders-panel__eyebrow">Loading live shipment updates...</p> : null}{shipmentsError ? <p className="profile-inline-error">{shipmentsError}</p> : null}
      <section className="orders-panel"><div className="orders-panel__header"><div><p className="orders-panel__eyebrow">Order list</p><h2>All orders</h2></div><span>{filteredOrders.length} matching record{filteredOrders.length === 1 ? "" : "s"}</span></div><OrderFilters search={search} setSearch={setSearch} status={status} setStatus={setStatus} type={type} setType={setType} from={from} setFrom={setFrom} to={to} setTo={setTo} sort={sort} setSort={setSort} />
        {pageOrders.length ? <div className="orders-list">{pageOrders.map((order) => { const isActive = activeOrderId === order.id; const accounting = getShippingAccounting(order); const shipment = getTrackForOrder(tracks, order.id); const canPayShipping = accounting.status === "unpaid" || accounting.status === "partial"; return <article className={`orders-card${isActive ? " is-active" : ""}`} key={order.id}>
          <div className="orders-card__header"><div><p>{order.orderNumber}</p><strong>{getOrderItemCount(order)} item{getOrderItemCount(order) === 1 ? "" : "s"} - {formatDate(order.createdAt)}</strong></div><span className={`orders-card__status ${getOrderStatusClass(order.status)}`}>{getOrderStatusLabel(order.status)}</span></div>
          <div className="orders-card__compact-summary"><div className="orders-card__product-summary">{order.items?.[0]?.image ? <img src={order.items[0].image} alt="" /> : <span aria-hidden="true">N</span>}<div><strong>{order.items?.[0]?.name || "Order items"}</strong><small>{getOrderItemCount(order) > 1 ? `+ ${getOrderItemCount(order) - 1} more item${getOrderItemCount(order) === 2 ? "" : "s"}` : getOrderTypeLabel(order)}</small></div></div><div><span>Total</span><strong>{formatMoney(order.total)}</strong></div><div><span>Shipping</span><strong>{accounting.outstandingShipping > 0 ? formatMoney(accounting.outstandingShipping) : "Paid"}</strong></div></div>
          {shipment ? <div className="orders-card__shipment-line"><span>Shipment</span><strong>{shipment.currentStatusLabel}</strong><small>{shipment.batchNumber} - {shipment.progressPercent}%</small></div> : null}
          <div className="orders-card__actions"><button type="button" className="orders-card__button" onClick={() => setActiveOrderId(isActive ? null : order.id)}>{isActive ? "Hide details" : "View details"}</button>{!isDeliveredOrder(order) ? <Link to="/profile/shipments" className="orders-card__button orders-card__button--ghost">Track shipment</Link> : null}{canPayShipping ? <Link to="/profile/shipments" className="orders-card__button orders-card__button--primary">Pay Shipping Fee</Link> : null}{accounting.status === "pending" ? <span className="orders-card__pending">Shipping fee pending</span> : null}</div>
          {isActive ? <OrderDetails order={order} accounting={accounting} /> : null}
        </article>; })}</div> : <div className="orders-empty"><h3>{visibleOrders.length ? "No orders match" : "No orders yet"}</h3><p>{visibleOrders.length ? "Try changing your search or filters." : "Place your first order and it will appear here with live tracking details."}</p>{!visibleOrders.length ? <Link to="/products" className="orders-empty__button">Start shopping</Link> : null}</div>}
        {filteredOrders.length > PAGE_SIZE ? <div className="profile-pagination"><span>Page {currentPage} of {pageCount}</span><button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage === 1}>Previous</button><button type="button" onClick={() => setPage((value) => Math.min(pageCount, value + 1))} disabled={currentPage === pageCount}>Next</button></div> : null}
      </section>
    </ProfileSectionShell>
  );
}

export default MyOrders;
