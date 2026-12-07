begin;

create or replace function public.clear_profile_password_requirement()
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_profile public.profiles%rowtype;
begin
  if v_user_id is null or not exists (
    select 1
    from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) as a(method)
    where a.method->>'method' = 'password'
  ) then
    raise exception 'Sign in with your password to complete guest activation.' using errcode = '42501';
  end if;

  update public.profiles as p
  set must_change_password = false
  where p.id = v_user_id
    and p.account_type = 'guest'
    and p.role = 'customer'
    and p.status = 'active'
  returning * into v_profile;

  if not found then
    raise exception 'Eligible guest profile not found.' using errcode = '42501';
  end if;

  return v_profile;
end;
$function$;

revoke all on function public.clear_profile_password_requirement() from public, anon, authenticated;
grant execute on function public.clear_profile_password_requirement() to authenticated;
notify pgrst, 'reload schema';
commit;
