import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ProductEditorForm from "../src/pages/Admin/products/ProductEditorForm.jsx";
import ProductView from "../src/pages/Products/productView.jsx";
import "../src/App.css";

const productId = "00000000-0000-4000-8000-000000000001";
const redImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23ef4444'/%3E%3C/svg%3E";
const redCombinationImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23f97316'/%3E%3C/svg%3E";
const whiteImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='%23f8fafc'/%3E%3C/svg%3E";
const editorProduct = {
  id: productId,
  name: "Synthetic Variation Shoe",
  price: 100,
  compareAt: 120,
  pricingCurrency: "GHS",
  variationGroups: [
    { id: "color", groupName: "Color", kind: "color", isRequired: true, options: [{ id: "red", label: "Red", value: "red", imageUrl: redImage }, { id: "white", label: "White", value: "white", imageUrl: whiteImage }] },
    { id: "size", groupName: "Size", kind: "size", isRequired: true, options: [{ id: "40", label: "40", value: "40" }, { id: "42", label: "42", value: "42" }] },
  ],
  variationCombinations: [
    { id: "red-40", combinationKey: "color=red::size=40", selectedOptions: [{ groupName: "Color", value: "red", label: "Red" }, { groupName: "Size", value: "40", label: "40" }], price: 145, compareAt: 160, sku: "SYN-RED-40", stockQuantity: 4, imageUrl: redCombinationImage, isActive: true },
    { id: "red-42", combinationKey: "color=red::size=42", selectedOptions: [{ groupName: "Color", value: "red", label: "Red" }, { groupName: "Size", value: "42", label: "42" }], price: 150, compareAt: 165, sku: "SYN-RED-42", stockQuantity: 2, imageUrl: redImage, isActive: true },
    { id: "white-40", combinationKey: "color=white::size=40", selectedOptions: [{ groupName: "Color", value: "white", label: "White" }, { groupName: "Size", value: "40", label: "40" }], price: 125, compareAt: 140, sku: "SYN-WHITE-40", stockQuantity: 3, imageUrl: whiteImage, isActive: true },
    { id: "white-42", combinationKey: "color=white::size=42", selectedOptions: [{ groupName: "Color", value: "white", label: "White" }, { groupName: "Size", value: "42", label: "42" }], price: 130, compareAt: 145, sku: "SYN-WHITE-42", stockQuantity: 0, imageUrl: whiteImage, isActive: true },
  ],
};

function record(results, name, passed, detail = "") { results.push({ name, passed, detail }); }
function waitFor(selector, timeout = 7000) { return new Promise((resolve, reject) => { const start = Date.now(); const poll = () => { const node = document.querySelector(selector); if (node) return resolve(node); if (Date.now() - start > timeout) return reject(new Error(`Timed out waiting for ${selector}`)); setTimeout(poll, 25); }; poll(); }); }
function clickByLabel(label) { const button = [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === label); if (!button) throw new Error(`Missing button ${label}`); button.click(); return button; }
function clickOption(label, group) { const button = document.querySelector(`[aria-label="Choose ${label} for ${group}"]`); if (!button) throw new Error(`Missing option ${group}/${label}`); button.click(); return button; }

function runEditor(results) {
  const root = createRoot(document.getElementById("root"));
  root.render(<ProductEditorForm title="Synthetic product" initialProduct={editorProduct} onSubmit={async () => ({ ok: true })} onCancel={() => {}} />);
  return waitFor('.admin-product-form__variation-combination-card').then(() => {
    record(results, "admin variation cards render", document.querySelectorAll('.admin-product-form__variation-combination-card').length === 4);
    record(results, "admin fields are grouped", Boolean(document.querySelector('.admin-product-form__variation-combination-price-row') && document.querySelector('.admin-product-form__variation-combination-inventory-row')));
    record(results, "admin GHS labels are visible", document.body.textContent.includes("Price (GHS)"));
    record(results, "admin image controls render", document.body.textContent.includes("Change image"));
    record(results, "admin variation section has no page overflow", document.documentElement.scrollWidth <= window.innerWidth);
    document.querySelector('.admin-product-form__variation-combinations')?.scrollIntoView({ block: "start" });
  });
}

function runProduct(results) {
  const payloads = [];
  const root = createRoot(document.getElementById("root"));
  root.render(<MemoryRouter initialEntries={["/products/synthetic-variation-shoe"]}><Routes><Route path="/products/:productSlug" element={<ProductView onAddToCart={(selectedProduct, _quantity, payload) => payloads.push({ ...payload, resolvedPrice: selectedProduct.variationCombinations.find((combination) => combination.id === payload.combinationId)?.price })} />} /></Routes></MemoryRouter>);
  return waitFor('[aria-label="Choose Red for Color"]').then(() => {
    record(results, "synthetic option controls loaded", document.querySelectorAll('[aria-label^="Choose "]').length >= 4, [...document.querySelectorAll('[aria-label^="Choose "]')].map((node) => `${node.getAttribute("aria-label")}:${node.disabled}`).join(" | "));
    clickOption("Red", "Color");
    clickByLabel("42");
    return new Promise((resolve) => setTimeout(resolve, 100));
  }).then(async () => {
    const pressed = [...document.querySelectorAll('[aria-pressed="true"]')].map((node) => node.getAttribute("aria-label") || node.textContent.trim()).join(" | ");
    const productRoot = document.querySelector("main.product-view");
    record(results, "red 42 shows combination price", document.body.textContent.includes("GH₵150"), `${document.body.textContent.match(/GH₵\d+(?:\.\d+)?/g)?.join(",") || "no prices"}; pressed=${pressed}; combination=${productRoot?.getAttribute("data-active-combination") || "none"}; count=${productRoot?.getAttribute("data-variation-combination-count")}; selected=${productRoot?.getAttribute("data-selected-options")}; combos=${productRoot?.getAttribute("data-combination-options")}`);
    record(results, "red 42 uses combination image", document.querySelector('.product-view__main-image > img')?.getAttribute("src") === redCombinationImage, document.querySelector('[aria-label="Choose Red for Color"]')?.getAttribute("aria-pressed") || "not pressed");
    clickOption("White", "Color");
    return new Promise((resolve) => setTimeout(resolve, 100));
  }).then(async () => {
    const size42 = [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === "42");
    record(results, "switching color clears incompatible size", Boolean(size42 && size42.getAttribute("aria-pressed") !== "true"), `pressed=${size42?.getAttribute("aria-pressed")};disabled=${size42?.disabled}`);
    record(results, "out-of-stock combination is disabled", Boolean(size42?.disabled), `pressed=${size42?.getAttribute("aria-pressed")};disabled=${size42?.disabled}`);
    const size40 = clickByLabel("40");
    await new Promise((resolve) => setTimeout(resolve, 100));
    record(results, "valid white 40 remains selectable", Boolean(size40 && !size40.disabled));
    clickByLabel("Add to Cart");
    record(results, "cart payload keeps combination identity", payloads[0]?.selectedOptions?.every((option) => option.combinationId) === true);
    record(results, "cart payload keeps authoritative price", payloads[0]?.resolvedPrice === 125, JSON.stringify({ combinationId: payloads[0]?.combinationId, resolvedPrice: payloads[0]?.resolvedPrice }));
    record(results, "product variation section has no page overflow", document.documentElement.scrollWidth <= window.innerWidth);
    document.querySelector('.product-view__variations')?.scrollIntoView({ block: "start" });
  });
}

async function run() {
  const results = [];
  const mode = new URLSearchParams(location.search).get("mode") || "product";
  if (mode === "editor") await runEditor(results);
  else await runProduct(results);
  document.body.insertAdjacentHTML("beforeend", `<pre id="harness-result">${JSON.stringify({ mode, results })}</pre>`);
}
run().catch((error) => document.body.insertAdjacentHTML("beforeend", `<pre id="harness-result">${JSON.stringify({ results: [{ name: "harness completed", passed: false, detail: error.message }] })}</pre>`));
