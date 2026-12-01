-- Read-only production preflight for migration 0072.
-- This script performs no writes and makes no external requests.

select current_database() as database_name,
       current_user as sql_editor_role,
       current_setting('server_version') as postgres_version,
       current_setting('request.jwt.claim.role', true) as jwt_role;

select to_regclass('public.payments') as payments_table,
       to_regclass('public.orders') as orders_table,
       to_regclass('public.order_items') as order_items_table,
       to_regclass('public.shipping_payment_allocations') as shipping_allocations_table,
       to_regclass('public.shipping_credit_ledger') as shipping_credit_ledger_table,
       to_regclass('public.notifications') as notifications_table,
       to_regclass('public.notification_email_deliveries') as deliveries_table;

-- Migration 0072 must not already be installed before rehearsal.
select to_regprocedure('public.acquire_shipping_payment_recovery_lease(uuid,uuid,integer)')
       as recovery_function_before_0072;

-- Existing shipping claim and initialization lease contracts.
select n.nspname as schema_name,
       p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       coalesce(p.proconfig, '{}') as function_configuration,
       md5(pg_get_functiondef(p.oid)) as function_definition_md5,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'claim_shipping_payment_attempt',
    'acquire_shipping_payment_initialization_lease',
    'complete_shipping_payment_initialization',
    'release_shipping_payment_initialization'
  );

-- Migration 0071 compatibility and notification coordination definition.
select md5(pg_get_functiondef('private.coordinate_shipping_payment_notification_insert()'::regprocedure))
       as migration_0071_coordination_function_md5,
       has_function_privilege('service_role', 'private.coordinate_shipping_payment_notification_insert()'::regprocedure, 'EXECUTE')
       as coordination_service_role_execute,
       has_function_privilege('anon', 'private.coordinate_shipping_payment_notification_insert()'::regprocedure, 'EXECUTE')
       as coordination_anon_execute,
       has_function_privilege('authenticated', 'private.coordinate_shipping_payment_notification_insert()'::regprocedure, 'EXECUTE')
       as coordination_authenticated_execute;

select tgname,
       tgrelid::regclass as table_name,
       tgenabled,
       pg_get_triggerdef(oid) as trigger_definition
from pg_trigger
where not tgisinternal
  and tgrelid in ('public.notifications'::regclass, 'public.payments'::regclass)
  and (tgname ilike '%shipping%' or tgname ilike '%payment%');

-- Confirm the original claim RPC still contains the amount-mismatch fence.
select position('The active shipping payment amount changed; restart checkout.' in
                pg_get_functiondef('public.claim_shipping_payment_attempt(uuid,uuid,numeric,text)'::regprocedure)) > 0
       as claim_amount_mismatch_protection_present;

-- Current authoritative attempt and lease state for the confirmed test order.
select p.id,
       p.order_id,
       p.payment_purpose,
       p.status,
       p.amount,
       p.currency,
       p.amount_minor,
       p.provider_reference,
       p.initialization_lease_id,
       p.initialization_lease_expires_at,
       p.authorization_url is not null as has_authorization_url,
       p.access_code is not null as has_access_code,
       p.created_at,
       p.updated_at
from public.payments p
where p.id = '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid
  and p.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid;

-- All active shipping attempts with their current authoritative balance.
select p.id as payment_id,
       p.order_id,
       p.status as payment_status,
       p.amount as attempted_amount,
       p.currency,
       p.provider_reference,
       p.initialization_lease_id,
       p.initialization_lease_expires_at,
       greatest(
         coalesce(sum(greatest(coalesce(oi.line_shipping, 0), 0)), 0)
         - coalesce(sum(least(greatest(coalesce(oi.shipping_paid_amount, 0), 0),
                              greatest(coalesce(oi.line_shipping, 0), 0))), 0),
         0
       ) as current_outstanding_shipping
from public.payments p
join public.order_items oi on oi.order_id = p.order_id
where p.payment_purpose = 'shipping'
  and p.status in ('pending', 'processing')
group by p.id, p.order_id, p.status, p.amount, p.currency,
         p.provider_reference, p.initialization_lease_id,
         p.initialization_lease_expires_at
order by p.updated_at desc, p.id desc;

-- Current authoritative shipping balance and credit/accounting baseline.
select o.id as order_id,
       o.order_number,
       o.shipping_total,
       o.shipping_payment_status,
       coalesce(item_totals.known_shipping, 0) as known_shipping,
       coalesce(item_totals.paid_shipping, 0) as paid_shipping,
       greatest(coalesce(item_totals.known_shipping, 0)
                - coalesce(item_totals.paid_shipping, 0), 0) as outstanding_shipping,
       coalesce(credit_totals.credit_issued_minor, 0) as credit_issued_minor,
       coalesce(credit_totals.credit_consumed_minor, 0) as credit_consumed_minor
from public.orders o
left join lateral (
  select sum(greatest(coalesce(oi.line_shipping, 0), 0)) as known_shipping,
         sum(least(greatest(coalesce(oi.shipping_paid_amount, 0), 0),
                   greatest(coalesce(oi.line_shipping, 0), 0))) as paid_shipping
  from public.order_items oi
  where oi.order_id = o.id
) item_totals on true
left join lateral (
  select sum(l.amount_minor) filter (where l.entry_type = 'issue') as credit_issued_minor,
         sum(l.amount_minor) filter (where l.entry_type = 'consume') as credit_consumed_minor
  from public.shipping_credit_ledger l
  where l.order_id = o.id
) credit_totals on true
where o.id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid;

-- Existing payment allocations and financial records for the order.
select p.id,
       p.status,
       p.payment_purpose,
       p.amount,
       p.currency,
       p.provider_reference,
       p.created_at,
       p.updated_at
from public.payments p
where p.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid
order by p.created_at, p.id;

-- Financial baseline totals to compare after the rehearsal.
select count(*) as payment_count,
       coalesce(sum(amount) filter (where status = 'successful'), 0) as successful_payment_total,
       coalesce(sum(amount) filter (where payment_purpose = 'shipping' and status = 'successful'), 0) as successful_shipping_payment_total
from public.payments;

select count(*) as shipping_allocation_count,
       coalesce(sum(amount_minor), 0) as shipping_allocation_minor
from public.shipping_payment_allocations;

select count(*) as shipping_credit_entry_count,
       coalesce(sum(amount_minor) filter (where entry_type = 'issue'), 0) as credit_issued_minor,
       coalesce(sum(amount_minor) filter (where entry_type = 'consume'), 0) as credit_consumed_minor
from public.shipping_credit_ledger;

select n.id,
       n.source_type,
       n.source_key,
       n.action_label,
       n.created_at,
       d.id as delivery_id,
       d.status as delivery_status,
       d.sent_at,
       d.updated_at
from public.notifications n
left join public.notification_email_deliveries d on d.notification_id = n.id
where n.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid
order by n.created_at, n.id;
