begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Acquire a fenced recovery lease without returning an existing checkout URL.
-- This is used only when the authoritative shipping balance changed while an
-- older shipping payment attempt is still pending or processing.
create or replace function public.acquire_shipping_payment_recovery_lease(
  p_payment_id uuid,
  p_lease_id uuid,
  p_lease_seconds integer default 120
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_payment public.payments%rowtype;
  v_order_id uuid;
  v_seconds integer := greatest(30, least(coalesce(p_lease_seconds, 120), 600));
begin
  if p_payment_id is null or p_lease_id is null then
    raise exception 'A valid shipping payment recovery lease is required.';
  end if;

  select order_id into v_order_id
  from public.payments
  where id = p_payment_id;

  if v_order_id is null then
    raise exception 'The shipping payment record was not found.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_order_id::text || ':shipping-payment', 0));

  select * into v_payment
  from public.payments
  where id = p_payment_id
  for update;

  if not found then
    raise exception 'The shipping payment record was not found.';
  end if;

  if v_payment.payment_purpose <> 'shipping' then
    raise exception 'The payment is not a shipping payment.';
  end if;

  if v_payment.status = 'successful' then
    return jsonb_build_object('state', 'settled', 'paymentId', v_payment.id);
  end if;

  if v_payment.initialization_lease_id is not null
    and v_payment.initialization_lease_id <> p_lease_id
    and v_payment.initialization_lease_expires_at > now() then
    return jsonb_build_object('state', 'busy', 'paymentId', v_payment.id);
  end if;

  update public.payments
  set initialization_lease_id = p_lease_id,
      initialization_lease_expires_at = now() + make_interval(secs => v_seconds),
      status = 'processing',
      updated_at = now()
  where id = v_payment.id;

  return jsonb_build_object(
    'state', 'acquired',
    'paymentId', v_payment.id,
    'providerReference', v_payment.provider_reference,
    'recoveryRequired', true
  );
end;
$function$;

revoke all on function public.acquire_shipping_payment_recovery_lease(uuid, uuid, integer) from public;
revoke all on function public.acquire_shipping_payment_recovery_lease(uuid, uuid, integer) from anon;
revoke all on function public.acquire_shipping_payment_recovery_lease(uuid, uuid, integer) from authenticated;
grant execute on function public.acquire_shipping_payment_recovery_lease(uuid, uuid, integer) to service_role;

commit;
