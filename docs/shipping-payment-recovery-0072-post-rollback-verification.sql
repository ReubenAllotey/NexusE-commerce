-- Read-only verification after the migration 0072 rehearsal has rolled back.
-- Compare hashes and baseline values with the preflight output.

select to_regprocedure('public.acquire_shipping_payment_recovery_lease(uuid,uuid,integer)')
       as recovery_function_after_rollback;

select n.nspname as schema_name,
       p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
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

select md5(pg_get_functiondef('private.coordinate_shipping_payment_notification_insert()'::regprocedure))
       as migration_0071_coordination_function_md5;

select p.id,
       p.order_id,
       p.status,
       p.amount,
       p.currency,
       p.amount_minor,
       p.provider_reference,
       p.initialization_lease_id,
       p.initialization_lease_expires_at,
       p.authorization_url is not null as has_authorization_url,
       p.access_code is not null as has_access_code,
       p.updated_at
from public.payments p
where p.id = '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid
  and p.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid;

select o.id as order_id,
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

select count(*) as recovery_lease_rows_for_confirmed_payment
from public.payments
where id = '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid
  and initialization_lease_id is not null;

select count(*) as notification_rows_for_confirmed_order,
       count(*) filter (where n.source_key like 'shipping-payment-request:%') as shipping_notice_rows,
       count(*) filter (where n.source_key like 'shipping-fee-adjustment:%') as adjustment_notice_rows
from public.notifications n
where n.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid;

select p.id,
       p.status,
       p.amount,
       p.payment_purpose,
       p.provider_reference,
       a.id as allocation_id,
       a.amount_minor as allocated_amount_minor
from public.payments p
left join public.shipping_payment_allocations a on a.payment_id = p.id
where p.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid
order by p.created_at, p.id;

-- A provider reference that exists but returns transaction-not-found is not
-- proof that no charge occurred. The application must keep that attempt
-- unresolved. Only a row with no provider reference and no initialization
-- lease can be classified as never initialized and safely closed.
