-- Online order page (order.html) for Mugnâ, for customers who are not logged in.
-- Two narrow functions, both fixed to Mugnâ's café:
--   order_page_menu()  : read the active menu, add-ons, drink descriptions, category order and colours.
--   order_page_place() : add one new order to Mugnâ's parked orders (shows on Sell like a self-serve order).
-- Prices are worked out on the server from the menu, so a customer can't change them.
-- Nothing else is readable or writable by logged-out visitors.

create or replace function public.order_page_menu()
returns jsonb
language sql stable security definer
set search_path to 'public','pg_temp'
as $$
  with c as (select public.buhat_mugna_id() as id),
  s as (select st.business_name, st.config from public.settings st, c where st.cafe_id = c.id order by st.id limit 1)
  select jsonb_build_object(
    'business_name', (select business_name from s),
    'menu', coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'category',m.category,'price',m.price) order by m.name)
                      from public.menu m, c where m.cafe_id = c.id and m.active is not false), '[]'::jsonb),
    'addons', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'price',a.price,'categories',a.categories,'sort_order',a.sort_order))
                      from public.addons a, c where a.cafe_id = c.id and a.active), '[]'::jsonb),
    'menu_desc', coalesce((select config->'menu_desc' from s), '{}'::jsonb),
    'category_order', coalesce((select config->'category_order' from s), '[]'::jsonb),
    'category_colors', coalesce((select config->'category_colors' from s), '{}'::jsonb)
  );
$$;

create or replace function public.order_page_place(p_name text, p_pay text, p_items jsonb, p_phone text default null, p_note text default null)
returns jsonb
language plpgsql volatile security definer
set search_path to 'public','pg_temp'
as $$
declare
  v_cafe  uuid := public.buhat_mugna_id();
  v_name  text := left(btrim(coalesce(p_name,'')), 30);
  v_phone text := nullif(left(regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g'), 15), '');
  v_note  text := nullif(left(btrim(coalesce(p_note,'')), 140), '');
  v_gcash boolean := lower(coalesce(p_pay,'')) = 'gcash';
  v_items jsonb := '[]'::jsonb; v_total numeric := 0;
  r jsonb; m record; a record; v_qty int; v_unit numeric; v_ads jsonb; aid text; v_code text;
begin
  if v_name = '' then raise exception 'Please add your name'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then
    raise exception 'Your order looks empty'; end if;
  if (select count(*) from public.parked_orders where cafe_id = v_cafe and label like 'Online:%' and created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'We are getting a lot of orders right now. Please order at the counter.'; end if;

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
  values (v_cafe, 'Online: ' || v_name || ' · ' || v_code, v_name, v_items, 0, 0,
          case when v_gcash then 'GCash' else 'Cash' end,
          concat_ws(' · ', 'Online order ' || v_code,
                    case when v_gcash then 'says paid by GCash, check the receipt' else 'will pay at the counter' end,
                    case when v_phone is not null then 'mobile ' || v_phone end,
                    v_note));
  return jsonb_build_object('code', v_code, 'total', v_total, 'items', v_items, 'pay', case when v_gcash then 'gcash' else 'counter' end);
exception
  when invalid_text_representation then raise exception 'Something on your order is no longer on the menu';
end
$$;

revoke all on function public.order_page_menu() from public;
revoke all on function public.order_page_place(text, text, jsonb, text, text) from public;
grant execute on function public.order_page_menu() to anon, authenticated;
grant execute on function public.order_page_place(text, text, jsonb, text, text) to anon, authenticated;
