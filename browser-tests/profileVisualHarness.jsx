import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import ProfileLayout from "../src/pages/Profile/ProfileLayout.jsx";
import "../src/App.css";

const params = new URLSearchParams(window.location.search);
const caseParts = (params.get("case") || "dashboard-10").split("-");
const page = params.get("page") || caseParts[0] || "dashboard";
const count = Number(params.get("count") || caseParts[1] || 10);
const authUser = { id: "synthetic-customer", name: "Synthetic Customer", email: "customer@example.invalid" };

function makeOrders(size) {
  return Array.from({ length: size }, (_, index) => {
    const delivered = index % 3 === 0;
    return {
      id: `order-${index + 1}`,
      orderNumber: `NX-${String(index + 1).padStart(4, "0")}`,
      customerId: authUser.id,
      customerName: authUser.name,
      status: delivered ? "delivered" : "processing",
      paymentStatus: "paid",
      orderType: index % 4 === 0 ? "preorder" : "ready_stock",
      subtotal: 100 + index,
      total: 110 + index,
      shippingTotal: 10,
      createdAt: new Date(Date.now() - index * 86400000).toISOString(),
      updatedAt: new Date(Date.now() - index * 43200000).toISOString(),
      estimatedArrival: "Dec 20, 2026",
      items: [{ key: `item-${index + 1}`, name: `Synthetic Product ${index + 1}`, brand: "Nexus", image: "", quantity: index % 2 + 1, lineSubtotal: 100 + index, lineShipping: 10, shippingPaidAmount: index % 5 === 0 ? 4 : 10, shippingFeeStatus: "confirmed", variant: { label: "Standard" } }],
    };
  });
}

const orders = makeOrders(Math.max(0, Math.min(count, 100)));
const route = page === "history" ? "/profile/history" : page === "orders" ? "/profile/orders" : page === "shipments" ? "/profile/shipments" : "/profile/dashboard";
const results = [];

function record(name, passed, detail = "") { results.push({ name, passed, detail }); }

function waitForPage() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (document.querySelector(".profile-section__title")) return resolve();
      if (Date.now() - started > 5000) return reject(new Error("Profile page did not render."));
      setTimeout(check, 25);
    };
    check();
  });
}

async function run() {
  window.fetch = async (url) => {
    if (url === "/api/account/shipping-credits") return new Response(JSON.stringify({ ok: true, balanceMinor: 0, entries: [] }), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const root = createRoot(document.getElementById("root"));
  root.render(<MemoryRouter initialEntries={[route]}><ProfileLayout authUser={authUser} orders={orders} notifications={[]} notificationsLoading={false} notificationsError="" addresses={[]} wishlistItems={[]} /></MemoryRouter>);
  await waitForPage();
  record("profile page renders", Boolean(document.querySelector(".profile-section__title")));
  record("profile navigation renders", document.querySelectorAll(".profile-sidebar__link").length >= 10);
  const widestDocument = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  record("no horizontal overflow", widestDocument <= window.innerWidth + 1, `${widestDocument}px > ${window.innerWidth}px`);
  if (page === "orders" || page === "history") {
    const list = page === "history" ? document.querySelectorAll(".orders-panel")[1] : document.querySelector(".orders-panel");
    const cards = list?.querySelectorAll(".orders-list .orders-card") ?? [];
    record("ten-item pagination is bounded", count > 10 ? cards.length <= 10 : cards.length === count);
    record("orders collapse by default", !document.querySelector(".orders-card__details"));
    const firstAction = document.querySelector(".orders-card__actions button");
    if (firstAction) {
      firstAction.click();
      await new Promise((resolve) => setTimeout(resolve, 50));
      record("order details expand", Boolean(document.querySelector(".orders-card__details")));
    }
  }
  if (page === "shipments") record("shipment track is visible", document.body.textContent.includes("BATCH-AIR-001"));
  if (page === "dashboard") record("dashboard shipment counter is visible", document.body.textContent.includes("Shipments"));
  document.body.insertAdjacentHTML("beforeend", `<pre id="harness-result">${JSON.stringify({ results })}</pre>`);
}

run().catch((error) => document.body.insertAdjacentHTML("beforeend", `<pre id="harness-result">${JSON.stringify({ results: [{ name: "profile harness completed", passed: false, detail: error.stack || error.message }] })}</pre>`));
