-- Data backup for the Owner: Pengaturan → Backup Data downloads every table of the public schema
-- as one JSON file. Read-only: these functions change no business data.
-- HRIS tables (hr_*) are left out unless the caller is the Super Admin, because HRIS stays hidden
-- from the client. Secrets in the private schema (WhatsApp login, counters) are never exported.

insert into public.app_settings (key, value, description)
values ('last_backup_at', 0, 'Waktu backup data terakhir (detik sejak 1970, diisi otomatis)')
on conflict (key) do nothing;

-- the tables the caller may back up, with their row counts
create or replace function public.backup_tables()
returns table (table_name text, row_count bigint)
language plpgsql stable security definer set search_path = '' as $$
declare t record; n bigint;
begin
  if not private.has_role(array['owner']::public.user_role[]) then
    raise exception 'Hanya Owner yang bisa membuat backup data';
  end if;
  for t in
    select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind in ('r', 'p')
      and (private.is_superadmin() or c.relname not like 'hr\_%')
    order by c.relname
  loop
    execute format('select count(*) from public.%I', t.relname) into n;
    table_name := t.relname; row_count := n;
    return next;
  end loop;
end $$;

-- one page of a table's rows as a JSON array, in a stable order (first column, then ctid)
create or replace function public.backup_table(p_table text, p_offset int default 0, p_limit int default 1000)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if not private.has_role(array['owner']::public.user_role[]) then
    raise exception 'Hanya Owner yang bisa membuat backup data';
  end if;
  if not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace
                 where s.nspname = 'public' and c.relkind in ('r', 'p') and c.relname = p_table)
     or (p_table like 'hr\_%' and not private.is_superadmin()) then
    raise exception 'Tabel % tidak bisa di-backup', p_table;
  end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (select * from public.%I order by 1, ctid offset %s limit %s) x',
                 p_table, greatest(p_offset, 0), least(greatest(p_limit, 1), 5000))
    into res;
  return res;
end $$;

-- records when the last backup was downloaded (shown as a reminder on the page)
create or replace function public.backup_mark()
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role(array['owner']::public.user_role[]) then
    raise exception 'Hanya Owner yang bisa membuat backup data';
  end if;
  update public.app_settings set value = floor(extract(epoch from now())), updated_at = now() where key = 'last_backup_at';
end $$;

revoke all on function public.backup_tables() from public, anon;
revoke all on function public.backup_table(text, int, int) from public, anon;
revoke all on function public.backup_mark() from public, anon;
grant execute on function public.backup_tables() to authenticated, service_role;
grant execute on function public.backup_table(text, int, int) to authenticated, service_role;
grant execute on function public.backup_mark() to authenticated, service_role;
