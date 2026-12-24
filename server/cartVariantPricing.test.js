import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

test("cart and shipping use the selected combination instead of GH₵1 base price", async () => {
  const vite = await createServer({
    configFile: "browser-tests/variation-vite.config.js",
    server: { middlewareMode: true, watch: null, hmr: false },
  });
  try {
    const { loadProductBySlug, resolveProductPrice } = await vite.ssrLoadModule("/src/pages/Products/productData.js");
    const { mapCartRowsToItems, addCartLine } = await vite.ssrLoadModule("/src/shared/cartWishlistStorage.js");
    const { resolveShippingLine } = await vite.ssrLoadModule("/src/shared/shippingCheckout.js");
    const { product: loaded } = await loadProductBySlug("synthetic-variation-shoe");
    const product = { ...loaded, price: 1 };
    const combination = product.variationCombinations.find(c => c.price === 125);
    const selectedOptions = combination.selectedOptions.map(o => ({ ...o, combinationId: combination.id, priceDelta: 1 }));
    const row = { product_id: product.id, quantity: 2, selected_options: selectedOptions, variant_key: combination.combinationKey };
    const [item] = mapCartRowsToItems([row], [product]);
    assert.equal(item.price, 125);
    assert.equal(item.invalidSelection, false);
    assert.equal(resolveProductPrice(product, selectedOptions), 125);
    assert.equal(resolveShippingLine(product, item).lineSubtotal, 250);
    assert.equal(resolveShippingLine(item, item).lineSubtotal, 250);
    assert.equal(mapCartRowsToItems([{ ...row, selected_options: [] }], [product])[0].invalidSelection, true);
    assert.equal((await addCartLine({ product, selectedOptions: [], products: [product] })).ok, false);
    assert.equal(mapCartRowsToItems([{ ...row, quantity: 4 }], [product])[0].invalidSelection, true);
    assert.equal(resolveProductPrice({ price: 1 }, []), 1);
    assert.equal(resolveProductPrice({ price: 1 }, [{ priceDelta: 12 }]), 12);
    const zero = { ...product, variationCombinations: [{ ...combination, price: 0 }] };
    assert.equal(resolveProductPrice(zero, selectedOptions), 0);
  } finally {
    await vite.close();
  }
});

test("storefront catalog skips detail-only fields but preserves product pricing and variants", async () => {
  const vite = await createServer({
    configFile: "browser-tests/variation-vite.config.js",
    server: { middlewareMode: true, watch: null, hmr: false },
  });
  try {
    const { loadProducts, loadProductBySlug, resolveProductPrice } = await vite.ssrLoadModule("/src/pages/Products/productData.js");
    const [first, second] = await Promise.all([loadProducts({ summary: true }), loadProducts({ summary: true })]);
    assert.equal(first.ok, true);
    assert.equal(first, second);
    const summary = first.products[0];
    const { product: detail } = await loadProductBySlug(summary.slug);
    assert.equal(summary.id, detail.id);
    assert.deepEqual(summary.variationCombinations, detail.variationCombinations);
    assert.deepEqual(summary.variationGroups, detail.variationGroups);
    assert.equal(resolveProductPrice(summary, []), resolveProductPrice(detail, []));
    assert.deepEqual(summary.features, []);
    assert.deepEqual(summary.perks, []);
  } finally {
    await vite.close();
  }
});
