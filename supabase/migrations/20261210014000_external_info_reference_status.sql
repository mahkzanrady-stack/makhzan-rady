-- Add a persisted external-information note and an explicit readiness status.
alter table public.data_transfer_reference_entries
drop constraint if exists data_transfer_reference_entries_side_check,
drop constraint if exists data_transfer_reference_entries_readiness_check;

alter table public.data_transfer_reference_entries
  add constraint data_transfer_reference_entries_side_check
    check (side in ('ours', 'other', 'external', 'readiness')),
  add constraint data_transfer_reference_entries_readiness_check
    check (side <> 'readiness' or content in ('', 'ready', 'incomplete', 'incorrect', 'unconfigured', 'needs_external_info'));

comment on column public.data_transfer_reference_entries.side is
  'Reference note side: ours, other, external, or readiness.';
