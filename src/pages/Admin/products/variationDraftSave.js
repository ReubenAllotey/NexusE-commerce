const text = (value) => String(value ?? "").trim();
const isHex = (value) => /^#[0-9a-f]{6}$/i.test(value);
const optionHasContent = (option) =>
  Boolean(text(option.label) || text(option.value) || text(option.imageUrl) ||
    text(option.swatchColor) || Number(option.priceDelta) ||
    (option.compareAtDelta != null && option.compareAtDelta !== ""));

export function addPendingVariationOption(draft, selection, customLabel, customHex, {
  slugify, getPreset, createOption,
}) {
  if (!selection) return { draft };
  const custom = selection === "__custom__" || selection === "__custom_color__";
  const label = text(custom ? customLabel : selection);
  if (!label) return { error: "Enter a name for the custom option, or clear the quick-add selection." };
  const value = slugify(label);
  if (!value) return { error: "Enter an option name that contains letters or numbers." };
  if (selection === "__custom_color__" && !isHex(customHex)) {
    return { error: "Enter a valid six-digit HEX color (for example, #1C3FB7)." };
  }
  const options = draft.options ?? [];
  if (options.some((option) => text(option.label).toLowerCase() === label.toLowerCase() ||
      text(option.value).toLowerCase() === value.toLowerCase())) {
    return { error: `${label} has already been added. Clear the quick-add selection to save the existing options.` };
  }
  const swatchColor = text(draft.groupName).toLowerCase() === "color"
    ? (custom ? customHex : getPreset(draft.groupName, selection)?.swatchColor ?? "") : "";
  const blankIndex = options.findIndex((option) => !optionHasContent(option));
  const fields = { label, value, swatchColor };
  return {
    draft: {
      ...draft,
      options: blankIndex === -1
        ? [...options, { ...createOption(options.length, options.length === 0), ...fields }]
        : options.map((option, index) => index === blankIndex ? { ...option, ...fields } : option),
    },
  };
}

export function validateVariationDraft(draft) {
  const groupName = text(draft.groupName);
  const options = (draft.options ?? []).filter(optionHasContent);
  if (!groupName) return { error: "Select or enter a variation name." };
  if (!options.length) return { error: "Add at least one variation option, such as a size or color." };
  if (options.some((option) => !text(option.label) || !text(option.value))) {
    return { error: "Complete the label and value for each option, or remove the incomplete row." };
  }
  if (groupName.toLowerCase() === "color" && options.some((option) => option.swatchColor && !isHex(option.swatchColor))) {
    return { error: "Use a valid six-digit HEX color for each color option (for example, #1C3FB7)." };
  }
  const labels = options.map((option) => text(option.label).toLowerCase());
  const values = options.map((option) => text(option.value).toLowerCase());
  if (new Set(labels).size !== labels.length || new Set(values).size !== values.length) {
    return { error: "Each variation option must have a unique label and value." };
  }
  return { draft: { ...draft, groupName, options: options.some((option) => option.isDefault)
    ? options : options.map((option, index) => ({ ...option, isDefault: index === 0 })) } };
}
