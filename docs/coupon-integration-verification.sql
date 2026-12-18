-- Read-only deployment verification after applying migrations 0081 and 0082.
select
  to_regclass('public.coupons') is not null as coupons_exist,
  to_regclass('public.coupon_redemptions') is not null as redemptions_exist,
  to_regclass('public.coupon_guest_challenges') is not null as guest_verification_exists,
  exists(select 1 from information_schema.columns where table_schema='public' and table_name='orders' and column_name='coupon_discount') as order_discount_exists,
  exists(select 1 from pg_trigger where tgname='coupon_payment_guard' and tgenabled<>'D') as payment_guard_enabled,
  has_function_privilege('authenticated','public.create_order_from_cart(jsonb)','EXECUTE') as signed_checkout_available,
  has_function_privilege('service_role','public.create_coupon_guest_checkout(jsonb,jsonb,text,text,text,bigint,bigint)','EXECUTE') as guest_checkout_available,
  not has_function_privilege('anon','public.create_coupon_guest_checkout(jsonb,jsonb,text,text,text,bigint,bigint)','EXECUTE') as guest_rpc_private,
  not has_function_privilege('authenticated','public.quote_checkout_coupon(text,text,bigint,text)','EXECUTE') as quote_rpc_private,
  not has_table_privilege('authenticated','public.coupon_redemptions','INSERT') as direct_redemption_blocked,
  (select relrowsecurity from pg_class where oid='public.coupon_redemptions'::regclass) as redemption_rls_enabled;
