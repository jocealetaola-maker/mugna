-- Undo migrations/safe.sql: the helpers go back to Cash, GCash and Bank only.
-- If the Safe was already used, its book lines stay (the books never delete history):
-- the account is switched off and the two checks keep allowing "safe" so old rows stay valid.
-- Move any money left in the Safe back to the register first (Safe page → Back to the register).

create or replace function public.acct_code_for_key(p_key text) returns text
language sql immutable as $$
  select case p_key when 'cash' then '1000' when 'gcash' then '1010' when 'bank' then '1020' when 'advance' then '1030' else null end
$$;

create or replace function public.acct_need_method(p_method text) returns text
language plpgsql immutable as $$
begin
  if lower(coalesce(p_method,'')) not in ('cash','gcash','bank') then raise exception 'Choose Cash, GCash or Bank'; end if;
  return lower(p_method);
end $$;

create or replace function public.acct_cash_key(p_text text) returns text
language sql immutable as $$
  select case
    when lower(btrim(coalesce(p_text,''))) = 'gcash' then 'gcash'
    when lower(btrim(coalesce(p_text,''))) in ('bank','card','bank transfer','bank account') then 'bank'
    when lower(btrim(coalesce(p_text,''))) = 'personal' then null
    when lower(btrim(coalesce(p_text,''))) = 'advance' then 'advance'
    else 'cash' end
$$;

create or replace function public.rpc_money_books(p_token uuid, p_as_of date default null::date)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare a record; d date := coalesce(p_as_of, public.acct_today());
begin
  select * into a from public.acct_actor(p_token, 'owner');
  return jsonb_build_object('ok', true, 'as_of', d,
    'cash', public.acct_balance_of('1000', d), 'gcash', public.acct_balance_of('1010', d), 'bank', public.acct_balance_of('1020', d),
    'last', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc) from
              (select * from public.acct_balance_counts order by created_at desc limit 12) c), '[]'::jsonb));
end $function$;

create or replace function public.rpc_money_count(p_token uuid, p_date date, p_lines jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare a record; d date; x jsonb; acc text; code text; books numeric; cnt numeric; diff numeric; rs text; other text; v_txn uuid; n int := 0; out jsonb := '[]'::jsonb;
begin
  select * into a from public.acct_actor(p_token, 'owner');
  d := public.acct_need_date(coalesce(p_date, public.acct_today()));
  for x in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    acc := lower(coalesce(x->>'account',''));
    code := case acc when 'cash' then '1000' when 'gcash' then '1010' when 'bank' then '1020' end;
    if code is null then raise exception 'Unknown account %', acc; end if;
    if nullif(x->>'counted','') is null then continue; end if;
    cnt := round((x->>'counted')::numeric, 2);
    if cnt < 0 then raise exception 'The counted amount can''t be negative'; end if;
    books := round(public.acct_balance_of(code, d), 2);
    diff := round(cnt - books, 2);
    rs := lower(coalesce(x->>'reason','unknown'));
    if rs not in ('owner','fees','unknown') then rs := 'unknown'; end if;
    if rs = 'fees' and diff > 0 then rs := 'unknown'; end if;
    v_txn := null;
    if diff <> 0 then
      other := case rs when 'owner' then case when diff < 0 then '3200' else '3100' end
                       when 'fees' then '6600' else '6950' end;
      v_txn := public.acct_post(d, 'closing_variance',
        case acc when 'cash' then 'Cash count' when 'gcash' then 'GCash balance check' else 'Bank balance check' end
          ||' · '||case rs when 'owner' then case when diff < 0 then 'owner took' else 'owner added' end when 'fees' then 'fees' else 'unexplained' end,
        null, acc,
        case when diff > 0 then jsonb_build_array(public.acct_ln(code, diff, 0), public.acct_ln(other, 0, diff))
             else jsonb_build_array(public.acct_ln(other, -diff, 0), public.acct_ln(code, 0, -diff)) end,
        null, null, a.o_name, a.o_role, nullif(x->>'note',''));
    end if;
    insert into public.acct_balance_counts(count_date, account, books, counted, diff, reason, note, txn_id, counted_by, cafe_id)
    values (d, acc, books, cnt, diff, rs, nullif(x->>'note',''), v_txn, a.o_name, public.buhat_mugna_id());
    out := out || jsonb_build_object('account', acc, 'books', books, 'counted', cnt, 'diff', diff);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Enter at least one counted amount'; end if;
  return jsonb_build_object('ok', true, 'lines', out);
end $function$;

-- iPhone widget back to its old paid-from list
create or replace function public.phone_log_setup(p_key text)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare k public.phone_log_keys; v_cfg jsonb; v_cats jsonb; v_bag numeric; v_paid jsonb;
begin
  select * into k from public.phone_log_keys where key_hash = public.phone_log_hash(p_key) and revoked_at is null;
  if not found then return jsonb_build_object('ok', false, 'reply', 'This shortcut''s key doesn''t work. Ask the owner for a new one in Settings, iPhone expense widget.'); end if;
  select config into v_cfg from public.settings where cafe_id = k.cafe_id order by id limit 1;
  v_cats := coalesce(nullif(v_cfg->'expense_categories','[]'::jsonb),
    '["Supplies","Ingredients","Inventory","Utilities","Rent","Transportation","Repairs & Maintenance","Marketing","Internet / Load","Miscellaneous"]'::jsonb);
  v_bag := public.phone_log_bag_left(v_cfg);
  v_paid := '["Café cash"]'::jsonb
    || case when v_bag > 0 then jsonb_build_array('OPEX bag') else '[]'::jsonb end
    || '["Café GCash"]'::jsonb
    || case when k.partner_id is not null then '["My own money"]'::jsonb else '[]'::jsonb end;
  return jsonb_build_object('ok', true, 'name', k.name, 'categories', v_cats, 'paid', v_paid, 'bag_left', v_bag);
end $function$;

create or replace function public.phone_log_save(p_key text, p_what text, p_amount text, p_category text, p_paid text, p_supplier text DEFAULT ''::text, p_receipt_url text DEFAULT NULL::text, p_has_photo boolean DEFAULT false, p_dry boolean DEFAULT false)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare k public.phone_log_keys; v_cfg jsonb; v_cats text[]; v_amt numeric; v_what text := left(btrim(coalesce(p_what,'')),120);
        v_cat text; v_src text; v_bag boolean := false; v_left numeric; v_sup text := left(btrim(coalesce(p_supplier,'')),80);
        v_sh_id uuid; v_sh_day date; v_day date := (now() at time zone 'Asia/Manila')::date; v_id uuid; v_owner boolean; v_paid text := btrim(coalesce(p_paid,''));
begin
  select * into k from public.phone_log_keys where key_hash = public.phone_log_hash(p_key) and revoked_at is null;
  if not found then return jsonb_build_object('ok', false, 'reply', 'This shortcut''s key doesn''t work. Ask the owner for a new one in Settings, iPhone expense widget.'); end if;
  v_owner := k.partner_id is not null;
  if v_what = '' then return jsonb_build_object('ok', false, 'reply', 'Say what you bought, then try again.'); end if;
  begin
    v_amt := round(nullif(regexp_replace(coalesce(p_amount,''), '[^0-9.]', '', 'g'),'')::numeric, 2);
  exception when others then v_amt := null; end;
  if v_amt is null or v_amt <= 0 then return jsonb_build_object('ok', false, 'reply', 'Type the amount as a number, like 250, then try again.'); end if;
  if v_amt > 100000 then return jsonb_build_object('ok', false, 'reply', 'That amount looks too big. Log it in the café app instead.'); end if;

  select config into v_cfg from public.settings where cafe_id = k.cafe_id order by id limit 1;
  select coalesce(array_agg(x), '{}') into v_cats from jsonb_array_elements_text(coalesce(v_cfg->'expense_categories','[]'::jsonb)) x;
  if coalesce(array_length(v_cats,1),0) = 0 then
    v_cats := array['Supplies','Ingredients','Inventory','Utilities','Rent','Transportation','Repairs & Maintenance','Marketing','Internet / Load','Miscellaneous'];
  end if;
  select x into v_cat from unnest(v_cats) x where lower(x) = lower(btrim(coalesce(p_category,''))) limit 1;
  if v_cat is null then return jsonb_build_object('ok', false, 'reply', 'Pick a category from the list, then try again.'); end if;

  v_src := case lower(v_paid) when 'café cash' then 'Business' when 'cafe cash' then 'Business' when 'opex bag' then 'Bag'
                              when 'café gcash' then 'GCash' when 'cafe gcash' then 'GCash' when 'my own money' then 'Personal' end;
  if v_src is null then return jsonb_build_object('ok', false, 'reply', 'Pick how you paid from the list, then try again.'); end if;
  if v_src = 'Personal' and not v_owner then return jsonb_build_object('ok', false, 'reply', 'Only owners can log their own money. If you paid with yours, tell the owner so you get paid back.'); end if;
  if v_src = 'Bag' then
    v_bag := true; v_src := 'Business'; v_left := public.phone_log_bag_left(v_cfg);
    if v_amt > v_left + 0.001 then
      return jsonb_build_object('ok', false, 'reply', 'The OPEX bag only has ₱'||to_char(v_left,'FM999,999,990.00')||'. If part came from somewhere else, log the two parts one at a time.');
    end if;
  end if;

  if v_src = 'Business' and not v_bag then
    if v_owner or exists(select 1 from public.shifts where cafe_id = k.cafe_id and time_out is null
                           and (staff_id = k.staff_id or name = (select name from public.staff_roster where id = k.staff_id))) then
      select id, coalesce(business_date, shift_date, (time_in at time zone 'Asia/Manila')::date) into v_sh_id, v_sh_day
        from public.shifts where cafe_id = k.cafe_id and time_out is null order by time_in asc limit 1;
      if v_sh_id is not null then v_day := v_sh_day; end if;
    end if;
  end if;

  if p_dry then return jsonb_build_object('ok', true, 'dry', true); end if;

  insert into public.expenses(spent_at, supplier, description, category, amount, expense_type, source, status,
                              has_receipt, receipt_url, partner_id, cafe_id, needs_items, purchase_items, staff_id, staff_name, shift_id)
  values (v_day, v_sup,
          v_what||case when v_bag then ' · paid from the OPEX bag' else '' end||' ('||k.name||' · phone)',
          v_cat, v_amt, 'Consumables', v_src, case when v_owner then 'approved' else 'pending' end,
          case when p_has_photo and nullif(btrim(coalesce(p_receipt_url,'')),'') is not null then 'Yes' else 'No' end,
          nullif(btrim(coalesce(p_receipt_url,'')),''),
          case when v_src = 'Personal' then k.partner_id end,
          k.cafe_id, public.buhat_is_stock_category(v_cat), '[]'::jsonb,
          case when v_sh_id is not null then k.staff_id end, k.name, v_sh_id)
  returning id into v_id;

  if v_bag then
    update public.settings set config = jsonb_set(coalesce(config,'{}'::jsonb), '{opex_plan}',
        coalesce(config->'opex_plan','{}'::jsonb) || jsonb_build_object('used',
          coalesce(config->'opex_plan'->'used','[]'::jsonb) || jsonb_build_array(jsonb_build_object(
            'id', gen_random_uuid(), 'amount', v_amt, 'date', v_day, 'note', v_what, 'expense_id', v_id))))
     where id = (select id from public.settings where cafe_id = k.cafe_id order by id limit 1);
  end if;
  update public.phone_log_keys set last_used_at = now() where id = k.id;

  return jsonb_build_object('ok', true, 'expense_id', v_id,
    'reply', 'Saved: '||v_what||', ₱'||to_char(v_amt,'FM999,999,990.00')||', '||v_cat||', '||v_paid
      ||case when p_has_photo and p_receipt_url is not null then ', with the receipt photo.' when p_has_photo then '. The photo didn''t upload, so add it in the app.' else ', no receipt.' end
      ||case when not v_owner then ' It waits for the owner to approve.' else '' end
      ||case when public.buhat_is_stock_category(v_cat) then ' Add what was bought to stock in the app.' else '' end);
end $function$;

-- OPEX bag daily set-aside back to its old amount
update public.settings
   set config = jsonb_set(config, '{opex_plan,daily}',
         ((config->'opex_plan'->'daily') - 'amount_before' - 'off_since') || jsonb_build_object('amount', config->'opex_plan'->'daily'->'amount_before'))
 where cafe_id = public.buhat_mugna_id() and config->'opex_plan'->'daily' ? 'amount_before';

-- opening count alerts off (sent alerts stay in owner_nags)
drop function if exists public.rpc_count_check(uuid, date, numeric, numeric, text, numeric);

update public.acct_accounts set is_active = false where code = '1005';
-- only if the Safe was never used: put the two checks back exactly as they were
do $$ begin
  if not exists (select 1 from public.acct_transactions where payment_account = 'safe')
     and not exists (select 1 from public.acct_balance_counts where account = 'safe')
     and not exists (select 1 from public.acct_entries e join public.acct_accounts a on a.id = e.account_id where a.code = '1005') then
    alter table public.acct_transactions drop constraint acct_transactions_payment_account_check;
    alter table public.acct_transactions add constraint acct_transactions_payment_account_check check (payment_account = any (array['cash','gcash','bank','advance']));
    alter table public.acct_balance_counts drop constraint acct_balance_counts_account_check;
    alter table public.acct_balance_counts add constraint acct_balance_counts_account_check check (account = any (array['cash','gcash','bank']));
    delete from public.acct_accounts where code = '1005';
  end if;
end $$;
