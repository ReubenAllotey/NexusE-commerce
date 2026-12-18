begin;

-- Amounts ending in _minor are integer pesewas. Shipping is never discounted.
comment on column public.coupons.minimum_total_minor is 'Minimum product subtotal in pesewas, excluding shipping.';
alter table public.orders add column coupon_code text,
  add column coupon_discount numeric(12,2) not null default 0 check (coupon_discount >= 0 and coupon_discount <= subtotal),
  add column coupon_redemption_id uuid;

create table public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  coupon_id uuid not null references public.coupons(id),
  checkout_group_id uuid not null unique,
  customer_email text not null,
  coupon_code text not null,
  coupon_revision integer not null,
  subtotal_minor bigint not null check (subtotal_minor > 0),
  discount_minor bigint not null check (discount_minor > 0 and discount_minor <= subtotal_minor),
  state text not null default 'reserved' check (state in ('reserved','redeemed','released')),
  created_at timestamptz not null default now(),
  redeemed_at timestamptz,
  released_at timestamptz
);
alter table public.orders add foreign key (coupon_redemption_id) references public.coupon_redemptions(id);
create index coupon_redemptions_usage on public.coupon_redemptions(coupon_id,customer_email,state);

create table public.coupon_guest_challenges (
  id uuid primary key,
  email text not null,
  request_key text not null,
  code_hash text not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  token_hash text unique,
  token_expires_at timestamptz
);
create index coupon_guest_challenges_email on public.coupon_guest_challenges(email,created_at);
create index coupon_guest_challenges_request on public.coupon_guest_challenges(request_key,created_at);
alter table public.coupon_redemptions enable row level security;
alter table public.coupon_guest_challenges enable row level security;
revoke all on public.coupon_redemptions,public.coupon_guest_challenges from public,anon,authenticated,service_role;

create function public.start_coupon_guest_challenge(p_id uuid,p_email text,p_request_key text,p_code_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  -- Serialize issuance even across app instances, with per-email and source limits.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coupon-otp-source:'||p_request_key,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coupon-otp-email:'||p_email,0));
  if exists (select 1 from public.coupon_guest_challenges where email=p_email and created_at>now()-interval '60 seconds')
     or (select count(*) from public.coupon_guest_challenges where email=p_email and created_at>now()-interval '1 hour')>=5
     or (select count(*) from public.coupon_guest_challenges where request_key=p_request_key and created_at>now()-interval '1 hour')>=30
  then return false; end if;
  insert into public.coupon_guest_challenges(id,email,request_key,code_hash) values(p_id,p_email,p_request_key,p_code_hash);
  return true;
end; $$;

create function public.verify_coupon_guest_challenge(p_id uuid,p_email text,p_code_hash text,p_token_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
declare c public.coupon_guest_challenges%rowtype;
begin
  select * into c from public.coupon_guest_challenges where id=p_id and email=p_email for update;
  if not found or c.expires_at<=now() or c.attempts>=5 or c.token_hash is not null then return false; end if;
  update public.coupon_guest_challenges set attempts=attempts+1 where id=c.id;
  if c.code_hash<>p_code_hash then return false; end if;
  update public.coupon_guest_challenges set token_hash=p_token_hash,token_expires_at=now()+interval '30 minutes' where id=c.id;
  return true;
end; $$;

create function private.require_coupon_guest_email(p_email text,p_token_hash text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_token_hash is null or not exists(select 1 from public.coupon_guest_challenges
     where email=p_email and token_hash=p_token_hash and token_expires_at>now()) then
    raise exception 'Verify your email before using a coupon.';
  end if;
end; $$;

create function private.coupon_quote(p_code text,p_email text,p_subtotal bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.coupons%rowtype; d bigint; n bigint; u bigint;
begin
  -- Same lock for previews and final reservations; admin edits use the row lock too.
  select * into c from public.coupons where code=upper(btrim(p_code)) for update;
  if not found or not c.enabled or (c.starts_at is not null and c.starts_at>now())
      or (c.ends_at is not null and c.ends_at<=now()) then
    raise exception 'This coupon is invalid, inactive or expired.';
  end if;
  if p_subtotal<=0 or p_subtotal<c.minimum_total_minor then raise exception 'Your product subtotal does not meet this coupon minimum.'; end if;
  select count(*),count(*) filter(where customer_email=p_email) into n,u
    from public.coupon_redemptions where coupon_id=c.id and state in ('reserved','redeemed');
  if c.max_uses is not null and n>=c.max_uses then raise exception 'This coupon has reached its total usage limit.'; end if;
  if c.max_uses_per_customer is not null and u>=c.max_uses_per_customer then raise exception 'You have reached the usage limit for this coupon.'; end if;
  d := case when c.discount_type='percentage' then round(p_subtotal::numeric / 10000 * c.discount_value)::bigint else c.discount_value end;
  d := least(d,p_subtotal,coalesce(c.maximum_discount_minor,p_subtotal));
  if d<=0 then raise exception 'This coupon does not provide a discount on your cart.'; end if;
  return jsonb_build_object('id',c.id,'code',c.code,'revision',c.revision,'subtotalMinor',p_subtotal,'discountMinor',d);
end; $$;

create function public.quote_checkout_coupon(p_code text,p_email text,p_subtotal bigint,p_guest_token_hash text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_guest_token_hash is not null then perform private.require_coupon_guest_email(p_email,p_guest_token_hash); end if;
  return private.coupon_quote(p_code,p_email,p_subtotal);
end; $$;

-- Apply precisely once to the whole checkout, proportionally across split orders.
-- Existing credit is respected; invalid combinations roll back rather than reducing shipping.
create function private.reserve_checkout_coupon(p_group uuid,p_email text,p_code text,p_expected_subtotal bigint,p_expected_discount bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  q jsonb; r_id uuid; subtotal_minor bigint; d bigint; remaining bigint;
  o public.orders%rowtype; allocated bigint; cumulative bigint:=0; previous bigint:=0;
begin
  select round(coalesce(sum(subtotal),0)/0.01)::bigint into subtotal_minor from public.orders where checkout_group_id=p_group;
  q:=private.coupon_quote(p_code,p_email,subtotal_minor);
  d:=(q->>'discountMinor')::bigint;
  if subtotal_minor is distinct from p_expected_subtotal or d is distinct from p_expected_discount then
    raise exception 'Your coupon or product prices changed. Apply the coupon again before paying.';
  end if;
  insert into public.coupon_redemptions(coupon_id,checkout_group_id,customer_email,coupon_code,coupon_revision,subtotal_minor,discount_minor)
    values((q->>'id')::uuid,p_group,p_email,q->>'code',(q->>'revision')::integer,subtotal_minor,d) returning id into r_id;
  remaining:=d;
  for o in select * from public.orders where checkout_group_id=p_group order by id for update loop
    cumulative:=cumulative+round(o.subtotal/0.01)::bigint;
    allocated:=floor(d::numeric * cumulative / subtotal_minor)::bigint-previous;
    previous:=previous+allocated;
    remaining:=remaining-allocated;
    if allocated/100.0+coalesce(o.order_credit_applied,0)>o.subtotal or o.amount_due_now-allocated/100.0<0.10 then
      raise exception 'This coupon and any applied credit must leave at least GHS 0.10 payable per order. Choose another coupon.';
    end if;
    update public.orders set coupon_code=q->>'code',coupon_discount=allocated/100.0,coupon_redemption_id=r_id,
      total=total-allocated/100.0,amount_due_now=amount_due_now-allocated/100.0 where id=o.id;
  end loop;
  if remaining<>0 then raise exception 'Coupon allocation failed.'; end if;
  return q;
end; $$;

-- Preserve deployed cart pricing/stock/address validation and atomic cart clearing.
alter function public.create_order_from_cart(jsonb) set schema private;
alter function private.create_order_from_cart(jsonb) rename to create_order_from_cart_without_coupon;
revoke all on function private.create_order_from_cart_without_coupon(jsonb) from public,anon,authenticated,service_role;

create function public.create_order_from_cart(payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; p_group uuid; e text; q jsonb; bundles jsonb; combined jsonb;
begin
  if nullif(btrim(payload->>'coupon_code'),'') is null then
    return private.create_order_from_cart_without_coupon(payload);
  end if;
  select lower(btrim(email)) into e from auth.users where id=auth.uid() and email_confirmed_at is not null;
  if e is null then raise exception 'Verify your account email before using a coupon.'; end if;
  result:=private.create_order_from_cart_without_coupon(payload);
  p_group:=(result->>'checkoutGroupId')::uuid;
  q:=private.reserve_checkout_coupon(p_group,e,payload->>'coupon_code',(payload->>'coupon_subtotal_minor')::bigint,(payload->>'coupon_discount_minor')::bigint);
  select jsonb_agg(
    jsonb_set(private.get_order_bundle(o.id),'{order,checkoutGroupId}',to_jsonb(p_group),true)
    order by case when o.order_type='ready_stock' then 0 else 1 end,o.id),
    jsonb_build_object('subtotal',sum(o.subtotal),'shippingTotal',sum(o.shipping_total),'total',sum(o.total),
      'amountDueNow',sum(o.amount_due_now),'orderCreditApplied',sum(o.order_credit_applied),'couponDiscount',sum(o.coupon_discount),'couponCode',q->>'code')
    into bundles,combined from public.orders o where o.checkout_group_id=p_group;
  return result || jsonb_build_object('orders',bundles,'order',bundles->0->'order','items',bundles->0->'items','combined',(result->'combined')||combined);
end; $$;
revoke all on function public.create_order_from_cart(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.create_order_from_cart(jsonb) to authenticated;

-- Guest orders and their items are written atomically with the verified email reservation.
create function public.create_coupon_guest_checkout(p_orders jsonb,p_items jsonb,p_email text,p_token_hash text,p_code text,p_subtotal bigint,p_discount bigint)
returns setof public.orders language plpgsql security definer set search_path='' as $$
declare g uuid; o public.orders%rowtype; i public.order_items%rowtype;
begin
  perform private.require_coupon_guest_email(p_email,p_token_hash);
  g:=(p_orders->0->>'checkout_group_id')::uuid;
  if g is null or jsonb_array_length(p_orders) not between 1 and 2 then raise exception 'Invalid coupon checkout.'; end if;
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
  perform private.reserve_checkout_coupon(g,p_email,p_code,p_subtotal,p_discount);
  return query select a.* from public.orders a where a.checkout_group_id=g order by case when a.order_type='ready_stock' then 0 else 1 end,a.id;
end; $$;

-- Reservations are kept while a payment may still succeed (including lost callbacks).
-- Count a checkout once when a successful order payment is recorded, never for shipping.
create function private.coupon_payment_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.coupon_redemptions%rowtype;
begin
  if new.payment_purpose<>'order' then return new; end if;
  select c.* into r from public.coupon_redemptions c join public.orders o on o.coupon_redemption_id=c.id where o.id=new.order_id for update of c;
  if not found then return new; end if;
  if r.state='released' then raise exception 'This coupon reservation was released. Start a new checkout.'; end if;
  -- Never rotate a possibly chargeable reference or create a competing attempt.
  if tg_op='UPDATE' then
    if new.provider_reference is distinct from old.provider_reference then raise exception 'A coupon payment reference cannot be replaced. Reconcile the previous payment first.'; end if;
  elsif exists(select 1 from public.payments p join public.orders o on o.id=p.order_id
      where o.coupon_redemption_id=r.id and p.payment_purpose='order') then
    raise exception 'A payment attempt already exists for this coupon checkout. Reconcile it before starting again.';
  end if;
  if new.status='successful' and r.state='reserved' then
    update public.coupon_redemptions set state='redeemed',redeemed_at=now() where id=r.id;
  end if;
  return new;
end; $$;
create trigger coupon_payment_guard before insert or update on public.payments for each row execute function private.coupon_payment_guard();

-- Safe release only for an entirely cancelled checkout without ANY payment attempt.
-- Ambiguous or failed authorizations remain reserved until verified reconciliation.
create function private.release_cancelled_coupon() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.coupon_redemptions%rowtype;
begin
  if new.coupon_redemption_id is null or new.status not in ('cancelled','canceled') then return new; end if;
  select * into r from public.coupon_redemptions where id=new.coupon_redemption_id for update;
  if r.state='reserved' and not exists(select 1 from public.orders where coupon_redemption_id=r.id and status not in ('cancelled','canceled'))
    and not exists(select 1 from public.payments p join public.orders o on o.id=p.order_id where o.coupon_redemption_id=r.id)
  then update public.coupon_redemptions set state='released',released_at=now() where id=r.id; end if;
  return new;
end; $$;
create trigger release_cancelled_coupon after update of status on public.orders for each row execute function private.release_cancelled_coupon();

-- Keep the order snapshot immutable to non-service clients through existing order RPCs.
do $$
declare f text;
begin
  f:=pg_get_functiondef('private.get_order_bundle(uuid)'::regprocedure);
  if strpos(f,'''amountDueNow'', v_order.amount_due_now')=0 then raise exception 'Unexpected order bundle definition'; end if;
  execute replace(f,'''amountDueNow'', v_order.amount_due_now','''couponCode'', v_order.coupon_code, ''couponDiscount'', v_order.coupon_discount, ''amountDueNow'', v_order.amount_due_now');
  f:=pg_get_functiondef('public.apply_shipping_fee_adjustment(uuid,uuid,numeric,uuid,numeric)'::regprocedure);
  if strpos(f,'subtotal + v_old_line - order_credit_applied')=0 then raise exception 'Unexpected shipping adjustment definition'; end if;
  execute replace(f,'subtotal + v_old_line - order_credit_applied','subtotal + v_old_line - order_credit_applied - coupon_discount');
end; $$;

-- A failed payment is not inferred from the local status. The server must
-- verify each reference with Paystack before it calls this service-only RPC.
create function public.coupon_cancelled_reservations(p_coupon uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'payments',
    (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'reference',p.provider_reference,'amount',p.amount,'currency',p.currency) order by p.id),'[]'::jsonb)
     from public.payments p join public.orders o on o.id=p.order_id where o.coupon_redemption_id=r.id)))
    from public.coupon_redemptions r where r.coupon_id=p_coupon and r.state='reserved'
    and not exists(select 1 from public.orders o where o.coupon_redemption_id=r.id and o.status not in ('cancelled','canceled'))),'[]'::jsonb);
end; $$;

create function public.release_verified_cancelled_coupon(p_id uuid,p_verified_payments jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare r public.coupon_redemptions%rowtype; actual jsonb;
begin
  select * into r from public.coupon_redemptions where id=p_id for update;
  if not found or r.state<>'reserved' or exists(select 1 from public.orders where coupon_redemption_id=r.id and status not in ('cancelled','canceled')) then return false; end if;
  if exists(select 1 from public.payments p join public.orders o on o.id=p.order_id where o.coupon_redemption_id=r.id and p.status='successful') then return false; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'reference',p.provider_reference,'amount',p.amount,'currency',p.currency) order by p.id),'[]'::jsonb) into actual
    from public.payments p join public.orders o on o.id=p.order_id where o.coupon_redemption_id=r.id;
  if actual is distinct from p_verified_payments then return false; end if;
  update public.coupon_redemptions set state='released',released_at=now() where id=r.id;
  return true;
end; $$;
revoke all on function public.coupon_cancelled_reservations(uuid),public.release_verified_cancelled_coupon(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.coupon_cancelled_reservations(uuid),public.release_verified_cancelled_coupon(uuid,jsonb) to service_role;

create function public.admin_coupon_usage() returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform private.require_coupon_admin();
  return coalesce((select jsonb_object_agg(c.id,jsonb_build_object('reserved',c.reserved,'redeemed',c.redeemed)) from
    (select coupon_id id,count(*) filter(where state='reserved') reserved,count(*) filter(where state='redeemed') redeemed from public.coupon_redemptions group by coupon_id)c),'{}'::jsonb);
end; $$;

revoke all on function public.start_coupon_guest_challenge(uuid,text,text,text),public.verify_coupon_guest_challenge(uuid,text,text,text),public.quote_checkout_coupon(text,text,bigint,text),public.create_coupon_guest_checkout(jsonb,jsonb,text,text,text,bigint,bigint),public.admin_coupon_usage() from public,anon,authenticated,service_role;
grant execute on function public.start_coupon_guest_challenge(uuid,text,text,text),public.verify_coupon_guest_challenge(uuid,text,text,text),public.quote_checkout_coupon(text,text,bigint,text),public.create_coupon_guest_checkout(jsonb,jsonb,text,text,text,bigint,bigint) to service_role;
grant execute on function public.admin_coupon_usage() to authenticated;
revoke all on function private.require_coupon_guest_email(text,text),private.coupon_quote(text,text,bigint),private.reserve_checkout_coupon(uuid,text,text,bigint,bigint),private.coupon_payment_guard(),private.release_cancelled_coupon() from public,anon,authenticated,service_role;

commit;
