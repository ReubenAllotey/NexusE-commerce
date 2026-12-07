begin;

CREATE OR REPLACE FUNCTION private.enforce_profile_update_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare

  v_is_admin boolean := private.is_admin_user();

  v_internal_email_sync boolean := exists (
    select 1
    from private.profile_internal_context c
    where c.txid = txid_current()
      and c.purpose = 'email_sync'
  );

begin

  -- -------------------------------------------------------
  -- INTERNAL EMAIL SYNC
  -- -------------------------------------------------------

  if v_internal_email_sync then

    if new.id is distinct from old.id
       or new.full_name is distinct from old.full_name
       or new.phone_number is distinct from old.phone_number
       or new.photo_url is distinct from old.photo_url
       or new.date_of_birth is distinct from old.date_of_birth
       or new.gender is distinct from old.gender
       or new.role is distinct from old.role
       or new.account_type is distinct from old.account_type
       or new.status is distinct from old.status
       or new.must_change_password
          is distinct from old.must_change_password then

      raise exception
        'Internal email sync may only update the email column.';

    end if;

    return new;

  end if;


  -- -------------------------------------------------------
  -- TRUSTED SERVER / SERVICE ROLE
  --
  -- Used after the backend has successfully changed the
  -- temporary password.
  -- -------------------------------------------------------

  if auth.role() = 'service_role' then

    if new.id is distinct from old.id
       or new.full_name is distinct from old.full_name
       or new.phone_number is distinct from old.phone_number
       or new.photo_url is distinct from old.photo_url
       or new.date_of_birth is distinct from old.date_of_birth
       or new.gender is distinct from old.gender
       or new.role is distinct from old.role
       or new.account_type is distinct from old.account_type
       or new.status is distinct from old.status then

      raise exception
        'Trusted password-clear updates may only change the password requirement flag.';

    end if;

    if not (
      old.must_change_password = true
      and new.must_change_password = false
    ) then

      raise exception
        'Trusted password-clear updates may only clear a pending password requirement.';

    end if;

    return new;

  end if;


  -- -------------------------------------------------------
  -- CUSTOMER UPDATING OWN PROFILE
  -- -------------------------------------------------------

  if auth.uid() = old.id then

    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.role is distinct from old.role
       or new.account_type is distinct from old.account_type
       or new.status is distinct from old.status then

      raise exception
        'Privileged profile fields cannot be changed through this operation.';

    end if;

    if new.must_change_password is distinct from old.must_change_password then
      if not (
        old.must_change_password = true
        and new.must_change_password = false
        and old.account_type = 'guest'
        and old.role = 'customer'
        and old.status = 'active'
        and exists (
          select 1
          from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) as a(method)
          where a.method->>'method' = 'password'
        )
      ) then
        raise exception 'Privileged profile fields cannot be changed through this operation.' using errcode = '42501';
      end if;
    end if;

    return new;

  end if;


  -- -------------------------------------------------------
  -- ADMIN UPDATING CUSTOMER
  -- -------------------------------------------------------

  if v_is_admin then

    if old.role <> 'customer' then
      raise exception
        'Administrators can update customer profiles only.';
    end if;

    if new.role is distinct from old.role
       or new.account_type is distinct from old.account_type
       or new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.must_change_password
          is distinct from old.must_change_password then

      raise exception
        'Privileged profile fields cannot be changed through this operation.';

    end if;

    return new;

  end if;


  raise exception
    'You are not allowed to update this profile.';

end;
$function$;

commit;
