-- Phone Log expense (Dec 28, 2026): an iPhone Shortcut asks the questions and saves the expense.
-- Additive only: one new table, new functions. Nothing existing is changed.
-- Each person gets their own private key, made by an owner in Settings > iPhone expense widget.
-- Only the key's hash is stored. The edge function phone-log-expense calls phone_log_setup / phone_log_save
-- with the service role; anon and signed-in users can't call those two.

create table if not exists public.phone_log_keys(
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null default public.buhat_mugna_id(),
  name text not null,
  partner_id uuid references public.partners(id),
  staff_id uuid references public.staff_roster(id),
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  created_by text,
  last_used_at timestamptz,
  revoked_at timestamptz,
  constraint phone_log_keys_one_person check ((partner_id is null) <> (staff_id is null))
);
alter table public.phone_log_keys enable row level security;
revoke all on public.phone_log_keys from anon, authenticated;

create or replace function public.phone_log_hash(p_key text) returns text
language sql immutable set search_path to 'public','pg_temp'
as $$ select encode(sha256(convert_to(btrim(coalesce(p_key,'')),'UTF8')),'hex') $$;

-- owner: list keys
create or replace function public.rpc_phone_keys_list(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public','pg_temp'
as $$
declare a record;
begin
  select * into a from public.acct_actor(p_token, 'owner');
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',case when staff_id is not null then 'staff' else 'owner' end,
            'created_at',created_at,'created_by',created_by,'last_used_at',last_used_at) order by created_at desc)
          from public.phone_log_keys where cafe_id = public.buhat_mugna_id() and revoked_at is null), '[]'::jsonb);
end $$;

-- owner: make a key for one person (their older key stops working). The key is shown once.
create or replace function public.rpc_phone_key_make(p_token uuid, p_name text, p_partner uuid default null, p_staff uuid default null) returns jsonb
language plpgsql security definer set search_path to 'public','pg_temp'
as $$
declare a record; v_key text; v_id uuid; v_name text := left(btrim(coalesce(p_name,'')),40);
begin
  select * into a from public.acct_actor(p_token, 'owner');
  if (p_partner is null) = (p_staff is null) then raise exception 'Pick one person.'; end if;
  if p_partner is not null and not exists(select 1 from public.partners where id=p_partner and cafe_id=public.buhat_mugna_id()) then raise exception 'That owner is not in this café.'; end if;
  if p_staff is not null and not exists(select 1 from public.staff_roster where id=p_staff and cafe_id=public.buhat_mugna_id()) then raise exception 'That staff member is not in this café.'; end if;
  if v_name = '' then
    v_name := coalesce((select split_part(name,' ',1) from public.staff_roster where id=p_staff),'Owner');
  end if;
  update public.phone_log_keys set revoked_at = now()
   where revoked_at is null and cafe_id = public.buhat_mugna_id()
     and ((p_staff is not null and staff_id = p_staff) or (p_partner is not null and partner_id = p_partner and lower(name) = lower(v_name)));
  v_key := 'mlog_'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  insert into public.phone_log_keys(name, partner_id, staff_id, key_hash, created_by)
  values (v_name, p_partner, p_staff, public.phone_log_hash(v_key), a.o_name) returning id into v_id;
  return jsonb_build_object('id', v_id, 'name', v_name, 'key', v_key);
end $$;

-- owner: stop a key
create or replace function public.rpc_phone_key_revoke(p_token uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public','pg_temp'
as $$
declare a record;
begin
  select * into a from public.acct_actor(p_token, 'owner');
  update public.phone_log_keys set revoked_at = now() where id = p_id and cafe_id = public.buhat_mugna_id() and revoked_at is null;
  return jsonb_build_object('ok', found);
end $$;

-- service only: what the shortcut needs to ask (name, categories, ways to pay)
create or replace function public.phone_log_setup(p_key text) returns jsonb
language plpgsql security definer set search_path to 'public','pg_temp'
as $$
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
end $$;

create or replace function public.phone_log_bag_left(p_cfg jsonb) returns numeric
language sql immutable set search_path to 'public','pg_temp'
as $$
  select round(coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(coalesce(p_cfg->'opex_plan'->'saved','[]'::jsonb)) x),0)
             - coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(coalesce(p_cfg->'opex_plan'->'used','[]'::jsonb)) x),0), 2)
$$;

-- service only: check (p_dry) or save one expense, the same row the Log expense chat saves
create or replace function public.phone_log_save(p_key text, p_what text, p_amount text, p_category text, p_paid text,
  p_supplier text default '', p_receipt_url text default null, p_has_photo boolean default false, p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path to 'public','pg_temp'
as $$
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

  -- cash from the register belongs to the open shift (one register: the earliest open one)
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
end $$;

revoke all on function public.phone_log_setup(text) from public, anon, authenticated;
revoke all on function public.phone_log_save(text,text,text,text,text,text,text,boolean,boolean) from public, anon, authenticated;
grant execute on function public.phone_log_setup(text) to service_role;
grant execute on function public.phone_log_save(text,text,text,text,text,text,text,boolean,boolean) to service_role;
revoke all on function public.rpc_phone_keys_list(uuid) from public;
revoke all on function public.rpc_phone_key_make(uuid,text,uuid,uuid) from public;
revoke all on function public.rpc_phone_key_revoke(uuid,uuid) from public;
grant execute on function public.rpc_phone_keys_list(uuid) to anon, authenticated;
grant execute on function public.rpc_phone_key_make(uuid,text,uuid,uuid) to anon, authenticated;
grant execute on function public.rpc_phone_key_revoke(uuid,uuid) to anon, authenticated;
