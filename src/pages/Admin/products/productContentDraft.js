const clip = (value, length) => String(value ?? "").trim().slice(0, length);
const lines = (value) => String(value ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 16).map((line) => clip(line, 200));

// Send only listing facts, never image data, prices, stock, shipment data or customer details.
export function buildContentRequest(form, category, notes) {
  return {
    productName: clip(form.name, 240),
    category: clip(category, 240),
    subcategoryLabel: clip(form.subcategoryLabel, 240),
    productFacts: clip(notes, 2400),
    variations: (form.variationGroups ?? []).map((group) => {
      const name = clip(group.groupName, 80);
      const options = (group.options ?? []).map((option) => clip(option.label, 80)).filter(Boolean);
      return name && options.length ? clip(`${name}: ${options.join(", ")}`, 200) : "";
    }).filter(Boolean).slice(0, 12),
    description: clip(form.description, 1200),
    overview: clip(form.overview, 2000),
    features: lines(form.featuresText),
    perks: lines(form.perksText),
  };
}

export function isContentDraft(value) {
  return typeof value?.description === "string" && !!value.description.trim() &&
    typeof value?.overview === "string" && !!value.overview.trim() &&
    [value.features, value.perks].every((list) => Array.isArray(list) && list.every((item) => typeof item === "string"));
}

export function applyContentDraft(form, draft) {
  return {
    ...form,
    description: draft.description,
    overview: draft.overview,
    featuresText: draft.features.length ? draft.features.join("\n") : form.featuresText,
    perksText: draft.perks.length ? draft.perks.join("\n") : form.perksText,
  };
}
