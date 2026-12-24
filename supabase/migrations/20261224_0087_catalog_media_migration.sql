begin;

-- Private inventory and rollback evidence. Historical order items are deliberately excluded.
create or replace view private.catalog_embedded_image_refs as
select 'main'::text as source, p.id as row_id, p.deleted_at is not null as deleted, p.primary_image_url as image
from public.products p
where p.primary_image_url ilike 'data:image/%'
union all
select 'gallery', i.id, p.deleted_at is not null, i.image_url
from public.product_images i join public.products p on p.id = i.product_id
where i.image_url ilike 'data:image/%'
union all
select 'option', o.id, p.deleted_at is not null, o.image_url
from public.product_variation_options o
join public.product_variation_groups g on g.id = o.group_id
join public.products p on p.id = g.product_id
where o.image_url ilike 'data:image/%'
union all
select 'combination', c.id, p.deleted_at is not null, c.image_url
from public.product_variation_combinations c join public.products p on p.id = c.product_id
where c.image_url ilike 'data:image/%';

revoke all on private.catalog_embedded_image_refs from public, anon, authenticated;

create table if not exists private.catalog_media_migration_audit (
    id bigint generated always as identity primary key,
    source text not null check (source in ('main','gallery','option','combination')),
    row_id uuid not null,
    original_image text not null,
    replacement_path text not null,
    migrated_at timestamptz not null default now()
);
alter table private.catalog_media_migration_audit enable row level security;
revoke all on private.catalog_media_migration_audit from public, anon, authenticated;

create or replace function public.catalog_media_inventory()
returns table(source text, deleted boolean, image_count bigint, embedded_bytes bigint)
language sql stable security definer set search_path = ''
as $$
    select r.source, r.deleted, count(*), coalesce(sum(octet_length(r.image)),0)
    from private.catalog_embedded_image_refs r
    group by r.source, r.deleted
    order by r.deleted, r.source;
$$;

create or replace function public.catalog_media_candidates(p_limit integer default 5)
returns table(source text, row_id uuid, image text)
language sql stable security definer set search_path = ''
as $$
    select r.source, r.row_id, r.image
    from private.catalog_embedded_image_refs r
    order by r.deleted, r.source, r.row_id
    limit greatest(1, least(coalesce(p_limit, 5), 5));
$$;

create or replace function public.catalog_media_replace(
    p_source text, p_row_id uuid, p_original text, p_replacement text
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    v_table text;
    v_column text;
    v_count integer;
begin
    if p_original is null or p_original not ilike 'data:image/%'
       or p_replacement is null or p_replacement !~ '^/api/media/[0-9a-f]{64}[.]webp$' then
        raise exception 'Invalid media replacement';
    end if;
    case p_source
        when 'main' then v_table := 'products'; v_column := 'primary_image_url';
        when 'gallery' then v_table := 'product_images'; v_column := 'image_url';
        when 'option' then v_table := 'product_variation_options'; v_column := 'image_url';
        when 'combination' then v_table := 'product_variation_combinations'; v_column := 'image_url';
        else raise exception 'Invalid catalog source';
    end case;
    -- Compare the exact original value, so concurrent product edits cannot be overwritten.
    execute format('update public.%I set %I = $1 where id = $2 and %I = $3', v_table, v_column, v_column)
      using p_replacement, p_row_id, p_original;
    get diagnostics v_count = row_count;
    if v_count <> 1 then return false; end if;
    insert into private.catalog_media_migration_audit(source, row_id, original_image, replacement_path)
      values (p_source, p_row_id, p_original, p_replacement);
    return true;
end;
$$;

revoke all on function public.catalog_media_inventory() from public, anon, authenticated;
revoke all on function public.catalog_media_candidates(integer) from public, anon, authenticated;
revoke all on function public.catalog_media_replace(text,uuid,text,text) from public, anon, authenticated;
grant execute on function public.catalog_media_inventory() to service_role;
grant execute on function public.catalog_media_candidates(integer) to service_role;
grant execute on function public.catalog_media_replace(text,uuid,text,text) to service_role;

commit;
