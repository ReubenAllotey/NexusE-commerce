# Supabase request and bandwidth optimization

## Rollout
No SQL migration or credential change is required for this release. Keep Supabase
Auth, PostgreSQL, RLS, payment/webhook settlement, guest account claims, and the
Hostinger image database in their existing configuration.

- Catalog: 30-second, tab-memory, session-token-scoped cache. Simultaneous reads
  with the same scope coalesce. Product changes, category changes, repricing and
  catalog image migrations invalidate it. Focus and navigation recheck the TTL.
  Full product detail still loads galleries, features and perks. List requests
  retain product descriptions for existing search, legacy colors/sizes, all
  variation pricing and stock data, and shipping fields for existing cart logic.
  No cached browser price is authoritative for server-side payment validation.
- Categories: 60-second session-scoped cache. Neither failed responses nor a
  different account's records are reused.
- Orders: manual refresh and visibility refresh are retained. Visible admin
  polling runs every 90 seconds instead of 30; the maximum scheduled delay
  increased by 60 seconds. Reads are bounded by ranges and ID chunks so the
  existing all-order filters/financial summaries do not silently lose rows.
  Order-independent routes no longer load the full order dataset. Customer
  addresses are loaded on account/checkout routes, and admin routes skip cart
  and wishlist reads. Guest-order claiming is retained.
- Reports: the selected and previous months' payments and selected month's
  item rows are fetched with explicit column projections. Earlier order
  identities still support linked checkout and returning-customer calculations.
  Registered customer count uses a count-only query. No financial formulas
  or settlement paths are changed.
- Push: if the existing push worker is enabled, empty successful claims back off
  from 5 to at most 30 seconds; processing work or encountering an error resets
  the interval to 5 seconds. Existing claim leases and email processing remain.
- Media: the existing admin uploader must return a Hostinger WebP URL; failed
  uploads do not fall back to embedded images. Keep the media inventories at zero.

## Validate after deployment
1. Record the current billing-cycle egress number and today's egress before
   deploying. Compare daily usage across at least 48–72 hours with comparable
   traffic, not the cumulative quota already consumed.
2. Admin Dashboard > Database request diagnostics > Refresh request counts
   shows local tab-level counts and known response lengths. This does not
   fetch additional database data. Content-Length can be absent, compressed
   or inaccessible, so these bytes are not an authoritative egress reading.
3. Optional: set SUPABASE_USAGE_LOG_ENABLED=true in Hostinger environment
   variables and redeploy to log process-lifetime aggregate request statistics
   every 15 minutes. No paths, headers, query values, request/response payloads,
   tokens or identities are logged by this counter. Monitor server runtime
   logs, and turn the optional logs off after sampling.
4. Test guest and signed-in carts, a variation with a different price/stock,
   product editor save, coupon/shipping credit, payment verification, account
   setup/claim, shipment filters, recent and older reports, and push/email
   delivery.
5. Check both image migration inventories and MySQL asset counts. Ensure a new
   product and variation upload create optimized media references, not Base64.

## Remaining scaling work
The current data model uses full datasets for all-order filters, batch
aggregation and dashboard totals. Request ranges preserve completeness; they are
not yet UI-level lazy order-detail loading. Moving those functions to restricted
server-side paginated queries and report aggregates requires a separate schema/API
change with reconciliation tests. Catalog lookup similarly still enumerates
the available listing dataset to preserve current search and sorting. Existing
indexes cover product status/category, order owner/date, order-item order ID,
payment order ID and payment dates. Verify query plans and live workload before
adding more indexes; no speculative production indexes are introduced here.

## Backup and recovery
Keep a secure, access-controlled backup of Supabase database/schema and
Hostinger media assets, with separate backup of configuration through the hosting
provider's secret management interface. Test a restore to a nonproduction
environment and reconcile order counts, payment totals, shipping credit balances,
media references, authentication and account access. Do not delete recovery
tables or production data merely to reduce egress. No backup or restore was
performed by this release.
