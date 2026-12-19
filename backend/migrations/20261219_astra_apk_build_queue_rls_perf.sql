-- Keep the owner-scoped APK job policy efficient for large job histories.
drop policy if exists "Users can read their own APK build jobs" on public.astra_apk_build_jobs;
create policy "Users can read their own APK build jobs"
  on public.astra_apk_build_jobs for select to authenticated
  using ((select auth.uid()) = user_id);
