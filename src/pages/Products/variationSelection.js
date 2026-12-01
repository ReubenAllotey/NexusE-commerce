function text(value) {
  return String(value ?? "").trim().toLowerCase();
}

function optionValue(option) {
  return text(option?.value ?? option?.label ?? option?.option_value ?? option?.option_label);
}

function optionGroup(option) {
  return text(option?.groupName ?? option?.group_name ?? option?.groupId ?? option?.group_id);
}

function sameOption(left, right) {
  const leftId = text(left?.optionId ?? left?.option_id ?? left?.id);
  const rightId = text(right?.optionId ?? right?.option_id ?? right?.id);
  if (leftId && rightId) {
    return leftId === rightId;
  }
  return optionValue(left) === optionValue(right);
}

export function isAvailableVariationCombination(combination) {
  if (!combination || combination.isActive === false || combination.is_active === false) {
    return false;
  }

  if (combination.stockQuantity != null && combination.stock_quantity != null) {
    return Number(combination.stockQuantity ?? combination.stock_quantity) > 0;
  }
  if (combination.stockQuantity != null || combination.stock_quantity != null) {
    return Number(combination.stockQuantity ?? combination.stock_quantity) > 0;
  }
  return true;
}

export function combinationMatchesSelection(combination, selectedOptions = []) {
  const selected = Array.isArray(selectedOptions) ? selectedOptions : [];
  const options = Array.isArray(combination?.selectedOptions ?? combination?.selected_options)
    ? combination.selectedOptions ?? combination.selected_options
    : [];

  return selected.every((selectedOption) => {
    const matching = options.find((option) => optionGroup(option) === optionGroup(selectedOption));
    return Boolean(matching && sameOption(matching, selectedOption));
  });
}

export function hasAvailableVariationCombination(combinations = [], selectedOptions = []) {
  return (Array.isArray(combinations) ? combinations : []).some(
    (combination) => isAvailableVariationCombination(combination) && combinationMatchesSelection(combination, selectedOptions),
  );
}

export function findSelectedVariationCombination(combinations = [], selectedOptions = []) {
  const selected = Array.isArray(selectedOptions) ? selectedOptions : [];
  return (Array.isArray(combinations) ? combinations : []).find((combination) => {
    const options = Array.isArray(combination?.selectedOptions ?? combination?.selected_options)
      ? combination.selectedOptions ?? combination.selected_options
      : [];
    return isAvailableVariationCombination(combination)
      && options.length === selected.length
      && combinationMatchesSelection(combination, selected);
  }) ?? null;
}

export function isVariationOptionAvailable(combinations = [], group, option, selectedOptions = [], variationGroups = []) {
  const candidate = {
    ...option,
    groupId: group?.id ?? group?.groupId,
    groupName: group?.groupName ?? group?.group_name,
  };
  const groupOrder = new Map(
    (Array.isArray(variationGroups) ? variationGroups : []).map((entry, index) => [optionGroup(entry), index]),
  );
  const currentOrder = groupOrder.get(optionGroup(candidate));
  const withoutGroup = (Array.isArray(selectedOptions) ? selectedOptions : []).filter(
    (selected) => optionGroup(selected) !== optionGroup(candidate),
  );
  const constrained = withoutGroup.filter((selected) => {
    if (currentOrder == null) return true;
    return (groupOrder.get(optionGroup(selected)) ?? Number.MAX_SAFE_INTEGER) < currentOrder;
  });
  return hasAvailableVariationCombination(combinations, [...constrained, candidate]);
}

export function reconcileVariationSelection(variationGroups = [], combinations = [], selectedOptions = []) {
  const selected = Array.isArray(selectedOptions) ? selectedOptions : [];
  if (!Array.isArray(combinations) || combinations.length === 0) {
    return selected;
  }

  const groupOrder = new Map(
    (Array.isArray(variationGroups) ? variationGroups : []).map((group, index) => [optionGroup(group), index]),
  );
  const ordered = [...selected].sort(
    (left, right) => (groupOrder.get(optionGroup(left)) ?? Number.MAX_SAFE_INTEGER)
      - (groupOrder.get(optionGroup(right)) ?? Number.MAX_SAFE_INTEGER),
  );
  const result = [];

  for (const option of ordered) {
    const candidate = [...result, option];
    if (hasAvailableVariationCombination(combinations, candidate)) {
      result.push(option);
    }
  }

  return result;
}
