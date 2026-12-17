begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.orders add column order_credit_applied numeric not null default 0
  check (order_credit_applied >= 0 and order_credit_applied <= subtotal);

-- Service API obtains the customer ID exclusively from the authenticated request.
create or replace function public.get_shipping_credit_ledger_for_customer(p_user_id uuid)
returns table (id uuid, order_id uuid, entry_type text, amount_minor bigint, source_key text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $function$
  select l.id,l.order_id,l.entry_type,l.amount_minor,l.source_key,l.created_at
  from public.shipping_credit_ledger l where l.user_id=p_user_id
  order by l.created_at desc,l.id desc;
$function$;
revoke all on function public.get_shipping_credit_ledger_for_customer(uuid) from public,anon,authenticated;
grant execute on function public.get_shipping_credit_ledger_for_customer(uuid) to service_role;

-- Serialize available-credit consumption per customer. The order and ledger debit
-- are in the same transaction; the gross item subtotal and shipping remain intact.
create or replace function private.apply_credit_to_new_order()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare
  v_entry record;
  v_available bigint := 0;
  v_apply bigint;
begin
  if new.user_id is null or new.checkout_group_id is null or new.payment_status <> 'pending'
     or new.amount_due_now is null or new.amount_due_now < 0.10 then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text || ':order-credit',0));
  for v_entry in
    select entry_type, amount_minor from public.shipping_credit_ledger
    where user_id = new.user_id order by created_at,id for update
  loop
    v_available := v_available + case when v_entry.entry_type='issue' then v_entry.amount_minor else -v_entry.amount_minor end;
  end loop;
  -- Keep the Paystack-supported minimum payable in cash. Any remainder stays in the ledger.
  v_apply := least(greatest(v_available,0),greatest(round(new.subtotal*100),0)::bigint,
    greatest(round(new.amount_due_now*100)-10,0)::bigint);
  if v_apply <= 0 then return new; end if;
  insert into public.shipping_credit_ledger(order_id,user_id,entry_type,amount_minor,source_key,metadata)
    values(new.id,new.user_id,'consume',v_apply,'order-credit:'||new.id::text,
      jsonb_build_object('orderId',new.id,'purpose','product_purchase'));
  update public.orders set order_credit_applied=v_apply/100.0,
    total=greatest(new.total-v_apply/100.0,0),
    amount_due_now=new.amount_due_now-v_apply/100.0
    where id=new.id;
  return new;
end;
$function$;
revoke all on function private.apply_credit_to_new_order() from public,anon,authenticated,service_role;
create trigger orders_apply_purchase_credit after insert on public.orders
for each row execute function private.apply_credit_to_new_order();

-- Restore credit only on an unpaid cancellation with no unresolved or successful
-- product payment anywhere in the original linked checkout.
create or replace function private.restore_cancelled_order_credit()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if lower(new.status) not in ('cancelled','canceled') or new.order_credit_applied <= 0 or new.user_id is null
      or lower(new.payment_status) in ('paid','successful','success') then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text || ':order-credit',0));
  if exists(select 1 from public.payments p join public.orders o on o.id=p.order_id
      where (o.id=new.id or (new.checkout_group_id is not null and o.checkout_group_id=new.checkout_group_id))
        and p.payment_purpose='order' and p.status in ('pending','processing','successful')) then return new; end if;
  insert into public.shipping_credit_ledger(order_id,user_id,entry_type,amount_minor,source_key,metadata)
    values(new.id,new.user_id,'issue',round(new.order_credit_applied*100)::bigint,'order-credit:restore:'||new.id::text,
      jsonb_build_object('orderId',new.id,'purpose','cancelled_purchase'))
    on conflict(source_key) do nothing;
  return new;
end;
$function$;
revoke all on function private.restore_cancelled_order_credit() from public,anon,authenticated,service_role;
create trigger orders_restore_purchase_credit after update of status on public.orders
for each row when (old.status is distinct from new.status) execute function private.restore_cancelled_order_credit();

-- Prevent a new product-payment attempt from racing a cancellation that
-- restored purchase credit. Existing pending attempts block restoration.
create or replace function private.guard_restored_purchase_credit()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare v_group uuid;
begin
  if new.payment_purpose <> 'order' then return new; end if;
  select checkout_group_id into v_group from public.orders where id=new.order_id;
  perform 1 from public.orders o where o.id=new.order_id or (v_group is not null and o.checkout_group_id=v_group)
    order by o.id for update;
  if exists (select 1 from public.orders o where (o.id=new.order_id or (v_group is not null and o.checkout_group_id=v_group))
    and o.order_credit_applied>0 and (lower(o.status) in ('cancelled','canceled') or exists (
      select 1 from public.shipping_credit_ledger l where l.source_key='order-credit:restore:'||o.id::text
    ))) then raise exception 'The credited order is cancelled; start a new checkout.'; end if;
  return new;
end;
$function$;
revoke all on function private.guard_restored_purchase_credit() from public,anon,authenticated,service_role;
create trigger payments_guard_restored_purchase_credit before insert on public.payments
for each row execute function private.guard_restored_purchase_credit();

create or replace function private.apply_shipping_credit_to_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_item record;
  v_credit_available bigint := 0;
  v_credit_to_apply bigint;
  v_due numeric;
  v_known_shipping numeric := 0;
  v_paid_shipping numeric := 0;
  v_outstanding_shipping numeric := 0;
  v_has_pending_shipping boolean := false;
  v_recipient_email text;
  v_source_key text;
begin
  select * into v_order
  from public.orders
  where id = new.order_id
  for update;

  if not found or v_order.user_id is null then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_order.id::text || ':shipping-payment', 0)
  );

  select coalesce(sum(greatest(coalesce(oi.line_shipping, 0), 0)), 0),
         coalesce(sum(least(greatest(coalesce(oi.shipping_paid_amount, 0), 0), greatest(coalesce(oi.line_shipping, 0), 0))), 0),
         coalesce(bool_or(lower(coalesce(oi.shipping_fee_status, '')) = 'pending'), false)
  into v_known_shipping, v_paid_shipping, v_has_pending_shipping
  from public.order_items oi
  where oi.order_id = v_order.id;
  v_outstanding_shipping := greatest(v_known_shipping - v_paid_shipping, 0);

  update public.orders
  set shipping_payment_status = case
        when v_has_pending_shipping then 'pending'
        when v_outstanding_shipping > 0 then case when v_paid_shipping > 0 then 'partial' else 'outstanding' end
        when v_known_shipping > 0 then 'paid'
        else 'not_due'
      end,
      updated_at = now()
  where id = v_order.id;

  if v_outstanding_shipping > 0
    and not v_has_pending_shipping
    and v_known_shipping >= greatest(coalesce(v_order.shipping_total, 0), 0)
    and lower(coalesce(v_order.shipping_payment_mode, '')) = 'pay_later' then
    v_recipient_email := lower(nullif(btrim(v_order.customer_email), ''));
    if v_recipient_email is null then
      v_recipient_email := lower(nullif(btrim(v_order.guest_email), ''));
    end if;
    if v_recipient_email is not null and position('@' in v_recipient_email) >= 2 then
      insert into public.notifications (
        user_id, recipient_email, recipient_name, category, title, message, order_id,
        action_url, action_label, action_description, source_type, source_key, is_read, read_at
      ) values (
        v_order.user_id,
        case when v_order.user_id is null then v_recipient_email else null end,
        coalesce(nullif(btrim(v_order.customer_name), ''), 'Customer'),
        'shipping', 'Shipping payment required',
        format('Your remaining shipping balance for order %s is GHS %s.', v_order.order_number, to_char(v_outstanding_shipping, 'FM999999990.00')),
        v_order.id, '/payment?purpose=shipping-balance&orderId=' || v_order.id::text,
        'Pay Shipping Balance', 'Open the secure shipping payment page.',
        'payment_status', 'shipping-payment-request:' || v_order.id::text, false, null
      ) on conflict do nothing;
    end if;
  end if;

  return new;
end;
$function$;

create or replace function public.apply_shipping_fee_adjustment(
  p_operation_id uuid,
  p_product_id uuid,
  p_new_shipping_fee numeric,
  p_administrator_id uuid,
  p_expected_old_shipping_fee numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_existing public.shipping_fee_adjustments%rowtype;
  v_product public.products%rowtype;
  v_order public.orders%rowtype;
  v_batch public.import_batches%rowtype;
  v_order_id uuid;
  v_item public.order_items%rowtype;
  v_adjustment public.shipping_fee_adjustments%rowtype;
  v_old_line numeric;
  v_new_line numeric;
  v_cash_paid numeric;
  v_credit_available bigint;
  v_credit_to_apply bigint;
  v_credit_issued bigint;
  v_order_credit_issued bigint;
  v_due numeric;
  v_has_pending boolean;
  v_ledger record;
  v_rows jsonb := '[]'::jsonb;
  v_adjustment_order_id uuid;
begin
  if p_operation_id is null or p_product_id is null or p_new_shipping_fee is null or p_new_shipping_fee < 0 then
    raise exception 'A valid adjustment operation, product and shipping fee are required.' using errcode = '22023';
  end if;
  if p_administrator_id is null or not exists (
    select 1 from public.profiles p
    where p.id = p_administrator_id
      and lower(coalesce(p.role, '')) = 'admin'
      and lower(coalesce(p.status, '')) = 'active'
  ) then
    raise exception 'Only active administrators can apply shipping fee adjustments.' using errcode = '42501';
  end if;

  select * into v_existing from public.shipping_fee_adjustments where operation_id = p_operation_id for update;
  if found then return v_existing.result || jsonb_build_object('alreadyApplied', true); end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then raise exception 'Product not found.' using errcode = 'P0002'; end if;
  if p_expected_old_shipping_fee = -1 and v_product.shipping_fee is not null then
    raise exception 'The product shipping fee changed after preview.' using errcode = '40001';
  elsif p_expected_old_shipping_fee is not null
    and p_expected_old_shipping_fee <> -1
    and v_product.shipping_fee is distinct from p_expected_old_shipping_fee then
    raise exception 'The product shipping fee changed after preview.' using errcode = '40001';
  end if;

  insert into public.shipping_fee_adjustments(operation_id, product_id, old_shipping_fee, new_shipping_fee, administrator_id, status)
  values (p_operation_id, p_product_id, v_product.shipping_fee, p_new_shipping_fee,
    p_administrator_id, case when v_product.shipping_fee is not distinct from p_new_shipping_fee then 'noop' else 'applied' end)
  returning * into v_adjustment;

  if v_product.shipping_fee is not distinct from p_new_shipping_fee then
    update public.shipping_fee_adjustments set result = jsonb_build_object('status', 'noop', 'adjustmentId', v_adjustment.id, 'affectedOrders', 0), completed_at = now() where id = v_adjustment.id;
    return jsonb_build_object('status', 'noop', 'adjustmentId', v_adjustment.id, 'affectedOrders', 0);
  end if;

  perform set_config('nexus.shipping_fee_adjustment_write', 'on', true);
  update public.products set shipping_fee = p_new_shipping_fee, shipping_fee_status = 'ready', updated_at = now() where id = v_product.id;

  for v_order_id in
    select o.id
    from public.orders o
    join public.order_items oi on oi.order_id = o.id
    join public.import_batches ib on lower(btrim(ib.batch_number)) = lower(btrim(o.batch_number))
    where oi.product_id = v_product.id
      and ib.status = 'open'
      and lower(coalesce(o.status, '')) not in ('cancelled', 'completed', 'delivered')
    group by o.id
    order by o.id
  loop
    select * into v_order from public.orders where id = v_order_id for update;
    -- Recheck the batch after waiting for the order lock so closure cannot race the adjustment.
    select * into v_batch
    from public.import_batches
    where lower(btrim(batch_number)) = lower(btrim(v_order.batch_number))
    for update;
    if not found or lower(coalesce(v_batch.status, '')) <> 'open' then
      continue;
    end if;
    v_order_credit_issued := 0;
    for v_item in
      select oi.*
      from public.order_items oi
      where oi.order_id = v_order.id
        and oi.product_id = v_product.id
      order by oi.id
      for update
    loop
      v_old_line := greatest(coalesce(v_item.line_shipping, 0), 0);
      v_new_line := greatest(p_new_shipping_fee * coalesce(v_item.quantity, 0), 0);
      v_cash_paid := greatest(coalesce(v_item.shipping_paid_amount, 0), 0);
      v_credit_issued := greatest(round((v_cash_paid - v_new_line) * 100), 0)::bigint;
      v_order_credit_issued := v_order_credit_issued + v_credit_issued;
      v_credit_available := 0;

    if v_credit_issued > 0 then
      update public.order_items set shipping_paid_amount = v_new_line where id = v_item.id;
    end if;

    v_credit_to_apply := 0; -- Credits are reserved for future order purchases.
    v_due := greatest(v_new_line - least(v_cash_paid, v_new_line) - (v_credit_to_apply / 100.0), 0);

    insert into public.shipping_fee_adjustment_orders(adjustment_id, order_id, order_item_id, old_line_shipping, new_line_shipping, cash_paid_before, credit_applied, additional_due, credit_issued_minor, result_code)
    values (v_adjustment.id, v_order.id, v_item.id, v_old_line, v_new_line, v_cash_paid, v_credit_to_apply / 100.0, v_due, v_credit_issued,
      case when v_credit_issued > 0 then 'credit_issued' when v_credit_to_apply > 0 then 'credit_applied' when v_new_line > v_old_line then 'increased' else 'decreased' end)
    returning id into v_adjustment_order_id;

    if v_credit_issued > 0 then
      insert into public.shipping_credit_ledger(order_id, user_id, entry_type, amount_minor, source_adjustment_order_id, source_key, metadata)
      values (v_order.id, v_order.user_id, 'issue', v_credit_issued, v_adjustment_order_id, 'shipping-adjustment:issue:' || v_adjustment_order_id::text, jsonb_build_object('productId', v_product.id));
    end if;

    update public.order_items set shipping_fee = p_new_shipping_fee, shipping_fee_status = 'ready', line_shipping = v_new_line where id = v_item.id;
    select coalesce(sum(greatest(coalesce(oi.line_shipping, 0), 0)), 0),
      coalesce(sum(least(greatest(coalesce(oi.shipping_paid_amount, 0), 0), greatest(coalesce(oi.line_shipping, 0), 0))), 0),
      coalesce(bool_or(oi.shipping_fee_status = 'pending'), false)
    into v_old_line, v_cash_paid, v_has_pending
    from public.order_items oi where oi.order_id = v_order.id;
    update public.orders set shipping_total = v_old_line, total = greatest(subtotal + v_old_line - order_credit_applied, 0),
      shipping_payment_status = case when v_order_credit_issued > 0 and v_cash_paid >= v_old_line then 'overpaid' when v_cash_paid >= v_old_line then 'paid' when v_cash_paid > 0 then 'partial' else 'outstanding' end,
      updated_at = now() where id = v_order.id;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object('orderId', v_order.id, 'orderNumber', v_order.order_number, 'userId', v_order.user_id, 'additionalDue', v_due, 'creditIssuedMinor', v_credit_issued, 'creditAppliedMinor', v_credit_to_apply));
    end loop;
  end loop;

  update public.shipping_fee_adjustments set result = jsonb_build_object('status', 'applied', 'adjustmentId', v_adjustment.id, 'affectedOrders', jsonb_array_length(v_rows), 'orders', v_rows), completed_at = now() where id = v_adjustment.id;
  return jsonb_build_object('status', 'applied', 'adjustmentId', v_adjustment.id, 'affectedOrders', jsonb_array_length(v_rows), 'orders', v_rows);
end;
$function$;

-- Preserve the previously deployed notification function and change only its wording.
do $notification_wording$
declare
  v_definition text;
  v_old text := 'It will be deducted from the next eligible shipping fee.';
  v_new text := 'It will be deducted from the next eligible order total.';
begin
  v_definition := pg_get_functiondef('public.create_shipping_fee_adjustment_notification(uuid)'::regprocedure);
  if position(v_old in v_definition) > 0 then
    execute replace(v_definition, v_old, v_new);
  elsif position(v_new in v_definition) = 0 then
    raise exception 'Unexpected shipping adjustment notification function definition';
  end if;
end;
$notification_wording$;

do $migration$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('private.get_order_bundle(uuid)'::regprocedure);
  if position('''amountDueNow'', v_order.amount_due_now' in v_definition)=0 then
    raise exception 'Unexpected order bundle function definition';
  end if;
  execute replace(v_definition, '''amountDueNow'', v_order.amount_due_now', '''orderCreditApplied'', v_order.order_credit_applied, ''amountDueNow'', v_order.amount_due_now');
  v_definition := pg_get_functiondef('public.create_order_from_cart(jsonb)'::regprocedure);
  if position('''amountDueNow'', v_ready_amount_due_now + v_preorder_amount_due_now' in v_definition)=0 then
    raise exception 'Unexpected order checkout function definition';
  end if;
  v_definition := replace(v_definition, '''amountDueNow'', v_ready_amount_due_now + v_preorder_amount_due_now',
    '''orderCreditApplied'', (select coalesce(sum(o.order_credit_applied),0) from public.orders o where o.checkout_group_id=v_checkout_group_id), ''amountDueNow'', (select coalesce(sum(o.amount_due_now),0) from public.orders o where o.checkout_group_id=v_checkout_group_id)');
  v_definition := replace(v_definition, '''total'', v_ready_subtotal + v_ready_shipping + v_preorder_subtotal + v_preorder_shipping',
    '''total'', (select coalesce(sum(o.total),0) from public.orders o where o.checkout_group_id=v_checkout_group_id)');
  execute v_definition;
end;
$migration$;

commit;
