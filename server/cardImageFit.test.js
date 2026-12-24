import test from "node:test";
import assert from "node:assert/strict";
import { getCardImageFit } from "../src/pages/Products/cardImageFit.js";

test("square and nearly square images fill the card edge to edge", () => {
  assert.equal(getCardImageFit(800, 800), "cover");
  assert.equal(getCardImageFit(950, 1000), "cover");
  assert.equal(getCardImageFit(1000, 950), "cover");
});

test("portrait and landscape photographs preserve the complete image", () => {
  assert.equal(getCardImageFit(736, 1104), "contain");
  assert.equal(getCardImageFit(1600, 900), "contain");
  assert.equal(getCardImageFit(949, 1000), "contain");
});

test("unloaded or invalid images do not create an unnecessary backdrop", () => {
  assert.equal(getCardImageFit(0, 0), "pending");
  assert.equal(getCardImageFit(undefined, 1000), "pending");
});
