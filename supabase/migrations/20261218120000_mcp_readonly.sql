-- Read-only AI access (MCP) for the Owner.
-- The erp-mcp Edge Function calls the three public.mcp_* functions with the Owner's own login token.
--
-- Safety layers:
--   1. Only an active Owner can call them (private.has_role).
--   2. Every call first writes one audit_log row (action 'mcp'), then switches the transaction to READ ONLY:
--      Postgres itself refuses any INSERT/UPDATE/DELETE/DDL after that point, whatever the SQL says.
--   3. Free SQL runs as the role erp_mcp_reader, which can only SELECT the tables granted below.
--      HRIS (hr_*), WhatsApp (wa_*), the private and auth schemas and the hidden columns of app_users are not granted.
--      A table added later is not readable until it is granted here on purpose.
--   4. Statement text is also checked: one SELECT/WITH statement only, row cap 500.
-- To switch the access off at once: revoke execute on the three public.mcp_* functions from authenticated.

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check
  check (action = any (array['insert', 'update', 'delete', 'login', 'logout', 'mcp']));

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'erp_mcp_reader') then
    create role erp_mcp_reader nologin noinherit;
  end if;
end $$;
-- needed so the migration role can hand function ownership to the reader
grant erp_mcp_reader to postgres;
grant usage on schema public to erp_mcp_reader;

-- SELECT on every public table except HRIS, WhatsApp and app_users (columns granted separately)
do $$
declare t record;
begin
  for t in
    select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and c.relname !~ '^(hr|wa)_' and c.relname <> 'app_users'
  loop
    execute format('grant select on public.%I to erp_mcp_reader', t.relname);
    if t.relrowsecurity then
      execute format('drop policy if exists mcp_reader_select on public.%I', t.relname);
      execute format('create policy mcp_reader_select on public.%I for select to erp_mcp_reader using (true)', t.relname);
    end if;
  end loop;
end $$;

grant select (id, full_name, role, is_active, email, phone, created_at, last_seen_at) on public.app_users to erp_mcp_reader;
drop policy if exists mcp_reader_select on public.app_users;
create policy mcp_reader_select on public.app_users for select to erp_mcp_reader using (not is_superadmin);

-- ---------------------------------------------------------------------------------------------
-- Inner workers: owned by erp_mcp_reader, so the SQL inside runs with the reader's rights only.
-- In schema private (not reachable through the API); called only by the public wrappers below.

create or replace function private.mcp_run(p_sql text, p_limit int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sql text := regexp_replace(p_sql, '[\s;]+$', '');
  v_rows jsonb;
  v_n int;
begin
  if v_sql !~* '^\s*(select|with)\s' then
    raise exception 'Hanya perintah SELECT (atau WITH ... SELECT) yang diizinkan';
  end if;
  if position(';' in v_sql) > 0 then
    raise exception 'Hanya satu perintah per query';
  end if;
  if v_sql ~* '(\m(hr|wa)_|\mprivate\s*\.|\mauth\s*\.|\mvault\s*\.|\mstorage\s*\.|pg_read|pg_ls|lo_import|lo_get|dblink|set_config|pg_sleep)' then
    raise exception 'Query menyentuh data yang tidak termasuk akses AI';
  end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
                 v_sql, p_limit + 1)
    into v_rows;
  v_n := jsonb_array_length(v_rows);
  if v_n > p_limit then
    return jsonb_build_object('rows', v_rows - p_limit, 'row_count', p_limit, 'truncated', true);
  end if;
  return jsonb_build_object('rows', v_rows, 'row_count', v_n, 'truncated', false);
end $$;

create or replace function private.mcp_schema_run()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  -- information_schema only lists the columns the current role (erp_mcp_reader) may read
  select coalesce(jsonb_agg(jsonb_build_object(
           'table', t.table_name,
           'description', obj_description(format('public.%I', t.table_name)::regclass, 'pg_class'),
           'approx_rows', (select greatest(c.reltuples, 0)::bigint from pg_class c
                            where c.oid = format('public.%I', t.table_name)::regclass),
           'columns', t.cols) order by t.table_name), '[]'::jsonb)
  from (
    select col.table_name,
           jsonb_agg(jsonb_build_object('name', col.column_name, 'type', col.data_type,
                                        'nullable', col.is_nullable = 'YES') order by col.ordinal_position) cols
    from information_schema.columns col
    where col.table_schema = 'public'
      and has_column_privilege(format('public.%I', col.table_name), col.column_name, 'select')
      and exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relname = col.table_name and c.relkind = 'r')
    group by col.table_name
  ) t
$$;

-- ALTER OWNER needs CREATE on the schema for the new owner (postgres is not superuser on Supabase); taken back right after
grant usage, create on schema private to erp_mcp_reader;
alter function private.mcp_run(text, int) owner to erp_mcp_reader;
alter function private.mcp_schema_run() owner to erp_mcp_reader;
revoke create on schema private from erp_mcp_reader;
revoke all on function private.mcp_run(text, int) from public, anon, authenticated, service_role;
revoke all on function private.mcp_schema_run() from public, anon, authenticated, service_role;
-- the public wrappers (owned by postgres) call these
grant execute on function private.mcp_run(text, int) to postgres;
grant execute on function private.mcp_schema_run() to postgres;

-- ---------------------------------------------------------------------------------------------
-- Public wrappers: Owner check, audit row, then READ ONLY for the rest of the transaction.

create or replace function private.mcp_begin(p_tool text, p_detail jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid; v_name text;
begin
  if not private.has_role(array['owner']::public.user_role[]) then
    raise exception 'Akses AI hanya untuk akun Owner yang aktif';
  end if;
  select u.id, u.full_name into v_uid, v_name from public.app_users u where u.auth_user_id = auth.uid();
  insert into public.audit_log (user_id, user_name, action, table_name, record_id, label, changes)
  values (v_uid, v_name, 'mcp', 'mcp', null, p_tool, p_detail);
  -- from here on Postgres refuses every write in this transaction
  perform set_config('transaction_read_only', 'on', true);
end $$;
revoke all on function private.mcp_begin(text, jsonb) from public, anon;
grant execute on function private.mcp_begin(text, jsonb) to authenticated;

create or replace function public.mcp_query(p_sql text, p_limit int default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.mcp_begin('query', jsonb_build_object('sql', left(p_sql, 4000)));
  return private.mcp_run(p_sql, least(greatest(coalesce(p_limit, 100), 1), 500));
end $$;

create or replace function public.mcp_schema()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.mcp_begin('list_tables', null);
  return private.mcp_schema_run();
end $$;

create or replace function public.mcp_report(p_report text, p_from date default null, p_to date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.mcp_begin('report', jsonb_build_object('report', p_report, 'from', p_from, 'to', p_to));
  return public.gpt_report(p_report, p_from, p_to);
end $$;

revoke all on function public.mcp_query(text, int) from public, anon;
revoke all on function public.mcp_schema() from public, anon;
revoke all on function public.mcp_report(text, date, date) from public, anon;
grant execute on function public.mcp_query(text, int) to authenticated;
grant execute on function public.mcp_schema() to authenticated;
grant execute on function public.mcp_report(text, date, date) to authenticated;
