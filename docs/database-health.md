# Phase 4D — Database Health

Database Health has its own protected admin page at `/admin/database-health`
(accessible from the admin sidebar and mobile menu). It is no longer part of
the main dashboard and does not require loading orders. No SQL migration,
database writes, additional service credentials, or background health calls
are required.

- **Refresh diagnostics** makes a single Hostinger API request. The server
  verifies the caller with Supabase Auth and selects only role/status from the
  profile. It then reads in-memory counters; it performs no order scans, queue
  scans, billing calls or health-check queries.
- Server counts cover this backend process, including the refresh's auth and
  profile requests. Browser counts cover this tab. Reported response lengths
  may be missing or compressed and are not billed egress. Counts reset on
  restart/reload.
- Last REST response and last successful REST response are observed results,
  not a universal availability guarantee. Checkout "Not blocked" means the
  local guard is not currently active, not that checkout has been tested.
- Worker cards report enabled/configured status, whether a worker is currently
  running and its last observed cycle. "Jobs processed" does not certify
  delivery. Email runs are externally scheduled; no observed cycle may simply
  mean the schedule hasn't invoked this process yet.
- If administrator identity cannot be verified during an outage, the server
  cannot return a new health snapshot. Any existing snapshot stays visibly
  stale; there is no authorization bypass or persistent credential cache.
- **Egress allowance** is a manual reading copied from the official Supabase
  Usage dashboard, including the billing reset date. It is not automatically
  fetched or verified by the app. This reading lasts only while the panel is
  open. The calculation uses decimal GB/MB and Ghana/UTC calendar dates.
  Warnings appear at 90%, 95%, 98% and 100% of the entered allowance. Do not
  use the request-size counters in place of official billed egress.

## Deployment verification
1. Sign in as an active admin; confirm the Dashboard no longer shows the
   diagnostics panel. Open Database Health from the admin navigation. Verify
   an inactive admin or customer cannot access it.
2. Confirm no diagnostics request is made until pressing Refresh diagnostics.
3. Refresh; compare the timestamp and worker statuses with expected activity.
4. Copy the current egress and reset date into the manual reading fields.
5. Test on mobile and desktop, including dark theme, and verify a failed
   refresh does not display the previous snapshot as fresh.
6. Review Supabase dashboard usage independently; no new quota polling,
   backup or restore was added in this release.

Run all Node tests and `npm run build` before deployment.
