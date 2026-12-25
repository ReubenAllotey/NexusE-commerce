import test from "node:test";
import assert from "node:assert/strict";
import { buildContentRequest, isContentDraft, applyContentDraft } from "./productContentDraft.js";

test("request includes only text facts and variation labels", () => {
  const req = buildContentRequest({ name: " Desk ", price: 5, mainImage: "data:image", variationGroups: [{ groupName: "Color", options: [{ label: "Blue", priceDelta: 100, imageUrl: "data:image" }] }], featuresText: "One\nTwo" }, "Furniture", "Wood");
  assert.deepEqual(req.variations, ["Color: Blue"]);
  assert.deepEqual(req.features, ["One", "Two"]);
  assert.equal(req.productFacts, "Wood");
  assert.equal(req.category, "Furniture");
  assert.doesNotMatch(JSON.stringify(req), /data:image|priceDelta|"price"/);
});
test("applying draft preserves unrelated form fields and existing lists when suggestions are empty", () => {
  const form = { price: 1, description: "old", overview: "old", featuresText: "existing", perksText: "old" };
  const draft = { description: "new", overview: "overview", features: [], perks: ["One", "Two"] };
  assert.equal(isContentDraft(draft), true);
  assert.deepEqual(applyContentDraft(form, draft), { ...form, description: "new", overview: "overview", perksText: "One\nTwo" });
  assert.equal(isContentDraft({ ...draft, perks: "not a list" }), false);
});
