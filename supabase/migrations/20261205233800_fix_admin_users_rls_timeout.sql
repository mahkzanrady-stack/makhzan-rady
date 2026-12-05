-- Fix admin users page timeouts caused by repeated user_roles RLS policies.
-- Keep the existing access model while making admin checks single-pass and stable.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = auth.uid()
      and role in ('admin'::public.app_role, 'admin_staff'::public.app_role)
  )
$$;

-- Admins retain full role-management access, but SELECT is handled by the
-- dedicated read policy below so it is not evaluated twice for every row.
drop policy if exists user_roles_admin_all on public.user_roles;
drop policy if exists user_roles_admin_insert on public.user_roles;
drop policy if exists user_roles_admin_update on public.user_roles;
drop policy if exists user_roles_admin_delete on public.user_roles;

drop policy if exists user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles
for select to authenticated
using (
  (user_id = (select auth.uid()))
  or (select public.is_admin())
);

create policy user_roles_admin_insert on public.user_roles
for insert to authenticated
with check ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));

create policy user_roles_admin_update on public.user_roles
for update to authenticated
using ((select public.has_role((select auth.uid()), 'admin'::public.app_role)))
with check ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));

create policy user_roles_admin_delete on public.user_roles
for delete to authenticated
using ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));

-- Avoid re-evaluating the admin helper once per profile row.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
for select to authenticated
using (
  (id = (select auth.uid()))
  or (select public.is_admin())
);

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
for update to authenticated
using (
  (id = (select auth.uid()))
  or (select public.is_admin())
)
with check (
  (id = (select auth.uid()))
  or (select public.is_admin())
);
