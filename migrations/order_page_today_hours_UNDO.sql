-- Undo for order_page_today_hours.sql: the Dec 28 delivery_min version.
create or replace function public.order_page_online_cfg()
 returns jsonb language sql stable security definer set search_path to 'public','pg_temp' as $function$
  with s as (select coalesce(st.config->'online_orders','{}'::jsonb) oo from public.settings st
             where st.cafe_id = public.buhat_mugna_id() order by st.id limit 1),
  v as (select coalesce((select oo from s),'{}'::jsonb) oo)
  select jsonb_build_object(
    'enabled', coalesce((oo->>'enabled')::boolean, true),
    'open',  coalesce(nullif(oo->>'open',''),  '16:00'),
    'close', coalesce(nullif(oo->>'close',''), '09:00'),
    'delivery', coalesce((oo->>'delivery')::boolean, true) and coalesce(btrim(oo->>'gcash_number'),'') <> '',
    'gcash_number', nullif(btrim(coalesce(oo->>'gcash_number','')),''),
    'gcash_name',   nullif(btrim(coalesce(oo->>'gcash_name','')),''),
    'delivery_min', greatest(0, coalesce(case when oo->>'delivery_min' ~ '^[0-9]+(\.[0-9]+)?$' then (oo->>'delivery_min')::numeric end, 300))
  ) from v;
$function$;
