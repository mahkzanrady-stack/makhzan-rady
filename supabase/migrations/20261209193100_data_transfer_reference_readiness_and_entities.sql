-- Extend the existing admin-only reference store without creating another persistence system.
-- Existing text rows, keys, and contents are left untouched.
alter table public.data_transfer_reference_entries
  drop constraint if exists data_transfer_reference_entries_side_check,
  drop constraint if exists data_transfer_reference_entries_item_check,
  drop constraint if exists data_transfer_reference_entries_readiness_check;

alter table public.data_transfer_reference_entries
  add constraint data_transfer_reference_entries_side_check
    check (side in ('ours', 'other', 'readiness')),
  add constraint data_transfer_reference_entries_item_check
    check (
      (section_id = 'ours' and item_index between 1 and 30)
      or (section_id = 'non-matching' and item_index between 1 and 30)
      or (section_id = 'exact-match' and item_index between 1 and 50)
      or (section_id = 'entity-catalog' and item_index in (67, 68))
    ),
  add constraint data_transfer_reference_entries_readiness_check
    check (side <> 'readiness' or content in ('', 'ready', 'incomplete', 'incorrect', 'unconfigured'));

comment on table public.data_transfer_reference_entries is
  'Admin-only editable notes and readiness assessments for data-transfer reference items.';
