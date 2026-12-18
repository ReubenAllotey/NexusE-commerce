-- Repair amount conversions without changing credit or payment data.
begin;
do $repair$
declare
  r record;
  f text;
  body text;
  field_name text;
begin
  for r in
    select v.signature, v.fields, v.expected_hash
    from (values
      ('private.apply_credit_to_new_order()', array['new.subtotal','new.amount_due_now'], '5b016b1f74767876480eb36715b44f88'),
      ('private.restore_cancelled_order_credit()', array['new.order_credit_applied'], '03291d7ea826f2554c0598afe4ec5f9d'),
      ('public.claim_item_shipping_payment_attempt(uuid,uuid,numeric,text,uuid)', array['p_amount'], '39d4b2d13b81b0662e18bc51b6bb04d2')
    ) as v(signature, fields, expected_hash)
  loop
    f := pg_get_functiondef(r.signature::regprocedure);
    foreach field_name in array r.fields loop
      f := replace(f, field_name || chr(42) || '100', field_name || ' / 0.01');
      f := replace(f, field_name || '100', field_name || ' / 0.01');
    end loop;
    execute f;
    select p.prosrc into body from pg_proc p
      where p.oid = r.signature::regprocedure;
    if md5(regexp_replace(body, '[[:space:]]+', '', 'g')) is distinct from r.expected_hash then
      raise exception 'Unexpected function body after repair: %', r.signature;
    end if;
  end loop;
end;
$repair$;
commit;
