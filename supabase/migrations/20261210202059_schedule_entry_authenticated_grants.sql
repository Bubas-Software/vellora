begin;

-- Policies already constrain which authenticated profiles can access shifts.
-- Grant the table privileges required for those RLS policies to be evaluated
-- by PostgREST and the Supabase client.
grant select, insert, update
  on table public.caregiver_schedule_entries
  to authenticated;

commit;
