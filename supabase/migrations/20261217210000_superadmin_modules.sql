-- Super Admin (the ERP provider) above Owner, and modules the Super Admin can switch off for the
-- client (paid add-ons). A Super Admin is an active Owner with is_superadmin = true, so every
-- Owner right applies. On top of that only a Super Admin can:
--   - switch modules on/off (set_module),
--   - edit, deactivate or delete a Super Admin account, or make someone Super Admin.
-- The client's Owner does not see Super Admin accounts in Pengaturan > Pengguna.
-- The first Super Admin is set by hand in SQL (auth.uid() is null there, the guard lets it pass):
--   update public.app_users set is_superadmin = true where email = '<email>';

alter table public.app_users add column is_superadmin boolean not null default false;

create or replace function private.is_superadmin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select u.is_superadmin from public.app_users u
                    where u.auth_user_id = auth.uid() and u.is_active and u.role = 'owner'), false)
$$;

create or replace function private.app_users_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Super Admin accounts belong to the provider: only a Super Admin (or SQL by hand) touches them
  if auth.uid() is not null and not private.is_superadmin() and (
       (tg_op = 'INSERT' and new.is_superadmin)
    or (tg_op = 'UPDATE' and (old.is_superadmin or new.is_superadmin))
    or (tg_op = 'DELETE' and old.is_superadmin)) then
    raise exception 'Akun Super Admin hanya bisa diubah oleh Super Admin';
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.role = 'owner' and old.is_active
     and (tg_op = 'DELETE' or new.role <> 'owner' or not new.is_active)
     and not exists (select 1 from public.app_users u where u.role = 'owner' and u.is_active and u.id <> old.id) then
    raise exception 'Harus ada minimal satu Owner aktif';
  end if;
  if tg_op = 'UPDATE' and old.auth_user_id = auth.uid()
     and (new.role <> old.role or not new.is_active or new.is_superadmin <> old.is_superadmin) then
    raise exception 'Anda tidak bisa mengubah peran atau menonaktifkan akun Anda sendiri';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger trg_app_users_guard on public.app_users;
create trigger trg_app_users_guard before insert or update or delete on public.app_users
  for each row execute function private.app_users_guard();

drop function public.admin_users();
create function public.admin_users()
returns table(id uuid, auth_user_id uuid, full_name text, role public.user_role, is_active boolean, email text, phone text,
  created_at timestamptz, last_sign_in_at timestamptz, last_seen_at timestamptz, is_superadmin boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_super boolean := private.is_superadmin();
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  return query
    select u.id, u.auth_user_id, u.full_name, u.role, u.is_active, coalesce(u.email, a.email::text), u.phone, u.created_at,
           a.last_sign_in_at, u.last_seen_at, u.is_superadmin
      from public.app_users u left join auth.users a on a.id = u.auth_user_id
     where v_super or not u.is_superadmin
     order by u.is_active desc, u.full_name;
end $$;

-- modules the client may use; no row = on
create table public.app_modules (
  key text primary key,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.app_modules enable row level security;
create policy app_modules_select on public.app_modules for select to authenticated
  using ((select private.app_role()) is not null);
revoke all on public.app_modules from anon, authenticated;
grant select on public.app_modules to authenticated;
grant all on public.app_modules to service_role;

create or replace function public.set_module(p_key text, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_superadmin() then raise exception 'Hanya Super Admin'; end if;
  if coalesce(p_key, '') !~ '^[a-z][a-z/-]*$' then raise exception 'Modul tidak valid'; end if;
  insert into public.app_modules (key, enabled) values (p_key, p_enabled)
  on conflict (key) do update set enabled = excluded.enabled, updated_at = now();
end $$;

revoke all on function private.is_superadmin() from public, anon, authenticated;
revoke all on function public.admin_users(), public.set_module(text, boolean) from public, anon;
grant execute on function public.admin_users(), public.set_module(text, boolean) to authenticated, service_role;
