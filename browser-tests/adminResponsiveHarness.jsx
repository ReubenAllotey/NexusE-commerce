import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import ProductEditorForm from "../src/pages/Admin/products/ProductEditorForm.jsx";
import FlashySalesPage from "../src/pages/Admin/flashySales/flashySales.jsx";
import { syntheticProduct } from "./adminResponsiveMock.js";
import "../src/App.css";

function record(results, name, passed, detail = "") { results.push({ name, passed, detail }); }
function waitFor(selector, timeout = 7000) { return new Promise((resolve, reject) => { const start = Date.now(); const poll = () => { const node = document.querySelector(selector); if (node) return resolve(node); if (Date.now() - start > timeout) return reject(new Error(`Timed out waiting for ${selector}`)); setTimeout(poll, 25); }; poll(); }); }
function button(label) { const node = [...document.querySelectorAll("button")].find((item) => item.textContent.trim().toLowerCase() === label.toLowerCase()); if (!node) throw new Error(`Missing button ${label}`); return node; }
function buttonContaining(label) { const node = [...document.querySelectorAll("button")].find((item) => item.textContent.trim().toLowerCase().includes(label.toLowerCase())); if (!node) throw new Error(`Missing button containing ${label}`); return node; }
function hasOverflow() { return document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth; }
function waitForDisabled(label, timeout = 2000) { return new Promise((resolve) => { const start = Date.now(); const poll = () => { const node = [...document.querySelectorAll("button")].find((item) => item.textContent.trim().toLowerCase() === label.toLowerCase()); if (node?.disabled || Date.now() - start > timeout) return resolve(Boolean(node?.disabled)); setTimeout(poll, 25); }; poll(); }); }

function runEditor(results) {
  const root = createRoot(document.getElementById("root"));
  root.render(<ProductEditorForm title="Synthetic product" initialProduct={syntheticProduct} onSubmit={async () => ({ ok: true })} onCancel={() => {}} />);
  return waitFor(".admin-product-form__variation-combination-card").then(() => {
    record(results, "variation cards fit viewport", hasOverflow());
    record(results, "combined variation fields are grouped", Boolean(document.querySelector(".admin-product-form__variation-combination-price-row") && document.querySelector(".admin-product-form__variation-combination-inventory-row")));
    button("Deselect all").click();
    return waitForDisabled("Apply to selected").then((isDisabled) => {
      record(results, "apply is disabled with zero selections", isDisabled);
      buttonContaining("add variation").click();
      return waitFor(".admin-product-form__modal").then(() => {
        const modal = document.querySelector(".admin-product-form__modal");
        const body = document.querySelector(".admin-product-form__modal-body");
      const rect = modal.getBoundingClientRect();
        record(results, "add variation modal renders", Boolean(modal));
        record(results, "modal controls remain within viewport", hasOverflow());
      record(results, "modal is visible within viewport", rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0, `rect=${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)},${Math.round(rect.height)} viewport=${window.innerWidth}x${window.innerHeight}`);
        record(results, "modal body is independently scrollable", getComputedStyle(body).overflowY === "auto");
        record(results, "mobile form controls use full width", [...modal.querySelectorAll("select, input")].every((node) => node.getBoundingClientRect().width <= modal.getBoundingClientRect().width));
      });
    });
  });
}

function runFlashy(results) {
  const root = createRoot(document.getElementById("root"));
  root.render(<MemoryRouter><FlashySalesPage /></MemoryRouter>);
  return waitFor(".admin-flashy-page").then(() => {
    const cards = document.querySelectorAll(".admin-flashy-page .admin-orders-stat");
    const widths = [...cards].map((node) => Math.round(node.getBoundingClientRect().width));
    record(results, "flashy summary has four cards", cards.length === 4, `widths=${widths.join(",")}`);
    record(results, "flashy page has no horizontal overflow", hasOverflow());
    record(results, "flashy metric icons render", document.querySelectorAll(".admin-orders-stat__icon").length === 4);
  });
}

async function run() {
  const results = [];
  const mode = new URLSearchParams(location.search).get("mode") || "editor";
  if (mode === "flashy") await runFlashy(results); else await runEditor(results);
  document.body.insertAdjacentHTML("beforeend", `<pre id="harness-result">${JSON.stringify({ mode, results })}</pre>`);
}

run().catch((error) => document.body.insertAdjacentHTML("beforeend", `<pre id="harness-result">${JSON.stringify({ results: [{ name: "harness completed", passed: false, detail: error.message }] })}</pre>`));
