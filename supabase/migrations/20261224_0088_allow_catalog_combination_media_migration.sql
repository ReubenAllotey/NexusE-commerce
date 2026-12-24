begin;

create or replace function public.prevent_untracked_cny_pricing_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('nexus.currency_pricing_write', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'products'
     and tg_op = 'UPDATE'
     and (new.price is distinct from old.price or new.compare_at is distinct from old.compare_at)
     and exists (
       select 1 from public.product_pricing_metadata m
       where m.product_id = old.id and m.pricing_currency = 'CNY'
     ) then
    raise exception 'CNY-managed product prices must be changed through the currency pricing workflow.' using errcode = '42501';
  end if;

  if tg_table_name = 'product_variation_combinations' then
    -- Catalog migration may replace only an embedded image with a canonical media
    -- path. All other fields (including prices, stock and selected options) must
    -- be unchanged; updated_at is maintained separately by the timestamp trigger.
    if tg_op = 'UPDATE' then
      if old.image_url ilike 'data:image/%'
         and new.image_url ~ '^/api/media/[0-9a-f]{64}[.]webp$'
         and (to_jsonb(new) - 'image_url' - 'updated_at')
             = (to_jsonb(old) - 'image_url' - 'updated_at') then
        return new;
      end if;
    end if;
    if exists (
      select 1 from public.product_pricing_metadata m
      where m.product_id = coalesce(new.product_id, old.product_id)
        and m.pricing_currency = 'CNY'
    ) then
      raise exception 'CNY-managed variation prices must be changed through the currency pricing workflow.' using errcode = '42501';
    end if;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.prevent_untracked_cny_pricing_mutation() from public, anon, authenticated, service_role;

commit;
