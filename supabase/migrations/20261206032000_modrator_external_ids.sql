alter table public.beneficiaries
  add column if not exists modrator_merchant_id text;

alter table public.products
  add column if not exists modrator_product_id text;

alter table public.product_variants
  add column if not exists modrator_variant_id text;

create unique index if not exists beneficiaries_user_modrator_merchant_idx
  on public.beneficiaries(user_id, modrator_merchant_id)
  where modrator_merchant_id is not null;

create unique index if not exists products_user_modrator_product_idx
  on public.products(user_id, modrator_product_id)
  where modrator_product_id is not null;

create unique index if not exists variants_user_modrator_variant_idx
  on public.product_variants(user_id, modrator_variant_id)
  where modrator_variant_id is not null;

comment on column public.beneficiaries.modrator_merchant_id is
  'Stable external merchant identifier supplied by Modrator.';
comment on column public.products.modrator_product_id is
  'Stable external product identifier supplied by Modrator.';
comment on column public.product_variants.modrator_variant_id is
  'Stable external product variant identifier supplied by Modrator.';
