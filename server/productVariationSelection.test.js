import test from "node:test";
import assert from "node:assert/strict";
import {
  findSelectedVariationCombination,
  hasAvailableVariationCombination,
  isVariationOptionAvailable,
  reconcileVariationSelection,
} from "../src/pages/Products/variationSelection.js";

const combinations = [
  { id: "red-40", isActive: true, stockQuantity: 2, selectedOptions: [{ groupName: "Color", value: "red" }, { groupName: "Size", value: "40" }] },
  { id: "red-42", isActive: true, stockQuantity: 1, selectedOptions: [{ groupName: "Color", value: "red" }, { groupName: "Size", value: "42" }] },
  { id: "white-39", isActive: true, stockQuantity: 1, selectedOptions: [{ groupName: "Color", value: "white" }, { groupName: "Size", value: "39" }] },
  { id: "white-40", isActive: true, stockQuantity: 1, selectedOptions: [{ groupName: "Color", value: "white" }, { groupName: "Size", value: "40" }] },
  { id: "white-41", isActive: true, stockQuantity: 1, selectedOptions: [{ groupName: "Color", value: "white" }, { groupName: "Size", value: "41" }] },
  { id: "black-39", isActive: true, stockQuantity: 1, selectedOptions: [{ groupName: "Color", value: "black" }, { groupName: "Size", value: "39" }] },
  { id: "black-42", isActive: true, stockQuantity: 0, selectedOptions: [{ groupName: "Color", value: "black" }, { groupName: "Size", value: "42" }] },
];

const groups = [{ id: "color", groupName: "Color" }, { id: "size", groupName: "Size" }];

test("combination availability follows active in-stock records", () => {
  assert.equal(isVariationOptionAvailable(combinations, groups[1], { value: "40" }, [{ groupName: "Color", value: "red" }]), true);
  assert.equal(isVariationOptionAvailable(combinations, groups[1], { value: "39" }, [{ groupName: "Color", value: "red" }]), false);
  assert.equal(isVariationOptionAvailable(combinations, groups[1], { value: "42" }, [{ groupName: "Color", value: "black" }]), false);
});

test("changing an earlier selection removes an incompatible later selection", () => {
  const selection = [
    { groupName: "Color", value: "red" },
    { groupName: "Size", value: "40" },
  ];
  const changed = reconcileVariationSelection(groups, combinations, [
    { groupName: "Color", value: "black" },
    selection[1],
  ]);
  assert.deepEqual(changed, [{ groupName: "Color", value: "black" }]);
});

test("complete valid selections remain cart-eligible while unavailable combinations do not", () => {
  assert.equal(hasAvailableVariationCombination(combinations, [{ groupName: "Color", value: "red" }, { groupName: "Size", value: "40" }]), true);
  assert.equal(hasAvailableVariationCombination(combinations, [{ groupName: "Color", value: "black" }, { groupName: "Size", value: "42" }]), false);
});

test("an earlier group can replace an incompatible later selection", () => {
  assert.equal(isVariationOptionAvailable(combinations, groups[0], { value: "white" }, [{ groupName: "Color", value: "red" }, { groupName: "Size", value: "42" }], groups), true);
});

test("selected combination matching preserves the persisted image and price record", () => {
  const match = findSelectedVariationCombination(combinations, [{ groupName: "Color", optionId: "red", value: "red" }, { groupName: "Size", optionId: "40", value: "40" }]);
  assert.equal(match?.id, "red-40");
});
