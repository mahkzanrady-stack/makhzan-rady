create table public.data_transfer_reference_entries (
  section_id text not null,
  item_index integer not null,
  item_title text not null,
  side text not null,
  content text not null default '',
  updated_at timestamptz not null default now(),
  constraint data_transfer_reference_entries_pkey
    primary key (section_id, item_index, side),
  constraint data_transfer_reference_entries_side_check
    check (side in ('ours', 'other')),
  constraint data_transfer_reference_entries_item_check
    check (
      (section_id = 'ours' and item_index between 1 and 27 and side = 'ours')
      or (section_id = 'non-matching' and item_index between 1 and 25)
      or (section_id = 'exact-match' and item_index between 1 and 47)
    )
);

comment on table public.data_transfer_reference_entries is
  'Admin-only editable notes for the 99 data-transfer reference items.';

create or replace function public.touch_data_transfer_reference_entry()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger data_transfer_reference_entries_touch_updated_at
before update on public.data_transfer_reference_entries
for each row execute function public.touch_data_transfer_reference_entry();

alter table public.data_transfer_reference_entries enable row level security;

revoke all on public.data_transfer_reference_entries from anon, public;
grant select, insert, update on public.data_transfer_reference_entries to authenticated;

create policy data_transfer_reference_entries_admin_select
  on public.data_transfer_reference_entries
  for select to authenticated
  using ((select public.is_admin()));

create policy data_transfer_reference_entries_admin_insert
  on public.data_transfer_reference_entries
  for insert to authenticated
  with check ((select public.is_admin()));

create policy data_transfer_reference_entries_admin_update
  on public.data_transfer_reference_entries
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

revoke all on function public.touch_data_transfer_reference_entry() from public, anon;
