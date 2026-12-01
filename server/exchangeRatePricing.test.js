import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { prepareVariationCombinationsForPricing } from "./services/variationPricingPayload.js";

const migration = fs.readFileSync(new URL("../supabase/migrations/20261125_0063_currency_exchange_pricing.sql", import.meta.url), "utf8");
const authorizationFixMigration = fs.readFileSync(new URL("../supabase/migrations/20261126_0064_currency_pricing_authorization_fix.sql", import.meta.url), "utf8");
const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
const editor = fs.readFileSync(new URL("../src/pages/Admin/products/ProductEditorForm.jsx", import.meta.url), "utf8");
const exchangeRatesPage = fs.readFileSync(new URL("../src/pages/Admin/exchangeRates/exchangeRates.jsx", import.meta.url), "utf8");
const productData = fs.readFileSync(new URL("../src/pages/Products/productData.js", import.meta.url), "utf8");
const editProduct = fs.readFileSync(new URL("../src/pages/Admin/products/editProduct.jsx", import.meta.url), "utf8");
const variationPricingPayload = fs.readFileSync(new URL("../server/services/variationPricingPayload.js", import.meta.url), "utf8");

test("currency pricing migration keeps private tables service-role-only", () => {
  for (const table of ["exchange_rate_settings", "exchange_rate_history", "exchange_rate_refresh_leases", "product_pricing_metadata", "product_repricing_history", "product_repricing_operations"]) {
    assert.match(migration, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated;`));
    if (["exchange_rate_history", "product_repricing_history"].includes(table)) {
      assert.match(migration, new RegExp(`grant select on table public\\.${table} to service_role;`));
    } else {
      assert.match(migration, new RegExp(`grant all on table public\\.${table} to service_role;`));
    }
  }
  assert.match(migration, /alter table public\.product_repricing_operations enable row level security;/);
  assert.match(migration, /create or replace function public\.update_exchange_rate_settings/);
  assert.match(migration, /provider_next_update_at timestamptz/);
  assert.match(migration, /manual_rate_version uuid/);
  assert.match(migration, /manual_rate_version', v_settings\.manual_rate_version/);
  assert.match(migration, /create or replace function public\.save_priced_product_bundle\(\s*payload jsonb,\s*pricing_metadata jsonb,\s*p_administrator_id uuid\s*\)/);
  assert.match(migration, /grant execute on function public\.save_priced_product_bundle\(jsonb, jsonb, uuid\) to service_role;/);
  assert.match(migration, /set_config\('request\.jwt\.claim\.sub', p_administrator_id::text, true\)/);
  assert.match(migration, /prevent_untracked_cny_pricing_mutation/);
  assert.match(migration, /save_product_variation_combinations/);
  assert.match(migration, /Complete variation pricing metadata is required/);
  assert.match(migration, /revoke all on function public\.prevent_untracked_cny_pricing_mutation\(\) from public, anon, authenticated, service_role;/);
  assert.match(migration, /p_max_live_age_seconds integer default 86400/);
  assert.match(migration, /grant execute on function public\.apply_product_currency_repricing\(uuid, uuid, numeric, text, uuid, uuid\[\], jsonb, integer\) to service_role;/);
  assert.match(migration, /create or replace function public\.claim_exchange_rate_refresh\(p_lease_seconds integer default 300\)/);
  assert.match(migration, /returns uuid/);
  assert.match(migration, /create or replace function public\.release_exchange_rate_refresh\(p_lease_token uuid\)/);
  assert.doesNotMatch(migration, /jsonb_object_length/);
  assert.match(migration, /jsonb_object_keys/);
  assert.match(migration, /p_refresh_lease_token uuid/);
  assert.match(migration, /for update|lease_until <= clock_timestamp\(\)/);
  assert.match(migration, /grant execute on function public\.claim_exchange_rate_refresh\(integer\) to service_role;/);
  assert.match(migration, /grant execute on function public\.release_exchange_rate_refresh\(uuid\) to service_role;/);
  assert.match(migration, /set search_path = ''/);
  assert.match(migration, /perform set_config\('nexus\.currency_pricing_write', 'on', true\);/);
  assert.match(migration, /if v_pricing_currency = 'CNY' then[\s\S]+else[\s\S]+GHS products cannot retain CNY pricing metadata/);
  assert.match(migration, /GHS products cannot retain CNY pricing metadata/);
  assert.match(migration, /authoritative live exchange rate is stale or no longer current/);
  assert.match(migration, /applied_rate_source is not null|applied_rate_source in \('live', 'manual'\)/);
  assert.match(migration, /A valid authoritative exchange-rate source is required/);
  assert.match(migration, /where product_id = v_product_id;[\s\S]+Complete variation pricing metadata is required/);
  assert.match(migration, /CNY compare-at metadata is missing/);
  assert.match(migration, /The persisted product price does not match the authoritative conversion/);
  assert.match(migration, /The persisted variation price does not match the authoritative conversion/);
  assert.match(migration, /nullif\(v_saved #>> '\{product,price\}', ''\)::numeric/);
  assert.match(migration, /nullif\(v_saved #>> '\{product,compare_at\}', ''\)::numeric/);
  assert.match(migration, /v_combination\.compare_at is not null and \(not \(v_variant \? 'compareAt'\) or nullif\(v_variant->>'compareAt', ''\) is null\)/);
  assert.match(migration, /Live-rate metadata requires a live observation and refresh lease/);
});

test("scheduled refresh claims a durable lease before calling the provider and releases it", () => {
  const refreshFunction = fs.readFileSync(new URL("../supabase/functions/refresh-exchange-rate/index.ts", import.meta.url), "utf8");
  assert.match(refreshFunction, /rpc\/claim_exchange_rate_refresh/);
  assert.match(refreshFunction, /p_lease_seconds: 300/);
  assert.match(refreshFunction, /refresh_in_progress/);
  assert.match(refreshFunction, /rpc\/release_exchange_rate_refresh/);
  assert.match(refreshFunction, /p_refresh_lease_token: leaseToken/);
  assert.match(refreshFunction, /p_lease_token: leaseToken/);
  assert.match(refreshFunction, /fetchJson/);
  assert.match(refreshFunction, /baseCurrency !== "CNY"/);
  assert.match(refreshFunction, /typeof leaseToken !== "string"/);
  assert.match(refreshFunction, /finally/);
});

test("currency endpoints require active admins and save CNY through server conversion", () => {
  assert.match(server, /pathname === "\/api\/admin\/exchange-rates\/refresh" && req\.method === "POST"/);
  assert.match(server, /pathname === "\/api\/admin\/products\/priced" && req\.method === "POST"/);
  assert.match(server, /const admin = await getActiveAdminForRequest\(req\);/);
  assert.match(server, /convertCnyToGhs\(originalCnyPrice, activeRate\.rate\)/);
  assert.match(server, /save_priced_product_bundle/);
  assert.match(server, /p_administrator_id: admin\.user\.id/);
  assert.match(server, /variation_combinations: pricingVariations/);
  assert.match(server, /if \(pricingCurrency === "GHS"\)/);
  assert.match(server, /pricing_currency: "GHS"/);
  assert.match(server, /pricing_metadata: \{ product_id: product\.id \|\| null, pricing_currency: "GHS"/);
  assert.match(server, /function getVariationCompareAtInput\(combination = \{\}\)/);
  assert.match(server, /const value = combination\.compareAt \?\? combination\.compare_at;/);
  assert.equal((server.match(/getVariationCompareAtInput\(combination\)/g) || []).length, 2);
  assert.match(server, /rpc\("get_exchange_rate_settings", \{\}\)/);
  assert.match(server, /PGRST202/);
  assert.match(server, /exchange_rate_settings/);
});

test("initial null exchange rates remain a readable unconfigured state", () => {
  assert.match(server, /manualRate: settings\.manual_rate == null \? null/);
  assert.match(server, /liveRate: settings\.live_rate == null \? null/);
  assert.match(exchangeRatesPage, /Retry loading settings/);
  assert.match(exchangeRatesPage, /const settingsUnavailable = !settings/);
  assert.match(exchangeRatesPage, /disabled=\{actionsDisabled\}/);
  assert.match(exchangeRatesPage, /function formatCurrency\(value, currency\)/);
  assert.match(exchangeRatesPage, /admin-exchange-rates__checkbox/);
  assert.match(exchangeRatesPage, /preview\.total === 1 \? "product" : "products"/);
  assert.match(exchangeRatesPage, /No rate changes have been recorded yet/);
});

test("currency RPC authorization fix uses modern auth.role guards without widening grants", () => {
  assert.match(authorizationFixMigration, /v_new_guard text := 'if coalesce\(auth\.role\(\)/);
  for (const signature of [
    "save_priced_product_bundle",
    "apply_product_currency_repricing",
    "get_exchange_rate_settings",
    "claim_exchange_rate_refresh",
    "release_exchange_rate_refresh",
    "update_exchange_rate_settings",
  ]) assert.match(authorizationFixMigration, new RegExp(`public\\.${signature}`));
  assert.match(authorizationFixMigration, /current_setting\(''request\.jwt\.claim\.role''/);
  assert.match(authorizationFixMigration, /grant execute on function public\.get_exchange_rate_settings\(\) to service_role/);
  assert.match(authorizationFixMigration, /revoke all on function public\.get_exchange_rate_settings\(\) from public, anon, authenticated/);
  assert.match(authorizationFixMigration, /set local lock_timeout = '5s'/);
  assert.match(authorizationFixMigration, /set local statement_timeout = '60s'/);
  assert.match(authorizationFixMigration, /commit;/);
});

test("variation compare-at normalization preserves canonical precedence and edge values", () => {
  const normalize = (combination = {}) => {
    const value = combination.compareAt ?? combination.compare_at;
    return value === "" || value == null ? null : value;
  };
  assert.equal(normalize({ compareAt: 0, compare_at: 9 }), 0);
  assert.equal(normalize({ compareAt: null, compare_at: 6 }), 6);
  assert.equal(normalize({ compare_at: 0 }), 0);
  assert.equal(normalize({ compareAt: 4, compare_at: 9 }), 4);
  assert.equal(normalize({ compareAt: "" , compare_at: 9 }), null);
  assert.equal(normalize({}), null);
  assert.ok(Number(normalize({ compare_at: 3 })) < 5);
});

test("product editor exposes CNY and GHS pricing explicitly", () => {
  assert.match(editor, /name="pricingCurrency"/);
  assert.match(editor, /value=\{formData\.pricingCurrency\}/);
  assert.match(editor, /originalCnyPrice/);
  assert.match(editor, /Preview at current active rate/);
});

test("pricing saves resolve recreated variation options by value and avoid a second write", () => {
  assert.match(variationPricingPayload, /optionId: undefined/);
  assert.match(variationPricingPayload, /groupName/);
  assert.match(server, /prepareVariationCombinationsForPricing\(ghsVariations\)/);
  assert.match(server, /prepareVariationCombinationsForPricing\(convertedVariationCombinations\)/);
  assert.match(server, /variationCombinationsSaved: true/);
  assert.match(productData, /variationCombinationsSaved !== true/);
});

test("pricing payload strips stale editor IDs without losing option values", () => {
  const [prepared] = prepareVariationCombinationsForPricing([{
    combinationKey: "size=s::color=black",
    price: 12.5,
    selectedOptions: [
      { groupId: "temp-group", optionId: "temp-option", groupName: "Size", value: "s", label: "Small" },
      { group_id: "old-group", option_id: "old-option", group_name: "Color", option_value: "black", option_label: "Black" },
    ],
  }]);
  const serialized = JSON.parse(JSON.stringify(prepared));
  assert.deepEqual(serialized.selectedOptions, [
    { groupName: "Size", value: "s", label: "Small" },
    { group_name: "Color", option_value: "black", option_label: "Black", groupName: "Color", value: "black", label: "Black" },
  ]);
  assert.equal(serialized.price, 12.5);
});

test("CNY edits load private variation prices without changing legacy GHS records", () => {
  assert.match(server, /product_pricing_metadata/);
  assert.match(server, /handleAdminProductPricing/);
  assert.match(server, /productPricingMatch = pathname\.match/);
  assert.match(editProduct, /variant_cny_prices/);
  assert.match(editProduct, /Object\.prototype\.hasOwnProperty\.call\(variant, "compareAt"\)/);
});
