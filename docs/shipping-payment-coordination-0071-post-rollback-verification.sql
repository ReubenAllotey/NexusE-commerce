-- READ-ONLY verification after the 0071 rehearsal has rolled back.
-- Compare the function hash with the pre-rehearsal value printed by the
-- production preflight or the rehearsal. All payment and notification values
-- must remain unchanged.

select md5(pg_get_functiondef('private.coordinate_shipping_payment_notification_insert()'::regprocedure)
       ) as current_function_hash;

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

select n.id,
       n.source_type,
       n.source_key,
       n.action_label,
       n.created_at,
       d.id as delivery_id,
       d.status as delivery_status,
       d.attempts,
       d.sent_at,
       d.updated_at
from public.notifications n
left join public.notification_email_deliveries d on d.notification_id = n.id
where n.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid
  and (n.source_key like 'shipping-payment-request:%'
       or n.source_key like 'shipping-fee-adjustment:%'
       or n.source_key like 'payment:%')
order by n.created_at, n.id;

select o.id as order_id,
       o.shipping_total,
       o.shipping_payment_status,
       coalesce(sum(greatest(coalesce(oi.line_shipping, 0), 0)), 0) as known_shipping,
       coalesce(sum(least(greatest(coalesce(oi.shipping_paid_amount, 0), 0), greatest(coalesce(oi.line_shipping, 0), 0))), 0) as paid_shipping,
       greatest(
         coalesce(sum(greatest(coalesce(oi.line_shipping, 0), 0)), 0)
         - coalesce(sum(least(greatest(coalesce(oi.shipping_paid_amount, 0), 0), greatest(coalesce(oi.line_shipping, 0), 0))), 0),
         0
       ) as outstanding_shipping,
       coalesce(sum(l.amount_minor) filter (where l.entry_type = 'issue'), 0) as credit_issued_minor,
       coalesce(sum(l.amount_minor) filter (where l.entry_type = 'consume'), 0) as credit_consumed_minor
from public.orders o
left join public.order_items oi on oi.order_id = o.id
left join public.shipping_credit_ledger l on l.order_id = o.id
where o.id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid
group by o.id, o.shipping_total, o.shipping_payment_status;
