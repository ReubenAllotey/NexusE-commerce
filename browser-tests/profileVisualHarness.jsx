import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import ProfileLayout from "../src/pages/Profile/ProfileLayout.jsx";
import "../src/App.css";

const params = new URLSearchParams(window.location.search);
const caseName = params.get("case") || "dashboard-10";
const caseParts = caseName.split("-");
const page = params.get("page") || caseParts[0] || "dashboard";
const count = Number(params.get("count") || (Number.isFinite(Number(caseParts[1])) ? caseParts[1] : 10));
const authUser = { id: "synthetic-customer", name: "Synthetic Customer", email: "customer@example.invalid" };
const theme = params.get("theme") || "light";

function makeOrders(size) {
  return Array.from({ length: size }, (_, index) => {
    const delivered = index % 3 === 0;
    const status = caseName.includes("status-colors")
      ? ["preorder_received", "processing", "pending_payment", "cancelled", "completed"][index % 5]
      : delivered ? "delivered" : "processing";
    return {
      id: `order-${index + 1}`,
      orderNumber: `NX-${String(index + 1).padStart(4, "0")}`,
      customerId: authUser.id,
      customerName: authUser.name,
      status,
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
  document.body.dataset.theme = theme;
  window.fetch = async (url) => {
    if (url === "/api/account/shipping-credits") return new Response(JSON.stringify({ ok: true, balanceMinor: 0, entries: [] }), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const notifications = caseName === "dashboard-notifications" ? [{ id: "notice-1", title: "Shipping payment update", message: "Your shipping balance changed.", createdAt: new Date().toISOString(), actionUrl: "/payment?purpose=shipping-balance", actionLabel: "Pay Shipping Balance" }] : [];
  const root = createRoot(document.getElementById("root"));
  root.render(<MemoryRouter initialEntries={[route]}><ProfileLayout authUser={authUser} orders={orders} notifications={notifications} notificationsLoading={false} notificationsError="" addresses={[]} wishlistItems={[]} /></MemoryRouter>);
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
    const filterLabels = [...document.querySelectorAll(".profile-order-filters label")];
    const rows = filterLabels.reduce((groups, label) => {
      const top = Math.round(label.getBoundingClientRect().top);
      const group = groups.find((entry) => Math.abs(entry.top - top) <= 2);
      if (group) group.labels += 1;
      else groups.push({ top, labels: 1 });
      return groups;
    }, []);
    record("filter controls are arranged in rows", page === "orders" ? rows.length >= 2 && rows[0].labels === 3 && rows[1].labels === 3 : rows.length >= 2 && rows[0].labels === 1 && rows[1].labels === 3);
    const filter = document.querySelector(".profile-order-filters");
    const filterRect = filter?.getBoundingClientRect();
    const controls = [...document.querySelectorAll(".profile-order-filters input, .profile-order-filters select")];
    const contained = controls.every((control) => {
      const rect = control.getBoundingClientRect();
      return filterRect && rect.left >= filterRect.left && rect.right <= filterRect.right && rect.top >= filterRect.top && rect.bottom <= filterRect.bottom;
    });
    const overlaps = controls.some((left, index) => controls.slice(index + 1).some((right) => {
      const a = left.getBoundingClientRect();
      const b = right.getBoundingClientRect();
      return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    }));
    record("filter controls are contained without overlap", contained && !overlaps);
  }
  if (page === "shipments") record("shipment track is visible", document.body.textContent.includes("BATCH-AIR-001"));
  if (page === "dashboard") record("dashboard shipment counter is visible", document.body.textContent.includes("Shipments"));
  if (caseName === "dashboard-notifications") {
    const action = document.querySelector(".dashboard-notification-link");
    const style = action ? getComputedStyle(action) : null;
    record("notification action label is preserved", action?.textContent.trim() === "Pay Shipping Balance");
    record("notification action text is visible", Boolean(action && style?.color === "rgb(255, 255, 255)" && style.backgroundColor !== "rgba(0, 0, 0, 0)"));
  }
  if (caseName.includes("status-colors")) {
    const colors = [...document.querySelectorAll(".orders-card__status")].map((element) => {
      const style = getComputedStyle(element);
      return { className: element.className, background: style.backgroundColor, color: style.color };
    });
    record("status badges use semantic colors", colors.some((item) => item.className.includes("is-transit") && item.color === "rgb(29, 78, 216)") && colors.some((item) => item.className.includes("is-pending") && item.color === "rgb(161, 98, 7)") && colors.some((item) => item.className.includes("is-error") && item.color === "rgb(185, 28, 28)") && colors.some((item) => item.className.includes("is-delivered") && item.color === "rgb(22, 101, 52)"));
  }
  document.body.insertAdjacentHTML("beforeend", `<pre id="harness-result">${JSON.stringify({ results })}</pre>`);
}

run().catch((error) => document.body.insertAdjacentHTML("beforeend", `<pre id="harness-result">${JSON.stringify({ results: [{ name: "profile harness completed", passed: false, detail: error.stack || error.message }] })}</pre>`));
