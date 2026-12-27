-- Undo phone_log.sql (also delete the edge function phone-log-expense)
drop function if exists public.phone_log_save(text,text,text,text,text,text,text,boolean,boolean);
drop function if exists public.phone_log_setup(text);
drop function if exists public.phone_log_bag_left(jsonb);
drop function if exists public.rpc_phone_key_revoke(uuid,uuid);
drop function if exists public.rpc_phone_key_make(uuid,text,uuid,uuid);
drop function if exists public.rpc_phone_keys_list(uuid);
drop function if exists public.phone_log_hash(text);
drop table if exists public.phone_log_keys;
