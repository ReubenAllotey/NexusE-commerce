begin;

-- Avoid ambiguous PL/pgSQL variable/column resolution in the orders UPDATE.
-- No historical rows are modified; the verified callback can retry safely.
create or replace function public.settle_paid_guest_checkout(p_order_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare anchor public.orders%rowtype; o public.orders%rowtype; ids uuid[];
  due numeric; paid numeric; shipping_due numeric; v_shipping_total numeric; has_pending boolean;
begin
  select * into strict anchor from public.orders where id=p_order_id;
  if nullif(btrim(anchor.guest_email),'') is null then raise exception 'Not a guest checkout.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(anchor.checkout_group_id,anchor.id)::text,2));
  select array_agg(id) into ids from public.orders
    where (id=anchor.id or (anchor.checkout_group_id is not null and checkout_group_id=anchor.checkout_group_id))
      and lower(btrim(guest_email))=lower(btrim(anchor.guest_email));
  perform 1 from public.orders where id=any(ids) order by id for update;
  if not exists(select 1 from public.orders where id=any(ids) and payment_status<>'paid') then return true; end if;
  select sum(amount_due_now) into due from public.orders where id=any(ids);
  select coalesce(sum(amount_minor),0)/100.0 into paid from public.payments
    where order_id=any(ids) and payment_purpose='order' and status='successful';
  if round(paid*100)<round(due*100) then return false; end if;
  for o in select * from public.orders where id=any(ids) and payment_status<>'paid' order by id loop
    if o.shipping_payment_mode='pay_now' then
      update public.order_items set shipping_paid_amount=greatest(coalesce(line_shipping,0),0)
        where order_id=o.id and shipping_fee_status='ready';
    end if;
    select coalesce(sum(line_shipping),0),coalesce(sum(greatest(coalesce(line_shipping,0)-coalesce(shipping_paid_amount,0),0)),0),
      coalesce(bool_or(shipping_fee_status='pending'),false)
      into v_shipping_total,shipping_due,has_pending from public.order_items where order_id=o.id;
    update public.orders set payment_status='paid',
      status=case when order_type='preorder' or status in ('processing','delivered','cancelled','canceled') then status else 'processing' end,
      shipping_payment_status=case when has_pending then
          case when shipping_due>0 and shipping_payment_mode='pay_later' then 'outstanding' else 'pending' end
        when shipping_due>0 then case when v_shipping_total>shipping_due then 'partial' else 'outstanding' end
        when v_shipping_total>0 then 'paid' else 'not_due' end
      where id=o.id;
  end loop;
  return true;
end; $$;
revoke all on function public.settle_paid_guest_checkout(uuid) from public,anon,authenticated,service_role;
grant execute on function public.settle_paid_guest_checkout(uuid) to service_role;

commit;
