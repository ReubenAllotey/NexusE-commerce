-- READ-ONLY production preflight for migration 0071.
-- This file performs no writes and makes no external requests.

select current_database() as database_name,
       current_user as sql_editor_role,
       current_setting('server_version') as postgres_version,
       current_setting('request.jwt.claim.role', true) as jwt_role;

select to_regclass('public.payments') as payments_table,
       to_regclass('public.notifications') as notifications_table,
       to_regclass('public.notification_email_deliveries') as deliveries_table,
       to_regclass('public.order_items') as order_items_table,
       to_regclass('public.shipping_credit_ledger') as credit_ledger_table;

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
       p.access_code is not null as has_access_code
from public.payments p
where p.id = '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid
  and p.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid;

select n.id,
       n.source_type,
       n.source_key,
       n.action_label,
       d.id as delivery_id,
       d.status as delivery_status,
       d.sent_at
from public.notifications n
left join public.notification_email_deliveries d on d.notification_id = n.id
where n.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid
  and (n.source_key like 'shipping-payment-request:%'
       or n.source_key like 'shipping-fee-adjustment:%')
order by n.created_at desc, n.id desc;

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
where (n.nspname = 'private' and p.proname = 'coordinate_shipping_payment_notification_insert')
   or (n.nspname = 'public' and p.proname in (
     'claim_shipping_payment_attempt',
     'acquire_shipping_payment_initialization_lease',
     'complete_shipping_payment_initialization',
     'release_shipping_payment_initialization'
   ));

select tgname,
       tgrelid::regclass as table_name,
       tgenabled,
       pg_get_triggerdef(oid) as trigger_definition
from pg_trigger
where tgrelid in ('public.notifications'::regclass, 'public.payments'::regclass)
  and not tgisinternal
  and (tgname like '%shipping%' or tgname like '%payment%');

select o.id as order_id,
       o.shipping_total,
       o.shipping_payment_status,
       coalesce(sum(greatest(coalesce(oi.line_shipping, 0), 0)), 0) as known_shipping,
       coalesce(sum(least(greatest(coalesce(oi.shipping_paid_amount, 0), 0), greatest(coalesce(oi.line_shipping, 0), 0))), 0) as paid_shipping,
       greatest(
         coalesce(sum(greatest(coalesce(oi.line_shipping, 0), 0)), 0)
         - coalesce(sum(least(greatest(coalesce(oi.shipping_paid_amount, 0), 0), greatest(coalesce(oi.line_shipping, 0), 0))), 0),
         0
       ) as outstanding_shipping
from public.orders o
left join public.order_items oi on oi.order_id = o.id
where o.id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid
group by o.id, o.shipping_total, o.shipping_payment_status;
