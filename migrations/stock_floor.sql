-- Stock never below zero (Dec 28 2026): a purchase on an item the POS has below zero starts from 0. Undo: stock_floor_UNDO.sql
CREATE OR REPLACE FUNCTION public.trg_expense_stock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_new jsonb := '{}'::jsonb; v_old jsonb := '{}'::jsonb; v_since date; v_date date; l jsonb; q numeric; k text; d numeric;
        v_items jsonb; v_old_lids text[] := '{}'; v_cafe uuid;
begin
  if tg_op in ('UPDATE','DELETE') then v_old := coalesce(old.stock_applied, '{}'::jsonb); end if;

  if tg_op in ('INSERT','UPDATE') then
    v_items := case when jsonb_typeof(new.purchase_items) = 'array' then new.purchase_items else '[]'::jsonb end;
    new.purchase_items := v_items;
    if jsonb_array_length(v_items) > 0 then new.needs_items := false; end if;
    v_cafe := new.cafe_id;
    select purchases_since into v_since from public.acct_settings order by id limit 1;
    v_date := coalesce(new.spent_at, (coalesce(new.created_at, now()) at time zone 'Asia/Manila')::date);
    if lower(coalesce(new.status,'approved')) <> 'rejected' and v_since is not null and v_date >= v_since then
      for l in select * from jsonb_array_elements(v_items) loop
        q := public.buhat_line_qty(l);
        if q is not null and q > 0 and exists (select 1 from public.ingredients i where i.id::text = l->>'ingredient_id' and i.cafe_id = v_cafe) then
          v_new := jsonb_set(v_new, array[l->>'ingredient_id'], to_jsonb(round(coalesce((v_new->>(l->>'ingredient_id'))::numeric, 0) + q, 4)));
        end if;
      end loop;
    end if;
  end if;

  -- move stock by the difference between what is applied now and what was applied before
  for k in select x from (select jsonb_object_keys(v_new) x union select jsonb_object_keys(v_old)) s loop
    d := coalesce((v_new->>k)::numeric, 0) - coalesce((v_old->>k)::numeric, 0);
    if d <> 0 then update public.ingredients set stock_qty = round(greatest(0, greatest(coalesce(stock_qty, 0), 0) + d), 4) where id::text = k; end if;
  end loop;

  -- cost updates: only for lines that are new on this save, with a price, and when asked for
  if tg_op in ('INSERT','UPDATE') and lower(coalesce(new.status,'approved')) <> 'rejected' then
    if tg_op = 'UPDATE' then
      select coalesce(array_agg(x->>'lid'), '{}') into v_old_lids
      from jsonb_array_elements(case when jsonb_typeof(old.purchase_items) = 'array' then old.purchase_items else '[]'::jsonb end) x;
    end if;
    for l in select * from jsonb_array_elements(new.purchase_items) loop
      if coalesce((l->>'update_cost')::boolean, false) and coalesce(nullif(l->>'amount','')::numeric, 0) > 0
         and not (coalesce(l->>'lid','') = any (v_old_lids)) then
        q := public.buhat_line_qty(l);
        if q is not null and q > 0 then
          update public.ingredients
             set cost_per_unit = round((l->>'amount')::numeric / q, 6),
                 pack_cost = case when coalesce(pack_size,0) > 0 then round((l->>'amount')::numeric / q * pack_size, 2) else pack_cost end
           where id::text = l->>'ingredient_id' and cafe_id = new.cafe_id;
        end if;
      end if;
    end loop;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  new.stock_applied := v_new;
  return new;
end $function$;
