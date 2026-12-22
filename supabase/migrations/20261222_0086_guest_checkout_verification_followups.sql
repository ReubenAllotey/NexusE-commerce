begin;

-- New clients require verified checkout email; the previous service-only RPC
-- remains available during deployment. Existing attempts can always resume.
create or replace function public.create_verified_guest_checkout_attempt(
  p_key_hash text,p_request_hash text,p_orders jsonb,p_items jsonb,p_email text,
  p_token_hash text,p_code text,p_subtotal bigint,p_discount bigint,p_payment jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_key_hash,0));
  if not exists(select 1 from public.guest_checkout_attempts where key_hash=p_key_hash) then
    if not exists(select 1 from public.coupon_guest_challenges
      where email=p_email and token_hash=p_token_hash and token_expires_at>now()) then
      raise exception 'Verify your email before paying. Request a new code if it has expired.';
    end if;
  end if;
  return public.create_guest_checkout_attempt(p_key_hash,p_request_hash,p_orders,p_items,p_email,p_token_hash,p_code,p_subtotal,p_discount,p_payment);
end; $$;
revoke all on function public.create_verified_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.create_verified_guest_checkout_attempt(text,text,jsonb,jsonb,text,text,text,bigint,bigint,jsonb) to service_role;

-- Durable recovery of settlement and notification creation, separate from
-- the existing notification delivery queue and its deduplication keys.
create table if not exists public.guest_checkout_followups (
  payment_id uuid primary key references public.payments(id) on delete cascade,
  status text not null default 'pending' check(status in ('pending','processing','completed','failed')),
  attempts integer not null default 0 check(attempts>=0),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  lease_token uuid,
  updated_at timestamptz not null default now()
);
alter table public.guest_checkout_followups enable row level security;
revoke all on public.guest_checkout_followups from public,anon,authenticated,service_role;
grant select on public.guest_checkout_followups to service_role;
create index if not exists guest_checkout_followups_due on public.guest_checkout_followups(next_attempt_at) where status in ('pending','processing');

create or replace function private.enqueue_guest_checkout_followup()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='successful' and new.payment_purpose='order'
    and exists(select 1 from public.guest_checkout_attempts where payment_id=new.id) then
    insert into public.guest_checkout_followups(payment_id) values(new.id)
    on conflict(payment_id) do nothing;
  end if;
  return new;
end; $$;
revoke all on function private.enqueue_guest_checkout_followup() from public,anon,authenticated,service_role;
drop trigger if exists enqueue_guest_checkout_followup on public.payments;
create trigger enqueue_guest_checkout_followup after update of status on public.payments
for each row execute function private.enqueue_guest_checkout_followup();

insert into public.guest_checkout_followups(payment_id)
select distinct p.id from public.payments p join public.guest_checkout_attempts a on a.payment_id=p.id
where p.status='successful' and p.payment_purpose='order'
on conflict(payment_id) do nothing;

create or replace function public.claim_guest_checkout_followups(p_limit integer default 5)
returns setof public.guest_checkout_followups language plpgsql security definer set search_path='' as $$
begin
  update public.guest_checkout_followups set status='failed',lease_token=null,locked_at=null,updated_at=now()
  where attempts>=6 and status='processing' and locked_at<=now()-interval '10 minutes';
  return query
  with due as (
    select payment_id from public.guest_checkout_followups
    where attempts<6 and ((status='pending' and next_attempt_at<=now())
      or (status='processing' and locked_at<=now()-interval '10 minutes'))
    order by next_attempt_at,payment_id
    limit greatest(1,least(coalesce(p_limit,5),10)) for update skip locked
  )
  update public.guest_checkout_followups f set
    status='processing',attempts=f.attempts+1,locked_at=now(),lease_token=gen_random_uuid(),updated_at=now()
  from due where f.payment_id=due.payment_id returning f.*;
end; $$;
revoke all on function public.claim_guest_checkout_followups(integer) from public,anon,authenticated,service_role;
grant execute on function public.claim_guest_checkout_followups(integer) to service_role;

create or replace function public.finish_guest_checkout_followup(p_payment_id uuid,p_lease_token uuid,p_success boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.guest_checkout_followups set
    status=case when p_success then 'completed' when attempts>=6 then 'failed' else 'pending' end,
    next_attempt_at=now()+make_interval(mins=>least(60,5*attempts)),
    lease_token=null,locked_at=null,updated_at=now()
  where payment_id=p_payment_id and status='processing' and lease_token=p_lease_token;
  return found;
end; $$;
revoke all on function public.finish_guest_checkout_followup(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.finish_guest_checkout_followup(uuid,uuid,boolean) to service_role;

commit;
