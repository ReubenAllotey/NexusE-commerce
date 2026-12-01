function cleanText(value) {
  return String(value ?? "").trim();
}

// Product saves recreate variation options before combinations are persisted.
// Resolve by the submitted group/value instead of forwarding stale editor IDs.
export function prepareVariationCombinationsForPricing(combinations = []) {
  if (!Array.isArray(combinations)) return [];

  return combinations.map((combination) => ({
    ...combination,
    selectedOptions: (Array.isArray(combination?.selectedOptions)
      ? combination.selectedOptions
      : Array.isArray(combination?.selected_options)
        ? combination.selected_options
        : []
    ).map((option) => {
      const groupName = cleanText(option?.groupName ?? option?.group_name);
      const value = cleanText(option?.value ?? option?.label ?? option?.option_value);
      return {
        ...option,
        groupName,
        value,
        label: cleanText(option?.label ?? option?.option_label ?? value),
        optionId: undefined,
        option_id: undefined,
        groupId: undefined,
        group_id: undefined,
      };
    }),
  }));
}
