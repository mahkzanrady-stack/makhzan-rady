drop policy if exists data_transfer_reference_entries_admin_select
  on public.data_transfer_reference_entries;
drop policy if exists data_transfer_reference_entries_admin_insert
  on public.data_transfer_reference_entries;
drop policy if exists data_transfer_reference_entries_admin_update
  on public.data_transfer_reference_entries;

create policy data_transfer_reference_entries_admin_select
  on public.data_transfer_reference_entries
  for select to authenticated
  using ((select public.has_role(auth.uid(), 'admin'::public.app_role)));

create policy data_transfer_reference_entries_admin_insert
  on public.data_transfer_reference_entries
  for insert to authenticated
  with check ((select public.has_role(auth.uid(), 'admin'::public.app_role)));

create policy data_transfer_reference_entries_admin_update
  on public.data_transfer_reference_entries
  for update to authenticated
  using ((select public.has_role(auth.uid(), 'admin'::public.app_role)))
  with check ((select public.has_role(auth.uid(), 'admin'::public.app_role)));
