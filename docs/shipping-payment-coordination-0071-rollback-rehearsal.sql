-- Migration 0071 rollback rehearsal.
-- Run only in Supabase SQL Editor for review. It cannot commit changes.
-- It performs no Paystack, email, push, or HTTP request.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function private.coordinate_shipping_payment_notification_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_shipping_request boolean;
  v_adjustment_request boolean;
  v_conflict boolean;
begin
  if coalesce(new.source_type, '') <> 'payment_status' or new.order_id is null then
    return new;
  end if;

  v_shipping_request := coalesce(new.source_key, '') = 'shipping-payment-request:' || new.order_id::text
    or coalesce(new.source_key, '') like 'shipping-payment-request:' || new.order_id::text || ':reminder:%';
  v_adjustment_request := coalesce(new.source_key, '') like 'shipping-fee-adjustment:%'
    and coalesce(new.action_label, '') = 'Pay Shipping Balance';

  if not v_shipping_request and not v_adjustment_request then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('shipping-payment-notice:' || new.order_id::text, 0)
  );

  select exists (
    select 1
    from public.notifications n
    join public.notification_email_deliveries d on d.notification_id = n.id
    where n.order_id = new.order_id
      and n.source_type = 'payment_status'
      and (
        n.source_key = 'shipping-payment-request:' || new.order_id::text
        or n.source_key like 'shipping-payment-request:' || new.order_id::text || ':reminder:%'
      )
      and d.status in ('pending', 'processing')
  ) into v_conflict;

  if v_adjustment_request and v_conflict then
    new.action_url := null;
    new.action_label := 'View Shipping Update';
  elsif v_shipping_request then
    select v_conflict or exists (
      select 1
      from public.notifications n
      join public.notification_email_deliveries d on d.notification_id = n.id
      where n.order_id = new.order_id
        and n.source_type = 'payment_status'
        and n.source_key like 'shipping-fee-adjustment:%'
        and n.action_label = 'Pay Shipping Balance'
        and (
          d.status in ('pending', 'processing')
          or (d.status = 'sent' and d.sent_at is not null
            and d.sent_at > clock_timestamp() - interval '48 hours')
        )
    ) into v_conflict;

    if v_conflict then
      raise exception 'An active shipping payment notice already exists for this order.' using errcode = '40001';
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.coordinate_shipping_payment_notification_insert() from public, anon, authenticated, service_role;

-- Capture the original state for comparison after rollback.
select md5(pg_get_functiondef('private.coordinate_shipping_payment_notification_insert()'::regprocedure)) as rehearsal_function_hash;

-- The existing payment is used only inside this transaction. The lease call
-- changes it to processing and any trigger-created notification rows are also
-- rolled back below.
do $assert$
declare
  v_payment jsonb;
  v_state text;
  v_adjustment_notice boolean;
begin
  select exists (
    select 1
    from public.shipping_fee_adjustment_notification_intents i
    join public.notifications n on n.id = i.notification_id
    join public.notification_email_deliveries d on d.notification_id = n.id
    where i.id = '72860042-7e4d-4f9c-a3cf-803acaf666db'::uuid
      and i.adjustment_id = 'cba12399-d14a-42f2-b6f0-5f8525b0259f'::uuid
      and i.order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid
      and i.notification_id = '9f380948-fa95-4a4d-b065-1cb120c22126'::uuid
      and i.old_shipping_fee = 0.03
      and i.new_shipping_fee = 0.05
      and i.additional_due = 0.04
      and n.source_type = 'payment_status'
      and n.source_key like 'shipping-fee-adjustment:%'
      and n.action_label = 'Pay Shipping Balance'
      and d.status = 'sent'
      and d.sent_at is not null
      and d.sent_at > clock_timestamp() - interval '48 hours'
  ) into v_adjustment_notice;

  if not v_adjustment_notice then
    raise exception 'Confirmed adjustment intent/notification is missing or is not active under migration 0070 sent-at rules.';
  end if;

  select to_jsonb(public.acquire_shipping_payment_initialization_lease(
    '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid,
    gen_random_uuid(),
    120
  )) into v_payment;
  v_state := v_payment ->> 'state';

  if v_state <> 'acquired' then
    raise exception 'Expected lease state acquired, got %.', coalesce(v_state, '<null>');
  end if;

  raise notice 'PASS: ordinary payment_status notification did not block lease acquisition; state=%', v_state;
end;
$assert$;

-- A genuinely duplicate shipping payment request must remain protected. This
-- insert is rolled back and cannot create a durable notification or delivery.
do $assert$
declare
  v_user_id uuid;
  v_duplicate_blocked boolean := false;
begin
  select user_id into v_user_id
  from public.orders
  where id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid;

  begin
    insert into public.notifications (
      user_id, recipient_email, recipient_name, category, title, message, order_id,
      source_type, source_key, action_url, action_label, action_description
    ) values (
      v_user_id, null, 'Rollback rehearsal', 'shipping', 'Rollback rehearsal',
      'Synthetic duplicate shipping notice; this transaction will roll back.',
      '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid, 'payment_status',
      'shipping-payment-request:4d1dd494-1ce5-4771-8a87-42c2509dce07:reminder:' || gen_random_uuid()::text,
      '/payment?purpose=shipping-balance&orderId=4d1dd494-1ce5-4771-8a87-42c2509dce07',
      'Pay Shipping Balance', 'Synthetic rollback rehearsal.'
    );
  exception when sqlstate '40001' then
    v_duplicate_blocked := true;
  end;

  if not v_duplicate_blocked then
    raise exception 'Expected duplicate shipping payment notice to be rejected.';
  end if;
  raise notice 'PASS: duplicate shipping payment notice remained protected.';
end;
$assert$;

-- No executable COMMIT is permitted in this rehearsal.
rollback;
