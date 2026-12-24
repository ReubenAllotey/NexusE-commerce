# Phase 4A–4C: egress protection and service reliability

No database migration, SQL changes, credentials, cron changes or new services
are required. All changes are application-side.

## Audit findings
- Admin Orders already polls at 90 seconds while visible. Other recurring
  browser timers found are signup/reset cooldowns and UI timers; catalog
  refresh on focus already uses the 30-second scoped cache. Do not add polling.
- Admin automatic refresh now skips rapid visibility changes and backs off
  to 180–360 seconds after failures. Manual refresh remains available.
- Push queue already backs off to 30 seconds on empty results. Failed claims
  now back off up to 120 seconds, and observed DB service cooldowns defer claims.
- Email/guest follow-up/automatic shipping adjustment recovery is externally
  invoked through the existing authenticated worker endpoint. Its actual
  Hostinger/Supabase schedule is not available from repository source. Leave
  schedule unchanged; a known database cooldown returns retryable HTTP 503
  without claiming jobs. Existing lease/attempt/notification behavior remains.
- Paystack initialization, verification, guest resume and webhook routes now
  catch unexpected handler failures and respond with retryable HTTP 503.
  Never acknowledge an interrupted webhook with success.
- A passive server-local monitor observes Supabase REST HTTP 402, 429, 502,
  503 and 504 responses. New payment initialization temporarily returns 503
  with Retry-After for 30–300 seconds (60 seconds initially for 402). No
  health-check polling; no quota estimate or claim that a 503 is definitely
  a quota issue. Auth-specific rate limits and ordinary validation errors do
  not trip the monitor. Verification, signed webhook processing and guest
  resume bypass this gate. Real database writes/authorization still must
  succeed before a customer receives a Paystack checkout URL.
- If a signed-in order was already saved before an initialization failure,
  checkout tells the customer to continue using that order in My Orders.
  Not all signed-in carts remain intact after atomic order creation.

## Test and rollout
Run `node --test $(find server -name '*.test.js')` and `npm run build`.
The egress protection tests use a fake Supabase 402 response, never production
credentials or real payments. They verify HTTP 503 on a valid interrupted
webhook, the zero-extra-database-request checkout cooldown, and an attempted
verification during the cooldown. Test manual admin refresh and rapid
tab switches in the deployed browser. Verify guest and registered checkout,
shipping balance, account setup and queued email delivery with normal
service availability. Monitor actual dashboard daily egress; the new guard
does not reset or increase the free quota.

## Limitations
Cooldown is per Node process and resets on restart. It reacts to observed
service responses, not the actual billing counter. The first failed request
may reach Supabase; it is not a general-purpose circuit breaker for all
browser traffic or a guarantee of availability beyond the quota. No data
backups, restoration tests, quota alerting or full database migration were
performed. Confirm the configured external email worker schedule and measure
backup egress separately before changing it.
