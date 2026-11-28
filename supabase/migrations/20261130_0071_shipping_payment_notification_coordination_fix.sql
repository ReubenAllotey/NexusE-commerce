begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Only shipping payment requests, reminders, and adjustment notices participate
-- in shipping-notice coordination. Ordinary payment-status events must pass
-- through so payment initialization can transition its row to processing.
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

  -- Payment lifecycle notifications (payment:<id>:status:<status>) and all
  -- unrelated payment_status events must not enter shipping conflict checks.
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

commit;
