begin;

create or replace function public.delete_caregiver_schedule_recurrence(
  p_schedule_entry_id uuid,
  p_delete_series boolean default false
)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  target_recurrence_group_id uuid;
  target_caregiver_assignment_id uuid;
  target_scheduled_date date;
  target_start_time time without time zone;
  target_end_time time without time zone;
  target_ends_next_day boolean;
  target_month_start date;
  target_month_end date;
  target_schedule_entry_ids uuid[];
  deleted_count integer := 0;
begin
  select entry.recurrence_group_id,
         entry.caregiver_assignment_id,
         entry.scheduled_date,
         entry.start_time,
         entry.end_time,
         entry.ends_next_day
    into target_recurrence_group_id,
         target_caregiver_assignment_id,
         target_scheduled_date,
         target_start_time,
         target_end_time,
         target_ends_next_day
  from public.caregiver_schedule_entries as entry
  where entry.id = p_schedule_entry_id
  for update;

  if not found then
    return 0;
  end if;

  if p_delete_series then
    if target_recurrence_group_id is null then
      target_month_start := pg_catalog.date_trunc('month', target_scheduled_date::timestamp)::date;
      target_month_end := (target_month_start + interval '1 month')::date;

      perform entry.id
      from public.caregiver_schedule_entries as entry
      where entry.recurrence_group_id is null
        and entry.caregiver_assignment_id = target_caregiver_assignment_id
        and entry.scheduled_date >= target_month_start
        and entry.scheduled_date < target_month_end
        and entry.start_time = target_start_time
        and entry.end_time = target_end_time
        and entry.ends_next_day = target_ends_next_day
      order by entry.id
      for update;

      select coalesce(pg_catalog.array_agg(entry.id order by entry.scheduled_date, entry.id), array[]::uuid[])
        into target_schedule_entry_ids
      from public.caregiver_schedule_entries as entry
      where entry.recurrence_group_id is null
        and entry.caregiver_assignment_id = target_caregiver_assignment_id
        and entry.scheduled_date >= target_month_start
        and entry.scheduled_date < target_month_end
        and entry.start_time = target_start_time
        and entry.end_time = target_end_time
        and entry.ends_next_day = target_ends_next_day;
    else
      perform entry.id
      from public.caregiver_schedule_entries as entry
      where entry.recurrence_group_id = target_recurrence_group_id
      order by entry.id
      for update;

      select coalesce(pg_catalog.array_agg(entry.id order by entry.scheduled_date, entry.id), array[]::uuid[])
        into target_schedule_entry_ids
      from public.caregiver_schedule_entries as entry
      where entry.recurrence_group_id = target_recurrence_group_id;
    end if;

    if exists (
      select 1
      from public.finance_expenses as expense
      where expense.caregiver_schedule_entry_id = any(target_schedule_entry_ids)
        and (expense.paid_on is not null or expense.caregiver_payroll_amount_overridden)
    ) then
      raise exception using
        errcode = 'P0001',
        message = 'SCHEDULE_RECURRENCE_HAS_PROTECTED_PAYROLL';
    end if;

    delete from public.finance_expenses as expense
    where expense.caregiver_schedule_entry_id = any(target_schedule_entry_ids)
      and expense.paid_on is null
      and not expense.caregiver_payroll_amount_overridden;

    delete from public.caregiver_schedule_entries as entry
    where entry.id = any(target_schedule_entry_ids);
  else
    if exists (
      select 1
      from public.finance_expenses as expense
      where expense.caregiver_schedule_entry_id = p_schedule_entry_id
        and (expense.paid_on is not null or expense.caregiver_payroll_amount_overridden)
    ) then
      raise exception using
        errcode = 'P0001',
        message = 'SCHEDULE_RECURRENCE_HAS_PROTECTED_PAYROLL';
    end if;

    delete from public.finance_expenses as expense
    where expense.caregiver_schedule_entry_id = p_schedule_entry_id
      and expense.paid_on is null
      and not expense.caregiver_payroll_amount_overridden;

    delete from public.caregiver_schedule_entries as entry
    where entry.id = p_schedule_entry_id;
  end if;

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke all on function public.delete_caregiver_schedule_recurrence(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.delete_caregiver_schedule_recurrence(uuid, boolean)
  to service_role;

commit;
