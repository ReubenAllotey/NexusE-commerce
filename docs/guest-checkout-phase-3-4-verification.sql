-- Read-only post-migration verification.
select
  to_regprocedure('public.create_verified_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb)') is not null as verified_checkout_exists,
  to_regclass('public.guest_checkout_followups') is not null as followup_queue_exists,
  to_regprocedure('public.claim_guest_checkout_followups(integer)') is not null as claim_exists,
  to_regprocedure('public.finish_guest_checkout_followup(uuid,uuid,boolean)') is not null as finish_exists,
  coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.guest_checkout_followups')),false) as followup_rls,
  not has_function_privilege('anon','public.create_verified_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb)','EXECUTE') as anon_checkout_blocked,
  not has_function_privilege('authenticated','public.claim_guest_checkout_followups(integer)','EXECUTE') as customer_claim_blocked,
  has_function_privilege('service_role','public.claim_guest_checkout_followups(integer)','EXECUTE') as worker_claim_allowed,
  exists(select 1 from pg_trigger where tgrelid='public.payments'::regclass and tgname='enqueue_guest_checkout_followup' and tgenabled<>'D') as enqueue_trigger_enabled;

-- Run after deployment and the next scheduled worker run.
select status,count(*) as job_count,min(next_attempt_at) as oldest_next_attempt
from public.guest_checkout_followups
group by status order by status;
