-- Customer feedback from the online order page (order.html).
-- Logged-out customers can only ADD feedback for Mugnâ through this function.
-- They still can't read, change or delete feedback (the table's own rules are unchanged).
create or replace function public.order_page_feedback(p_rating int, p_comment text default null, p_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cafe uuid := buhat_mugna_id();
  v_comment text := nullif(left(btrim(coalesce(p_comment,'')), 500), '');
  v_name text := nullif(left(btrim(coalesce(p_name,'')), 40), '');
begin
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'Tap the stars to rate';
  end if;
  if (select count(*) from feedback where cafe_id = v_cafe and created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'Lots of feedback just now, please try again in a few minutes';
  end if;
  insert into feedback (rating, comment, name, cafe_id) values (p_rating, v_comment, v_name, v_cafe);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.order_page_feedback(int, text, text) from public;
grant execute on function public.order_page_feedback(int, text, text) to anon, authenticated;
