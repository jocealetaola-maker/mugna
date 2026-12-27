-- Applied to the live database Dec 28, 2026 about 1:00 AM Davao time (migration order_page_today_hours).
-- Tonight's hours (Dec 2026). config.online_orders.today = {date, open, close, closed} set from Sell by staff or an owner.
-- It applies only while date = the service day (Davao time minus 12 hours), then the usual hours come back by themselves.
-- Undo: migrations/order_page_today_hours_UNDO.sql
create or replace function public.order_page_online_cfg()
 returns jsonb language sql stable security definer set search_path to 'public','pg_temp' as $function$
  with s as (select coalesce(st.config->'online_orders','{}'::jsonb) oo from public.settings st
             where st.cafe_id = public.buhat_mugna_id() order by st.id limit 1),
  v as (select coalesce((select oo from s),'{}'::jsonb) oo),
  t as (select v.oo,
          case when jsonb_typeof(v.oo->'today') = 'object'
                and v.oo->'today'->>'date' = to_char((now() at time zone 'Asia/Manila') - interval '12 hours', 'YYYY-MM-DD')
               then v.oo->'today' end tt
        from v)
  select jsonb_build_object(
    'enabled', coalesce((oo->>'enabled')::boolean, true) and not coalesce((tt->>'closed')::boolean, false),
    'closed_tonight', coalesce((tt->>'closed')::boolean, false),
    'today', tt is not null,
    'open',  coalesce(case when tt->>'open'  ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then tt->>'open'  end, nullif(oo->>'open',''),  '16:00'),
    'close', coalesce(case when tt->>'close' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then tt->>'close' end, nullif(oo->>'close',''), '09:00'),
    'delivery', coalesce((oo->>'delivery')::boolean, true) and coalesce(btrim(oo->>'gcash_number'),'') <> '',
    'gcash_number', nullif(btrim(coalesce(oo->>'gcash_number','')),''),
    'gcash_name',   nullif(btrim(coalesce(oo->>'gcash_name','')),''),
    'delivery_min', greatest(0, coalesce(case when oo->>'delivery_min' ~ '^[0-9]+(\.[0-9]+)?$' then (oo->>'delivery_min')::numeric end, 300))
  ) from t;
$function$;
