import { createRoot } from "react-dom/client";
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from "react-router-dom";
import Shipments from "../src/pages/Profile/Shipments.jsx";
import "../src/App.css";

const rows = [
  { id: "order-one", orderNumber: "ORD-20261221155711409-CD8ABE9C", paymentStatus: "paid", items: [{ id: "item-one", name: "Bubble gun", variant: { label: "Pink" }, lineShipping: 2, shippingPaidAmount: 1, shippingFeeStatus: "ready" }] },
  { id: "order-two", orderNumber: "ORD-20261221150016322-6849E384", paymentStatus: "paid", items: [{ id: "item-two", name: "Bubble gun", variant: { label: "Blue" }, lineShipping: 1, shippingPaidAmount: 1, shippingFeeStatus: "ready" }] },
];
const results = [];
const record = (name, passed, detail = "") => results.push({name, passed: Boolean(passed), detail});
const pause = () => new Promise(resolve => setTimeout(resolve, 80));
const visible = el => el && el.getClientRects().length > 0;
function setValue(el, value) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

export function PaymentTarget() {
  const location = useLocation();
  const navigate = useNavigate();
  return <div id="target" data-query={location.search}><button onClick={() => navigate(-1)}>Back</button></div>;
}
export function Page() {
  return <main className="profile-page"><div className="profile-shell">
    <div className="profile-hero"><p>Signed in as</p><strong>Test customer</strong><span>customer@example.test</span></div>
    <section className="profile-layout"><aside className="profile-sidebar">Profile</aside><div className="profile-content"><Shipments orders={rows} /></div></section>
  </div><aside className="whatsapp-widget" style={{left: "80%",top:"55%"}}>Support bubble</aside></main>;
}
async function run() {
  document.body.dataset.theme = new URLSearchParams(location.search).get("theme") || "light";
  createRoot(document.getElementById("root")).render(<MemoryRouter initialEntries={["/profile/shipments"]}><Routes><Route path="/profile/shipments" element={<Page />} /><Route path="/payment" element={<PaymentTarget />} /></Routes></MemoryRouter>);
  for (let i=0; i<60 && !document.querySelector(".customer-shipment-timeline"); i++) await pause();
  const stack = document.querySelector(".shipments-stack");
  const box = stack.getBoundingClientRect();
  const within = el => {
    const r = el.getBoundingClientRect();
    return r.left >= box.left - 1 && r.right <= box.right + 1;
  };
  record("no viewport overflow", document.documentElement.scrollWidth <= innerWidth + 1);
  const controls = [...stack.querySelectorAll("button, .customer-shipment-step, .shipment-card__meta > div, .shipment-payment-card, .shipment-panel")].filter(visible);
  record("all visible controls, stages and panels fit the content", controls.every(within), controls.filter(el => !within(el)).map(el => el.className).join(", "));
  record("every shipment stage exists and is visible", [...stack.querySelectorAll(".customer-shipment-step")].length === 5 && [...stack.querySelectorAll(".customer-shipment-step")].every(el => visible(el) && within(el)));
  const steps = [...stack.querySelectorAll(".customer-shipment-step")];
  const narrow = document.querySelector(".profile-section").clientWidth - 2 * parseFloat(getComputedStyle(document.querySelector(".profile-section")).paddingLeft) <= 720;
  record("mobile timeline vertical, desktop horizontal", narrow ? steps[1].getBoundingClientRect().top > steps[0].getBoundingClientRect().bottom - 1 : steps[1].getBoundingClientRect().left > steps[0].getBoundingClientRect().left);
  record("correct history layout", narrow ? visible(stack.querySelector(".shipment-payment-cards")) && !visible(stack.querySelector(".shipment-payment-history")) : !visible(stack.querySelector(".shipment-payment-cards")) && visible(stack.querySelector(".shipment-payment-history")));
  record("support bubble does not overlay mobile controls", innerWidth > 767 || !visible(document.querySelector(".whatsapp-widget")));
  stack.querySelector(".shipment-payment-trigger button").click();
  await pause();
  const dialog = stack.querySelector("dialog");
  const bounds = dialog.getBoundingClientRect();
  record("payment modal fits viewport", dialog.open && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight + 1);
  setValue(dialog.querySelector("select"), "item-one");
  await pause();
  record("item payment selection shows balance", dialog.textContent.includes("GH₵1.00"));
  dialog.querySelectorAll("input[type=radio]")[1].click();
  await pause();
  dialog.querySelector("button[type=submit]").click();
  await pause();
  record("required partial amount validation", dialog.querySelector("[role=alert]")?.textContent.includes("Enter the amount"));
  setValue(dialog.querySelector("input[type=number]"), "0.50");
  await pause();
  dialog.querySelector("button[type=submit]").click();
  await pause();
  const query = new URLSearchParams(document.querySelector("#target")?.dataset.query);
  record("partial payment routes to correct item and amount", query.get("itemId") === "item-one" && query.get("amount") === "0.50" && query.get("shippingMode") === "partial");
  document.querySelector("#target button")?.click();
  await pause();
  const cardPay = [...document.querySelectorAll(".shipment-payment-cards button, .shipment-payment-history button")].find(visible);
  cardPay?.click();
  await pause();
  record("history payment preselects the item", document.querySelector("dialog[open] select")?.value === "item-one");
  document.querySelector(".shipment-payment-dialog__close")?.click();
  await pause();
  window.scrollTo(0,0);
  const pre = document.createElement("pre");
  pre.id = "harness-result"; pre.hidden = true; pre.textContent = JSON.stringify({results}); document.body.append(pre);
}
run().catch(error => { const pre = document.createElement("pre"); pre.id="harness-result"; pre.textContent=JSON.stringify({results:[{name:"harness",passed:false,detail:error.stack}]}); document.body.append(pre); });
