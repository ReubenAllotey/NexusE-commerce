import { useState, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { shippingItemBalance, shippingMinor, validateShippingPaymentAmount } from "../../shared/shippingPaymentSelection";
import ProfileSectionShell from "./ProfileSectionShell";
import "./shipments.css";
import { useCustomerShipmentTracks } from "../../shared/shipmentStorage";

function formatDate(value) {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not scheduled"
    : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

function getOptionLabel(options = []) {
  return options
    .map((option) => {
      const label = option?.label ?? option?.value ?? option?.option_label ?? option?.option_value ?? "";
      return String(label).trim();
    })
    .filter(Boolean)
    .join(" / ");
}

function ShipmentItem({ item }) {
  const variation = getOptionLabel(item.selectedOptions);
  return (
    <li className="orders-item">
      <div className="orders-item__media">
        {item.imageUrl ? <img src={item.imageUrl} alt="" /> : <span aria-hidden="true">N</span>}
      </div>
      <div className="orders-item__details">
        <strong>{item.productName}</strong>
        {item.brand ? <span>{item.brand}</span> : null}
        {variation ? <span>{variation}</span> : null}
        {item.selectedColor ? <span>Color: {item.selectedColor}</span> : null}
        {item.selectedSize ? <span>Size: {item.selectedSize}</span> : null}
      </div>
      <div className="orders-item__price"><span>Qty</span><strong>{item.quantity}</strong></div>
    </li>
  );
}

function CustomerShipmentTimeline({ steps = [] }) {
  return (
    <ol className="customer-shipment-timeline" aria-label="Shipment progress">
      {steps.map((step, index) => (
        <li key={step.key} className={`customer-shipment-step is-${step.state}`} aria-current={step.state === "active" ? "step" : undefined}>
          <span className="customer-shipment-step__node" aria-hidden="true">{step.state === "done" ? "✓" : index + 1}</span>
          <div className="customer-shipment-step__copy">
            <strong>{step.label}</strong>
            <small>{step.state === "done" ? "Completed" : step.state === "active" ? "Current stage" : "Upcoming"}</small>
          </div>
        </li>
      ))}
    </ol>
  );
}

function ShipmentCard({ track }) {
  const orderNumbers = [...new Set(track.orders.map((order) => order.orderNumber).filter(Boolean))];
  return (
    <article className="shipment-card is-active">
      <div className="shipment-card__header">
        <div><p>{track.batchNumber}</p><strong>{track.shippingMethodLabel} Shipment Tracking</strong></div>
        <span>{track.currentStatusLabel}</span>
      </div>
      <div className="shipment-card__bar"><span style={{ width: `${track.progressPercent}%` }} /></div>
      <CustomerShipmentTimeline steps={track.stepStates} />
      <div className="shipment-card__meta">
        <div><span>Headline</span><strong>{track.headline || track.stepLabel}</strong></div>
        <div><span>Departure</span><strong>{formatDate(track.estimatedDeparture)}</strong></div>
        <div><span>Arrival</span><strong>{formatDate(track.estimatedArrival)}</strong></div>
        <div><span>Orders</span><strong>{orderNumbers.length || track.orderCount}</strong></div>
      </div>
      {track.announcement ? <div className="shipment-card__meta"><div style={{ gridColumn: "1 / -1" }}><span>Latest note</span><strong>{track.announcement}</strong></div></div> : null}
      <div className="shipment-card__details">
        <div className="orders-panel__header"><div><p className="orders-panel__eyebrow">Products in this shipment</p><h3>{track.items.length} item{track.items.length === 1 ? "" : "s"}</h3></div><span>{orderNumbers.join(", ") || "Paid order"}</span></div>
        {track.items.length > 0 ? <ul className="orders-items">{track.items.map((item) => <ShipmentItem key={item.id} item={item} />)}</ul> : <p>No matching item details are available yet.</p>}
      </div>
    </article>
  );
}

const shippingMoney = (minor) => `GH₵${(minor / 100).toFixed(2)}`;
const supportPhone = String(import.meta.env.VITE_WHATSAPP_NUMBER || "").trim();
const whatsappSupportUrl = /^\d{10,15}$/.test(supportPhone)
  ? `https://wa.me/${supportPhone}?text=${encodeURIComponent("Hello Nexus Import Hub, I need assistance with my shipment.")}`
  : "";

function ShippingPaymentProduct({ item }) {
  return <div className="shipment-payment-product">
    {item.image && <img src={item.image} alt="" />}
    <div><strong>{item.name}</strong>{item.variant?.label && <small>{item.variant.label}</small>}</div>
  </div>;
}

function ShippingPaymentStatus({ status }) {
  return <span className={`shipment-payment-status is-${status.toLowerCase().replaceAll(" ", "-")}`}>{status}</span>;
}

function ShippingPaymentHistory({ rows, onPay }) {
  const action = (row) => row.eligible
    ? <button type="button" className="orders-card__button orders-card__button--primary" aria-haspopup="dialog" aria-label={`Pay shipping for ${row.item.name}, order ${row.order.orderNumber}`} onClick={() => onPay(row.item.id)}>Pay</button>
    : null;
  return (
    <section className="shipment-panel shipment-history-panel">
      <div className="shipment-panel__header"><div><h2>Shipping payment history</h2><p>Shipping fees and balances for your order items.</p></div></div>
      {!rows.length ? <p>No shipping payment records yet.</p> : <>
        <div className="shipment-payment-history">
          <table>
            <thead><tr><th scope="col">Order reference</th><th scope="col">Product</th><th scope="col">Shipping fee</th><th scope="col">Paid</th><th scope="col">Outstanding</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.item.id || `${row.order.id}-${row.item.key}`}>
              <td>{row.order.orderNumber}</td><td><ShippingPaymentProduct item={row.item} /></td>
              <td>{shippingMoney(row.price)}</td><td>{shippingMoney(row.paid)}</td><td>{shippingMoney(row.balance)}</td>
              <td><ShippingPaymentStatus status={row.status} /></td><td>{action(row) || "—"}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <ul className="shipment-payment-cards">
          {rows.map(row => <li key={row.item.id || `${row.order.id}-${row.item.key}`} className="shipment-payment-card">
            <div className="shipment-payment-card__heading"><ShippingPaymentProduct item={row.item} /><ShippingPaymentStatus status={row.status} /></div>
            <div className="shipment-payment-card__reference"><span>Order reference</span><strong>{row.order.orderNumber}</strong></div>
            <dl className="shipment-payment-card__amounts">
              <div><dt>Shipping fee</dt><dd>{shippingMoney(row.price)}</dd></div>
              <div><dt>Paid</dt><dd>{shippingMoney(row.paid)}</dd></div>
              <div><dt>Outstanding</dt><dd>{shippingMoney(row.balance)}</dd></div>
            </dl>
            {action(row)}
          </li>)}
        </ul>
      </>}
    </section>
  );
}

function ShippingPayments({ orders, section }) {
  const navigate = useNavigate();
  const [selection, setSelection] = useState("");
  const [mode, setMode] = useState("full");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const dialogRef = useRef(null);
  const productRef = useRef(null);
  const rows = orders.filter(order => !["cancelled","canceled"].includes(String(order.status).toLowerCase())).flatMap(order => (order.items || []).map(item => {
    const balance = shippingItemBalance(item);
    const paid = shippingMinor(item.shippingPaidAmount);
    const price = shippingMinor(item.lineShipping);
    const pending = item.shippingFeeStatus === "pending";
    const status = pending ? "Pending" : !price ? "Free" : !balance ? "Paid" : paid ? "Partially paid" : "Unpaid";
    return { order, item, balance, paid, price, status, eligible: Boolean(item.id && !pending && balance >= 10 && ["paid","successful","success"].includes(String(order.paymentStatus).toLowerCase())) };
  }));
  const selected = rows.find(row => row.item.id === selection);
  function choose(id) { setSelection(id); setMode("full"); setAmount(""); setError(""); }
  function openPayment(id = "") {
    choose(id);
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    productRef.current?.focus();
  }
  function closePayment() {
    dialogRef.current?.close();
  }
  function pay(event) {
    event.preventDefault();
    try {
      if (!selected?.eligible) throw new Error("Select an item with an outstanding confirmed shipping fee.");
      const minor = validateShippingPaymentAmount(mode, amount, selected.balance);
      const params = new URLSearchParams({purpose:"shipping-balance",orderId:selected.order.id,itemId:selected.item.id,shippingMode:mode,amount:(minor/100).toFixed(2)});
      closePayment();
      navigate(`/payment?${params}`);
    } catch (e) { setError(e.message); }
  }
  return <>
    <div className="shipment-payment-trigger">
      <button type="button" className="orders-card__button orders-card__button--primary" aria-haspopup="dialog" onClick={() => openPayment()}>
        Pay Shipping Fee
      </button>
      <Link to="/profile/support" className="shipment-support-link">Need help?</Link>
      {whatsappSupportUrl && <a href={whatsappSupportUrl} target="_blank" rel="noopener noreferrer" className="shipment-support-link">WhatsApp support</a>}
    </div>
    <dialog ref={dialogRef} className="shipment-payment-dialog" aria-labelledby="shipping-payment-title" aria-describedby="shipping-payment-description">
      <div className="shipment-payment-dialog__header">
        <h2 id="shipping-payment-title">Pay shipping fee</h2>
        <button type="button" className="shipment-payment-dialog__close" aria-label="Close shipping payment" onClick={closePayment}>×</button>
      </div>
      <p id="shipping-payment-description">Select an ordered item and choose how much to pay.</p>
      <form onSubmit={pay} noValidate className="shipment-payment-form">
        <label>
          <span>Product / order <span className="shipment-payment-required" aria-hidden="true">*</span></span>
          <select ref={productRef} required value={selection} onChange={e => choose(e.target.value)}>
            <option value="">Select an item</option>
            {rows.filter(r => r.eligible).map(r => <option key={r.item.id} value={r.item.id}>{r.item.name}{r.item.variant?.label ? ` — ${r.item.variant.label}` : ""} · {r.order.orderNumber} · {shippingMoney(r.balance)} due</option>)}
          </select>
        </label>
        {selected && <div className="shipment-payment-balance">
          <span>Shipping fee <strong>{shippingMoney(selected.price)}</strong></span>
          <span>Already paid <strong>{shippingMoney(selected.paid)}</strong></span>
          <span>Outstanding <strong>{shippingMoney(selected.balance)}</strong></span>
        </div>}
        <fieldset>
          <legend>Payment amount</legend>
          <label><input type="radio" name="shipping-mode" checked={mode === "full"} onChange={() => { setMode("full"); setError(""); }}/> Full amount</label>
          <label><input type="radio" name="shipping-mode" checked={mode === "partial"} onChange={() => { setMode("partial"); setError(""); }}/> Partial payment</label>
        </fieldset>
        {mode === "partial" && <label>
          <span>Amount to pay (GHS) <span className="shipment-payment-required" aria-hidden="true">*</span></span>
          <input required type="number" min="0.10" step="0.01" value={amount} onChange={e => { setAmount(e.target.value); setError(""); }} aria-invalid={Boolean(error)} aria-describedby={error ? "shipping-payment-error" : undefined} placeholder="Enter amount"/>
        </label>}
        {error && <p id="shipping-payment-error" className="payment-field__error" role="alert">{error}</p>}
        {!rows.some(r => r.eligible) && <p className="shipment-payment-empty">No confirmed shipping fees are available for payment.</p>}
        <button type="submit" className="orders-card__button orders-card__button--primary" disabled={!rows.some(r => r.eligible)}>Continue to payment</button>
      </form>
    </dialog>
    {section}
    <ShippingPaymentHistory rows={rows} onPay={openPayment} />
  </>;
}

function Shipments({ orders = [] }) {
  const { tracks, loading, error } = useCustomerShipmentTracks();
  const activeTracks = tracks.filter((track) => track.currentStatus !== "delivered");
  const deliveredTracks = tracks.filter((track) => track.currentStatus === "delivered");
  const totalItems = tracks.reduce((sum, track) => sum + track.items.reduce((itemSum, item) => itemSum + item.quantity, 0), 0);

  const stats = [
    { label: "Total Shipments", value: tracks.length, note: "Freight tracks linked to your paid orders." },
    { label: "In Transit", value: activeTracks.length, note: "Tracks currently moving." },
    { label: "Delivered", value: deliveredTracks.length, note: "Tracks completed successfully." },
    { label: "Items Tracked", value: totalItems, note: "Units matched to freight tracks." },
  ];

  return (
    <ProfileSectionShell eyebrow="Delivery" title="Shipments" description="Follow separate Air and Sea freight progress for your eligible orders.">
      <div className="shipments-stack">
        <ShippingPayments orders={orders} section={<>
          {error ? <div className="shipment-empty"><h3>Unable to load shipment progress</h3><p>{error}</p></div> : null}
          {loading ? <div className="shipment-empty"><h3>Loading shipment progress</h3><p>We are fetching live shipment tracks.</p></div> : null}
          <div className="shipment-stats" aria-label="Shipment summary">{stats.map((item) => <article className="shipment-stat" key={item.label}><strong>{item.value}</strong><span>{item.label}</span><small>{item.note}</small></article>)}</div>
          <section className="shipment-panel">
            <div className="shipment-panel__header"><div><p className="orders-panel__eyebrow">Freight tracking</p><h2>Shipment tracks</h2></div><span>{tracks.length} track{tracks.length === 1 ? "" : "s"}</span></div>
            {tracks.length > 0 ? <div className="shipment-cards">{tracks.map((track) => <ShipmentCard key={track.id} track={track} />)}</div> : <div className="shipment-empty"><h3>No shipment tracks yet</h3><p>Once a managed track matches one of your paid order items, it will appear here.</p></div>}
          </section>
        </>}/>
      </div>
    </ProfileSectionShell>
  );
}

export default Shipments;
