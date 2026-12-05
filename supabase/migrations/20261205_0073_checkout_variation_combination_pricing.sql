begin;

-- Resolve prices against database-owned combination rows, never cart JSON prices.
create or replace function private.checkout_variation_unit_price(
  p_product_id uuid, p_selected_options jsonb, p_quantity integer, p_legacy_price numeric
)
returns numeric
language plpgsql
stable
set search_path = ''
as $function$
declare
  v_options jsonb := coalesce(p_selected_options, '[]'::jsonb);
  v_combination public.product_variation_combinations%rowtype;
begin
  if jsonb_typeof(v_options) <> 'array' then
    raise exception 'Invalid product options. Please edit your cart.';
  end if;

  if exists (
    select 1 from public.product_variation_groups g
    where g.product_id = p_product_id and g.is_required
      and not exists (
        select 1 from jsonb_array_elements(v_options) s
        join public.product_variation_options o
          on o.id::text = coalesce(s->>'optionId', s->>'option_id')
        where o.group_id = g.id
      )
  ) then
    raise exception 'Please select all required product options.';
  end if;

  if exists (select 1 from public.product_variation_combinations c where c.product_id = p_product_id) then
    select c.* into v_combination
    from public.product_variation_combinations c
    where c.product_id = p_product_id and c.is_active
      and jsonb_array_length(c.selected_options) = jsonb_array_length(v_options)
      and not exists (
        select 1 from jsonb_array_elements(c.selected_options) canonical
        where not exists (
          select 1 from jsonb_array_elements(v_options) s
          where coalesce(canonical->>'optionId', canonical->>'option_id') = coalesce(s->>'optionId', s->>'option_id')
            and coalesce(canonical->>'groupId', canonical->>'group_id') = coalesce(s->>'groupId', s->>'group_id')
        )
      );
    if not found then
      raise exception 'Please select an available combination of options.';
    end if;
    if v_combination.stock_quantity is not null and v_combination.stock_quantity < p_quantity then
      raise exception 'The selected combination does not have enough stock available.';
    end if;
    return v_combination.price;
  end if;

  return p_legacy_price;
end;
$function$;

revoke all on function private.checkout_variation_unit_price(uuid,jsonb,integer,numeric) from public, anon, authenticated;

-- Patch only the price expression, preserving all other installed checkout logic.
do $migration$
declare
  v_definition text := pg_get_functiondef('public.create_order_from_cart(jsonb)'::regprocedure);
  v_old text := 'coalesce(selected_option.price_delta, p.price) as unit_price';
  v_new text := 'private.checkout_variation_unit_price(p.id, ci.selected_options, ci.quantity, coalesce(nullif(selected_option.price_delta, 0), p.price)) as unit_price';
begin
  if strpos(v_definition, v_new) > 0 then
    return;
  end if;
  if strpos(v_definition, v_old) = 0 or
     (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) then
    raise exception 'Unexpected checkout function definition; migration stopped without changes.';
  end if;
  execute replace(v_definition, v_old, v_new);
end;
$migration$;

commit;
