begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- The original upper bound was the product subtotal. A checkout credit can
-- now cover products AND shipping paid at checkout. Do not cap historical
-- credit by a mutable shipping total: later audited reductions may reissue
-- credit and change that total without changing the original payment snapshot.
do $credit_constraint$
declare
  v_check record;
  v_definition text;
begin
  for v_check in
    select conname, pg_catalog.pg_get_expr(conbin, conrelid) as expression
    from pg_catalog.pg_constraint
    where conrelid = 'public.orders'::regclass
      and contype = 'c'
  loop
    v_definition := replace(
      regexp_replace(lower(v_check.expression), '[[:space:]()]', '', 'g'),
      '::numeric', ''
    );
    if v_definition in (
      'order_credit_applied>=0andorder_credit_applied<=subtotal',
      'order_credit_applied<=subtotalandorder_credit_applied>=0',
      'order_credit_applied<=subtotal'
    ) then
      execute format(
        'alter table public.orders drop constraint %I',
        v_check.conname
      );
    elsif position('order_credit_applied' in v_definition) > 0
      and position('subtotal' in v_definition) > 0 then
      raise exception 'Unexpected credit constraint: %', v_check.conname;
    end if;
  end loop;
end;
$credit_constraint$;

alter table public.orders add constraint orders_checkout_credit_nonnegative_0083
  check (order_credit_applied >= 0);

-- Move consumption to the end of the authenticated checkout transaction.
-- The old trigger ran before the coupon was reserved and could consume the
-- portion of the balance that the coupon should discount.
drop trigger orders_apply_purchase_credit on public.orders;

create or replace function private.apply_credit_to_checkout_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_entry record;
  v_available bigint := 0;
  v_apply bigint;
begin
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.user_id is null or v_order.user_id is distinct from auth.uid()
    or v_order.checkout_group_id is null or v_order.payment_status <> 'pending'
    or v_order.order_credit_applied <> 0 or v_order.amount_due_now is null
    or v_order.amount_due_now < 0.10 then return; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_order.user_id::text || ':order-credit',0));
  if exists(select 1 from public.shipping_credit_ledger where source_key='order-credit:'||v_order.id::text) then
    return;
  end if;
  for v_entry in
    select entry_type, amount_minor from public.shipping_credit_ledger
    where user_id=v_order.user_id order by created_at,id for update
  loop
    v_available := v_available + case when v_entry.entry_type='issue' then v_entry.amount_minor else -v_entry.amount_minor end;
  end loop;

  -- amount_due_now already excludes deferred shipping and any coupon.
  -- Retain ten pesewas cash per order, as before, and leave excess wallet
  -- credit in the ledger for a future checkout.
  v_apply := least(greatest(v_available,0), greatest(round(v_order.amount_due_now / 0.01)-10,0)::bigint);
  if v_apply <= 0 then return; end if;
  insert into public.shipping_credit_ledger(order_id,user_id,entry_type,amount_minor,source_key,metadata)
    values(v_order.id,v_order.user_id,'consume',v_apply,'order-credit:'||v_order.id::text,
      jsonb_build_object('orderId',v_order.id,'purpose','checkout_payment','shippingPaymentMode',v_order.shipping_payment_mode));
  update public.orders set order_credit_applied=v_apply/100.0,
    total=greatest(v_order.total-v_apply/100.0,0),
    amount_due_now=v_order.amount_due_now-v_apply/100.0
    where id=v_order.id;
end;
$function$;
revoke all on function private.apply_credit_to_checkout_order(uuid) from public,anon,authenticated,service_role;

-- Retain the same trusted cart creation and coupon reservation functions.
-- Both deductions and the refreshed order bundles commit atomically.
create or replace function public.create_order_from_cart(payload jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
  result jsonb; p_group uuid; e text; q jsonb; bundles jsonb; combined jsonb;
  v_order_id uuid;
  v_user_id uuid := auth.uid();
  v_coupon_code text := nullif(btrim(payload->>'coupon_code'),'');
begin
  if v_user_id is null then raise exception 'Please sign in to create an order.' using errcode='42501'; end if;
  if v_coupon_code is not null then
    select lower(btrim(email)) into e from auth.users where id=v_user_id and email_confirmed_at is not null;
    if e is null then raise exception 'Verify your account email before using a coupon.'; end if;
  end if;
  result:=private.create_order_from_cart_without_coupon(payload);
  p_group:=(result->>'checkoutGroupId')::uuid;
  if p_group is null or not exists(select 1 from public.orders where checkout_group_id=p_group and user_id=v_user_id)
    or exists(select 1 from public.orders where checkout_group_id=p_group and user_id is distinct from v_user_id) then
    raise exception 'Unable to confirm the checkout orders.';
  end if;
  if v_coupon_code is not null then
    q:=private.reserve_checkout_coupon(p_group,e,v_coupon_code,(payload->>'coupon_subtotal_minor')::bigint,(payload->>'coupon_discount_minor')::bigint);
  end if;
  for v_order_id in select id from public.orders where checkout_group_id=p_group and user_id=v_user_id
      order by case when order_type='ready_stock' then 0 else 1 end,id
  loop
    perform private.apply_credit_to_checkout_order(v_order_id);
  end loop;
  select jsonb_agg(
    jsonb_set(private.get_order_bundle(o.id),'{order,checkoutGroupId}',to_jsonb(p_group),true)
    order by case when o.order_type='ready_stock' then 0 else 1 end,o.id),
    jsonb_build_object('subtotal',sum(o.subtotal),'shippingTotal',sum(o.shipping_total),'total',sum(o.total),
      'amountDueNow',sum(o.amount_due_now),'orderCreditApplied',sum(o.order_credit_applied),
      'couponDiscount',sum(o.coupon_discount),'couponCode',q->>'code')
    into bundles,combined from public.orders o where o.checkout_group_id=p_group and o.user_id=v_user_id;
  return result || jsonb_build_object('orders',bundles,'order',bundles->0->'order','items',bundles->0->'items','combined',(result->'combined')||combined);
end;
$function$;
revoke all on function public.create_order_from_cart(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.create_order_from_cart(jsonb) to authenticated;

-- Cancellation restoration, payment guards and shipping-only payment
-- allocation are intentionally unchanged. No historical records are modified.
commit;
