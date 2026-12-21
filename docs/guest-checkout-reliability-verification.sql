select
  to_regclass('public.guest_checkout_attempts') is not null as attempt_table_exists,
  to_regprocedure('public.create_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb)') is not null as atomic_checkout_exists,
  to_regprocedure('public.settle_paid_guest_checkout(uuid)') is not null as atomic_settlement_exists,
  to_regprocedure('public.claim_paid_guest_orders()') is not null as verified_claim_exists,
  (select relrowsecurity from pg_class where oid=to_regclass('public.guest_checkout_attempts')) as attempt_rls,
  not has_function_privilege('anon','public.claim_paid_guest_orders()','execute') as anonymous_claim_blocked,
  has_function_privilege('authenticated','public.claim_paid_guest_orders()','execute') as authenticated_claim_allowed,
  not has_function_privilege('authenticated','public.create_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb)','execute') as public_checkout_rpc_blocked,
  not has_function_privilege('authenticated','public.settle_paid_guest_checkout(uuid)','execute') as public_settlement_blocked;
