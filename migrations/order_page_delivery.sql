-- Online order page: pickup or delivery, opening hours, GCash upfront for delivery.
-- Settings live in settings.config.online_orders (edited by the owner in POS Settings > Online orders):
--   enabled (bool), open "HH:MM", close "HH:MM" (Davao time, may run past midnight),
--   delivery (bool), gcash_number, gcash_name.
-- Logged-out customers still can only read the menu and add a new order; nothing else.

create or replace function public.order_page_hours_ok(t time, o time, c time)
returns boolean language sql immutable as $$
  select case when o = c then true when o < c then t >= o and t < c else t >= o or t < c end;
$$;
revoke all on function public.order_page_hours_ok(time, time, time) from public;

create or replace function public.order_page_online_cfg()
returns jsonb language sql stable security definer set search_path to 'public','pg_temp' as $$
  with s as (select coalesce(st.config->'online_orders','{}'::jsonb) oo from public.settings st
             where st.cafe_id = public.buhat_mugna_id() order by st.id limit 1),
  v as (select coalesce((select oo from s),'{}'::jsonb) oo)
  select jsonb_build_object(
    'enabled', coalesce((oo->>'enabled')::boolean, true),
    'open',  coalesce(nullif(oo->>'open',''),  '16:00'),
    'close', coalesce(nullif(oo->>'close',''), '09:00'),
    'delivery', coalesce((oo->>'delivery')::boolean, true) and coalesce(btrim(oo->>'gcash_number'),'') <> '',
    'gcash_number', nullif(btrim(coalesce(oo->>'gcash_number','')),''),
    'gcash_name',   nullif(btrim(coalesce(oo->>'gcash_name','')),'')
  ) from v;
$$;
revoke all on function public.order_page_online_cfg() from public;

create or replace function public.order_page_menu()
returns jsonb
language sql stable security definer
set search_path to 'public','pg_temp'
as $$
  with c as (select public.buhat_mugna_id() as id),
  s as (select st.business_name, st.config from public.settings st, c where st.cafe_id = c.id order by st.id limit 1),
  o as (select public.order_page_online_cfg() as cfg)
  select jsonb_build_object(
    'business_name', (select business_name from s),
    'menu', coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'category',m.category,'price',m.price) order by m.name)
                      from public.menu m, c where m.cafe_id = c.id and m.active is not false), '[]'::jsonb),
    'addons', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'price',a.price,'categories',a.categories,'sort_order',a.sort_order))
                      from public.addons a, c where a.cafe_id = c.id and a.active), '[]'::jsonb),
    'menu_desc', coalesce((select config->'menu_desc' from s), '{}'::jsonb),
    'category_order', coalesce((select config->'category_order' from s), '[]'::jsonb),
    'category_colors', coalesce((select config->'category_colors' from s), '{}'::jsonb),
    'online', (select cfg from o) || jsonb_build_object(
        'now', to_char(now() at time zone 'Asia/Manila','HH24:MI'),
        'open_now', (select (cfg->>'enabled')::boolean and public.order_page_hours_ok((now() at time zone 'Asia/Manila')::time, (cfg->>'open')::time, (cfg->>'close')::time) from o))
  );
$$;

create or replace function public.order_page_place_v2(
  p_name text, p_pay text, p_items jsonb, p_phone text default null, p_note text default null,
  p_mode text default 'pickup', p_when text default 'asap', p_address text default null,
  p_landmark text default null, p_ref text default null)
returns jsonb
language plpgsql volatile security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_cafe  uuid := public.buhat_mugna_id();
  v_cfg   jsonb := public.order_page_online_cfg();
  v_now   time := (now() at time zone 'Asia/Manila')::time;
  v_name  text := left(btrim(coalesce(p_name,'')), 30);
  v_phone text := nullif(left(regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g'), 15), '');
  v_note  text := nullif(left(btrim(coalesce(p_note,'')), 140), '');
  v_deliv boolean := lower(coalesce(p_mode,'')) = 'delivery';
  v_when  text := lower(btrim(coalesce(p_when,'asap')));
  v_addr  text := nullif(left(btrim(coalesce(p_address,'')), 200), '');
  v_land  text := nullif(left(btrim(coalesce(p_landmark,'')), 120), '');
  v_ref   text := nullif(left(regexp_replace(coalesce(p_ref,''), '[^0-9A-Za-z]', '', 'g'), 30), '');
  v_gcash boolean;
  v_when_label text;
  v_items jsonb := '[]'::jsonb; v_total numeric := 0;
  r jsonb; m record; a record; v_qty int; v_unit numeric; v_ads jsonb; aid text; v_code text;
begin
  if not coalesce((v_cfg->>'enabled')::boolean, true)
     or not public.order_page_hours_ok(v_now, (v_cfg->>'open')::time, (v_cfg->>'close')::time) then
    raise exception 'Sorry, we''re not taking online orders right now'; end if;
  if v_name = '' then raise exception 'Please add your name'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then
    raise exception 'Your order looks empty'; end if;

  if v_when <> 'asap' then
    if v_when !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Please pick a time'; end if;
    if not public.order_page_hours_ok(v_when::time, (v_cfg->>'open')::time, (v_cfg->>'close')::time) then
      raise exception 'Please pick a time while we''re open'; end if;
    v_when_label := to_char(v_when::time, 'FMHH12:MI AM');
  else v_when_label := 'as soon as possible'; end if;

  if v_deliv then
    if not coalesce((v_cfg->>'delivery')::boolean, false) then raise exception 'Delivery isn''t available right now'; end if;
    if v_addr is null or length(v_addr) < 5 then raise exception 'Please add your delivery address'; end if;
    if v_phone is null or length(regexp_replace(v_phone,'[^0-9]','','g')) < 10 then raise exception 'Please add a mobile number the rider can call'; end if;
    if v_ref is null or length(v_ref) < 6 then raise exception 'Please add your GCash reference number'; end if;
    v_gcash := true;
  else
    v_gcash := lower(coalesce(p_pay,'')) = 'gcash';
  end if;

  if (select count(*) from public.parked_orders where cafe_id = v_cafe and label like 'Online:%' and created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'We are getting a lot of orders right now. Please try again in a few minutes.'; end if;

  for r in select value from jsonb_array_elements(p_items) loop
    select mm.id, mm.name, mm.category, mm.price into m from public.menu mm
      where mm.cafe_id = v_cafe and mm.id = (r->>'menu_id')::uuid and mm.active is not false;
    if not found then raise exception 'Something on your order is no longer on the menu'; end if;
    v_qty  := greatest(1, least(20, coalesce((r->>'qty')::int, 1)));
    v_unit := coalesce(m.price, 0); v_ads := '[]'::jsonb;
    for aid in select distinct jsonb_array_elements_text(case when jsonb_typeof(r->'addons') = 'array' then r->'addons' else '[]'::jsonb end) loop
      select ad.id, ad.name, ad.price into a from public.addons ad
        where ad.cafe_id = v_cafe and ad.id = aid::uuid and ad.active and m.category = any(ad.categories);
      if found then
        v_unit := v_unit + coalesce(a.price, 0);
        v_ads  := v_ads || jsonb_build_object('id', a.id, 'name', a.name, 'price', coalesce(a.price, 0));
      end if;
    end loop;
    v_items := v_items || jsonb_build_object('menu_id', m.id, 'name', m.name, 'price', v_unit, 'qty', v_qty, 'free', false, 'addons', v_ads);
    v_total := v_total + v_unit * v_qty;
  end loop;

  v_code := chr(65 + floor(random()*26)::int) || chr(65 + floor(random()*26)::int) || (10 + floor(random()*90)::int)::text;
  insert into public.parked_orders (cafe_id, label, customer_name, items, discount, tip, payment_method, note)
  values (v_cafe,
          'Online: ' || v_name || ' · ' || v_code || ' · ' || case when v_deliv then 'Delivery' else 'Pickup' end,
          v_name, v_items, 0, 0,
          case when v_gcash then 'GCash' else 'Cash' end,
          concat_ws(E'\n',
            'Online order ' || v_code,
            case when v_deliv then 'Delivery: ' else 'Pickup: ' end || v_when_label,
            case when v_deliv then 'Address: ' || v_addr end,
            case when v_deliv and v_land is not null then 'Landmark: ' || v_land end,
            case when v_phone is not null then 'Mobile: ' || v_phone end,
            case when v_deliv then 'GCash ref: ' || v_ref || ' (check it came in before sending)'
                 when v_gcash then 'Payment: says paid by GCash, check the receipt'
                 else 'Payment: will pay at the counter' end,
            case when v_deliv then 'Maxim fee: customer pays the rider' end,
            case when v_note is not null then 'Note: ' || v_note end));
  return jsonb_build_object('code', v_code, 'total', v_total, 'items', v_items,
    'pay', case when v_gcash then 'gcash' else 'counter' end,
    'mode', case when v_deliv then 'delivery' else 'pickup' end, 'when', v_when_label);
exception
  when invalid_text_representation then
    raise exception 'Something on your order is no longer on the menu';
end
$$;

revoke all on function public.order_page_place_v2(text,text,jsonb,text,text,text,text,text,text,text) from public;
grant execute on function public.order_page_place_v2(text,text,jsonb,text,text,text,text,text,text,text) to anon, authenticated;
