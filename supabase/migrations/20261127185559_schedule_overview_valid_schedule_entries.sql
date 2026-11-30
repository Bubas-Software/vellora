-- Match the global overview against the same eligibility rules used by the
-- per-patient schedule endpoint when deciding whether an entry fills a slot.
create or replace function public.list_schedule_contract_overview(
  p_start_date date,
  p_end_date_exclusive date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  local_today date := pg_catalog.timezone('America/Sao_Paulo', pg_catalog.statement_timestamp())::date;
  result jsonb;
begin
  if not (
    coalesce((select private.is_admin()), false)
    or coalesce((select private.is_coordinator()), false)
  ) then
    raise exception using errcode = '42501', message = 'ADMIN_ACCESS_REQUIRED';
  end if;
  if p_start_date is null or p_end_date_exclusive is null
     or p_end_date_exclusive <= p_start_date
     or p_end_date_exclusive - p_start_date > 62 then
    raise exception using errcode = '22023', message = 'SHIFT_DATE_RANGE_INVALID';
  end if;

  with configured_days as (
    select configured.id as contract_shift_id,
           patient.id as patient_id,
           patient.name as patient_name,
           patient.status as patient_status,
           calendar_day.day::date as scheduled_date,
           configured.profession,
           configured.start_time,
           configured.end_time,
           configured.ends_next_day
    from public.family_patient_contract_shifts as configured
    join public.patients as patient on patient.id = configured.patient_id
    cross join lateral pg_catalog.generate_series(
      greatest(configured.valid_from, p_start_date)::timestamp,
      least(coalesce(configured.valid_to, p_end_date_exclusive - 1), p_end_date_exclusive - 1)::timestamp,
      interval '1 day'
    ) as calendar_day(day)
    where configured.valid_from < p_end_date_exclusive
      and (configured.valid_to is null or configured.valid_to >= p_start_date)
      and extract(dow from calendar_day.day)::smallint = any(configured.weekdays)
      and (patient.status <> 'inativo' or calendar_day.day::date <= local_today)
  ), slots as (
    select configured_days.*,
           exists (
             select 1
             from public.caregiver_schedule_entries as scheduled
             join public.caregiver_assignments as assignment
               on assignment.id = scheduled.caregiver_assignment_id
             where assignment.patient_id = configured_days.patient_id
               and scheduled.scheduled_date = configured_days.scheduled_date
               and scheduled.profession = configured_days.profession
               and scheduled.start_time = configured_days.start_time
               and scheduled.end_time = configured_days.end_time
               and scheduled.ends_next_day = configured_days.ends_next_day
               and (
                 scheduled.scheduled_date <= local_today
                 or (
                   configured_days.patient_status = 'ativo'
                   and assignment.active
                   and (assignment.end_date is null or scheduled.scheduled_date <= assignment.end_date)
                 )
               )
           ) as filled
    from configured_days
  )
  select pg_catalog.jsonb_build_object(
    'expected_count', count(*),
    'pending_count', count(*) filter (where not slots.filled),
    'pending_shifts', coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'contract_shift_id', slots.contract_shift_id,
          'patient_id', slots.patient_id,
          'patient_name', slots.patient_name,
          'scheduled_date', slots.scheduled_date,
          'profession', slots.profession,
          'start_time', pg_catalog.to_char(slots.start_time, 'HH24:MI'),
          'end_time', pg_catalog.to_char(slots.end_time, 'HH24:MI'),
          'ends_next_day', slots.ends_next_day
        ) order by slots.scheduled_date, slots.patient_name, slots.start_time, slots.profession
      ) filter (where not slots.filled),
      '[]'::jsonb
    )
  ) into result
  from slots;

  return result;
end;
$$;

revoke all on function public.list_schedule_contract_overview(date, date) from public, anon;
grant execute on function public.list_schedule_contract_overview(date, date) to authenticated, service_role;
