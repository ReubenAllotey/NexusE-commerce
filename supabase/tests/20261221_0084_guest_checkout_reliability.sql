-- Run on a disposable Supabase database after the 0084 migration.
-- All fixture mutations roll back. Requires at least one catalog product.
begin;
do $$
declare
  e text := 'guest-reliability-'||gen_random_uuid()::text||'@example.invalid';
  u uuid := gen_random_uuid(); other_user uuid := gen_random_uuid();
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); g uuid := gen_random_uuid();
  prod public.products%rowtype;
  k text := repeat('a',64); h text := repeat('b',64); ref text := 'TEST-'||gen_random_uuid()::text;
  orders jsonb; items jsonb; payment jsonb;
  result jsonb; replay jsonb; p_id uuid;
  address jsonb := '{"country":"Ghana","region":"Greater Accra","city":"Accra","phoneNumber":"0241234567"}';
begin
  select * into prod from public.products limit 1;
  if not found then raise exception 'Seed at least one fixture catalog product before this isolated test.'; end if;
  k:=encode(sha256(convert_to(g::text,'UTF8')),'hex');
  orders:=jsonb_build_array(
    jsonb_build_object('id',a,'order_number','TEST-'||a,'customer_name','Guest fixture','customer_email',e,'order_type','ready_stock','status','pending_payment','payment_status','pending','shipment_type','air','checkout_group_id',g,'shipping_address_snapshot',address,'subtotal',25,'shipping_total',5,'total',30,'amount_due_now',30,'shipping_payment_mode','pay_now','shipping_payment_status','outstanding'),
    jsonb_build_object('id',b,'order_number','TEST-'||b,'customer_name','Guest fixture','customer_email',e,'order_type','preorder','status','preorder_received','payment_status','pending','shipment_type','sea','checkout_group_id',g,'shipping_address_snapshot',address,'subtotal',60,'shipping_total',10,'total',70,'amount_due_now',70,'shipping_payment_mode','pay_now','shipping_payment_status','outstanding')
  );
  items:=jsonb_build_array(
    jsonb_build_object('order_id',a,'product_id',prod.id,'product_name','Fixture ready stock','product_slug',prod.slug,'unit_price',25,'quantity',1,'variant_key','fixture-a','selected_options','[]'::jsonb,'shipping_fee',5,'shipping_fee_status','ready','line_subtotal',25,'line_shipping',5,'freight_type','air','availability_type','ready_stock'),
    jsonb_build_object('order_id',b,'product_id',prod.id,'product_name','Fixture preorder','product_slug',prod.slug,'unit_price',60,'quantity',1,'variant_key','fixture-b','selected_options','[]'::jsonb,'shipping_fee',10,'shipping_fee_status','ready','line_subtotal',60,'line_shipping',10,'freight_type','sea','availability_type','preorder')
  );
  payment:=jsonb_build_object('provider_reference',ref,'amount_minor',10000,'payment_method','card');

  if has_function_privilege('anon','public.create_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb)','execute')
    or has_function_privilege('authenticated','public.settle_paid_guest_checkout(uuid)','execute')
    or has_function_privilege('anon','public.claim_paid_guest_orders()','execute') then
    raise exception 'Unexpected public execution permission.';
  end if;

  result:=public.create_guest_checkout_attempt(k,h,orders,items,e,'','',0,0,payment);
  p_id:=(result->'payment'->>'id')::uuid;
  replay:=public.create_guest_checkout_attempt(k,h,orders,items,e,'','',0,0,payment);
  if (result->>'created')::boolean is not true or (replay->>'created')::boolean is not false
    or (replay->'payment'->>'id')::uuid is distinct from p_id
    or (select count(*) from public.orders where checkout_group_id=g)<>2
    or (select count(*) from public.payments where provider_reference=ref)<>1 then
    raise exception 'Checkout idempotency failed.';
  end if;
  begin
    perform public.create_guest_checkout_attempt(k,repeat('c',64),orders,items,e,'','',0,0,payment);
    raise exception 'Changed attempt unexpectedly accepted.' using errcode='P0002';
  exception when raise_exception then null;
  end;

  if public.settle_paid_guest_checkout(a) then raise exception 'Pending payment was settled.'; end if;
  update public.payments set status='successful',paid_at=now() where id=p_id;
  if not public.settle_paid_guest_checkout(a) then raise exception 'Verified payment did not settle.'; end if;
  if (select count(*) from public.orders where checkout_group_id=g and payment_status='paid' and shipping_payment_status='paid')<>2 then
    raise exception 'Mixed order was not paid in full.';
  end if;
  if (select sum(shipping_paid_amount) from public.order_items where order_id in (a,b))<>15 then
    raise exception 'Shipping allocation incorrect.';
  end if;
  -- A replay must not overwrite a later fee change.
  update public.order_items set line_shipping=11,shipping_fee=11 where order_id=b;
  perform public.settle_paid_guest_checkout(a);
  if (select shipping_paid_amount from public.order_items where order_id=b)<>10 then
    raise exception 'Replay overwrote shipping amount.';
  end if;

  insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_user_meta_data,raw_app_meta_data,aud,role)
  values(u,e,'fixture',now(),'{"full_name":"Guest fixture"}','{"provider":"email","providers":["email"]}','authenticated','authenticated'),
    (other_user,'other-'||e,'fixture',now(),'{"full_name":"Other fixture"}','{"provider":"email","providers":["email"]}','authenticated','authenticated');
  perform set_config('request.jwt.claim.sub',other_user::text,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  if public.claim_paid_guest_orders()<>0 then raise exception 'Unrelated account claimed orders.'; end if;
  perform set_config('request.jwt.claim.sub',u::text,true);
  if public.claim_paid_guest_orders()<>2 or public.claim_paid_guest_orders()<>0 then
    raise exception 'Verified claim or replay failed.';
  end if;
  if (select count(*) from public.orders where checkout_group_id=g and user_id=u)<>2
    or (select user_id from public.payments where id=p_id) is distinct from u then
    raise exception 'Guest ownership not propagated.';
  end if;
  if not exists(select 1 from public.addresses where user_id=u and is_default and city='Accra') then
    raise exception 'Guest delivery address not saved.';
  end if;
  if not exists(select 1 from public.profiles where id=u and phone_number='0241234567') then
    raise exception 'Guest phone not saved.';
  end if;
end;
$$;
rollback;
