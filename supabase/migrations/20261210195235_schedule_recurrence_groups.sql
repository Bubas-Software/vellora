begin;

alter table public.caregiver_schedule_entries
  add column recurrence_group_id uuid;

create index caregiver_schedule_entries_recurrence_group_idx
  on public.caregiver_schedule_entries (recurrence_group_id);

create or replace function private.prevent_protected_schedule_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if exists (
    select 1
    from public.finance_expenses as expense
    where expense.caregiver_schedule_entry_id = old.id
      and (expense.paid_on is not null or expense.caregiver_payroll_amount_overridden)
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'SCHEDULE_RECURRENCE_HAS_PROTECTED_PAYROLL';
  end if;
  return old;
end;
$$;

drop trigger if exists caregiver_schedule_entries_protect_payroll_delete
  on public.caregiver_schedule_entries;
create trigger caregiver_schedule_entries_protect_payroll_delete
before delete on public.caregiver_schedule_entries
for each row execute function private.prevent_protected_schedule_delete();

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
  deleted_count integer := 0;
begin
  select entry.recurrence_group_id
    into target_recurrence_group_id
  from public.caregiver_schedule_entries as entry
  where entry.id = p_schedule_entry_id
  for update;

  if not found then
    return 0;
  end if;

  if p_delete_series and target_recurrence_group_id is null then
    raise exception using
      errcode = 'P0001',
      message = 'SCHEDULE_RECURRENCE_NOT_FOUND';
  end if;

  if p_delete_series then
    perform entry.id
    from public.caregiver_schedule_entries as entry
    where entry.recurrence_group_id = target_recurrence_group_id
    order by entry.id
    for update;

    if exists (
      select 1
      from public.finance_expenses as expense
      join public.caregiver_schedule_entries as entry
        on entry.id = expense.caregiver_schedule_entry_id
      where entry.recurrence_group_id = target_recurrence_group_id
        and (expense.paid_on is not null or expense.caregiver_payroll_amount_overridden)
    ) then
      raise exception using
        errcode = 'P0001',
        message = 'SCHEDULE_RECURRENCE_HAS_PROTECTED_PAYROLL';
    end if;

    delete from public.finance_expenses as expense
    using public.caregiver_schedule_entries as entry
    where entry.recurrence_group_id = target_recurrence_group_id
      and expense.caregiver_schedule_entry_id = entry.id
      and expense.paid_on is null
      and not expense.caregiver_payroll_amount_overridden;

    delete from public.caregiver_schedule_entries as entry
    where entry.recurrence_group_id = target_recurrence_group_id;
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
revoke all on function private.prevent_protected_schedule_delete()
  from public, anon, authenticated;
grant execute on function private.prevent_protected_schedule_delete()
  to service_role;

commit;
