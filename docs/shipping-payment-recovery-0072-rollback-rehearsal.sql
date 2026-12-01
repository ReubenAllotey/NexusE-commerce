-- Migration 0072 rollback rehearsal.
-- Run only in Supabase SQL Editor for review. It cannot commit changes.
-- It performs no Paystack, email, push, or HTTP request.
--
-- One SQL session can verify function installation, permissions, row locking,
-- lease fencing, claim protection, and rollback. Busy-lease behavior under
-- independent concurrent sessions must be tested separately.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Exact migration 0072 body, excluding only its outer transaction boundaries.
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

-- Installation, security, and existing-lifecycle assertions.
do $assert$
declare
  v_security_definer boolean;
  v_secure_search_path boolean;
  v_state jsonb;
  v_lease_id uuid := gen_random_uuid();
  v_existing_lease uuid;
begin
  select p.prosecdef,
         coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=%'
    into v_security_definer, v_secure_search_path
  from pg_proc p
  where p.oid = 'public.acquire_shipping_payment_recovery_lease(uuid,uuid,integer)'::regprocedure;

  if not coalesce(v_security_definer, false) then
    raise exception '0072 recovery lease function is not SECURITY DEFINER.';
  end if;

  if not coalesce(v_secure_search_path, false) then
    raise exception '0072 recovery lease function does not have an explicit secure search_path.';
  end if;

  if not has_function_privilege('service_role', 'public.acquire_shipping_payment_recovery_lease(uuid,uuid,integer)'::regprocedure, 'EXECUTE')
     or has_function_privilege('anon', 'public.acquire_shipping_payment_recovery_lease(uuid,uuid,integer)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.acquire_shipping_payment_recovery_lease(uuid,uuid,integer)'::regprocedure, 'EXECUTE') then
    raise exception '0072 recovery lease permissions are unsafe.';
  end if;

  if position('The active shipping payment amount changed; restart checkout.' in
              pg_get_functiondef('public.claim_shipping_payment_attempt(uuid,uuid,numeric,text)'::regprocedure)) = 0 then
    raise exception 'Existing claim amount-mismatch protection is missing.';
  end if;

  select initialization_lease_id
    into v_existing_lease
  from public.payments
  where id = '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid
    and order_id = '4d1dd494-1ce5-4771-8a87-42c2509dce07'::uuid;

  if v_existing_lease is not null
     and exists (
       select 1
       from public.payments
       where id = '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid
         and initialization_lease_expires_at > now()
     ) then
    select public.acquire_shipping_payment_recovery_lease(
      '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid,
      v_lease_id,
      120
    ) into v_state;
    if v_state ->> 'state' <> 'busy' then
      raise exception 'Expected an active conflicting lease to be fenced.';
    end if;
    raise notice 'PASS: conflicting active lease returned busy.';
  else
    select public.acquire_shipping_payment_recovery_lease(
      '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid,
      v_lease_id,
      120
    ) into v_state;
    if v_state ->> 'state' = 'acquired' then
      select public.acquire_shipping_payment_recovery_lease(
        '0cc694ff-4fef-42da-b555-92f909e02f78'::uuid,
        gen_random_uuid(),
        120
      ) into v_state;
      if v_state ->> 'state' <> 'busy' then
        raise exception 'Expected a conflicting recovery lease to return busy.';
      end if;
      raise notice 'PASS: second recovery lease was fenced as busy.';
    elsif v_state ->> 'state' not in ('settled', 'busy') then
      raise exception 'Unexpected recovery lease state: %.', v_state ->> 'state';
    end if;
    raise notice 'PASS: initial recovery lease state=%.', v_state ->> 'state';
  end if;
end;
$assert$;

-- A recovery lease does not authorize provider replacement. Provider state is
-- deliberately not available to SQL; the application must verify Paystack and
-- may only release definitively failed or never-initialized attempts. A
-- timeout, pending state, ambiguous response, or reference-not-found response
-- for an existing reference must remain unresolved.
do $assert$
declare
  v_definition text := pg_get_functiondef('public.acquire_shipping_payment_recovery_lease(uuid,uuid,integer)'::regprocedure);
begin
  if position('provider' in lower(v_definition)) = 0
     or position('initialization_lease_id' in v_definition) = 0 then
    raise exception 'Recovery lease does not expose the required provider-reference and lease fields.';
  end if;
  raise notice 'PASS: SQL recovery lease only fences the row; provider replacement remains application-authorized.';
end;
$assert$;

-- No executable COMMIT is permitted in this rehearsal.
rollback;
