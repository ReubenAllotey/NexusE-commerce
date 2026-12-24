import test from "node:test";
import assert from "node:assert/strict";
import { addPendingVariationOption, validateVariationDraft } from "./variationDraftSave.js";

const blank = { id: "initial", label: "", value: "", priceDelta: 0, compareAtDelta: null, isDefault: true };
const deps = {
  slugify: (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
  getPreset: () => ({ swatchColor: "#000000" }),
  createOption: (index, isDefault) => ({ ...blank, id: String(index), isDefault }),
};

test("Save includes a selected preset and reuses the empty initial row", () => {
  const result = addPendingVariationOption({ groupName: "Color", options: [blank] }, "Black", "", "", deps);
  const { draft } = validateVariationDraft(result.draft);
  assert.deepEqual(draft.options, [{ ...blank, label: "Black", value: "black", swatchColor: "#000000" }]);
});

test("Save includes a typed custom color and preserves existing image and price", () => {
  const existing = { ...blank, label: "Blue", value: "blue", imageUrl: "/api/media/example", priceDelta: 12 };
  const result = addPendingVariationOption({ groupName: "Color", options: [existing] }, "__custom_color__", "Rose Gold", "#B76E79", deps);
  const { draft } = validateVariationDraft(result.draft);
  assert.deepEqual(draft.options[0], existing);
  assert.equal(draft.options[1].value, "rose-gold");
  assert.equal(draft.options[1].swatchColor, "#B76E79");
});

test("invalid, duplicate and missing option details produce actionable errors", () => {
  const draft = { groupName: "Color", options: [{ ...blank, label: "Black", value: "black" }] };
  assert.match(addPendingVariationOption(draft, "Black", "", "", deps).error, /already been added/);
  assert.match(addPendingVariationOption(draft, "__custom_color__", "Rose", "#123", deps).error, /HEX/);
  assert.match(addPendingVariationOption(draft, "__custom__", "", "", deps).error, /Enter a name/);
  assert.match(validateVariationDraft({ groupName: "", options: [] }).error, /variation name/);
  assert.match(validateVariationDraft({ groupName: "Size", options: [blank] }).error, /at least one/);
  assert.match(validateVariationDraft({ groupName: "Size", options: [{ ...blank, priceDelta: 12 }] }).error, /Complete the label/);
});

test("manual options are retained; empty rows are discarded and default restored", () => {
  const row = { ...blank, id: "manual", label: "Large", value: "large", isDefault: false, imageUrl: "/api/media/example" };
  const { draft } = validateVariationDraft({ groupName: "Size", options: [blank, row] });
  assert.deepEqual(draft.options, [{ ...row, isDefault: true }]);
});
