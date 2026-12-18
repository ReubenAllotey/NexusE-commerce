begin;

-- Coupon configuration only. Checkout must not redeem these records until
-- verified-email identity, reservation and transactional settlement are wired.
create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
  name text not null check (length(btrim(name)) between 1 and 100),
  discount_type text not null check (discount_type in ('percentage','fixed')),
  discount_value integer not null check (discount_value > 0),
  minimum_total_minor integer not null default 0 check (minimum_total_minor >= 0),
  maximum_discount_minor integer check (maximum_discount_minor > 0),
  max_uses integer check (max_uses between 1 and 1000000),
  max_uses_per_customer integer check (max_uses_per_customer between 1 and 1000000),
  starts_at timestamptz,
  ends_at timestamptz,
  enabled boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coupon_discount_range check (
    (discount_type = 'percentage' and discount_value <= 10000)
    or (discount_type = 'fixed' and discount_value <= 100000000)
  ),
  constraint coupon_date_range check (starts_at is null or ends_at is null or ends_at > starts_at),
  constraint coupon_customer_limit check (
    max_uses is null or max_uses_per_customer is null or max_uses_per_customer <= max_uses
  )
);

create table public.coupon_configuration_audit (
  id bigint generated always as identity primary key,
  coupon_id uuid not null references public.coupons(id) on delete restrict,
  revision integer not null,
  admin_id uuid not null,
  configuration jsonb not null,
  created_at timestamptz not null default now(),
  unique (coupon_id, revision)
);

alter table public.coupons enable row level security;
alter table public.coupon_configuration_audit enable row level security;
revoke all on public.coupons, public.coupon_configuration_audit from public, anon, authenticated, service_role;
revoke all on sequence public.coupon_configuration_audit_id_seq from public, anon, authenticated, service_role;

create or replace function private.require_coupon_admin()
returns uuid language plpgsql security definer set search_path = ''
as $fn$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (
    select 1 from public.profiles p where p.id = v_user and p.role = 'admin' and p.status = 'active'
  ) then
    raise exception 'Only active administrators can manage coupons.' using errcode = '42501';
  end if;
  return v_user;
end;
$fn$;
revoke all on function private.require_coupon_admin() from public, anon, authenticated, service_role;

create or replace function public.admin_list_coupons()
returns setof public.coupons language plpgsql security definer set search_path = ''
as $fn$
begin
  perform private.require_coupon_admin();
  return query select c.* from public.coupons c order by c.created_at desc, c.id;
end;
$fn$;

create or replace function public.admin_save_coupon(p_coupon jsonb)
returns public.coupons language plpgsql security definer set search_path = ''
as $fn$
declare
  v_admin uuid := private.require_coupon_admin();
  v_id uuid := nullif(p_coupon->>'id','')::uuid;
  v_revision integer := nullif(p_coupon->>'revision','')::integer;
  v_code text := upper(btrim(coalesce(p_coupon->>'code','')));
  v_name text := btrim(coalesce(p_coupon->>'name',''));
  v_type text := p_coupon->>'discount_type';
  v_value integer := (p_coupon->>'discount_value')::integer;
  v_minimum integer := coalesce((p_coupon->>'minimum_total_minor')::integer,0);
  v_maximum integer := (p_coupon->>'maximum_discount_minor')::integer;
  v_uses integer := (p_coupon->>'max_uses')::integer;
  v_customer integer := (p_coupon->>'max_uses_per_customer')::integer;
  v_start timestamptz := (p_coupon->>'starts_at')::timestamptz;
  v_end timestamptz := (p_coupon->>'ends_at')::timestamptz;
  v_enabled boolean := coalesce((p_coupon->>'enabled')::boolean,false);
  v_row public.coupons%rowtype;
begin
  if v_id is null then
    insert into public.coupons(code,name,discount_type,discount_value,minimum_total_minor,maximum_discount_minor,max_uses,max_uses_per_customer,starts_at,ends_at,enabled,created_by,updated_by)
    values(v_code,v_name,v_type,v_value,v_minimum,v_maximum,v_uses,v_customer,v_start,v_end,v_enabled,v_admin,v_admin)
    returning * into v_row;
  else
    update public.coupons c set name=v_name, code=v_code, discount_type=v_type, discount_value=v_value,
      minimum_total_minor=v_minimum, maximum_discount_minor=v_maximum, max_uses=v_uses,
      max_uses_per_customer=v_customer, starts_at=v_start, ends_at=v_end, enabled=v_enabled,
      revision=c.revision+1, updated_by=v_admin, updated_at=now()
    where c.id=v_id and c.revision=v_revision returning * into v_row;
    if not found then
      raise exception 'Coupon changed or was not found. Refresh and try again.' using errcode = '40001';
    end if;
  end if;
  insert into public.coupon_configuration_audit(coupon_id,revision,admin_id,configuration)
    values(v_row.id,v_row.revision,v_admin,to_jsonb(v_row));
  return v_row;
end;
$fn$;
revoke all on function public.admin_list_coupons() from public, anon, authenticated, service_role;
revoke all on function public.admin_save_coupon(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_coupons() to authenticated;
grant execute on function public.admin_save_coupon(jsonb) to authenticated;

commit;
