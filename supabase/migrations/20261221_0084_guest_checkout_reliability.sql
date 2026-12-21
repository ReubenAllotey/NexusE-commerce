begin;

-- A checkout attempt and its order/item/payment rows commit together. The client
-- receives an unguessable attempt key; only its SHA-256 digest is persisted.
create table public.guest_checkout_attempts (
  key_hash text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  payment_id uuid not null references public.payments(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.guest_checkout_attempts enable row level security;
revoke all on public.guest_checkout_attempts from public, anon, authenticated;
grant select on public.guest_checkout_attempts to service_role;

create function public.create_guest_checkout_attempt(
  p_key_hash text,p_request_hash text,p_orders jsonb,p_items jsonb,p_email text,
  p_token_hash text,p_code text,p_subtotal bigint,p_discount bigint,p_payment jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  g uuid; o public.orders%rowtype; i public.order_items%rowtype;
  attempt public.guest_checkout_attempts%rowtype; pay public.payments%rowtype;
  anchor uuid; due numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_key_hash,0));
  select * into attempt from public.guest_checkout_attempts where key_hash=p_key_hash;
  if found then
    if attempt.request_hash is distinct from p_request_hash then raise exception 'Checkout details changed. Resume the previous payment first.'; end if;
    select * into strict pay from public.payments where id=attempt.payment_id;
    select * into strict o from public.orders where id=pay.order_id;
    return jsonb_build_object('created',false,'payment',to_jsonb(pay),'order',to_jsonb(o));
  end if;
  g:=(p_orders->0->>'checkout_group_id')::uuid;
  anchor:=(p_orders->0->>'id')::uuid;
  if g is null or jsonb_array_length(p_orders) not between 1 and 2 then raise exception 'Invalid guest checkout.'; end if;
  if nullif(p_code,'') is not null then
    perform private.require_coupon_guest_email(p_email,p_token_hash);
  end if;
  for o in select * from jsonb_populate_recordset(null::public.orders,p_orders) loop
    if o.id is null or o.checkout_group_id is distinct from g or o.user_id is not null or o.customer_email is distinct from p_email then raise exception 'Invalid guest order.'; end if;
    insert into public.orders(id,order_number,user_id,customer_name,customer_email,order_type,status,payment_status,shipment_type,batch_number,checkout_group_id,shipping_address_id,shipping_address_snapshot,subtotal,shipping_total,total,shipping_payment_mode,shipping_payment_status,amount_due_now,estimated_arrival,preorder_terms,guest_email,guest_full_name)
      values(o.id,o.order_number,null,o.customer_name,o.customer_email,o.order_type,o.status,o.payment_status,o.shipment_type,o.batch_number,g,null,o.shipping_address_snapshot,o.subtotal,o.shipping_total,o.total,o.shipping_payment_mode,o.shipping_payment_status,o.amount_due_now,o.estimated_arrival,o.preorder_terms,p_email,o.customer_name);
  end loop;
  for i in select * from jsonb_populate_recordset(null::public.order_items,p_items) loop
    if not exists(select 1 from public.orders where id=i.order_id and checkout_group_id=g) then raise exception 'Invalid guest order item.'; end if;
    insert into public.order_items(order_id,product_id,product_name,product_slug,brand,image_url,unit_price,quantity,selected_color,selected_size,variant_key,selected_options,shipping_fee,shipping_fee_status,shipping_paid_amount,line_subtotal,line_shipping,freight_type,availability_type,estimated_arrival,preorder_terms)
      values(i.order_id,i.product_id,i.product_name,i.product_slug,i.brand,i.image_url,i.unit_price,i.quantity,i.selected_color,i.selected_size,i.variant_key,i.selected_options,i.shipping_fee,i.shipping_fee_status,0,i.line_subtotal,i.line_shipping,i.freight_type,i.availability_type,i.estimated_arrival,i.preorder_terms);
  end loop;

  if nullif(p_code,'') is not null then
    perform private.reserve_checkout_coupon(g,p_email,p_code,p_subtotal,p_discount);
  end if;
  select sum(amount_due_now) into due from public.orders where checkout_group_id=g;
  if due is null or due<=0 or round(due*100)::bigint is distinct from (p_payment->>'amount_minor')::bigint then
    raise exception 'Invalid checkout payment amount.';
  end if;
  insert into public.payments(order_id,user_id,provider,payment_purpose,provider_reference,status,amount,amount_minor,currency,payment_method,payment_network,payment_phone_number)
  values(anchor,null,'paystack','order',p_payment->>'provider_reference','pending',due,round(due*100)::bigint,'GHS',nullif(p_payment->>'payment_method',''),nullif(p_payment->>'payment_network',''),nullif(p_payment->>'payment_phone_number',''))
  returning * into pay;
  insert into public.guest_checkout_attempts(key_hash,request_hash,payment_id) values(p_key_hash,p_request_hash,pay.id);
  select * into strict o from public.orders where id=anchor;
  return jsonb_build_object('created',true,'payment',to_jsonb(pay),'order',to_jsonb(o));
end; $$;
revoke all on function public.create_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.create_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb) to service_role;

-- Apply the original paid-now shipping amounts and order payment status in one
-- transaction. A callback replay must not overwrite later shipping adjustments.
create function public.settle_paid_guest_checkout(p_order_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare anchor public.orders%rowtype; o public.orders%rowtype; ids uuid[];
  due numeric; paid numeric; shipping_due numeric; shipping_total numeric; has_pending boolean;
begin
  select * into strict anchor from public.orders where id=p_order_id;
  if nullif(btrim(anchor.guest_email),'') is null then raise exception 'Not a guest checkout.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(anchor.checkout_group_id,anchor.id)::text,2));
  select array_agg(id) into ids from public.orders
    where (id=anchor.id or (anchor.checkout_group_id is not null and checkout_group_id=anchor.checkout_group_id))
      and lower(btrim(guest_email))=lower(btrim(anchor.guest_email));
  perform 1 from public.orders where id=any(ids) order by id for update;
  if not exists(select 1 from public.orders where id=any(ids) and payment_status<>'paid') then return true; end if;
  select sum(amount_due_now) into due from public.orders where id=any(ids);
  select coalesce(sum(amount_minor),0)/100.0 into paid from public.payments
    where order_id=any(ids) and payment_purpose='order' and status='successful';
  if round(paid*100)<round(due*100) then return false; end if;
  for o in select * from public.orders where id=any(ids) and payment_status<>'paid' order by id loop
    if o.shipping_payment_mode='pay_now' then
      update public.order_items set shipping_paid_amount=greatest(coalesce(line_shipping,0),0)
        where order_id=o.id and shipping_fee_status='ready';
    end if;
    select coalesce(sum(line_shipping),0),coalesce(sum(greatest(coalesce(line_shipping,0)-coalesce(shipping_paid_amount,0),0)),0),
      coalesce(bool_or(shipping_fee_status='pending'),false)
      into shipping_total,shipping_due,has_pending from public.order_items where order_id=o.id;
    update public.orders set payment_status='paid',
      status=case when order_type='preorder' or status in ('processing','delivered','cancelled','canceled') then status else 'processing' end,
      shipping_payment_status=case when has_pending then
          case when shipping_due>0 and shipping_payment_mode='pay_later' then 'outstanding' else 'pending' end
        when shipping_due>0 then case when shipping_total>shipping_due then 'partial' else 'outstanding' end
        when shipping_total>0 then 'paid' else 'not_due' end
      where id=o.id;
  end loop;
  return true;
end; $$;
revoke all on function public.settle_paid_guest_checkout(uuid) from public,anon,authenticated,service_role;
grant execute on function public.settle_paid_guest_checkout(uuid) to service_role;

-- Authenticated customers may claim paid, unowned orders only using the verified
-- Auth email, never a client-supplied email or order number.
create function public.claim_paid_guest_orders()
returns integer language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); e text; n integer; snapshot jsonb; customer_name text; phone text;
begin
  select lower(btrim(u.email)) into e from auth.users u
    join public.profiles p on p.id=u.id
    where u.id=uid and u.email_confirmed_at is not null and p.role='customer' and p.status='active'
      and lower(btrim(p.email))=lower(btrim(u.email));
  if e is null then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,1));
  perform pg_advisory_xact_lock(hashtext(uid::text));
  update public.orders o set user_id=uid
    where o.user_id is null and o.payment_status='paid' and o.status not in ('cancelled','canceled')
      and lower(btrim(o.guest_email))=e and lower(btrim(o.customer_email))=e
      and exists(select 1 from public.payments pay join public.orders anchor on anchor.id=pay.order_id
        where pay.payment_purpose='order' and pay.status='successful'
          and (pay.user_id is null or pay.user_id=uid) and (anchor.user_id is null or anchor.user_id=uid)
          and (anchor.id=o.id or (o.checkout_group_id is not null and anchor.checkout_group_id=o.checkout_group_id
            and lower(btrim(anchor.guest_email))=e and lower(btrim(anchor.customer_email))=e)));
  get diagnostics n = row_count;
  update public.payments pay set user_id=uid where pay.user_id is null
    and exists(select 1 from public.orders o where o.id=pay.order_id and o.user_id=uid and lower(btrim(o.guest_email))=e);
  -- Copy the latest paid guest contact only when the profile/address is empty.
  -- Ancillary contact sync cannot roll back the verified ownership change.
  begin
  select o.shipping_address_snapshot,o.customer_name into snapshot,customer_name from public.orders o
    where o.user_id=uid and o.payment_status='paid' and lower(btrim(o.guest_email))=e
    order by o.created_at desc limit 1;
  phone:=nullif(btrim(coalesce(snapshot->>'phoneNumber',snapshot->>'phone_number')),'');
  if phone is not null then
    update public.profiles set phone_number=phone where id=uid and nullif(btrim(phone_number),'') is null;
  end if;
  if phone is not null and nullif(btrim(snapshot->>'country'),'') is not null
    and nullif(btrim(snapshot->>'region'),'') is not null and nullif(btrim(snapshot->>'city'),'') is not null
    and not exists(select 1 from public.addresses where user_id=uid) then
    insert into public.addresses(user_id,address_label,full_name,phone_number,email_address,country,region,city,street_address,house_number,landmark,postal_code,is_default)
    values(uid,'Checkout Address',coalesce(nullif(btrim(snapshot->>'fullName'),''),customer_name),phone,e,snapshot->>'country',snapshot->>'region',snapshot->>'city',nullif(snapshot->>'streetAddress',''),nullif(snapshot->>'houseNumber',''),nullif(snapshot->>'landmark',''),nullif(snapshot->>'postalCode',''),true);
  end if;
  exception when others then
    raise warning 'Guest contact synchronization deferred (SQLSTATE %)', SQLSTATE;
  end;
  return n;
end; $$;
revoke all on function public.claim_paid_guest_orders() from public,anon,authenticated,service_role;
grant execute on function public.claim_paid_guest_orders() to authenticated;
commit;
