-- Storage bucket for citizen-submitted pollution photos, used by
-- supabase/functions/citizen-report/index.ts.

insert into storage.buckets (id, name, public)
values ('pollution-reports', 'pollution-reports', true)
on conflict (id) do nothing;

-- Public read (photos are shown on the dashboard). Writes only happen
-- through the citizen-report Edge Function using the service role key,
-- which bypasses storage policies entirely, so no insert policy is
-- defined here for anon/authenticated roles.
create policy "pollution report photos are publicly readable"
  on storage.objects for select
  using (bucket_id = 'pollution-reports');
