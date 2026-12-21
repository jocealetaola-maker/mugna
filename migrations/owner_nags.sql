-- Owner phone reminders (Mugnâ, Dec 2026). Additive only: 2 new tables, new functions, 1 new cron job.
-- Lock-screen notifications on the owners' phones (POS app added to the Home Screen), sent again every
-- 30 minutes until someone taps Done, for up to 24 hours:
--   * right after closing (last clock-out of the night, or a saved closing): what to set aside, in order
--     stock, salary, rent and utilities, owner pay; and "Did you log expenses or cash out today?"
--   * Saturday night (payday time, 8 PM Manila): send the staff their pay.
-- Sending is done by the edge function owner-push (web push needs signing that Postgres can't do).
-- Undo: see owner_nags_undo.sql.

create table if not exists public.push_subs (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null,
  person text,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fail_count int not null default 0
);
alter table public.push_subs enable row level security;

create table if not exists public.owner_nags (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null,
  kind text not null,                 -- set_aside | log_check | pay_staff | test
  for_day date not null,
  title text not null,
  body text not null,
  done_key uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  stop_at timestamptz not null default now() + interval '24 hours',
  last_sent_at timestamptz,
  sends int not null default 0,
  done_at timestamptz,
  done_by text,
  unique (cafe_id, kind, for_day)
);
alter table public.owner_nags enable row level security;

-- What to set aside for one business day, in Cel's order. Parts can be set in settings.config.opex_plan.daily.parts
-- ({"stock":..,"salary":..,"rent_utilities":..,"owner":..}); otherwise salary = staff daily rates,
-- rent and utilities 462, owner pay 580, stock = the rest of the daily amount.
create or replace function public.buhat_nag_set_aside_text(p_cafe uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path to 'public','pg_temp' as $$
declare c jsonb; d jsonb; amt numeric; v_days int[]; parts jsonb; sal numeric; ru numeric; own numeric; stock numeric;
        carry numeric := 0; f text := 'FM999,999,990'; body text;
begin
  select config into c from public.settings where cafe_id = p_cafe order by id limit 1;
  d := c->'opex_plan'->'daily';
  amt := coalesce(nullif(d->>'amount','')::numeric, 0);
  if amt <= 0 then return null; end if;
  if jsonb_typeof(d->'days') = 'array' then
    select array_agg(x::int) into v_days from jsonb_array_elements_text(d->'days') x;
  end if;
  if not (extract(dow from p_day)::int = any(coalesce(v_days, array[1,2,3,4,5,6]))) then return null; end if;
  if coalesce(d->>'start','') ~ '^\d{4}-\d{2}-\d{2}$' and p_day < (d->>'start')::date then return null; end if;
  parts := coalesce(d->'parts', '{}'::jsonb);
  sal := coalesce(nullif(parts->>'salary','')::numeric,
         (select coalesce(sum(r.daily_rate),0) from public.staff_roster r where r.cafe_id = p_cafe and coalesce(btrim(r.name),'') <> ''
             and (r.end_date is null or r.end_date >= p_day) and (r.start_date is null or r.start_date <= p_day)));
  ru := coalesce(nullif(parts->>'rent_utilities','')::numeric, 462);
  own := coalesce(nullif(parts->>'owner','')::numeric, 580);
  stock := coalesce(nullif(parts->>'stock','')::numeric, greatest(amt - sal - ru - own, 0));
  select coalesce(max((x->>'bag_carry')::numeric), 0) into carry
    from jsonb_array_elements(coalesce(c->'money_log','[]'::jsonb)) x
   where x->>'kind' = 'closing' and x->>'day' = p_day::text;
  body := '1. Stock: ₱'||to_char(stock,f)
       ||E'\n2. Salary: ₱'||to_char(sal,f)
       ||E'\n3. Rent and utilities: ₱'||to_char(ru,f)
       ||case when own > 0 then E'\n4. Owner pay: ₱'||to_char(own,f) else '' end
       ||case when carry > 0 then E'\nPlus ₱'||to_char(carry,f)||' still owed from earlier nights' else '' end
       ||E'\nTap here, then Done once it''s set aside.';
  return jsonb_build_object('title', 'Set aside ₱'||to_char(stock+sal+ru+own+carry, f)||' from '||to_char(p_day,'FMDy FMMon FMDD')||'''s sales',
                            'body', body);
end $$;

create or replace function public.buhat_nag_log_text(p_cafe uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path to 'public','pg_temp' as $$
declare n int; tot numeric; v_from timestamptz;
begin
  select min(time_in) into v_from from public.shifts where cafe_id = p_cafe and business_date = p_day;
  v_from := coalesce(v_from, (p_day + time '12:00') at time zone 'Asia/Manila');
  select count(*), coalesce(sum(amount),0) into n, tot from public.expenses
   where cafe_id = p_cafe and created_at >= v_from - interval '2 hours' and created_at < v_from + interval '20 hours';
  return jsonb_build_object('title', 'Did you log expenses or cash out today?',
    'body', case when n = 0 then 'Nothing is logged for '||to_char(p_day,'FMDy FMMon FMDD')||' yet.'
                 else n||' logged so far for '||to_char(p_day,'FMDy FMMon FMDD')||', ₱'||to_char(tot,'FM999,999,990')||' in all.' end
            ||E'\nLog anything spent or taken out of the drawer or GCash, then tap Done.');
end $$;

create or replace function public.buhat_nag_pay_text(p_cafe uuid, p_ws date)
returns jsonb language plpgsql stable security definer set search_path to 'public','pg_temp' as $$
declare r record; w jsonb; owe numeric; tot numeric := 0; n int := 0; first_name text; lines text := ''; f text := 'FM999,999,990.00';
begin
  for r in select id from public.staff_roster where cafe_id = p_cafe and coalesce(btrim(name),'') <> ''
             and (end_date is null or end_date >= p_ws) and (start_date is null or start_date <= p_ws + 6) order by name loop
    w := public.buhat_payroll_staff_week(r.id, p_ws);
    if lower(coalesce(w->>'run_status','')) = 'paid' then continue; end if;
    owe := (w->>'net')::numeric - coalesce((w->>'paid_total')::numeric, 0);
    if owe <= 0 then continue; end if;
    n := n + 1; tot := tot + owe; first_name := split_part(btrim(w->>'name'),' ',1);
    lines := lines||E'\n'||(w->>'name')||': ₱'||to_char(owe,f)
          ||case when (w->>'ot_pending_minutes')::int > 0 then ' ('||(w->>'ot_pending_minutes')||' min overtime not approved yet)' else '' end;
  end loop;
  if n = 0 then return null; end if;
  return jsonb_build_object('title', case when n = 1 then 'Send '||first_name||'''s pay: ₱'||to_char(tot,f) else 'Send the salaries: ₱'||to_char(tot,f) end,
    'body', 'For '||to_char(p_ws,'FMMon FMDD')||' to '||to_char(p_ws+6,'FMMon FMDD')||'.'||case when n > 1 then lines else '' end
            ||E'\nTap here, then Done once it''s sent.');
end $$;

-- Wakes the edge function that sends the notifications.
create or replace function public.buhat_push_kick()
returns bigint language plpgsql security definer set search_path to 'public','extensions','pg_temp' as $$
declare v_secret text := public.acct_cfg('push_secret');
begin
  if coalesce(v_secret,'') = '' then return null; end if;
  return net.http_post(url := 'https://vnztvasfojliizflrnix.supabase.co/functions/v1/owner-push',
    body := '{}'::jsonb, headers := jsonb_build_object('Content-Type','application/json','x-nag-secret', v_secret));
end $$;

-- Every 5 minutes: make tonight's reminders after closing, Saturday's pay reminder, and send what's due.
create or replace function public.buhat_nag_tick(p_now timestamptz default now())
returns int language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_cafe uuid := public.buhat_mugna_id(); now_l timestamp := p_now at time zone 'Asia/Manila'; d date; t jsonb; n int := 0;
        v_ws date;
begin
  if coalesce(public.acct_cfg('owner_nags_on'),'true') <> 'true' then return 0; end if;
  -- 1. closing: the last clock-out of a business day (nobody else still clocked in), or a saved closing
  for d in
    select s.business_date from public.shifts s
     where s.cafe_id = v_cafe and s.time_out > p_now - interval '6 hours' and s.time_out <= p_now and s.business_date >= (now_l::date - 2)
       and not exists (select 1 from public.shifts o where o.cafe_id = v_cafe and o.time_out is null and o.time_in > p_now - interval '14 hours')
    union
    select (x->>'day')::date from public.settings st, jsonb_array_elements(coalesce(st.config->'money_log','[]'::jsonb)) x
     where st.cafe_id = v_cafe and x->>'kind' = 'closing' and coalesce(x->>'at','') > to_char((p_now - interval '6 hours') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI')
       and coalesce(x->>'day','') ~ '^\d{4}-\d{2}-\d{2}$'
  loop
    if not exists (select 1 from public.owner_nags where cafe_id = v_cafe and kind = 'log_check' and for_day = d) then
      t := public.buhat_nag_set_aside_text(v_cafe, d);
      if t is not null then
        insert into public.owner_nags(cafe_id, kind, for_day, title, body) values (v_cafe, 'set_aside', d, t->>'title', t->>'body')
        on conflict (cafe_id, kind, for_day) do nothing;
        n := n + 1;
      end if;
      t := public.buhat_nag_log_text(v_cafe, d);
      insert into public.owner_nags(cafe_id, kind, for_day, title, body) values (v_cafe, 'log_check', d, t->>'title', t->>'body')
      on conflict (cafe_id, kind, for_day) do nothing;
      n := n + 1;
    end if;
  end loop;
  -- 2. Saturday night: send the staff their pay
  if extract(dow from now_l) = 6 and now_l::time >= coalesce(nullif(public.acct_cfg('payday_time'),''),'20:00')::time
     and not exists (select 1 from public.owner_nags where cafe_id = v_cafe and kind = 'pay_staff' and for_day = now_l::date) then
    v_ws := public.buhat_week_start(now_l::date);
    t := public.buhat_nag_pay_text(v_cafe, v_ws);
    if t is not null then
      insert into public.owner_nags(cafe_id, kind, for_day, title, body) values (v_cafe, 'pay_staff', now_l::date, t->>'title', t->>'body')
      on conflict (cafe_id, kind, for_day) do nothing;
      n := n + 1;
    end if;
  end if;
  -- 3. anything due? (never sent, or last sent 30 minutes ago, not done, not past its 24 hours)
  if exists (select 1 from public.owner_nags g where g.cafe_id = v_cafe and g.done_at is null and p_now < g.stop_at
               and (g.last_sent_at is null or g.last_sent_at <= p_now - interval '29 minutes'))
     and exists (select 1 from public.push_subs where cafe_id = v_cafe) then
    perform public.buhat_push_kick();
  end if;
  return n;
end $$;

-- For the edge function only: what to send now, to whom, and the signing keys. Marks them as sent.
create or replace function public.buhat_push_due(p_secret text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_cafe uuid := public.buhat_mugna_id(); nags jsonb;
begin
  if coalesce(public.acct_cfg('push_secret'),'') = '' or p_secret is distinct from public.acct_cfg('push_secret') then
    raise exception 'forbidden';
  end if;
  with due as (
    update public.owner_nags g set last_sent_at = now(), sends = g.sends + 1
     where g.id in (select id from public.owner_nags where cafe_id = v_cafe and done_at is null and now() < stop_at
                      and (last_sent_at is null or last_sent_at <= now() - interval '29 minutes') for update skip locked)
    returning g.id, g.kind, g.title, g.body, g.done_key, g.sends, g.created_at)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'title', title, 'body', body, 'key', done_key, 'sends', sends) order by created_at), '[]'::jsonb)
    into nags from due;
  return jsonb_build_object(
    'vapid', jsonb_build_object('public', public.acct_cfg('push_vapid_public'), 'private', public.acct_cfg('push_vapid_private'),
                                'subject', coalesce(nullif(public.acct_cfg('push_vapid_subject'),''), 'https://cafe.buhat.co')),
    'nags', nags,
    'subs', case when jsonb_array_length(nags) = 0 then '[]'::jsonb else
      coalesce((select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)) from public.push_subs where cafe_id = v_cafe), '[]'::jsonb) end);
end $$;

create or replace function public.buhat_push_result(p_secret text, p_endpoint text, p_ok boolean, p_status int)
returns void language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  if coalesce(public.acct_cfg('push_secret'),'') = '' or p_secret is distinct from public.acct_cfg('push_secret') then raise exception 'forbidden'; end if;
  if p_ok then update public.push_subs set last_ok_at = now(), fail_count = 0 where endpoint = p_endpoint;
  elsif p_status in (404, 410) then delete from public.push_subs where endpoint = p_endpoint;   -- phone turned it off
  else update public.push_subs set fail_count = fail_count + 1 where endpoint = p_endpoint; end if;
end $$;

-- App side ---------------------------------------------------------------------------------------
create or replace function public.rpc_push_key()
returns text language sql stable security definer set search_path to 'public','pg_temp' as $$ select public.acct_cfg('push_vapid_public') $$;

create or replace function public.rpc_push_subscribe(p_token uuid, p_sub jsonb, p_person text, p_ua text default null)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare a record; v_cafe uuid;
begin
  select * into a from public.acct_actor_any(p_token, 'owner');
  v_cafe := coalesce(a.o_cafe, public.buhat_mugna_id());
  if coalesce(p_sub->>'endpoint','') !~ '^https://' or coalesce(p_sub->'keys'->>'p256dh','') = '' or coalesce(p_sub->'keys'->>'auth','') = '' then
    raise exception 'That phone didn''t give a usable subscription. Try again.';
  end if;
  insert into public.push_subs(cafe_id, person, endpoint, p256dh, auth, user_agent)
  values (v_cafe, nullif(btrim(coalesce(p_person, a.o_name)),''), p_sub->>'endpoint', p_sub->'keys'->>'p256dh', p_sub->'keys'->>'auth', left(p_ua, 300))
  on conflict (endpoint) do update set person = excluded.person, p256dh = excluded.p256dh, auth = excluded.auth,
     user_agent = excluded.user_agent, cafe_id = excluded.cafe_id, fail_count = 0;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rpc_push_unsubscribe(p_token uuid, p_endpoint text)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare a record;
begin
  select * into a from public.acct_actor_any(p_token, 'owner');
  delete from public.push_subs where endpoint = p_endpoint;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rpc_owner_nags(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare a record; v_cafe uuid;
begin
  select * into a from public.acct_actor_any(p_token, 'owner');
  v_cafe := coalesce(a.o_cafe, public.buhat_mugna_id());
  return jsonb_build_object(
    'open', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'key', done_key, 'kind', kind, 'for_day', for_day, 'title', title, 'body', body,
                       'sends', sends, 'last_sent_at', last_sent_at, 'stop_at', stop_at) order by created_at desc)
                      from public.owner_nags where cafe_id = v_cafe and done_at is null and created_at > now() - interval '3 days'), '[]'::jsonb),
    'recent_done', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'title', title, 'done_at', done_at, 'done_by', done_by) order by done_at desc)
                      from (select * from public.owner_nags where cafe_id = v_cafe and done_at > now() - interval '3 days' order by done_at desc limit 8) q), '[]'::jsonb),
    'phones', coalesce((select jsonb_agg(jsonb_build_object('person', person, 'endpoint', endpoint, 'since', created_at, 'last_ok_at', last_ok_at) order by created_at)
                      from public.push_subs where cafe_id = v_cafe), '[]'::jsonb),
    'ready', coalesce(public.acct_cfg('push_vapid_public'),'') <> '');
end $$;

-- Opening a notification needs no sign-in: the link carries the reminder's own key.
create or replace function public.rpc_owner_nag_get(p_id uuid, p_key uuid)
returns jsonb language sql stable security definer set search_path to 'public','pg_temp' as $$
  select jsonb_build_object('id', id, 'kind', kind, 'for_day', for_day, 'title', title, 'body', body, 'done_at', done_at, 'done_by', done_by)
    from public.owner_nags where id = p_id and done_key = p_key
$$;

create or replace function public.rpc_owner_nag_done(p_id uuid, p_key uuid, p_by text default null)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare g public.owner_nags;
begin
  select * into g from public.owner_nags where id = p_id and done_key = p_key;
  if not found then raise exception 'That reminder isn''t there any more.'; end if;
  update public.owner_nags set done_at = now(), done_by = left(nullif(btrim(p_by),''), 60)
   where cafe_id = g.cafe_id and kind = g.kind and done_at is null and created_at <= g.created_at;   -- older ones of the same kind too
  return jsonb_build_object('ok', true);
end $$;

-- "Send a test" from the app.
create or replace function public.rpc_push_test(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare a record; v_cafe uuid;
begin
  select * into a from public.acct_actor_any(p_token, 'owner');
  v_cafe := coalesce(a.o_cafe, public.buhat_mugna_id());
  insert into public.owner_nags(cafe_id, kind, for_day, title, body, stop_at)
  values (v_cafe, 'test', public.acct_today(), 'Test reminder from the café app', E'If you can read this on the lock screen, reminders work.\nTap here, then Done.', now() + interval '1 hour')
  on conflict (cafe_id, kind, for_day) do update set done_at = null, done_by = null, last_sent_at = null, sends = 0,
     created_at = now(), stop_at = now() + interval '1 hour', done_key = gen_random_uuid();
  perform public.buhat_push_kick();
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.buhat_push_due(text) from public, anon, authenticated;
revoke all on function public.buhat_push_result(text, text, boolean, int) from public, anon, authenticated;
revoke all on function public.buhat_push_kick() from public, anon, authenticated;
revoke all on function public.buhat_nag_tick(timestamptz) from public, anon, authenticated;
revoke all on function public.buhat_nag_set_aside_text(uuid, date) from public, anon, authenticated;
revoke all on function public.buhat_nag_log_text(uuid, date) from public, anon, authenticated;
revoke all on function public.buhat_nag_pay_text(uuid, date) from public, anon, authenticated;
grant execute on function public.buhat_push_due(text), public.buhat_push_result(text, text, boolean, int) to service_role;

select cron.schedule('mugna-owner-nags', '*/5 * * * *', 'select public.buhat_nag_tick()');
