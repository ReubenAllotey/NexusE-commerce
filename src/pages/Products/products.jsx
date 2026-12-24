import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useCategoryRecords } from "../../shared/categoryStorage";
import {
  buildVariantKeyFromSelectedOptions,
  getMissingRequiredVariationGroups,
  getProductPurchaseMeta,
  getProductPath,
  normalizeAvailabilityType,
  resolveProductCompareAt,
  resolveProductPrice,
  slugify,
  useProducts,
} from "./productData";
import NexusProductCard from "./ProductCard";
import UnavailableStockButton from "./UnavailableStockButton";
import logo from "../../assets/images/nexusLogomain.png";
import { getDiscoverCategoryCards } from "../../shared/categoryStorage";
import { loadFlashySalesProducts } from "../../shared/flashySalesStorage";
import SiteFooter from "../../shared/SiteFooter";

const ITEMS_PER_PAGE = 24;

function parseCategorySelection(value) {
  if (!value) {
    return [];
  }

  return value
    .split(",")
    .map((slug) => slug.trim())
    .filter(Boolean);
}

function matchesCategorySelection(item, categorySelection) {
  const selectedSlug = slugify(categorySelection);
  if (!selectedSlug) {
    return false;
  }

  const productCategorySlug = slugify(item?.categorySlug ?? item?.category);
  const productCategoryName = slugify(item?.category ?? "");
  const trail = Array.isArray(item?.categoryTrail) ? item.categoryTrail : [];

  if (productCategorySlug === selectedSlug || productCategoryName === selectedSlug) {
    return true;
  }

  return trail.some((entry) => slugify(entry) === selectedSlug);
}

const sortOptions = [
  { value: "featured", label: "Featured" },
  { value: "price-asc", label: "Price: Low to High" },
  { value: "price-desc", label: "Price: High to Low" },
  { value: "flash-sales", label: "Flash Sales" },
];

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m21 21-4.3-4.3" />
      <circle cx="11" cy="11" r="6.5" />
    </svg>
  );
}

function HeartIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 20.35 10.55 19C5.4 14.36 2 11.28 2 7.5A5.4 5.4 0 0 1 7.5 2c1.74 0 3.41.81 4.5 2.08A6.06 6.06 0 0 1 16.5 2 5.4 5.4 0 0 1 22 7.5c0 3.78-3.4 6.86-8.55 11.5L12 20.35Z" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5c5.5 0 9.8 4 11 7-1.2 3-5.5 7-11 7S2.2 15 1 12c1.2-3 5.5-7 11-7Zm0 2C8 7 4.7 9.6 3.5 12 4.7 14.4 8 17 12 17s7.3-2.6 8.5-5C19.3 9.6 16 7 12 7Zm0 1.8A3.2 3.2 0 1 1 8.8 12 3.2 3.2 0 0 1 12 8.8Z" />
    </svg>
  );
}

function ChevronIcon({ direction = "right" }) {
  const d = direction === "left" ? "m14 6-6 6 6 6" : "m10 6 6 6-6 6";

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function CartIcon({ className = "" } = {}) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d="M3 4h2.5l2 11h11.2l1.6-7H8" />
      <path d="M8.4 15h9.9" />
      <circle cx="10.4" cy="20" r="1.4" />
      <circle cx="18.1" cy="20" r="1.4" />
    </svg>
  );
}

function StarIcon({ filled = false }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={filled ? "is-filled" : ""}
    >
      <path d="m12 3 2.9 5.9 6.5.9-4.7 4.5 1.1 6.4L12 17.6 6.2 20.7l1.1-6.4L2.6 9.8l6.5-.9L12 3Z" />
    </svg>
  );
}

function formatMoney(value) {
  return new Intl.NumberFormat("en-GH", {
    style: "currency",
    currency: "GHS",
    currencyDisplay: "symbol",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function toggleItem(list, item) {
  return list.includes(item)
    ? list.filter((entry) => entry !== item)
    : [...list, item];
}

function renderStars(score) {
  const stars = Array.from(
    { length: 5 },
    (_, index) => index < Math.round(score),
  );

  return stars.map((filled, index) => (
    <StarIcon key={`${index}-${filled}`} filled={filled} />
  ));
}

function ProductCard({ item, isWishlisted, onAddToCart, onToggleWishlist }) {
  const navigate = useNavigate();
  const variationGroups = useMemo(
    () => (Array.isArray(item.variationGroups) ? item.variationGroups.filter(Boolean) : []),
    [item.variationGroups],
  );
  const primaryGroup = variationGroups.find(Boolean) ?? null;
  const primaryGroupOptions = Array.isArray(primaryGroup?.options) ? primaryGroup.options : [];
  const [selectedOptionKey, setSelectedOptionKey] = useState("");

  useEffect(() => {
    setSelectedOptionKey("");
  }, [item.slug]);

  const activeOption =
    primaryGroup?.options?.find((option) => (option.id ?? option.value) === selectedOptionKey) ?? null;
  const activeSelection = useMemo(
    () =>
      variationGroups
        .map((group) => {
          const groupOption =
            group.id === primaryGroup?.id
              ? activeOption
              : null;

          if (!groupOption) {
            return null;
          }

          return {
            groupId: group.id ?? "",
            groupName: group.groupName ?? "Variation",
            kind: group.kind ?? "text",
            optionId: groupOption.id ?? "",
            label: groupOption.label ?? "",
            value: groupOption.value ?? groupOption.label ?? "",
            priceDelta: Number(groupOption.priceDelta) || 0,
            compareAtDelta: groupOption.compareAtDelta ?? null,
            swatchColor: groupOption.swatchColor ?? "",
            imageUrl: groupOption.imageUrl ?? "",
            isDefault: Boolean(groupOption.isDefault),
          };
        })
        .filter(Boolean),
    [activeOption, primaryGroup?.id, variationGroups],
  );
  const activePrice = resolveProductPrice(item, activeSelection);
  const activeCompareAt = resolveProductCompareAt(item, activeSelection);
  const activeImage =
    activeSelection.find((option) => option.imageUrl)?.imageUrl || item.image;
  const activeVariantKey = buildVariantKeyFromSelectedOptions(activeSelection);
  const availabilityMeta = getProductPurchaseMeta(item);

  return (
    <article className="shop-card">
      <div className="shop-card__image">
        <div className="shop-card__actions">
          <button
            type="button"
            className={`shop-card__wishlist${isWishlisted ? " is-active" : ""}`}
            onClick={() => onToggleWishlist(item.name)}
            aria-label={`${isWishlisted ? "Remove" : "Add"} ${item.name} to wishlist`}
          >
            <HeartIcon />
          </button>

          <Link
            to={getProductPath(item.slug)}
            className="shop-card__preview"
            aria-label={`View ${item.name}`}
          >
            <EyeIcon />
          </Link>
        </div>
        <img
          src={activeImage}
          alt={item.name}
          className={
            item.imageClassName
              ? `shop-card__photo ${item.imageClassName}`
              : "shop-card__photo"
          }
          loading="lazy"
        />
        {availabilityMeta.outOfStock ? (
          <span className="shop-card__out-of-stock-badge">OUT OF STOCK</span>
        ) : null}
      </div>

      <div className="shop-card__body">
        <div className="shop-card__topline">
          <span className={`shop-card__availability shop-card__availability--${availabilityMeta.tone ?? "green"}`}>
            {availabilityMeta.badge}
          </span>
        </div>

        <h3>{item.name}</h3>

        {primaryGroup ? (
          <div className="shop-card__variant-group">
            <div className="shop-card__variant-label">
              <span>{primaryGroup.groupName}</span>
              <strong>{activeOption?.label ?? "Default"}</strong>
            </div>
            <div className="shop-card__variants" role="list" aria-label={`${item.name} ${primaryGroup.groupName} options`}>
              {primaryGroupOptions.map((option) => (
                <button
                  key={option.id ?? option.value ?? option.label}
                  type="button"
                  className={`shop-card__variant${
                    (option.id ?? option.value) === selectedOptionKey ? " is-active" : ""
                  }`}
                  onClick={() => setSelectedOptionKey(option.id ?? option.value ?? "")}
                  aria-pressed={(option.id ?? option.value) === selectedOptionKey}
                  aria-label={`${item.name} ${option.label}`}
                  style={
                    option.swatchColor
                      ? { "--variant-swatch": option.swatchColor }
                      : undefined
                  }
                >
                  {primaryGroup.kind === "color" && option.swatchColor ? (
                    <span className="shop-card__variant-swatch" aria-hidden="true" />
                  ) : null}
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="shop-card__price">
          <strong>{formatMoney(activePrice)}</strong>
          {activeCompareAt != null && Number(activeCompareAt) > activePrice ? (
            <span>{formatMoney(activeCompareAt)}</span>
          ) : null}
        </div>

        {availabilityMeta.outOfStock ? (
          <UnavailableStockButton
            className="shop-card__add nexus-product-card__cart-button is-disabled"
            aria-label={`${item.name} is out of stock`}
          >
            <CartIcon className="nexus-product-card__cart-icon" />
            {availabilityMeta.buttonLabel}
          </UnavailableStockButton>
        ) : (
          <button
            type="button"
            className={`shop-card__add nexus-product-card__cart-button${
              availabilityMeta.disabled ? " is-disabled" : ""
            }`}
            disabled={availabilityMeta.disabled}
            onClick={() =>
              getMissingRequiredVariationGroups(variationGroups, activeSelection).length > 0
                ? navigate(detailHref)
                : onAddToCart(item, 1, {
                    selectedOptions: activeSelection,
                    variantKey: activeVariantKey,
                    availabilityType: item.availabilityType ?? item.availability_type,
                  })
            }
          >
            <CartIcon className="nexus-product-card__cart-icon" />
            {availabilityMeta.buttonLabel}
          </button>
        )}
      </div>
    </article>
  );
}

function Products({
  onAddToCart = () => {},
  onToggleWishlist = () => {},
  wishlistItems = [],
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    products,
    loading: productsLoading,
    error: productsError,
  } = useProducts({ summary: true });
  const {
    records: categoryRecords,
    loading: categoriesLoading,
    error: categoriesError,
  } = useCategoryRecords();
  const categoryParam = searchParams.get("category") ?? "";
  const availabilityParam = searchParams.get("availability") ?? "";
  const searchParam = searchParams.get("search") ?? "";
  const [searchTerm, setSearchTerm] = useState(searchParam);
  const [sortBy, setSortBy] = useState("featured");
  const [currentPage, setCurrentPage] = useState(1);
  const [flashSalesState, setFlashSalesState] = useState({
    loading: true,
    error: "",
    products: [],
  });
  const visibleCategoryRecords = useMemo(
    () =>
      categoryRecords
        .filter((category) => category.status === "active" && !category.deletedAt && !category.parentId)
        .sort((left, right) => (left.order ?? 0) - (right.order ?? 0) || left.name.localeCompare(right.name)),
    [categoryRecords],
  );
  const categoryOptions = useMemo(
    () =>
      getDiscoverCategoryCards(visibleCategoryRecords, products)
        .map((record) => {
          return {
            slug: record.slug,
            label: record.name,
            name: record.name,
          };
        }),
    [products, visibleCategoryRecords],
  );
  const selectedCategories = parseCategorySelection(categoryParam);
  const selectedAvailability = ["ready_stock", "preorder"].includes(availabilityParam)
    ? availabilityParam
    : "";

  const availabilityOptions = useMemo(() => {
    const catalog = Array.isArray(products) ? products : [];
    return [
      {
        value: "ready_stock",
        label: "Available in Ghana",
        count: catalog.filter(
          (product) => normalizeAvailabilityType(product?.availabilityType ?? product?.availability_type) === "ready_stock",
        ).length,
      },
      {
        value: "preorder",
        label: "Preorder",
        count: catalog.filter(
          (product) => normalizeAvailabilityType(product?.availabilityType ?? product?.availability_type) === "preorder",
        ).length,
      },
    ];
  }, [products]);

  const categorySidebarOptions = useMemo(
    () =>
      categoryOptions.map((category) => ({
        ...category,
        count: (Array.isArray(products) ? products : []).filter((product) =>
          matchesCategorySelection(product, category.slug),
        ).length,
      })),
    [categoryOptions, products],
  );

  useEffect(() => {
    setSearchTerm(searchParam);
    setCurrentPage(1);
  }, [searchParam]);

  useEffect(() => {
    let active = true;

    if (!Array.isArray(products) || products.length === 0) {
      setFlashSalesState({ loading: false, error: "", products: [] });
      return () => {
        active = false;
      };
    }

    setFlashSalesState((current) => ({ ...current, loading: true, error: "" }));
    void loadFlashySalesProducts(products).then((result) => {
      if (!active) {
        return;
      }

      setFlashSalesState({
        loading: false,
        error: result.ok ? "" : result.message || "Unable to load Flash Sales products.",
        products: result.flashyProducts ?? [],
      });
    });

    return () => {
      active = false;
    };
  }, [products]);

  const flashSaleProductsById = useMemo(
    () => new Map(flashSalesState.products.map((product) => [product.id, product])),
    [flashSalesState.products],
  );

  const filteredProducts = useMemo(
    () =>
      (Array.isArray(products) ? products : [])
        .filter((item) => {
          const matchesFlashSales =
            sortBy !== "flash-sales" || flashSaleProductsById.has(item.id);
          const haystack =
            `${item.name} ${item.description} ${item.brand} ${item.category}`.toLowerCase();
          const matchesSearch = haystack.includes(searchTerm.toLowerCase());
          const matchesCategory =
            selectedCategories.length === 0 ||
            selectedCategories.some((selection) => matchesCategorySelection(item, selection));
          const matchesAvailability =
            !selectedAvailability ||
            normalizeAvailabilityType(item?.availabilityType ?? item?.availability_type) === selectedAvailability;
          return matchesFlashSales && matchesSearch && matchesCategory && matchesAvailability;
        })
        .sort((a, b) => {
          switch (sortBy) {
            case "price-asc":
              return a.price - b.price;
            case "price-desc":
              return b.price - a.price;
            default:
              return new Date(a.createdAt ?? 0) - new Date(b.createdAt ?? 0);
          }
        }),
    [products, searchTerm, selectedCategories, selectedAvailability, sortBy, flashSaleProductsById],
  );

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * ITEMS_PER_PAGE;
  const visibleProducts = filteredProducts.slice(startIndex, startIndex + ITEMS_PER_PAGE);
  const visibleStart = filteredProducts.length > 0 ? startIndex + 1 : 0;
  const visibleEnd = startIndex + visibleProducts.length;

  const handleSearchChange = (value) => {
    setSearchTerm(value);
    const nextParams = new URLSearchParams(searchParams);
    const nextValue = value.trim();

    if (nextValue.length > 0) {
      nextParams.set("search", nextValue);
    } else {
      nextParams.delete("search");
    }

    setSearchParams(nextParams, { replace: true });
    setCurrentPage(1);
  };

  const handleCategoryToggle = (category) => {
    const nextCategories = toggleItem(selectedCategories, category);
    const nextParams = new URLSearchParams(searchParams);

    if (nextCategories.length === 0) {
      nextParams.delete("category");
    } else {
      nextParams.set(
        "category",
        nextCategories
          .join(","),
      );
    }

    setSearchParams(nextParams, { replace: true });
    setCurrentPage(1);
  };

  const handleAvailabilityToggle = (availabilityType) => {
    const nextParams = new URLSearchParams(searchParams);

    if (selectedAvailability === availabilityType) {
      nextParams.delete("availability");
    } else {
      nextParams.set("availability", availabilityType);
    }

    setSearchParams(nextParams, { replace: true });
    setCurrentPage(1);
  };

  const handleSortChange = (value) => {
    setSortBy(sortOptions.some((option) => option.value === value) ? value : "featured");
    setCurrentPage(1);
  };

  return (
    <main className="shop-page" id="top">
      <div className="shop-page__content">
        <section className="shop-shell shop-page__top-card" aria-labelledby="shop-page-title">
          <div className="shop-page__intro-inner">
            <p className="shop-page__intro-eyebrow">Browse Products</p>
            <h1 id="shop-page-title">Find products by category</h1>
          </div>

          <div className="shop-toolbar">
            <label className="shop-toolbar__search" htmlFor="shop-toolbar-search">
              <SearchIcon />
              <input
                id="shop-toolbar-search"
                type="search"
                value={searchTerm}
                onChange={(event) => handleSearchChange(event.target.value)}
                placeholder="Search products, brands, categories..."
              />
            </label>

            <label className="shop-toolbar__sort" htmlFor="shop-sort">
              <span>Sort by:</span>
              <select
                id="shop-sort"
                value={sortBy}
                onChange={(event) => handleSortChange(event.target.value)}
              >
                {sortOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <div className="shop-shell shop-page__layout">
          <aside className="shop-sidebar" aria-label="Shop categories">
            <div className="shop-sidebar__heading">Browse</div>
            <div className="shop-sidebar__list">
              {availabilityOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`shop-sidebar__item${selectedAvailability === option.value ? " is-active" : ""}`}
                  aria-pressed={selectedAvailability === option.value}
                  onClick={() => handleAvailabilityToggle(option.value)}
                >
                  <span>{option.label}</span>
                  <small>{option.count} products</small>
                </button>
              ))}

              <div className="shop-sidebar__heading shop-sidebar__heading--categories">
                Categories
              </div>

              {categoriesError ? <p className="shop-sidebar__note">Unable to load categories.</p> : null}
              {categoriesLoading && categorySidebarOptions.length === 0 ? (
                <p className="shop-sidebar__note">Loading categories...</p>
              ) : (
                categorySidebarOptions.map((category) => {
                  const isActive = selectedCategories.includes(category.slug);
                  return (
                    <button
                      key={category.slug}
                      type="button"
                      className={`shop-sidebar__item${isActive ? " is-active" : ""}`}
                      aria-pressed={isActive}
                      onClick={() => handleCategoryToggle(category.slug)}
                    >
                      <span>{category.label}</span>
                      <small>{category.count} products</small>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <section className="shop-main" id="catalog">
            {productsError ? (
              <div className="shop-empty">
                <h3>Unable to load products right now.</h3>
                <p>{productsError.message || "Please try again in a moment."}</p>
              </div>
            ) : null}

            {productsLoading && filteredProducts.length === 0 ? (
              <div className="shop-empty">
                <h3>Loading products...</h3>
                <p>We are pulling the current catalog from Supabase.</p>
              </div>
            ) : null}

            <p className="shop-summary">
              <strong>{filteredProducts.length}</strong> products found
            </p>

            <p className="shop-summary shop-summary--sub">
              Showing {visibleStart}-{visibleEnd} of {filteredProducts.length} products
            </p>

            <div className="shop-grid">
              {visibleProducts.length > 0 ? (
                visibleProducts.map((item) => (
                  <NexusProductCard
                    key={item.name}
                    item={sortBy === "flash-sales" ? flashSaleProductsById.get(item.id) ?? item : item}
                    isWishlisted={wishlistItems.includes(item.name)}
                    onAddToCart={onAddToCart}
                    onToggleWishlist={onToggleWishlist}
                    classNamePrefix="product-card"
                    compact
                    showAddToCart
                  />
                ))
              ) : (
                <div className="shop-empty">
                  <h3>{sortBy === "flash-sales" ? "No Flash Sales products available at the moment." : "No products match your filters."}</h3>
                  <p>{sortBy === "flash-sales" && flashSalesState.error
                    ? flashSalesState.error
                    : "Try clearing a category, availability, or search term to see more items."}</p>
                </div>
              )}
            </div>

            {filteredProducts.length > 0 ? (
              <div className="shop-pagination" aria-label="Pagination">
                <button
                  type="button"
                  onClick={() => setCurrentPage((page) => Math.max(page - 1, 1))}
                  disabled={safePage === 1}
                  aria-label="Previous page"
                >
                  <ChevronIcon direction="left" />
                </button>

                {Array.from({ length: totalPages }, (_, index) => index + 1).map((page) => (
                  <button
                    type="button"
                    key={page}
                    onClick={() => setCurrentPage(page)}
                    className={page === safePage ? "is-active" : ""}
                    aria-label={`Page ${page}`}
                    aria-current={page === safePage ? "page" : undefined}
                  >
                    {page}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => setCurrentPage((page) => Math.min(page + 1, totalPages))}
                  disabled={safePage === totalPages}
                  aria-label="Next page"
                >
                  <ChevronIcon direction="right" />
                </button>
              </div>
            ) : null}
          </section>
        </div>
      </div>

      <SiteFooter logoSrc={logo} logoAlt="Nexus Import Hub" />
    </main>
  );
}

export default Products;

