-- Undo owner_nags.sql: stops the reminders and removes everything it added.
select cron.unschedule('mugna-owner-nags');
drop function if exists public.rpc_push_test(uuid), public.rpc_owner_nag_done(uuid, uuid, text), public.rpc_owner_nag_get(uuid, uuid),
  public.rpc_owner_nags(uuid), public.rpc_push_unsubscribe(uuid, text), public.rpc_push_subscribe(uuid, jsonb, text, text), public.rpc_push_key(),
  public.buhat_push_result(text, text, boolean, int), public.buhat_push_due(text), public.buhat_nag_tick(timestamptz), public.buhat_push_kick(),
  public.buhat_nag_pay_text(uuid, date), public.buhat_nag_log_text(uuid, date), public.buhat_nag_set_aside_text(uuid, date);
drop table if exists public.owner_nags, public.push_subs;
delete from public.acct_config where key in ('push_secret','push_vapid_public','push_vapid_private','push_vapid_subject','owner_nags_on');
-- Quick pause instead: select public.acct_cfg_set('owner_nags_on','false');
