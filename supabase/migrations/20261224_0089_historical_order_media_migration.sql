begin;

-- Only product thumbnails copied into order items at checkout are in scope.
-- Never fetch customer, address, payment, or order document fields here.
create table if not exists private.historical_order_media_migration_audit (
    id bigint generated always as identity primary key,
    order_item_id uuid not null,
    original_image text not null,
    replacement_path text not null,
    migrated_at timestamptz not null default now()
);
alter table private.historical_order_media_migration_audit enable row level security;
revoke all on private.historical_order_media_migration_audit from public, anon, authenticated;

create or replace function public.historical_order_media_inventory()
returns table(source text, deleted boolean, image_count bigint, embedded_bytes bigint)
language sql stable security definer set search_path = ''
as $$
    select 'order'::text, false, count(*), coalesce(sum(octet_length(i.image_url)),0)
    from public.order_items i
    where i.image_url ilike 'data:image/%'
    having count(*) > 0;
$$;

create or replace function public.historical_order_media_candidates(p_limit integer default 5)
returns table(source text, row_id uuid, image text)
language sql stable security definer set search_path = ''
as $$
    select 'order'::text, i.id, i.image_url
    from public.order_items i
    where i.image_url ilike 'data:image/%'
    order by i.id
    limit greatest(1, least(coalesce(p_limit, 5), 5));
$$;

create or replace function public.historical_order_media_replace(
    p_source text, p_row_id uuid, p_original text, p_replacement text
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    v_count integer;
begin
    if p_source is distinct from 'order'
       or p_original is null or p_original not ilike 'data:image/%'
       or p_replacement is null or p_replacement !~ '^/api/media/[0-9a-f]{64}[.]webp$' then
        raise exception 'Invalid historical order media replacement';
    end if;
    -- Compare the exact original thumbnail. Never touch pricing, shipping,
    -- IDs, quantities, selected options, or any order/payment row.
    update public.order_items
    set image_url = p_replacement
    where id = p_row_id and image_url = p_original;
    get diagnostics v_count = row_count;
    if v_count <> 1 then return false; end if;

    insert into private.historical_order_media_migration_audit(
        order_item_id, original_image, replacement_path
    ) values (p_row_id, p_original, p_replacement);
    return true;
end;
$$;

revoke all on function public.historical_order_media_inventory() from public, anon, authenticated;
revoke all on function public.historical_order_media_candidates(integer) from public, anon, authenticated;
revoke all on function public.historical_order_media_replace(text,uuid,text,text) from public, anon, authenticated;
grant execute on function public.historical_order_media_inventory() to service_role;
grant execute on function public.historical_order_media_candidates(integer) to service_role;
grant execute on function public.historical_order_media_replace(text,uuid,text,text) to service_role;

commit;
