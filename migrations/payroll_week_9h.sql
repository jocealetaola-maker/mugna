-- Mugnâ payroll: a shift is 9 hours including lunch (Cel, Dec 22 2026).
-- Paid time = clock-in to clock-out. Only time past 9 hours is overtime (still needs approval).
-- Short of 9 hours (beyond the grace minutes) is deducted as undertime. The planned start/end no
-- longer creates overtime or lateness. Rollback: run migrations/payroll_week_before_9h.sql.
CREATE OR REPLACE FUNCTION public.buhat_payroll_staff_week(p_staff uuid, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare st public.staff_roster; cfg jsonb := public.buhat_pay_settings(); d date; i int;
        sc record; tpl jsonb; v_type text; v_start time; v_end time; v_brk int; v_appr int; v_note text; v_src text;
        s_in timestamptz; s_out timestamptz; p_in timestamptz; p_out timestamptz; v_open boolean;
        plan_min numeric; hourly numeric; rate numeric := 0; allow numeric := 0; m numeric;
        late int; under int; ot_act int; ot_paid int; day_pay numeric; ded numeric; ot_pay numeric; prem numeric;
        days jsonb := '[]'::jsonb; t jsonb; now_l timestamp := now() at time zone 'Asia/Manila';
        tot_basic numeric := 0; tot_prem numeric := 0; tot_ot numeric := 0; tot_ded numeric := 0; tot_allow numeric := 0;
        n_worked int := 0; n_paid_off int := 0; m_late int := 0; m_under int := 0; m_ot int := 0; m_ot_pending int := 0;
        run record; adj numeric := 0; status text;
        shift_min int := coalesce(nullif(public.acct_cfg('pay_shift_minutes'),'')::int, 540); worked int;
begin
  select * into st from public.staff_roster where id = p_staff;
  if not found then return null; end if;
  rate := coalesce(st.daily_rate,0); allow := coalesce(st.daily_allowance,0);
  hourly := rate / greatest(shift_min/60.0, 1);
  for i in 0..6 loop
    d := p_start + i;
    select * into sc from public.staff_schedule where staff_id = p_staff and work_date = d;
    if found then
      v_type := sc.day_type; v_start := sc.start_time; v_end := sc.end_time; v_brk := sc.break_minutes;
      v_appr := sc.ot_approved_minutes; v_note := sc.note; v_src := 'calendar';
    else
      tpl := coalesce(st.work_schedule,'{}'::jsonb) -> lower(trim(to_char(d,'FMDay')));
      v_appr := null; v_note := null; v_brk := 0; v_src := 'weekly';
      if tpl is not null and coalesce((tpl->>'enabled')::boolean,false)
         and coalesce(tpl->>'start','') ~ '^\d{1,2}:\d{2}' and coalesce(tpl->>'end','') ~ '^\d{1,2}:\d{2}' then
        v_type := 'work'; v_start := (tpl->>'start')::time; v_end := (tpl->>'end')::time;
      else v_type := 'off'; v_start := null; v_end := null; end if;
    end if;
    if st.start_date is not null and d < st.start_date or st.end_date is not null and d > st.end_date then
      v_type := 'off'; v_start := null; v_end := null; v_note := coalesce(v_note, 'not employed yet / anymore');
    end if;

    -- planned window (only decides whether the day is a planned work day)
    p_in := null; p_out := null;
    if v_start is not null and v_end is not null then
      p_in := (d + v_start) at time zone 'Asia/Manila';
      p_out := (d + v_end) at time zone 'Asia/Manila'; if p_out <= p_in then p_out := p_out + interval '1 day'; end if;
    end if;

    -- what actually happened (all their shifts that business day)
    select min(s.time_in), max(s.time_out), bool_or(s.time_out is null)
      into s_in, s_out, v_open
      from public.shifts s
     where s.cafe_id = st.cafe_id and public.buhat_shift_owner_day(st.id, s.time_in, coalesce(s.business_date, (s.time_in at time zone 'Asia/Manila')::date)) = d
       and (s.staff_id = p_staff or (s.staff_id is null and s.name = st.name));
    if v_open then s_out := greatest(coalesce(s_out, s_in), s_in + make_interval(mins => shift_min)); end if;   -- still clocked in: count a full shift

    late := 0; under := 0; ot_act := 0; ot_paid := 0; day_pay := 0; ded := 0; ot_pay := 0; prem := 0;
    m := case v_type when 'off' then (cfg->>'rest')::numeric when 'special_holiday' then (cfg->>'special_holiday')::numeric
                     when 'regular_holiday' then (cfg->>'regular_holiday')::numeric else 1 end;
    if s_in is not null then
      n_worked := n_worked + 1;
      worked := greatest(0, floor(extract(epoch from s_out - s_in)/60))::int;
      ot_act := case when v_open then 0 else greatest(0, worked - shift_min) end;   -- only time past 9 hours
      if p_in is not null then
        under := greatest(0, shift_min - worked);                                  -- short of 9 hours
        if under <= (cfg->>'grace_min')::int then under := 0; end if;
        day_pay := rate;
      else
        -- worked on a day with no plan: paid for the hours worked (up to 9)
        day_pay := round(hourly * least(worked, shift_min)/60.0, 2);
      end if;
      ot_paid := least(ot_act, coalesce(v_appr, 0));
      prem := round(day_pay * (m - 1), 2);
      ded := round((late + under)/60.0 * hourly * m, 2);
      ot_pay := round(ot_paid/60.0 * hourly * case when v_type = 'work' then (cfg->>'ot_regular')::numeric else m * (cfg->>'ot_premium')::numeric end, 2);
      tot_allow := tot_allow + allow;
    elsif v_type in ('regular_holiday','paid_leave') and (p_in is not null or v_type = 'paid_leave') then
      day_pay := rate; n_paid_off := n_paid_off + 1;     -- paid even though not worked
    end if;
    tot_basic := tot_basic + day_pay; tot_prem := tot_prem + prem; tot_ot := tot_ot + ot_pay; tot_ded := tot_ded + ded;
    m_late := m_late + late; m_under := m_under + under; m_ot := m_ot + ot_paid;
    m_ot_pending := m_ot_pending + greatest(ot_act - ot_paid, 0) * (case when v_appr is null then 1 else 0 end);

    status := case when s_in is not null then case when v_open then 'on_shift' else 'worked' end
                   when v_type = 'regular_holiday' and p_in is not null then 'holiday_paid'
                   when v_type = 'paid_leave' then 'paid_leave'
                   when v_type = 'unpaid_leave' then 'unpaid_leave'
                   when v_type in ('off','special_holiday') or p_in is null then 'off'
                   when (d + v_start) > now_l then 'planned'
                   else 'absent' end;
    days := days || jsonb_build_object('date', d, 'type', v_type, 'source', v_src, 'status', status,
      'start', to_char(v_start,'HH24:MI'), 'end', to_char(v_end,'HH24:MI'), 'break', v_brk, 'note', v_note,
      'in', to_char(s_in at time zone 'Asia/Manila','HH24:MI'), 'out', case when v_open then null else to_char(s_out at time zone 'Asia/Manila','HH24:MI') end,
      'late', late, 'under', under, 'ot_actual', ot_act, 'ot_approved', v_appr, 'ot_paid', ot_paid,
      'worked', case when s_in is not null and not v_open then worked end, 'shift_min', shift_min,
      'pay', day_pay, 'premium', prem, 'ot_pay', ot_pay, 'deduction', ded, 'allowance', case when s_in is not null then allow else 0 end,
      'hourly', round(hourly,2), 'multiplier', m);
  end loop;

  select * into run from public.payroll_runs where staff_id = p_staff and week_start = p_start;
  if found then select coalesce(sum((x->>'amount')::numeric),0) into adj from jsonb_array_elements(coalesce(run.adjustments,'[]'::jsonb)) x; end if;
  return jsonb_build_object('staff_id', st.id, 'name', st.name, 'legal_name', st.legal_name, 'role', st.role_title,
    'daily_rate', rate, 'daily_allowance', allow, 'week_start', p_start, 'week_end', p_start + 6, 'days', days,
    'days_worked', n_worked, 'days_paid_off', n_paid_off, 'pay_rule', 'shift_9h',
    'late_minutes', m_late, 'under_minutes', m_under, 'ot_minutes', m_ot, 'ot_pending_minutes', m_ot_pending,
    'basic', round(tot_basic,2), 'premium', round(tot_prem,2), 'overtime', round(tot_ot,2), 'allowance', round(tot_allow,2),
    'deductions', round(tot_ded,2), 'adjustments', coalesce(run.adjustments,'[]'::jsonb), 'adjust_total', round(adj,2),
    'gross', round(tot_basic + tot_prem + tot_ot + tot_allow, 2),
    'net', round(greatest(tot_basic + tot_prem + tot_ot + tot_allow - tot_ded + adj, 0), 2),
    'run_id', run.id, 'run_status', coalesce(run.status, 'open'), 'paid_amount', run.amount_paid, 'paid_method', run.payment_method,
    'parts', coalesce((select jsonb_agg(jsonb_build_object('id', pp.id, 'amount', pp.amount, 'method', pp.method, 'paid_on', pp.paid_on, 'note', pp.note, 'paid_by', pp.paid_by) order by pp.paid_on, pp.created_at)
                        from public.payroll_payments pp where pp.run_id = run.id), '[]'::jsonb),
    'paid_total', coalesce((select sum(pp.amount) from public.payroll_payments pp where pp.run_id = run.id), 0), 'pay_split', run.pay_split,
    'paid_at', run.payout_date, 'paid_by', run.paid_by, 'payslip_sent_at', run.payslip_sent_at);
end $function$;
