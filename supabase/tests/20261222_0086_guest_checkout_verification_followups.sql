-- Run on a disposable Supabase database after migration 0086.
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
  result jsonb; replay jsonb; p_id uuid; v_token_hash text:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'); job public.guest_checkout_followups%rowtype;
  address jsonb := '{"country":"Ghana","region":"Greater Accra","city":"Accra","phoneNumber":"0241234567"}';
begin
  if exists(select 1 from public.guest_checkout_followups where status in ('pending','processing')) then
    raise exception 'Use an isolated database without existing follow-up jobs.';
  end if;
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

  if has_function_privilege('anon','public.create_verified_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb)','execute')
    or has_function_privilege('authenticated','public.claim_guest_checkout_followups(integer)','execute') then
    raise exception 'Unexpected public execution permission.';
  end if;
  begin
    perform public.create_verified_guest_checkout_attempt(k,h,orders,items,e,'','',0,0,payment);
    raise exception 'Unverified checkout accepted.' using errcode='P0002';
  exception when raise_exception then null;
  end;
  insert into public.coupon_guest_challenges(id,email,request_key,code_hash,token_hash,token_expires_at)
  values(gen_random_uuid(),e,'fixture',repeat('e',64),v_token_hash,now()+interval '30 minutes');
  result:=public.create_verified_guest_checkout_attempt(k,h,orders,items,e,v_token_hash,'',0,0,payment);
  p_id:=(result->'payment'->>'id')::uuid;
  -- Expired or absent code cannot prevent resuming the same already-created payment.
  replay:=public.create_verified_guest_checkout_attempt(k,h,orders,items,e,'','',0,0,payment);
  if (result->>'created')::boolean is not true or (replay->>'created')::boolean is not false
    or (replay->'payment'->>'id')::uuid is distinct from p_id
    or (select count(*) from public.orders where checkout_group_id=g)<>2
    or (select count(*) from public.payments where provider_reference=ref)<>1 then
    raise exception 'Checkout idempotency failed.';
  end if;
  if exists(select 1 from public.guest_checkout_followups where payment_id=p_id) then
    raise exception 'Pending payment was queued.';
  end if;
  update public.payments set status='successful',paid_at=now() where id=p_id;
  update public.payments set status='successful' where id=p_id;
  if (select count(*) from public.guest_checkout_followups where payment_id=p_id)<>1 then
    raise exception 'Verified payment was not queued exactly once.';
  end if;
  select * into job from public.claim_guest_checkout_followups(10) where payment_id=p_id;
  if job.payment_id is null or job.attempts<>1 or job.lease_token is null then
    raise exception 'Recovery job claim failed.';
  end if;
  if public.finish_guest_checkout_followup(p_id,gen_random_uuid(),true) then
    raise exception 'Incorrect lease could finish a job.';
  end if;
  if not public.finish_guest_checkout_followup(p_id,job.lease_token,false) then
    raise exception 'Recovery retry was not scheduled.';
  end if;
  if (select status from public.guest_checkout_followups where payment_id=p_id)<>'pending' then
    raise exception 'Retry did not return to pending.';
  end if;
  update public.guest_checkout_followups set next_attempt_at=now()-interval '1 minute' where payment_id=p_id;
  select * into job from public.claim_guest_checkout_followups(10) where payment_id=p_id;
  if job.attempts<>2 or not public.finish_guest_checkout_followup(p_id,job.lease_token,true) then
    raise exception 'Recovery completion failed.';
  end if;
  if (select status from public.guest_checkout_followups where payment_id=p_id)<>'completed' then
    raise exception 'Recovery completion was not persisted.';
  end if;
end;
$$;
rollback;
