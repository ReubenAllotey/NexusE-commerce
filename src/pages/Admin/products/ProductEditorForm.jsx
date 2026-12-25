import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useCategoryRecords } from "../../../shared/categoryStorage";
import { supabase } from "../../../lib/supabaseClient";
import {
  DEFAULT_AVAILABILITY_TYPE,
  PRODUCT_SHIPPING_METHOD_OPTIONS,
  getAvailabilityMeta,
  normalizeVariationGroups,
  slugify,
} from "../../Products/productData";
import {
  getVariationOptionPreset,
  getVariationPreset,
  variationNames,
} from "./variationPresets";
import AiProductAssistant from "./AiProductAssistant";
import { addPendingVariationOption, validateVariationDraft } from "./variationDraftSave.js";
import { prepareProductMedia, createProductImageUploader } from "./productMediaUpload.js";
import { buildContentRequest, isContentDraft, applyContentDraft } from "./productContentDraft.js";
import "./productContentAi.css";

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Unable to read the selected file."));
    reader.readAsDataURL(file);
  });
}

async function readProductImageFile(file) {
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type.toLowerCase())) {
    throw new Error("Select a JPEG, PNG, WebP or still GIF image.");
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error("Image is too large. Select an image under 8 MB.");
  }
  return readFileAsDataUrl(file);
}

function resolveCategoryLabel(categoryId, categoryRecords = []) {
  const lookup = new Map(categoryRecords.map((record) => [record.id, record]));
  const visited = new Set();
  const labels = [];
  let current = lookup.get(categoryId) ?? null;

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    labels.unshift(current.name ?? "");
    current = current.parentId ? lookup.get(current.parentId) ?? null : null;
  }

  return labels.filter(Boolean).join(" / ");
}

function createEditorId(prefix = "variation") {
  const randomId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  return `${prefix}-${randomId}`;
}

function normalizeEditorVariationOption(option = {}, index = 0) {
  const label = String(option?.label ?? option?.option_label ?? option?.name ?? option?.value ?? "").trim();
  const value = String(option?.value ?? option?.option_value ?? "").trim() || slugify(label);
  const rawCompareAtDelta = option?.compareAtDelta ?? option?.compare_at_delta ?? null;

  return {
    id: String(option?.id ?? "").trim() || createEditorId("variation-option"),
    label,
    value,
    priceDelta: Number.isFinite(Number(option?.priceDelta ?? option?.price_delta))
      ? Number(option?.priceDelta ?? option?.price_delta)
      : 0,
    compareAtDelta:
      rawCompareAtDelta === "" || rawCompareAtDelta == null ? null : Number(rawCompareAtDelta),
    swatchColor: String(option?.swatchColor ?? option?.swatch_color ?? "").trim(),
    imageUrl: String(option?.imageUrl ?? option?.image_url ?? "").trim(),
    displayOrder: Math.max(Math.round(Number(option?.displayOrder ?? option?.display_order ?? index + 1) || 0), 0),
    isDefault: Boolean(option?.isDefault ?? option?.is_default),
  };
}

function normalizeEditorVariationGroup(group = {}, index = 0) {
  const options = Array.isArray(group?.options)
    ? group.options.map((option, optionIndex) => normalizeEditorVariationOption(option, optionIndex))
    : [];

  return {
    id: String(group?.id ?? "").trim() || createEditorId("variation-group"),
    groupName: String(group?.groupName ?? group?.group_name ?? "").trim(),
    displayOrder: Math.max(Math.round(Number(group?.displayOrder ?? group?.display_order ?? index + 1) || 0), 0),
    isRequired: Boolean(group?.isRequired ?? group?.is_required),
    options,
  };
}

function normalizeEditorVariationCombination(combination = {}, index = 0) {
  const selectedOptions = Array.isArray(combination?.selectedOptions ?? combination?.selected_options)
    ? (combination.selectedOptions ?? combination.selected_options)
        .map((option) => ({
          groupId: String(option?.groupId ?? option?.group_id ?? "").trim(),
          groupName: String(option?.groupName ?? option?.group_name ?? "").trim(),
          optionId: String(option?.optionId ?? option?.option_id ?? "").trim(),
          value: String(option?.value ?? option?.optionValue ?? option?.option_value ?? option?.label ?? "").trim(),
          label: String(option?.label ?? option?.optionLabel ?? option?.option_label ?? "").trim(),
        }))
        .filter((option) => option.groupName && option.value)
    : [];

  return {
    id: String(combination?.id ?? "").trim() || createEditorId("variation-combination"),
    combinationKey: String(combination?.combinationKey ?? combination?.combination_key ?? "").trim(),
    selectedOptions,
    price: combination?.price ?? "",
    compareAt: combination?.compareAt ?? combination?.compare_at ?? "",
    sku: String(combination?.sku ?? "").trim(),
    stockQuantity: combination?.stockQuantity ?? combination?.stock_quantity ?? "",
    imageUrl: String(combination?.imageUrl ?? combination?.image_url ?? "").trim(),
    isActive: combination?.isActive ?? combination?.is_active ?? true,
    displayOrder: index + 1,
  };
}

function buildCombinationKey(selectedOptions = []) {
  return selectedOptions
    .map((option) => ({
      groupName: String(option?.groupName ?? "").trim().toLowerCase(),
      value: String(option?.value ?? option?.label ?? "").trim().toLowerCase(),
    }))
    .filter((option) => option.groupName && option.value)
    .sort((left, right) => left.groupName.localeCompare(right.groupName))
    .map((option) => `${option.groupName}=${option.value}`)
    .join("::");
}

function generateVariationCombinations(groups = [], existing = []) {
  const usableGroups = groups.filter((group) =>
    String(group?.groupName ?? "").trim() && Array.isArray(group?.options) && group.options.some((option) => String(option?.label ?? "").trim()),
  );
  if (usableGroups.length < 2) {
    return [];
  }

  const existingByKey = new Map(existing.map((combination) => [combination.combinationKey, combination]));
  const result = [];
  const walk = (groupIndex, selectedOptions) => {
    if (result.length > 100) {
      return;
    }
    if (groupIndex >= usableGroups.length) {
      const combinationKey = buildCombinationKey(selectedOptions);
      const previous = existingByKey.get(combinationKey);
      result.push(normalizeEditorVariationCombination({
        ...previous,
        combinationKey,
        selectedOptions,
        // New combinations must be deliberately selected before they require
        // pricing or become part of the save payload.
        isActive: previous ? Boolean(previous.isActive) : false,
      }, result.length));
      return;
    }
    const group = usableGroups[groupIndex];
    group.options.filter((option) => String(option?.label ?? "").trim()).forEach((option) => {
      walk(groupIndex + 1, [
        ...selectedOptions,
        {
          groupName: group.groupName,
          value: option.value || slugify(option.label),
          label: option.label,
          optionId: option.id,
        },
      ]);
    });
  };
  walk(0, []);
  return result.slice(0, 100);
}

function buildInitialVariationGroups(value = {}) {
  if (Array.isArray(value?.variationGroups) && value.variationGroups.length > 0) {
    const basePrice = Number(value?.price ?? 0) || 0;
    const baseCompareAt = Number.isFinite(Number(value?.compareAt ?? value?.compare_at))
      ? Number(value?.compareAt ?? value?.compare_at)
      : null;

    return normalizeVariationGroups(
      value.variationGroups,
      basePrice,
      baseCompareAt,
    )
      .map((group, index) => normalizeEditorVariationGroup(group, index))
      .map((group, index) => ({
        ...group,
        displayOrder: index + 1,
      }));
  }

  const groups = [];
  const seriesOptions = Array.isArray(value?.seriesOptions) ? value.seriesOptions : [];
  if (seriesOptions.length > 0) {
    groups.push({
      id: createEditorId("variation-group"),
      groupName: "Series",
      displayOrder: groups.length + 1,
      isRequired: false,
      options: seriesOptions
        .map((option, optionIndex) => {
          const optionPrice = Number(option?.price ?? value?.price ?? 0);
          const basePrice = Number(value?.price ?? 0);
          const optionCompareAt = option?.compareAt == null ? null : Number(option.compareAt);
          const baseCompareAt = value?.compareAt == null ? null : Number(value?.compareAt);

          return {
            id: String(option?.id ?? "").trim() || createEditorId("variation-option"),
            label: String(option?.label ?? "").trim(),
            value: String(option?.key ?? option?.value ?? "").trim() || slugify(option?.label ?? ""),
            priceDelta: Number.isFinite(optionPrice) ? optionPrice : basePrice,
            compareAtDelta:
              optionCompareAt == null || Number.isNaN(optionCompareAt)
                ? null
                : optionCompareAt,
            swatchColor: "",
            imageUrl: "",
            displayOrder: optionIndex + 1,
            isDefault: optionIndex === 0,
          };
        })
        .filter((option) => option.label),
    });
  }

  const colorOptions = Array.isArray(value?.availableColors) ? value.availableColors : [];
  if (colorOptions.length > 0) {
    groups.push({
      id: createEditorId("variation-group"),
      groupName: "Color",
      displayOrder: groups.length + 1,
      isRequired: false,
      options: colorOptions.map((option, optionIndex) => {
        const label = String(option?.label ?? option?.value ?? option?.key ?? "").trim();
        return {
          id: String(option?.id ?? "").trim() || createEditorId("variation-option"),
          label,
          value: String(option?.value ?? option?.key ?? "").trim() || slugify(label),
          priceDelta: 0,
          compareAtDelta: null,
          swatchColor: String(option?.swatch ?? option?.swatchColor ?? "").trim(),
          imageUrl: String(option?.imageUrl ?? option?.image_url ?? "").trim(),
          displayOrder: optionIndex + 1,
          isDefault: optionIndex === 0,
        };
      }),
    });
  }

  const sizeOptions = Array.isArray(value?.availableSizes) ? value.availableSizes : [];
  if (sizeOptions.length > 0) {
    groups.push({
      id: createEditorId("variation-group"),
      groupName: "Size",
      displayOrder: groups.length + 1,
      isRequired: false,
      options: sizeOptions.map((size, index) => {
        const label = String(size ?? "").trim();
        return {
          id: createEditorId("variation-option"),
          label,
          value: slugify(label),
          priceDelta: 0,
          compareAtDelta: null,
          swatchColor: "",
          imageUrl: "",
          displayOrder: index + 1,
          isDefault: index === 0,
        };
      }),
    });
  }

  return groups;
}

function reindexVariationGroups(groups = []) {
  return groups.map((group, groupIndex) => {
    const options = Array.isArray(group.options) ? group.options : [];
    const normalizedOptions = options.map((option, optionIndex) => ({
      ...option,
      displayOrder: optionIndex + 1,
    }));

    const hasDefault = normalizedOptions.some((option) => option.isDefault);
    if (!hasDefault && normalizedOptions.length > 0) {
      normalizedOptions[0] = { ...normalizedOptions[0], isDefault: true };
    }

    return {
      ...group,
      displayOrder: groupIndex + 1,
      options: normalizedOptions,
    };
  });
}

function createBlankVariationOption(index = 0, isDefault = false) {
  return {
    id: createEditorId("variation-option"),
    label: "",
    value: "",
    priceDelta: 0,
    compareAtDelta: null,
    swatchColor: "",
    imageUrl: "",
    displayOrder: index + 1,
    isDefault,
  };
}

function createBlankVariationGroup(index = 0) {
  return {
    id: createEditorId("variation-group"),
    groupName: "",
    displayOrder: index + 1,
    isRequired: false,
    options: [createBlankVariationOption(0, true)],
  };
}

function buildImageEntries(value) {
  const gallery = Array.isArray(value?.gallery) ? value.gallery : [];
  const mainImage = value?.image ?? gallery[0]?.src ?? "";

  return {
    name: value?.name ?? "",
    category: value?.category ?? "",
    categoryId: value?.categoryId ?? value?.category_id ?? value?.category ?? "",
    subcategoryLabel: value?.subcategoryLabel ?? value?.subcategory_label ?? "",
    price: value?.price ?? "",
    compareAt: value?.compareAt ?? "",
    pricingCurrency: String(value?.pricingCurrency ?? value?.pricing_currency ?? (value?.id ? "GHS" : "CNY")).toUpperCase() === "GHS" ? "GHS" : "CNY",
    originalCnyPrice: value?.originalCnyPrice ?? value?.original_cny_price ?? (value?.id ? "" : value?.price ?? ""),
    originalCnyCompareAt: value?.originalCnyCompareAt ?? value?.original_cny_compare_at ?? (value?.id ? "" : value?.compareAt ?? ""),
    shippingFee: value?.shippingFee ?? "",
    shippingMethod: value?.shippingMethod ?? "air-freight",
    availabilityType: value?.availabilityType ?? value?.availability_type ?? DEFAULT_AVAILABILITY_TYPE,
    estimatedArrival: value?.estimatedArrival ?? value?.estimated_arrival ?? "",
    preorderTerms: value?.preorderTerms ?? value?.preorder_terms ?? "",
    mainImage,
    galleryImages: gallery
      .map((entry, index) => ({
        id: `${entry?.src ?? "gallery"}-${index}`,
        src: entry?.src ?? "",
        label: entry?.label ?? `Sub image ${index + 1}`,
        tint: entry?.tint ?? "#e8eef6",
      }))
      .filter((entry) => entry.src && entry.src !== mainImage),
    badge: value?.badge ?? "New",
    stockStatus: value?.stockStatus ?? "In Stock & Ready to Ship",
    description: value?.description ?? "",
    overview: value?.overview ?? "",
    variationGroups: buildInitialVariationGroups(value),
    variationCombinations: Array.isArray(value?.variationCombinations)
      ? value.variationCombinations.map(normalizeEditorVariationCombination)
      : [],
    featuresText: Array.isArray(value?.features)
      ? value.features
          .map((item) => {
            if (typeof item === "string") {
              return item;
            }

            if (item && typeof item === "object") {
              return item.title ?? item.label ?? item.feature_text ?? "";
            }

            return "";
          })
          .filter(Boolean)
          .join("\n")
      : value?.featuresText ?? "",
    perksText: Array.isArray(value?.perks)
      ? value.perks
          .map((item) => {
            if (typeof item === "string") {
              return item;
            }

            if (item && typeof item === "object") {
              const title = item.title ?? item.label ?? item.perk_text ?? "";
              const copy = item.copy ?? "";
              return copy ? `${title}: ${copy}` : title;
            }

            return "";
          })
          .filter(Boolean)
          .join("\n")
      : value?.perksText ?? "",
  };
}

function Field({ children, fullWidth = false }) {
  return (
    <label
      className={`admin-product-form__field${
        fullWidth ? " admin-product-form__field--full" : ""
      }`}
    >
      {children}
    </label>
  );
}

function MediaPreview({ src, label, onRemove, compact = false }) {
  if (!src) {
    return null;
  }

  return (
    <article className={`admin-product-form__preview${compact ? " admin-product-form__preview--compact" : ""}`}>
      <img src={src} alt={label} />
      <div className="admin-product-form__preview-copy">
        <strong>{label}</strong>
        {onRemove ? (
          <button type="button" onClick={onRemove}>
            Remove
          </button>
        ) : null}
      </div>
    </article>
  );
}

function ProductEditorForm({
  title,
  description,
  submitLabel,
  initialProduct,
  onSubmit,
  onCancel,
  enableAiAssistant = false,
}) {
  const [formData, setFormData] = useState(() => buildImageEntries(initialProduct));
  const [submitError, setSubmitError] = useState("");
  const requiresShippingAdjustment = /existing shipping obligations require an audited shipping fee adjustment/i.test(submitError);
  const adjustmentParams = new URLSearchParams({
    productId: String(initialProduct?.id ?? ""),
    newShippingFee: String(formData.shippingFee ?? ""),
  });
  const [generateError, setGenerateError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiProductFacts, setAiProductFacts] = useState("");
  const [contentDraft, setContentDraft] = useState(null);
  const [contentApplied, setContentApplied] = useState(false);
  const [variationModal, setVariationModal] = useState(null);
  const [variationError, setVariationError] = useState("");
  const [pendingVariationImages, setPendingVariationImages] = useState(0);
  const [variationDeleteTarget, setVariationDeleteTarget] = useState(null);
  const [quickOptionValue, setQuickOptionValue] = useState("");
  const [quickCustomValue, setQuickCustomValue] = useState("");
  const [quickCustomHex, setQuickCustomHex] = useState("#1C3FB7");
  const [variationNameChoice, setVariationNameChoice] = useState("");
  const [showAiAssistant, setShowAiAssistant] = useState(false);
  const [activePricingRate, setActivePricingRate] = useState(
    Number(initialProduct?.activeExchangeRate ?? initialProduct?.active_exchange_rate ?? 0),
  );
  const [bulkCombinationValues, setBulkCombinationValues] = useState({
    price: "",
    compareAt: "",
    stockQuantity: "",
  });
  const {
    records: categoryRecords,
    loading: categoriesLoading,
    error: categoriesError,
  } = useCategoryRecords();

  useEffect(() => {
    setFormData(buildImageEntries(initialProduct));
    setAiProductFacts("");
    setContentDraft(null);
    setContentApplied(false);
    setActivePricingRate(Number(initialProduct?.activeExchangeRate ?? initialProduct?.active_exchange_rate ?? 0));
  }, [initialProduct]);

  useEffect(() => {
    let cancelled = false;
    const loadRate = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const response = await fetch("/api/admin/exchange-rates", {
          headers: data?.session?.access_token ? { Authorization: `Bearer ${data.session.access_token}` } : {},
        });
        const payload = await response.json().catch(() => ({}));
        const settings = payload?.settings;
        const rate = Number(settings?.activePricingMode === "live" ? settings?.liveRate : settings?.manualRate);
        if (!cancelled && Number.isFinite(rate) && rate > 0) setActivePricingRate(rate);
      } catch {
        // The editor can still save GHS products when rate preview is unavailable.
      }
    };
    loadRate();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!variationModal && !variationDeleteTarget) {
      return undefined;
    }

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setVariationModal(null);
        setVariationDeleteTarget(null);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [variationModal, variationDeleteTarget]);

  const categoryOptions = useMemo(
    () =>
      categoryRecords
        .filter((record) => record.status === "active" && !record.deletedAt && !record.parentId)
        .sort((left, right) =>
          (left.order ?? 0) - (right.order ?? 0) || left.name.localeCompare(right.name),
        )
        .map((record) => ({
          value: record.id,
          label: record.parentId
            ? `${categoryRecords.find((item) => item.id === record.parentId)?.name ?? "Parent"} / ${record.name}`
            : record.name,
        })),
    [categoryRecords],
  );
  const selectedCategoryKnown = categoryOptions.some((option) => option.value === formData.categoryId);
  const categorySelectOptions = selectedCategoryKnown
    ? categoryOptions
    : formData.categoryId
      ? [{ value: formData.categoryId, label: `${initialProduct?.category ?? "Current category"} (current)` }, ...categoryOptions]
      : categoryOptions;
  const assistantCategories = categoryRecords
    .filter((record) => record.status === "active" && !record.deletedAt)
    .map((record) => ({
      id: record.id,
      name: resolveCategoryLabel(record.id, categoryRecords) || record.name,
    }));
  const contentCategory = resolveCategoryLabel(formData.categoryId, categoryRecords) || String(formData.category ?? "").trim();
  const contentRequest = buildContentRequest(formData, contentCategory, aiProductFacts);
  // Include the full edited text in the snapshot, so a long-field edit cannot be overwritten.
  const contentSnapshot = JSON.stringify([initialProduct?.id ?? null, contentRequest,
    formData.description, formData.overview, formData.featuresText, formData.perksText]);
  const draftIsStale = contentDraft && contentDraft.snapshot !== contentSnapshot;
  const generateButtonLabel = isGenerating ? "Generating…" : contentDraft || formData.description || formData.overview || formData.featuresText || formData.perksText
    ? "Regenerate with AI" : "Generate with AI";

  const handleChange = (event) => {
    const { name, value } = event.target;

    if (generateError) {
      setGenerateError("");
    }

    setFormData((current) => ({
      ...current,
      [name]: value,
      }));
  };

  const previewCnyPrice = Number(formData.originalCnyPrice);
  const previewGhsPrice = Number.isFinite(previewCnyPrice) && Number.isFinite(activePricingRate) && activePricingRate > 0
    ? (Math.round((previewCnyPrice * activePricingRate + Number.EPSILON) * 100) / 100).toFixed(2)
    : "";
  const previewVariationGhs = (value) => {
    const amount = Number(value);
    return formData.pricingCurrency === "CNY" && Number.isFinite(amount) && Number.isFinite(activePricingRate) && activePricingRate > 0
      ? (Math.round((amount * activePricingRate + Number.EPSILON) * 100) / 100).toFixed(2)
      : "";
  };

  const handleApplyAiDraft = (draft) => {
    const suggestedGroups = (Array.isArray(draft?.variationSuggestions) ? draft.variationSuggestions : [])
      .map((group, groupIndex) => ({
        id: createEditorId("variation-group"),
        groupName: String(group?.groupName ?? "").trim(),
        displayOrder: groupIndex + 1,
        isRequired: false,
        options: (Array.isArray(group?.options) ? group.options : [])
          .map((option, optionIndex) => {
            const label = String(option ?? "").trim();
            return {
              id: createEditorId("variation-option"),
              label,
              value: slugify(label),
              priceDelta: 0,
              compareAtDelta: null,
              swatchColor: "",
              imageUrl: "",
              displayOrder: optionIndex + 1,
              isDefault: optionIndex === 0,
            };
          })
          .filter((option) => option.label && option.value),
      }))
      .filter((group) => group.groupName && group.options.length > 0);
    const specificationLines = (Array.isArray(draft?.specifications) ? draft.specifications : [])
      .map((item) => `${String(item?.name ?? "").trim()}: ${String(item?.value ?? "").trim()}`)
      .filter((line) => line !== ": ");

    setFormData((current) => ({
      ...current,
      name: String(draft?.productName ?? current.name).trim() || current.name,
      categoryId: draft?.categorySuggestion?.categoryId || current.categoryId,
      description: draft?.shortDescription || current.description,
      overview: draft?.description || current.overview,
      featuresText: specificationLines.length > 0 ? specificationLines.join("\n") : current.featuresText,
      variationGroups: suggestedGroups.length > 0 ? reindexVariationGroups(suggestedGroups) : current.variationGroups,
    }));
    setShowAiAssistant(false);
    setGenerateError("");
  };

  const updateVariationGroups = (updater) => {
    if (generateError) {
      setGenerateError("");
    }

    setFormData((current) => {
      const nextGroups = typeof updater === "function" ? updater(current.variationGroups ?? []) : current.variationGroups ?? [];
      return {
        ...current,
        variationGroups: reindexVariationGroups(nextGroups),
      };
    });
  };

  const handleGenerateVariationCombinations = () => {
    const possibleCount = formData.variationGroups.reduce(
      (total, group) => total * Math.max((group.options ?? []).filter((option) => String(option?.label ?? "").trim()).length, 1),
      1,
    );
    if (possibleCount > 100) {
      setSubmitError("Combined variations are limited to 100 combinations. Remove some options before generating.");
      return;
    }
    if (possibleCount < 2 || formData.variationGroups.length < 2) {
      setSubmitError("Add at least two variation groups with options before generating combinations.");
      return;
    }
    setFormData((current) => ({
      ...current,
      variationCombinations: generateVariationCombinations(current.variationGroups, current.variationCombinations),
    }));
    setSubmitError("");
  };

  const updateVariationCombination = (combinationKey, field, value) => {
    setFormData((current) => ({
      ...current,
      variationCombinations: (current.variationCombinations ?? []).map((combination) =>
        combination.combinationKey === combinationKey
          ? {
              ...combination,
              [field]: field === "isActive" ? Boolean(value) : value,
            }
          : combination,
      ),
    }));
  };

  const applyBulkCombinationValues = () => {
    const hasValue = Object.values(bulkCombinationValues).some((value) => value !== "");
    if (!hasValue) {
      setSubmitError("Enter at least one bulk value before applying it.");
      return;
    }

    setFormData((current) => ({
      ...current,
      variationCombinations: (current.variationCombinations ?? []).map((combination) =>
        combination.isActive
          ? {
              ...combination,
              price: bulkCombinationValues.price === "" ? combination.price : bulkCombinationValues.price,
              compareAt: bulkCombinationValues.compareAt === "" ? combination.compareAt : bulkCombinationValues.compareAt,
              stockQuantity: bulkCombinationValues.stockQuantity === "" ? combination.stockQuantity : bulkCombinationValues.stockQuantity,
            }
          : combination,
      ),
    }));
    setSubmitError("");
  };

  const handleCombinationImageChange = async (combinationKey, event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const src = await readProductImageFile(file);
      updateVariationCombination(combinationKey, "imageUrl", src);
    } catch (error) {
      setSubmitError(error.message || "Unable to read the selected image.");
    }
    event.target.value = "";
  };

  const handleAddVariationGroup = () => {
    setVariationError("");
    setQuickOptionValue("");
    setQuickCustomValue("");
    setQuickCustomHex("#1C3FB7");
    setVariationNameChoice("");
    setVariationModal({
      mode: "add",
      draft: createBlankVariationGroup(formData.variationGroups.length),
    });
  };

  const handleRemoveVariationGroup = (groupId) => {
    setVariationDeleteTarget(groupId);
  };

  const openVariationEditor = (group, mode = "edit") => {
    setVariationError("");
    setQuickOptionValue("");
    setQuickCustomValue("");
    setQuickCustomHex("#1C3FB7");
    setVariationNameChoice(getVariationPreset(group.groupName)?.name ?? "__custom__");
    setVariationModal({
      mode,
      draft: normalizeEditorVariationGroup(group, formData.variationGroups.indexOf(group)),
    });
  };

  const includeQuickOption = (draft) => addPendingVariationOption(
    draft, quickOptionValue, quickCustomValue, quickCustomHex,
    { slugify, getPreset: getVariationOptionPreset, createOption: createBlankVariationOption },
  );

  const handleQuickAddOption = () => {
    if (!variationModal || !quickOptionValue) return;
    const result = includeQuickOption(variationModal.draft);
    if (result.error) {
      setVariationError(result.error);
      return;
    }
    updateVariationDraft(result.draft);
    setQuickOptionValue("");
    setQuickCustomValue("");
    setVariationError("");
  };

  const updateVariationDraft = (updater) => {
    setVariationModal((current) => {
      if (!current) {
        return current;
      }

      const nextDraft = typeof updater === "function" ? updater(current.draft) : updater;
      return { ...current, draft: normalizeEditorVariationGroup(nextDraft) };
    });
  };

  const handleVariationDraftGroupChange = (field, value) => {
    updateVariationDraft((draft) => ({
      ...draft,
      [field]: field === "isRequired" ? Boolean(value) : value,
    }));
  };

  const handleVariationDraftOptionChange = (optionId, field, value) => {
    updateVariationDraft((draft) => {
      const nextOptions = (draft.options ?? []).map((option) => {
        if (option.id !== optionId) {
          return option;
        }

        const nextOption = {
          ...option,
          [field]:
            field === "isDefault"
              ? Boolean(value)
              : field === "priceDelta" || field === "compareAtDelta"
                ? value === "" || value == null
                  ? ""
                  : Number(value)
                : value,
        };

        if (field === "label") {
          const existingValue = String(option.value ?? "").trim();
          if (!existingValue || existingValue === slugify(option.label)) {
            nextOption.value = slugify(value);
          }
        }

        return nextOption;
      });

      return {
        ...draft,
        options:
          field === "isDefault" && value
            ? nextOptions.map((option) => ({ ...option, isDefault: option.id === optionId }))
            : nextOptions,
      };
    });
  };

  const handleVariationDraftOptionImageChange = async (optionId, event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    const draftId = variationModal?.draft.id;
    setPendingVariationImages((count) => count + 1);
    setVariationError("");
    try {
      const src = await readProductImageFile(file);
      setVariationModal((current) => {
        if (!current || current.draft.id !== draftId) return current;
        return { ...current, draft: { ...current.draft, options: current.draft.options.map(
          (option) => option.id === optionId ? { ...option, imageUrl: src } : option,
        ) } };
      });
    } catch (error) {
      setVariationError(error.message || "Unable to read the selected image.");
    } finally {
      setPendingVariationImages((count) => Math.max(0, count - 1));
      input.value = "";
    }
  };

  const saveVariationDraft = () => {
    if (!variationModal || pendingVariationImages) return;
    const pending = includeQuickOption(variationModal.draft);
    if (pending.error) {
      setVariationError(pending.error);
      return;
    }
    const result = validateVariationDraft({
      ...pending.draft,
      options: pending.draft.options.map((option, index) => normalizeEditorVariationOption(option, index)),
    });
    if (result.error) {
      setVariationError(result.error);
      return;
    }

    const nextGroup = normalizeEditorVariationGroup(result.draft);
    updateVariationGroups((groups) =>
      variationModal.mode === "add"
        ? [...groups, nextGroup]
        : groups.map((group) => (group.id === nextGroup.id ? nextGroup : group)),
    );
    setVariationModal(null);
    setVariationError("");
    setSubmitError("");
  };

  const confirmRemoveVariationGroup = () => {
    if (!variationDeleteTarget) {
      return;
    }

    updateVariationGroups((groups) => groups.filter((group) => group.id !== variationDeleteTarget));
    setVariationDeleteTarget(null);
  };

  const handleAddVariationOption = (groupId) => {
    updateVariationGroups((groups) =>
      groups.map((group) => {
        if (group.id !== groupId) {
          return group;
        }

        return {
          ...group,
          options: [
            ...(group.options ?? []),
            createBlankVariationOption((group.options ?? []).length, (group.options ?? []).length === 0),
          ],
        };
      }),
    );
  };

  const handleRemoveVariationOption = (groupId, optionId) => {
    updateVariationGroups((groups) =>
      groups.map((group) => {
        if (group.id !== groupId) {
          return group;
        }

        return {
          ...group,
          options: (group.options ?? []).filter((option) => option.id !== optionId),
        };
      }),
    );
  };

  const handleVariationOptionChange = (groupId, optionId, field, value) => {
    updateVariationGroups((groups) =>
      groups.map((group) => {
        if (group.id !== groupId) {
          return group;
        }

        const nextOptions = (group.options ?? []).map((option) => {
          if (option.id !== optionId) {
            return option;
          }

          const nextOption = {
            ...option,
            [field]:
              field === "isDefault"
                ? Boolean(value)
                : field === "priceDelta" || field === "compareAtDelta"
                  ? value === "" || value == null
                    ? ""
                    : Number(value)
                  : value,
          };

          if (field === "label") {
            const existingValue = String(option.value ?? "").trim();
            const generatedValue = slugify(value);
            if (!existingValue || existingValue === slugify(option.label)) {
              nextOption.value = generatedValue;
            }
          }

          return nextOption;
        });

        if (field === "isDefault" && value) {
          return {
            ...group,
            options: nextOptions.map((option) => ({
              ...option,
              isDefault: option.id === optionId,
            })),
          };
        }

        return {
          ...group,
          options: nextOptions,
        };
      }),
    );
  };

  const handleVariationOptionImageChange = async (groupId, optionId, event) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const src = await readProductImageFile(file);
      handleVariationOptionChange(groupId, optionId, "imageUrl", src);
    } catch (error) {
      setSubmitError(error.message || "Unable to read the selected image.");
    }

    event.target.value = "";
  };

  const handleClearVariationOptionImage = (groupId, optionId) => {
    handleVariationOptionChange(groupId, optionId, "imageUrl", "");
  };

  const handleMainImageChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const src = await readProductImageFile(file);
      setFormData((current) => ({
        ...current,
        mainImage: src,
      }));
    } catch (error) {
      setSubmitError(error.message || "Unable to read the selected image.");
    }
    event.target.value = "";
  };

  const handleGalleryChange = async (event) => {
    const files = Array.from(event.target.files ?? []);

    if (files.length === 0) {
      return;
    }

    try {
      const images = await Promise.all(
        files.map(async (file, index) => ({
          id: `${file.name}-${file.lastModified}-${index}`,
          src: await readProductImageFile(file),
          label: file.name.replace(/\.[^/.]+$/, "") || `Sub image ${index + 1}`,
          tint: "#e8eef6",
        })),
      );

      setFormData((current) => ({
        ...current,
        galleryImages: [...current.galleryImages, ...images],
      }));
    } catch (error) {
      setSubmitError(error.message || "Unable to read the selected image.");
    }

    event.target.value = "";
  };

  const mainPreviewSrc = formData.mainImage || formData.galleryImages[0]?.src || "";

  const removeGalleryImage = (id) => {
    setFormData((current) => ({
      ...current,
      galleryImages: current.galleryImages.filter((image) => image.id !== id),
    }));
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (variationModal || variationDeleteTarget || isSaving) return;
    setSubmitError("");

    const invalidVariationGroup = (formData.variationGroups ?? []).find((group) => {
      const groupName = String(group?.groupName ?? "").trim();
      const filledOptions = (Array.isArray(group?.options) ? group.options : []).filter((option) =>
        String(option?.label ?? "").trim(),
      );
      const hasAnyOptionText = (Array.isArray(group?.options) ? group.options : []).some((option) => {
        const label = String(option?.label ?? "").trim();
        const value = String(option?.value ?? "").trim();
        const imageUrl = String(option?.imageUrl ?? "").trim();
        const swatchColor = String(option?.swatchColor ?? "").trim();
        return Boolean(label || value || imageUrl || swatchColor || Number(option?.priceDelta ?? 0) || option?.isDefault);
      });

      if (!groupName && hasAnyOptionText) {
        return true;
      }

      if (groupName && filledOptions.length === 0) {
        return true;
      }

      return Boolean(
        groupName &&
          filledOptions.some((option) => {
            const optionLabel = String(option?.label ?? "").trim();
            const optionValue = String(option?.value ?? "").trim();
            return !optionLabel || !optionValue;
          }),
      );
    });

    if (invalidVariationGroup) {
      setSubmitError("Each variation group needs a name and at least one filled option before saving.");
      return;
    }

    const combinations = Array.isArray(formData.variationCombinations) ? formData.variationCombinations : [];
    const hasSelectedCombination = combinations.some((combination) => combination.isActive);
    const hadSavedCombination = Array.isArray(initialProduct?.variationCombinations)
      && initialProduct.variationCombinations.some((combination) => combination.isActive ?? combination.is_active);
    const clearInactiveCombinations = combinations.length > 0 && !hasSelectedCombination && hadSavedCombination;

    if (clearInactiveCombinations && !window.confirm("No variation combinations are selected. Confirm that all existing combinations should be taken off sale?")) {
      return;
    }

    setIsSaving(true);

    const upload = createProductImageUploader({
      getAccessToken: async () => (await supabase.auth.getSession()).data?.session?.access_token,
    });
    // Keep the editor state intact if any upload fails; never fall back to embedded images.
    prepareProductMedia({ ...formData, clearInactiveCombinations }, { upload })
      .then((prepared) => onSubmit(prepared))
      .then((result) => {
        if (result && result.ok === false) {
          setSubmitError(result.message || "Unable to save the product.");
        }
      })
      .catch((error) => {
        setSubmitError(error?.message || "Unable to save the product.");
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const handleGenerateContent = async () => {
    if (isGenerating || isSaving) return;
    if (!contentRequest.productName) {
      setGenerateError("Add a product name before generating content.");
      return;
    }
    if (!Object.entries(contentRequest).some(([key, value]) => key !== "productName" && value.length > 0)) {
      setGenerateError("Add a category, variation or confirmed product facts before generating content.");
      return;
    }
    setGenerateError("");
    setContentApplied(false);
    setIsGenerating(true);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (sessionError || !accessToken) throw new Error("Please sign in again to generate product content.");
      const response = await fetch("/api/admin/products/generate-content", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(contentRequest),
        signal: AbortSignal.timeout(40_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.message || "Unable to generate product content. Please try again.");
      if (!isContentDraft(payload)) throw new Error("Gemini returned an incomplete draft. Please try again.");
      setContentDraft({ value: payload, snapshot: contentSnapshot });
    } catch (error) {
      setGenerateError(error?.name === "TimeoutError" ? "The AI request timed out. Try again." : error?.message || "Unable to generate product content. Please try again.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApplyContentDraft = () => {
    if (!contentDraft || draftIsStale || isGenerating || isSaving) return;
    setFormData((current) => applyContentDraft(current, contentDraft.value));
    setContentDraft(null);
    setContentApplied(true);
    setGenerateError("");
  };

  return (
    <form className="admin-product-form" onSubmit={handleSubmit}>
      <div className="admin-product-form__header">
        <div>
          <p>Product editor</p>
          <h2>{title}</h2>
          <span>{description}</span>
        </div>
        {enableAiAssistant ? <button
          type="button"
          className="admin-product-form__button admin-product-form__button--ai"
          onClick={() => setShowAiAssistant(true)}
        >
          AI Product Assistant
        </button> : null}
      </div>

      {enableAiAssistant && showAiAssistant ? (
        <AiProductAssistant
          categories={assistantCategories}
          onApply={handleApplyAiDraft}
          onClose={() => setShowAiAssistant(false)}
        />
      ) : null}

      <div className="admin-product-form__grid">
        <section className="admin-product-form__section admin-product-form__section--full">
          <div className="admin-product-form__section-heading">
            <p>01</p>
            <div>
              <h3>Basic information</h3>
              <span>Set the product identity and catalog placement.</span>
            </div>
          </div>
        <Field>
          <span>Product Name</span>
          <input
            type="text"
            name="name"
            value={formData.name}
            onChange={handleChange}
            placeholder="Enter product name"
            required
          />
        </Field>

        <Field>
          <span>Category</span>
          <select
            name="categoryId"
            value={formData.categoryId}
            onChange={handleChange}
            disabled={categoriesLoading}
            required
          >
            <option value="">{categoriesLoading ? "Loading categories..." : "Select a category"}</option>
            {categorySelectOptions.map((category) => (
              <option key={`${category.value}-${category.label}`} value={category.value}>
                {category.label}
              </option>
            ))}
          </select>
          {categoriesError ? (
            <small className="admin-product-form__hint">Unable to load categories right now.</small>
          ) : null}
        </Field>

        <Field>
          <span>Subcategory Label</span>
          <input
            type="text"
            name="subcategoryLabel"
            value={formData.subcategoryLabel}
            onChange={handleChange}
            placeholder="Optional display label such as Audio"
          />
          <small className="admin-product-form__hint">
            Display only. This does not create a real category relation.
          </small>
        </Field>

        </section>

        <section className="admin-product-form__section admin-product-form__section--full">
          <div className="admin-product-form__section-heading">
            <p>02</p>
            <div>
              <h3>Pricing and fulfillment</h3>
              <span>Set the customer price, shipping details and availability.</span>
            </div>
          </div>

        <Field>
          <span>Pricing Currency</span>
          <select name="pricingCurrency" value={formData.pricingCurrency} onChange={handleChange}>
            <option value="CNY">Chinese Yuan (CNY)</option>
            <option value="GHS">Ghana Cedi (GHS)</option>
          </select>
          <small className="admin-product-form__hint">
            New products default to CNY. Existing GHS products remain GHS until explicitly changed.
          </small>
        </Field>

        <Field>
          <span>{formData.pricingCurrency === "CNY" ? "Product price (CNY)" : "Price (GHS)"}</span>
          <input
            type="number"
            name={formData.pricingCurrency === "CNY" ? "originalCnyPrice" : "price"}
            value={formData.pricingCurrency === "CNY" ? formData.originalCnyPrice : formData.price}
            onChange={handleChange}
            min="0"
            step="0.000001"
            placeholder="0.00"
            required
          />
          {formData.pricingCurrency === "CNY" && previewGhsPrice ? (
            <small className="admin-product-form__hint">Preview at current active rate: GH₵{previewGhsPrice}</small>
          ) : null}
        </Field>

        <Field>
          <span>{formData.pricingCurrency === "CNY" ? "Compare-at price (CNY)" : "Compare At (GHS)"}</span>
          <input
            type="number"
            name={formData.pricingCurrency === "CNY" ? "originalCnyCompareAt" : "compareAt"}
            value={formData.pricingCurrency === "CNY" ? formData.originalCnyCompareAt : formData.compareAt}
            onChange={handleChange}
            min="0"
            step="0.000001"
            placeholder="Optional"
          />
        </Field>

        <Field>
          <span>Shipping Fee</span>
          <input
            type="number"
            name="shippingFee"
            value={formData.shippingFee}
            onChange={handleChange}
            min="0"
            step="0.01"
            placeholder="Leave blank for pending"
          />
          {initialProduct?.id ? <small className="admin-product-form__hint">Products with existing shipping obligations require an audited adjustment.</small> : null}
        </Field>

        <Field>
          <span>Shipment Type</span>
          <select name="shippingMethod" value={formData.shippingMethod} onChange={handleChange}>
            {PRODUCT_SHIPPING_METHOD_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>

        <Field>
          <span>Badge</span>
          <input
            type="text"
            name="badge"
            value={formData.badge}
            onChange={handleChange}
            placeholder="New"
          />
        </Field>

        <Field>
          <span>Stock Status</span>
          <input
            type="text"
            name="stockStatus"
            value={formData.stockStatus}
            onChange={handleChange}
            placeholder="In Stock & Ready to Ship"
          />
        </Field>

        <Field>
          <span>Availability</span>
          <select
            name="availabilityType"
            value={formData.availabilityType ?? DEFAULT_AVAILABILITY_TYPE}
            onChange={handleChange}
          >
            <option value="ready_stock">Ready Stock</option>
            <option value="preorder">Pre-order</option>
            <option value="coming_soon">Coming Soon</option>
          </select>
          <small className="admin-product-form__hint">
            {getAvailabilityMeta(formData.availabilityType ?? DEFAULT_AVAILABILITY_TYPE).label} products
            use the storefront label and action button automatically.
          </small>
        </Field>

        {String(formData.availabilityType ?? DEFAULT_AVAILABILITY_TYPE) === "preorder" ? (
          <>
            <Field>
              <span>Estimated Arrival</span>
              <input
                type="text"
                name="estimatedArrival"
                value={formData.estimatedArrival}
                onChange={handleChange}
                placeholder="6–10 weeks"
              />
            </Field>

            <Field fullWidth>
              <span>Pre-order Terms</span>
              <textarea
                name="preorderTerms"
                value={formData.preorderTerms}
                onChange={handleChange}
                rows="3"
                placeholder="Product payment confirms your order. Final shipping fee will be calculated separately when the item arrives in Ghana."
              />
            </Field>
          </>
        ) : null}

        </section>

        <section className="admin-product-form__section admin-product-form__section--full">
          <div className="admin-product-form__section-heading">
            <p>03</p>
            <div>
              <h3>Product images</h3>
              <span>Choose a primary image and add supporting gallery images.</span>
            </div>
          </div>

        <Field fullWidth>
          <span>Main Image</span>
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handleMainImageChange} />
          <small className="admin-product-form__hint">
            Upload an image from your phone or computer.
          </small>
        </Field>

        <Field fullWidth>
          <span>Main Image URL</span>
          <input
            type="text"
            name="mainImage"
            value={formData.mainImage}
            onChange={handleChange}
            placeholder="Optional fallback URL or pasted image path"
          />
        </Field>

        <Field fullWidth>
          <span>Sub Images</span>
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple onChange={handleGalleryChange} />
          <small className="admin-product-form__hint">
            Add multiple gallery images so the product page can show extra angles and details.
          </small>
        </Field>

        <Field fullWidth>
          <span>Selected Media</span>
          <div className="admin-product-form__media-grid">
            {mainPreviewSrc ? (
              <MediaPreview src={mainPreviewSrc} label="Main image" compact />
            ) : (
              <div className="admin-product-form__preview admin-product-form__preview--empty">
                No main image selected yet.
              </div>
            )}

            {formData.galleryImages.length > 0 ? (
              formData.galleryImages.map((image) => (
                <MediaPreview
                  key={image.id}
                  src={image.src}
                  label={image.label}
                  onRemove={() => removeGalleryImage(image.id)}
                  compact
                />
              ))
            ) : (
              <div className="admin-product-form__preview admin-product-form__preview--empty">
                No sub images uploaded yet.
              </div>
            )}
          </div>
        </Field>

        </section>

        <section className="admin-product-form__section admin-product-form__section--full">
          <div className="admin-product-form__section-heading">
            <p>04</p>
            <div>
              <h3>Product variations</h3>
              <span>Configure option groups in a focused editor and review them at a glance.</span>
            </div>
          </div>
          <div className="admin-product-form__variation-heading">
            <div>
              <span>Product Variations</span>
              <small className="admin-product-form__hint">
                Add options such as Color, Size, Storage, RAM or any other product option.
              </small>
            </div>
            <button
              type="button"
              className="admin-product-form__button admin-product-form__button--ghost admin-product-form__variation-add"
              onClick={handleAddVariationGroup}
            >
              + Add variation
            </button>
          </div>

          {formData.variationGroups.length > 0 ? (
            <div className="admin-product-form__variation-stack">
              {formData.variationGroups.map((group, groupIndex) => (
                <article key={group.id ?? `${group.groupName}-${groupIndex}`} className="admin-product-form__variation-card">
                  <div className="admin-product-form__variation-card-header">
                    <div className="admin-product-form__variation-card-headline">
                      <strong>Variation {groupIndex + 1}</strong>
                      <div className="admin-product-form__variation-summary-name">
                        {group.groupName || "Unnamed variation"}
                      </div>
                      <div className="admin-product-form__variation-summary-options">
                        {(group.options ?? []).map((option) => (
                          <span key={option.id}>{option.label || option.value || "Unnamed option"}</span>
                        ))}
                      </div>
                    </div>

                    <div className="admin-product-form__variation-card-actions">
                      <span className="admin-product-form__variation-required">
                        {group.isRequired ? "Required" : "Optional"}
                      </span>

                      <button
                        type="button"
                        className="admin-product-form__button admin-product-form__button--ghost"
                        onClick={() => openVariationEditor(group)}
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        className="admin-product-form__button admin-product-form__button--ghost"
                        onClick={() => handleRemoveVariationGroup(group.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  <div className="admin-product-form__variation-options">
                    {(group.options ?? []).map((option, optionIndex) => (
                      <article
                        key={option.id ?? `${group.id}-${optionIndex}`}
                        className="admin-product-form__variation-option"
                      >
                        <div className="admin-product-form__variation-option-grid">
                          <label className="admin-product-form__variation-inline-field">
                            <span>Option label</span>
                            <input
                              type="text"
                              value={option.label}
                              onChange={(event) =>
                                handleVariationOptionChange(group.id, option.id, "label", event.target.value)
                              }
                              placeholder="Black"
                            />
                          </label>

                          <label className="admin-product-form__variation-inline-field">
                            <span>Option value</span>
                            <input
                              type="text"
                              value={option.value}
                              onChange={(event) =>
                                handleVariationOptionChange(group.id, option.id, "value", event.target.value)
                              }
                              placeholder="black"
                            />
                          </label>

                          <label className="admin-product-form__variation-inline-field">
                            <span>Variation Price ({formData.pricingCurrency})</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={option.priceDelta}
                              onChange={(event) =>
                                handleVariationOptionChange(
                                  group.id,
                                  option.id,
                                  "priceDelta",
                                  event.target.value,
                                )
                              }
                              placeholder="0.00"
                            />
                          </label>

                          <label className="admin-product-form__variation-inline-field">
                            <span>Variation Compare-at Price ({formData.pricingCurrency})</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={option.compareAtDelta ?? ""}
                              onChange={(event) =>
                                handleVariationOptionChange(
                                  group.id,
                                  option.id,
                                  "compareAtDelta",
                                  event.target.value,
                                )
                              }
                              placeholder="Optional"
                            />
                          </label>

                          <label className="admin-product-form__variation-inline-field">
                            <span>Swatch color</span>
                            <input
                              type="text"
                              value={option.swatchColor}
                              onChange={(event) =>
                                handleVariationOptionChange(
                                  group.id,
                                  option.id,
                                  "swatchColor",
                                  event.target.value,
                                )
                              }
                              placeholder="#000000"
                            />
                          </label>

                          <label className="admin-product-form__variation-inline-field">
                            <span>Image</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/gif"
                              onChange={(event) => handleVariationOptionImageChange(group.id, option.id, event)}
                            />
                          </label>
                        </div>

                        <div className="admin-product-form__variation-option-footer">
                          <label className="admin-product-form__variation-toggle">
                            <input
                              type="radio"
                              name={`variation-default-${group.id}`}
                              checked={Boolean(option.isDefault)}
                              onChange={() =>
                                handleVariationOptionChange(group.id, option.id, "isDefault", true)
                              }
                            />
                            Default
                          </label>

                          <div className="admin-product-form__variation-option-preview">
                            {option.imageUrl ? (
                              <>
                                <img src={option.imageUrl} alt={option.label || "Variation option"} />
                                <button
                                  type="button"
                                  className="admin-product-form__button admin-product-form__button--ghost"
                                  onClick={() => handleClearVariationOptionImage(group.id, option.id)}
                                >
                                  Clear image
                                </button>
                              </>
                            ) : (
                              <div className="admin-product-form__variation-option-preview admin-product-form__variation-option-preview--empty">
                                No image selected.
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            className="admin-product-form__button admin-product-form__button--ghost"
                            onClick={() => handleRemoveVariationOption(group.id, option.id)}
                          >
                            Delete option
                          </button>
                        </div>
                      </article>
                    ))}

                    <button
                      type="button"
                      className="admin-product-form__button admin-product-form__button--ghost admin-product-form__variation-add-option"
                      onClick={() => handleAddVariationOption(group.id)}
                    >
                      + Add option
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="admin-product-form__variation-empty">
              No variations added yet. Click Add variation to start.
            </div>
          )}

          <div className="admin-product-form__variation-combinations">
            <div className="admin-product-form__variation-heading">
              <div>
                <span>Combined variations</span>
                <small className="admin-product-form__hint">
                  Generate and configure only the attribute combinations you sell. Prices are absolute selling prices.
                </small>
              </div>
              <button
                type="button"
                className="admin-product-form__button admin-product-form__button--ghost"
                onClick={handleGenerateVariationCombinations}
              >
                Generate combinations
              </button>
            </div>
            {(formData.variationCombinations ?? []).length > 0 ? (
              <>
                <div className="admin-product-form__variation-combination-toolbar">
                  <strong>{formData.variationCombinations.filter((item) => item.isActive).length} selected</strong>
                  {formData.variationCombinations.every((item) => !item.isActive) ? <p className="admin-product-form__hint">No combinations selected. Select at least one combination to sell this product with combined variations.</p> : null}
                  <button type="button" className="admin-product-form__button admin-product-form__button--ghost" onClick={() => setFormData((current) => ({ ...current, variationCombinations: current.variationCombinations.map((item) => ({ ...item, isActive: true })) }))}>Select all</button>
                  <button type="button" className="admin-product-form__button admin-product-form__button--ghost" onClick={() => setFormData((current) => ({ ...current, variationCombinations: current.variationCombinations.map((item) => ({ ...item, isActive: false })) }))}>Deselect all</button>
                  <div className="admin-product-form__variation-bulk-editor" data-currency={formData.pricingCurrency}>
                    <label className="admin-product-form__variation-inline-field"><span>Selling Price ({formData.pricingCurrency})</span><input type="number" min="0" step="0.01" value={bulkCombinationValues.price} onChange={(event) => setBulkCombinationValues((current) => ({ ...current, price: event.target.value }))} placeholder="Leave unchanged" />{formData.pricingCurrency === "CNY" && previewVariationGhs(bulkCombinationValues.price) ? <small className="admin-product-form__hint">Converted: GH₵{previewVariationGhs(bulkCombinationValues.price)}</small> : null}</label>
                    <label className="admin-product-form__variation-inline-field"><span>Compare-at Price ({formData.pricingCurrency})</span><input type="number" min="0" step="0.01" value={bulkCombinationValues.compareAt} onChange={(event) => setBulkCombinationValues((current) => ({ ...current, compareAt: event.target.value }))} placeholder="Optional" />{formData.pricingCurrency === "CNY" && previewVariationGhs(bulkCombinationValues.compareAt) ? <small className="admin-product-form__hint">Converted: GH₵{previewVariationGhs(bulkCombinationValues.compareAt)}</small> : null}</label>
                    <label className="admin-product-form__variation-inline-field"><span>Stock Quantity</span><input type="number" min="0" step="1" value={bulkCombinationValues.stockQuantity} onChange={(event) => setBulkCombinationValues((current) => ({ ...current, stockQuantity: event.target.value }))} placeholder="Leave unchanged" /></label>
                    <button type="button" className="admin-product-form__button admin-product-form__button--ghost" onClick={applyBulkCombinationValues} disabled={!formData.variationCombinations.some((item) => item.isActive)}>Apply to selected</button>
                  </div>
                </div>
                <div className="admin-product-form__variation-combination-list">
                  {formData.variationCombinations.map((combination) => (
                    <article key={combination.combinationKey} className="admin-product-form__variation-combination-card">
                      <div className="admin-product-form__variation-combination-header">
                        <strong>{combination.selectedOptions.map((option) => option.label || option.value).join(" / ")}</strong>
                        <label className="admin-product-form__variation-toggle">
                          <input type="checkbox" checked={Boolean(combination.isActive)} onChange={(event) => updateVariationCombination(combination.combinationKey, "isActive", event.target.checked)} />
                          Available
                        </label>
                        <span className={`admin-product-form__variation-status${combination.isActive ? " is-active" : ""}`}>{combination.isActive ? "Ready to sell" : "Not for sale"}</span>
                      </div>
                      {combination.isActive ? <>
                      <div className="admin-product-form__variation-combination-price-row">
                        <label className="admin-product-form__variation-inline-field"><span>Price ({formData.pricingCurrency})</span><input type="number" min="0" step="0.01" value={combination.price} onChange={(event) => updateVariationCombination(combination.combinationKey, "price", event.target.value)} />{formData.pricingCurrency === "CNY" && previewVariationGhs(combination.price) ? <small className="admin-product-form__hint">Converted selling price: GH₵{previewVariationGhs(combination.price)}</small> : null}</label>
                        <label className="admin-product-form__variation-inline-field"><span>Compare-at ({formData.pricingCurrency})</span><input type="number" min="0" step="0.01" value={combination.compareAt} onChange={(event) => updateVariationCombination(combination.combinationKey, "compareAt", event.target.value)} />{formData.pricingCurrency === "CNY" && previewVariationGhs(combination.compareAt) ? <small className="admin-product-form__hint">Converted compare-at: GH₵{previewVariationGhs(combination.compareAt)}</small> : null}</label>
                      </div>
                      <div className="admin-product-form__variation-combination-inventory-row">
                      <label className="admin-product-form__variation-inline-field"><span>SKU</span><input type="text" value={combination.sku} onChange={(event) => updateVariationCombination(combination.combinationKey, "sku", event.target.value)} /></label>
                      <label className="admin-product-form__variation-inline-field"><span>Stock Quantity</span><input type="number" min="0" step="1" value={combination.stockQuantity} onChange={(event) => updateVariationCombination(combination.combinationKey, "stockQuantity", event.target.value)} placeholder="Optional" /></label>
                      </div>
                      <div className="admin-product-form__variation-combination-media">
                        {combination.imageUrl ? <img className="admin-product-form__variation-combination-image" src={combination.imageUrl} alt="Combination preview" /> : <div className="admin-product-form__variation-combination-placeholder">No image selected</div>}
                        <label className="admin-product-form__button admin-product-form__button--ghost" htmlFor={`combination-image-${combination.id}`}>{combination.imageUrl ? "Change image" : "Upload image"}</label>
                        <input id={`combination-image-${combination.id}`} className="admin-product-form__variation-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={(event) => handleCombinationImageChange(combination.combinationKey, event)} />
                        {combination.imageUrl ? <button type="button" className="admin-product-form__button admin-product-form__button--ghost" onClick={() => updateVariationCombination(combination.combinationKey, "imageUrl", "")}>Remove image</button> : null}
                      </div>
                      </> : <p className="admin-product-form__hint">Not selected for sale. Select this combination to add its price and product details.</p>}
                    </article>
                  ))}
                </div>
              </>
            ) : (
              <p className="admin-product-form__hint">No combined combinations generated. Existing single-attribute variations continue to work.</p>
            )}
          </div>
        </section>

        {variationModal ? (
          <div
            className="admin-product-form__modal-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setVariationModal(null);
              }
            }}
          >
            <section
              className="admin-product-form__modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="variation-modal-title"
            >
              <div className="admin-product-form__modal-header">
                <div>
                  <p>Product variations</p>
                  <h3 id="variation-modal-title">
                    {variationModal.mode === "add" ? "Add variation" : "Edit variation"}
                  </h3>
                  <span>Create a variation group and its available options.</span>
                </div>
                <button
                  type="button"
                  className="admin-product-form__modal-close"
                  aria-label="Close variation dialog"
                  onClick={() => setVariationModal(null)}
                >
                  ×
                </button>
              </div>

              <div className="admin-product-form__modal-body">
                <div className="admin-product-form__modal-group-fields">
                  <label className="admin-product-form__variation-inline-field">
                    <span>Variation name *</span>
                    <select
                      value={variationNameChoice}
                      onChange={(event) => {
                        const choice = event.target.value;
                        setVariationNameChoice(choice);
                        setQuickOptionValue("");
                        setQuickCustomValue("");
                        setVariationError("");
                        if (choice !== "__custom__") {
                          handleVariationDraftGroupChange("groupName", choice);
                        }
                      }}
                      autoFocus
                    >
                      <option value="">Select variation type</option>
                      {variationNames.map((name) => <option key={name} value={name}>{name}</option>)}
                      <option value="__custom__">Custom Variation</option>
                    </select>
                    {variationNameChoice === "__custom__" ? (
                      <input
                        type="text"
                        value={variationModal.draft.groupName}
                        onChange={(event) => handleVariationDraftGroupChange("groupName", event.target.value)}
                        placeholder="Processor, Lens Type..."
                      />
                    ) : null}
                  </label>
                  <label className="admin-product-form__variation-toggle">
                    <input
                      type="checkbox"
                      checked={Boolean(variationModal.draft.isRequired)}
                      onChange={(event) => handleVariationDraftGroupChange("isRequired", event.target.checked)}
                    />
                    Customer must select an option
                  </label>
                </div>

                <div className="admin-product-form__modal-section-heading">
                  <div>
                    <strong>Options</strong>
                    <span>Set labels, price adjustments, swatches and option images.</span>
                  </div>
                </div>

                <div className="admin-product-form__quick-add">
                  <label className="admin-product-form__variation-inline-field">
                    <span>Quick add option</span>
                    <select value={quickOptionValue} onChange={(event) => setQuickOptionValue(event.target.value)}>
                      <option value="">Select an option...</option>
                      {(getVariationPreset(variationModal.draft.groupName)?.options ?? []).map((option) => {
                        const alreadyAdded = (variationModal.draft.options ?? []).some(
                          (item) => item.label.trim().toLowerCase() === option.label.toLowerCase(),
                        );
                        return <option key={option.label} value={option.label} disabled={alreadyAdded}>{alreadyAdded ? `${option.label} (already added)` : option.label}</option>;
                      })}
                      <option value={variationModal.draft.groupName.trim().toLowerCase() === "color" ? "__custom_color__" : "__custom__"}>
                        {variationModal.draft.groupName.trim().toLowerCase() === "color" ? "Custom Color" : "Custom Option"}
                      </option>
                    </select>
                  </label>
                  {quickOptionValue === "__custom_color__" || quickOptionValue === "__custom__" ? (
                    <label className="admin-product-form__variation-inline-field">
                      <span>{quickOptionValue === "__custom_color__" ? "Color name *" : "Custom option *"}</span>
                      <input value={quickCustomValue} onChange={(event) => setQuickCustomValue(event.target.value)} placeholder="Enter a custom value" />
                    </label>
                  ) : null}
                  {quickOptionValue === "__custom_color__" ? (
                    <label className="admin-product-form__variation-inline-field admin-product-form__color-field">
                      <span>HEX color *</span>
                      <div className="admin-product-form__color-input">
                        <input type="color" value={/^#[0-9A-Fa-f]{6}$/.test(quickCustomHex) ? quickCustomHex : "#1C3FB7"} onChange={(event) => setQuickCustomHex(event.target.value.toUpperCase())} />
                        <input value={quickCustomHex} onChange={(event) => setQuickCustomHex(event.target.value.toUpperCase())} placeholder="#1C3FB7" />
                      </div>
                    </label>
                  ) : null}
                  <button type="button" className="admin-product-form__button admin-product-form__button--ghost" onClick={handleQuickAddOption} disabled={!quickOptionValue}>+ Add</button>
                </div>

                <button
                  type="button"
                  className="admin-product-form__button admin-product-form__button--ghost admin-product-form__modal-add-empty"
                  onClick={() => updateVariationDraft((draft) => ({
                    ...draft,
                    options: [...(draft.options ?? []), createBlankVariationOption(draft.options?.length ?? 0)],
                  }))}
                >
                  + Add custom option row
                </button>

                <div className="admin-product-form__modal-options">
                  {(variationModal.draft.options ?? []).map((option) => (
                    <article className="admin-product-form__modal-option" key={option.id}>
                      <div className="admin-product-form__modal-option-fields">
                        <label className="admin-product-form__variation-inline-field">
                          <span>Option label *</span>
                          <select
                            value={getVariationOptionPreset(variationModal.draft.groupName, option.label)?.label ?? "__custom__"}
                            onChange={(event) => {
                              const preset = getVariationOptionPreset(variationModal.draft.groupName, event.target.value);
                              if (event.target.value !== "__custom__") {
                                handleVariationDraftOptionChange(option.id, "label", event.target.value);
                                if (preset?.swatchColor) {
                                  handleVariationDraftOptionChange(option.id, "swatchColor", preset.swatchColor);
                                }
                              }
                            }}
                          >
                            <option value="__custom__">Custom Option</option>
                            {(getVariationPreset(variationModal.draft.groupName)?.options ?? []).map((presetOption) => {
                              const alreadyAdded = (variationModal.draft.options ?? []).some(
                                (item) => item.id !== option.id && item.label.trim().toLowerCase() === presetOption.label.toLowerCase(),
                              );
                              return <option key={presetOption.label} value={presetOption.label} disabled={alreadyAdded}>{alreadyAdded ? `${presetOption.label} (already added)` : presetOption.label}</option>;
                            })}
                          </select>
                          {!getVariationOptionPreset(variationModal.draft.groupName, option.label) ? (
                            <input
                              type="text"
                              value={option.label}
                              onChange={(event) => handleVariationDraftOptionChange(option.id, "label", event.target.value)}
                              placeholder="Enter a custom option"
                            />
                          ) : null}
                        </label>
                        <label className="admin-product-form__variation-inline-field">
                          <span>Option value *</span>
                          <input
                            type="text"
                            value={option.value}
                            onChange={(event) => handleVariationDraftOptionChange(option.id, "value", event.target.value)}
                            placeholder="black"
                          />
                        </label>
                        <label className="admin-product-form__variation-inline-field">
                          <span>Variation Price ({formData.pricingCurrency})</span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={option.priceDelta}
                            onChange={(event) => handleVariationDraftOptionChange(option.id, "priceDelta", event.target.value)}
                            placeholder="0.00"
                          />
                        </label>
                        <label className="admin-product-form__variation-inline-field">
                          <span>Variation Compare-at Price ({formData.pricingCurrency})</span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={option.compareAtDelta ?? ""}
                            onChange={(event) => handleVariationDraftOptionChange(option.id, "compareAtDelta", event.target.value)}
                            placeholder="Optional"
                          />
                        </label>
                        <label className="admin-product-form__variation-inline-field">
                          <span>Swatch color</span>
                          {variationModal.draft.groupName.trim().toLowerCase() === "color" ? (
                            <div className="admin-product-form__color-input">
                              <input
                                type="color"
                                value={/^#[0-9A-Fa-f]{6}$/.test(option.swatchColor) ? option.swatchColor : "#1C3FB7"}
                                onChange={(event) => handleVariationDraftOptionChange(option.id, "swatchColor", event.target.value.toUpperCase())}
                                aria-label={`Choose swatch for ${option.label || "option"}`}
                              />
                              <input
                                type="text"
                                value={option.swatchColor}
                                onChange={(event) => handleVariationDraftOptionChange(option.id, "swatchColor", event.target.value.toUpperCase())}
                                placeholder="#000000"
                              />
                            </div>
                          ) : (
                            <input
                              type="text"
                              value={option.swatchColor}
                              onChange={(event) => handleVariationDraftOptionChange(option.id, "swatchColor", event.target.value)}
                              placeholder="Optional"
                            />
                          )}
                        </label>
                        <label className="admin-product-form__variation-inline-field">
                          <span>Option image</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            onChange={(event) => handleVariationDraftOptionImageChange(option.id, event)}
                          />
                        </label>
                      </div>
                      <div className="admin-product-form__modal-option-footer">
                        <label className="admin-product-form__variation-toggle">
                          <input
                            type="radio"
                            name={`modal-variation-default-${variationModal.draft.id}`}
                            checked={Boolean(option.isDefault)}
                            onChange={() => handleVariationDraftOptionChange(option.id, "isDefault", true)}
                          />
                          Default option
                        </label>
                        {option.imageUrl ? (
                          <div className="admin-product-form__modal-option-image">
                            <img src={option.imageUrl} alt={`${option.label || "Option"} preview`} />
                            <button
                              type="button"
                              className="admin-product-form__button admin-product-form__button--ghost"
                              onClick={() => handleVariationDraftOptionChange(option.id, "imageUrl", "")}
                            >
                              Remove image
                            </button>
                          </div>
                        ) : null}
                        <button
                          type="button"
                          className="admin-product-form__button admin-product-form__button--danger"
                          onClick={() => updateVariationDraft((draft) => ({
                            ...draft,
                            options: (draft.options ?? []).filter((item) => item.id !== option.id),
                          }))}
                          disabled={(variationModal.draft.options ?? []).length <= 1}
                        >
                          Remove option
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </div>

              <div className="admin-product-form__modal-actions admin-product-form__variation-modal-actions">
                {variationError ? <p className="admin-product-form__error admin-product-form__modal-error" role="alert">{variationError}</p> : null}
                <button
                  type="button"
                  className="admin-product-form__button admin-product-form__button--ghost"
                  onClick={() => setVariationModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="admin-product-form__button admin-product-form__button--primary"
                  onClick={saveVariationDraft}
                  disabled={pendingVariationImages > 0}
                >
                  {pendingVariationImages > 0 ? "Preparing image…" : "Save variation"}
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {variationDeleteTarget ? (
          <div className="admin-product-form__modal-backdrop" role="presentation">
            <section className="admin-product-form__modal admin-product-form__modal--confirm" role="dialog" aria-modal="true" aria-labelledby="delete-variation-title">
              <div className="admin-product-form__modal-header">
                <div>
                  <p>Product variations</p>
                  <h3 id="delete-variation-title">Delete variation?</h3>
                  <span>This will remove the variation group and its options from this product.</span>
                </div>
                <button type="button" className="admin-product-form__modal-close" aria-label="Close delete dialog" onClick={() => setVariationDeleteTarget(null)}>×</button>
              </div>
              <div className="admin-product-form__modal-actions">
                <button type="button" className="admin-product-form__button admin-product-form__button--ghost" onClick={() => setVariationDeleteTarget(null)}>Cancel</button>
                <button type="button" className="admin-product-form__button admin-product-form__button--danger" onClick={confirmRemoveVariationGroup}>Delete variation</button>
              </div>
            </section>
          </div>
        ) : null}

        <section className="admin-product-form__section admin-product-form__section--full">
          <div className="admin-product-form__section-heading">
            <p>05</p>
            <div>
              <h3>Additional information</h3>
              <span>Describe the product and highlight the details customers need.</span>
            </div>
          </div>

        <div className="product-content-ai">
          <div className="product-content-ai__header">
            <div>
              <h4>Google Gemini content</h4>
              <p>Generate a description, overview, features and perks together from your product details.</p>
            </div>
            <button type="button" className="admin-product-form__button admin-product-form__button--primary"
              onClick={handleGenerateContent} disabled={isGenerating || isSaving}>
              {generateButtonLabel}
            </button>
          </div>
          <Field fullWidth>
            <span>Confirmed product facts (optional)</span>
            <textarea value={aiProductFacts} onChange={(event) => setAiProductFacts(event.target.value)}
              maxLength={2400} rows="3" placeholder="e.g. Material: stainless steel; capacity: 2 litres; supplier specifications…" />
            <small className="admin-product-form__hint">Only include verified, public-facing product facts. These notes are sent to Google Gemini and not saved as product information. Never include personal, sensitive or confidential information; Google may use free-tier submissions to improve its services.</small>
          </Field>
          {isGenerating && <p role="status" className="product-content-ai__status">Preparing your four content sections. You can continue editing.</p>}
          {generateError && <p role="alert" className="admin-product-form__error">{generateError}</p>}
          {contentApplied && <p role="status" className="product-content-ai__status">Draft applied. Review the fields below, then save the product.</p>}
          {contentDraft && (
            <div className="product-content-ai__draft" aria-label="Generated product content">
              <h4>Review AI draft</h4>
              <p>Check the details for accuracy. Applying replaces the description and overview and any non-empty suggested lists.</p>
              {draftIsStale && <p role="alert" className="admin-product-form__error">Product details changed. Regenerate to use the latest information.</p>}
              <div className="product-content-ai__sections">
                <section><h5>Description</h5><p>{contentDraft.value.description}</p></section>
                <section><h5>Overview</h5><p>{contentDraft.value.overview}</p></section>
                {["features", "perks"].map((key) => (
                  <section key={key}><h5>{key === "features" ? "Features" : "Perks"}</h5>
                    {contentDraft.value[key].length ? <ul>{contentDraft.value[key].map((item, index) => <li key={index}>{item}</li>)}</ul>
                      : <p>No supported suggestions. Existing entries will be kept.</p>}
                  </section>
                ))}
              </div>
              <div className="product-content-ai__actions">
                <button type="button" className="admin-product-form__button admin-product-form__button--ghost"
                  onClick={() => setContentDraft(null)} disabled={isGenerating}>Discard draft</button>
                <button type="button" className="admin-product-form__button admin-product-form__button--primary"
                  onClick={handleApplyContentDraft} disabled={draftIsStale || isGenerating || isSaving}>Apply draft</button>
              </div>
            </div>
          )}
        </div>

        <Field fullWidth>
          <span>Description</span>
          <textarea name="description" value={formData.description} onChange={handleChange} rows="4"
            placeholder="Short product description" />
        </Field>

        <Field fullWidth>
          <span>Overview</span>
          <textarea
            name="overview"
            value={formData.overview}
            onChange={handleChange}
            rows="4"
            placeholder="Longer product overview"
          />
        </Field>

        <Field fullWidth>
          <span>Features</span>
          <textarea
            name="featuresText"
            value={formData.featuresText}
            onChange={handleChange}
            rows="4"
            placeholder="One feature per line"
          />
        </Field>

        <Field fullWidth>
          <span>Perks</span>
          <textarea
            name="perksText"
            value={formData.perksText}
            onChange={handleChange}
            rows="4"
            placeholder="One perk per line"
          />
        </Field>
        </section>
      </div>

      <p className="admin-product-form__note">
        Leave shipping fee blank to mark it as pending. Product images are optimized and stored separately when you save.
      </p>

      {requiresShippingAdjustment ? (
        <div className="admin-product-form__error" role="alert">
          <p>This product has existing shipping obligations. Use the shipping fee adjustment to preview affected orders, balances and credits before confirming.</p>
          {formData.shippingFee === "" ? <p>Existing obligations cannot be changed to a pending fee. Enter a non-negative shipping amount to continue.</p> : null}
          <Link className="admin-products-action admin-products-action--edit" to={`/admin/shipment?${adjustmentParams.toString()}`}>Review shipping fee adjustment</Link>
          <p>Other unsaved product edits will not be saved when you leave this page.</p>
        </div>
      ) : submitError ? <p className="admin-product-form__error" role="alert">{submitError}</p> : null}

      <div className="admin-product-form__actions">
        <button
          type="button"
          className="admin-product-form__button admin-product-form__button--ghost"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button type="submit" disabled={isSaving} className="admin-product-form__button admin-product-form__button--primary">
          {isSaving ? "Saving..." : submitLabel}
        </button>
      </div>
    </form>
  );
}

export default ProductEditorForm;
