-- Flexible access: roles ("Peran") the Owner defines, with a level per menu, plus per-person overrides.
-- Levels: 0 = tidak ada, 1 = lihat, 2 = ubah (tambah & ubah), 3 = penuh (juga hapus).
-- Special keys (0/1): izin-produksi (approve production without DP), hpp (see HPP & margin).
-- The Owner (app_users.role = 'owner') always has everything. Enforced here (RLS + RPC checks), not only in the UI.
-- Seeds "Sales" and "Produksi" with exactly what those roles could do before, so nothing changes until the Owner edits them.

-- ---------- tables ----------
create table if not exists public.access_roles (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 60),
  description text,
  base_role public.user_role not null default 'sales' check (base_role <> 'owner'),
  perms jsonb not null default '{}'::jsonb check (jsonb_typeof(perms) = 'object'),
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.access_roles enable row level security;

alter table public.app_users
  add column if not exists access_role_id uuid references public.access_roles(id) on delete restrict,
  add column if not exists perm_overrides jsonb not null default '{}'::jsonb check (jsonb_typeof(perm_overrides) = 'object');
create index if not exists app_users_access_role_idx on public.app_users(access_role_id);

insert into public.access_roles (name, description, base_role, is_system, perms) values
('Sales', 'Tim penjualan: CRM, quotation, sales order, invoice', 'sales', true,
 '{"kontak":2,"leads":2,"quotation":2,"sales-order":2,"invoice":2,"tracking":1,"work-order":1,"kapasitas":1,"purchase-order":1,"produk":1,"hpp":1}'),
('Produksi', 'Tim produksi: work order, kapasitas, pembelian bahan, stok', 'production', true,
 '{"kontak":1,"leads":1,"quotation":1,"sales-order":1,"invoice":1,"tracking":1,"work-order":2,"kapasitas":2,"purchase-order":2,"produk":2,"hpp":1}')
on conflict (name) do nothing;

update public.app_users u set access_role_id = r.id
from public.access_roles r
where u.role <> 'owner' and u.access_role_id is null and r.is_system and r.base_role = u.role;

-- ---------- permission functions ----------
create or replace function private.my_perms()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when u.role = 'owner' then '{"*":3}'::jsonb
              else coalesce(r.perms, '{}'::jsonb) || coalesce(u.perm_overrides, '{}'::jsonb) end
  from public.app_users u left join public.access_roles r on r.id = u.access_role_id
  where u.auth_user_id = (select auth.uid()) and u.is_active
$$;

-- true when the signed-in user has at least p_level on one of p_keys. '*' in p_keys = any active user.
create or replace function private.can_any(p_keys text[], p_level int default 1)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p ? '*' or ('*' = any(p_keys))
        or exists (select 1 from unnest(p_keys) k where coalesce((p ->> k)::int, 0) >= p_level)
    from (select private.my_perms() p) x where x.p is not null), false)
$$;

create or replace function private.require_perm(p_keys text[], p_level int default 2)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid := private.current_app_user();
begin
  if v is null or not private.can_any(p_keys, p_level) then raise exception 'Anda tidak punya hak untuk tindakan ini'; end if;
  return v;
end $$;

create or replace function private.is_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.app_role() = 'owner', false)
$$;

create or replace function private.hr_require_payroll()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_any(array['sdm/payroll'], 2) then raise exception 'Anda tidak punya hak untuk mengelola payroll'; end if;
end $$;

revoke all on function private.my_perms(), private.can_any(text[], int), private.require_perm(text[], int),
  private.is_owner(), private.hr_require_payroll() from public, anon;
grant execute on function private.my_perms(), private.can_any(text[], int), private.require_perm(text[], int),
  private.is_owner(), private.hr_require_payroll() to authenticated, service_role;

-- ---------- app_users: keep peran and role in step, guard escalation ----------
create or replace function private.app_users_access()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_base public.user_role;
begin
  if new.role = 'owner' then
    new.access_role_id := null; new.perm_overrides := '{}'::jsonb;
    return new;
  end if;
  if new.access_role_id is null or (tg_op = 'UPDATE' and new.role is distinct from old.role and new.access_role_id is not distinct from old.access_role_id) then
    select id into new.access_role_id from public.access_roles where is_system and base_role = new.role order by created_at limit 1;
  end if;
  select base_role into v_base from public.access_roles where id = new.access_role_id;
  if v_base is not null then new.role := v_base; end if;
  if auth.uid() is not null and not private.is_owner() then
    if (tg_op = 'INSERT' and new.perm_overrides <> '{}'::jsonb)
       or (tg_op = 'UPDATE' and new.perm_overrides is distinct from old.perm_overrides) then
      raise exception 'Hanya Owner yang bisa mengatur hak khusus per orang';
    end if;
    if tg_op = 'UPDATE' and old.auth_user_id = auth.uid() and new.access_role_id is distinct from old.access_role_id then
      raise exception 'Anda tidak bisa mengubah peran akun Anda sendiri';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_app_users_access on public.app_users;
create trigger trg_app_users_access before insert or update on public.app_users
  for each row execute function private.app_users_access();

-- only an Owner touches Owner accounts or makes someone Owner
create or replace function private.app_users_owner_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not private.is_owner() and (
       (tg_op in ('UPDATE', 'DELETE') and old.role = 'owner')
    or (tg_op in ('INSERT', 'UPDATE') and new.role = 'owner')) then
    raise exception 'Hanya Owner yang bisa mengubah akun Owner';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_app_users_owner_guard on public.app_users;
create trigger trg_app_users_owner_guard before insert or update or delete on public.app_users
  for each row execute function private.app_users_owner_guard();

create or replace function private.access_roles_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.is_system then raise exception 'Peran bawaan tidak bisa dihapus (ubah saja hak aksesnya)'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.is_system and new.base_role <> old.base_role then
    raise exception 'Jenis dasar peran bawaan tidak bisa diubah';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_access_roles_touch on public.access_roles;
create trigger trg_access_roles_touch before update or delete on public.access_roles
  for each row execute function private.access_roles_touch();
drop trigger if exists trg_access_roles_audit on public.access_roles;
create trigger trg_access_roles_audit after insert or update or delete on public.access_roles
  for each row execute function private.audit_row();

-- ---------- RLS ----------
create temp table _spec (tbl text primary key, rd text[], wr text[], del_lvl int, dl text[]) on commit drop;
insert into _spec values
('account_requests',      '{pengguna}', '{pengguna}', 3, null),
('app_modules',           '{*}', '{}', 3, null),
('app_settings',          '{*}', '{pengaturan}', 3, null),
('app_users',             '{*}', '{pengguna}', 3, null),
('audit_log',             '{riwayat}', '{}', 3, null),
('bank_accounts',         '{keuangan/mutasi,keuangan/kas,invoice,sales-order,quotation}', '{keuangan/kas}', 3, null),
('cash_account_lines',    '{keuangan/mutasi,keuangan/kas}', '{keuangan/mutasi,keuangan/kas}', 2, null),
('cash_transactions',     '{keuangan/mutasi,keuangan/kas}', '{keuangan/mutasi,keuangan/kas}', 3, null),
('chart_of_accounts',     '{*}', '{keuangan/jurnal}', 3, null),
('company_profile',       '{*}', '{pengaturan}', 3, null),
('contacts',              '{kontak,leads,quotation,sales-order,invoice,tracking,work-order,purchase-order,keuangan/mutasi,keuangan/kas}',
                          '{kontak,leads,quotation,sales-order}', 3, '{kontak}'),
('hr_attendance',         '{sdm}', '{sdm}', 3, null),
('hr_employees',          '{sdm,sdm/payroll}', '{sdm}', 3, null),
('hr_holidays',           '{*}', '{sdm}', 3, null),
('hr_leave_requests',     '{sdm}', '{sdm}', 3, null),
('hr_loan_payments',      '{sdm}', '{sdm}', 3, null),
('hr_loans',              '{sdm}', '{sdm}', 3, null),
('hr_locations',          '{*}', '{sdm}', 3, null),
('hr_overtime',           '{sdm}', '{sdm}', 3, null),
('hr_payroll_lines',      '{sdm/payroll}', '{sdm/payroll}', 3, null),
('hr_payroll_runs',       '{sdm/payroll}', '{sdm/payroll}', 3, null),
('hr_ter_rates',          '{sdm/payroll}', '{sdm/payroll}', 3, null),
('invoices',              '{invoice,sales-order,tracking,work-order,keuangan/mutasi,keuangan/kas}', '{invoice,sales-order,keuangan/mutasi}', 3, '{invoice}'),
('journal_entries',       '{keuangan/laba-rugi,keuangan/neraca,keuangan/jurnal,keuangan/kas}', '{keuangan/jurnal}', 3, null),
('journal_lines',         '{keuangan/laba-rugi,keuangan/neraca,keuangan/jurnal,keuangan/kas}', '{keuangan/jurnal}', 3, null),
('lead_activities',       '{leads,quotation,sales-order,tracking,kontak}', '{leads}', 3, null),
('leads',                 '{leads,quotation,sales-order,tracking,kontak}', '{leads}', 3, null),
('payments',              '{invoice,sales-order,tracking,keuangan/mutasi,keuangan/kas}', '{keuangan/mutasi}', 2, null),
('product_type_accounts', '{*}', '{pengaturan}', 3, null),
('production_staff',      '{kapasitas,work-order}', '{kapasitas}', 2, null),
('products',              '{*}', '{produk}', 3, null),
('purchase_order_items',  '{purchase-order,sales-order,produk,keuangan/mutasi,keuangan/kas}', '{purchase-order}', 2, null),
('purchase_orders',       '{purchase-order,sales-order,produk,keuangan/mutasi,keuangan/kas}', '{purchase-order}', 3, null),
('purchase_payments',     '{purchase-order,keuangan/mutasi,keuangan/kas}', '{keuangan/mutasi}', 2, null),
('quotation_items',       '{quotation,leads,sales-order,tracking,invoice}', '{quotation}', 2, null),
('quotations',            '{quotation,leads,sales-order,tracking,invoice}', '{quotation}', 3, null),
('sales_order_items',     '{sales-order,invoice,work-order,tracking,quotation,leads,purchase-order,kapasitas,keuangan/mutasi}', '{sales-order}', 2, null),
('sales_orders',          '{sales-order,invoice,work-order,tracking,quotation,leads,purchase-order,kapasitas,keuangan/mutasi}', '{sales-order}', 3, null),
('so_stock_issues',       '{produk,sales-order,work-order}', '{}', 3, null),
('staff_product_capacity','{kapasitas,work-order}', '{kapasitas}', 2, null),
('stock_adjustments',     '{produk,work-order,purchase-order}', '{produk}', 3, null),
('wo_material_usage',     '{work-order,kapasitas,sales-order,tracking,produk}', '{work-order}', 2, null),
('wo_stage_logs',         '{work-order,kapasitas,sales-order,tracking}', '{}', 3, null),
('work_order_staff',      '{work-order,kapasitas,sales-order,tracking}', '{work-order,kapasitas}', 2, null),
('work_orders',           '{work-order,kapasitas,sales-order,tracking}', '{work-order}', 3, null),
('workflow_stages',       '{*}', '{pengaturan}', 3, null);

do $$
declare s record; c text; cmds text[]; p record;
  e_rd text; e_wr text; e_dl text;
begin
  if exists (select 1 from pg_tables t where t.schemaname = 'public' and t.rowsecurity
             and t.tablename not in (select tbl from _spec) and t.tablename <> 'access_roles'
             and exists (select 1 from pg_policies q where q.schemaname = 'public' and q.tablename = t.tablename and 'authenticated' = any(q.roles))) then
    raise exception 'A table with authenticated policies is missing from the spec: %',
      (select string_agg(t.tablename, ', ') from pg_tables t where t.schemaname = 'public' and t.tablename not in (select tbl from _spec)
        and exists (select 1 from pg_policies q where q.schemaname = 'public' and q.tablename = t.tablename and 'authenticated' = any(q.roles)));
  end if;
  for s in select * from _spec loop
    -- the commands that had a policy before keep one; nothing new is opened
    select coalesce(array_agg(distinct x), '{}') into cmds from (
      select unnest(case when q.cmd = 'ALL' then array['SELECT','INSERT','UPDATE','DELETE'] else array[q.cmd] end) x
      from pg_policies q where q.schemaname = 'public' and q.tablename = s.tbl and 'authenticated' = any(q.roles)) z;
    for p in select policyname from pg_policies q where q.schemaname = 'public' and q.tablename = s.tbl and 'authenticated' = any(q.roles) loop
      execute format('drop policy %I on public.%I', p.policyname, s.tbl);
    end loop;
    e_rd := format('(select private.can_any(%L::text[], 1))', s.rd);
    e_wr := format('(select private.can_any(%L::text[], 2))', s.wr);
    e_dl := format('(select private.can_any(%L::text[], %s))', coalesce(s.dl, s.wr), s.del_lvl);
    foreach c in array cmds loop
      execute case c
        when 'SELECT' then format('create policy %I on public.%I for select to authenticated using (%s)', s.tbl || '_select', s.tbl, e_rd)
        when 'INSERT' then format('create policy %I on public.%I for insert to authenticated with check (%s)', s.tbl || '_insert', s.tbl, e_wr)
        when 'UPDATE' then format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', s.tbl || '_update', s.tbl, e_wr, e_wr)
        when 'DELETE' then format('create policy %I on public.%I for delete to authenticated using (%s)', s.tbl || '_delete', s.tbl, e_dl)
      end;
    end loop;
  end loop;
end $$;

-- rows a person always sees about themselves
alter policy app_users_select on public.app_users using ((select private.can_any('{*}', 1)) or auth_user_id = (select auth.uid()));
alter policy audit_log_select on public.audit_log
  using ((select private.can_any('{riwayat}', 1)) or user_id = (select private.current_app_user()));
alter policy hr_attendance_select on public.hr_attendance using ((select private.can_any('{sdm}', 1)) or employee_id = (select private.hr_my_employee()));
alter policy hr_leave_requests_select on public.hr_leave_requests using ((select private.can_any('{sdm}', 1)) or employee_id = (select private.hr_my_employee()));
alter policy hr_overtime_select on public.hr_overtime using ((select private.can_any('{sdm}', 1)) or employee_id = (select private.hr_my_employee()));
alter policy hr_loans_select on public.hr_loans using ((select private.can_any('{sdm}', 1)) or employee_id = (select private.hr_my_employee()));
alter policy hr_loan_payments_select on public.hr_loan_payments using ((select private.can_any('{sdm}', 1))
  or exists (select 1 from public.hr_loans l where l.id = hr_loan_payments.loan_id and l.employee_id = (select private.hr_my_employee())));
alter policy hr_payroll_lines_select on public.hr_payroll_lines using ((select private.can_any('{sdm/payroll}', 1))
  or (employee_id = (select private.hr_my_employee()) and private.hr_run_posted(run_id)));
alter policy hr_payroll_runs_select on public.hr_payroll_runs using ((select private.can_any('{sdm/payroll}', 1))
  or (status = 'posted' and private.hr_run_mine(id)));
-- lead history: anyone with Lead "ubah" adds notes; own notes editable, all notes with "penuh"; system rows never
alter policy lead_activities_insert on public.lead_activities with check ((select private.can_any('{leads}', 2)) and not is_system);
alter policy lead_activities_update on public.lead_activities
  using (not is_system and ((select private.can_any('{leads}', 3)) or (created_by = (select private.current_app_user()) and (select private.can_any('{leads}', 2)))))
  with check (not is_system);
alter policy lead_activities_delete on public.lead_activities
  using (not is_system and ((select private.can_any('{leads}', 3)) or (created_by = (select private.current_app_user()) and (select private.can_any('{leads}', 2)))));

create policy access_roles_select on public.access_roles for select to authenticated using ((select private.can_any('{*}', 1)));
create policy access_roles_insert on public.access_roles for insert to authenticated with check ((select private.is_owner()));
create policy access_roles_update on public.access_roles for update to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));
create policy access_roles_delete on public.access_roles for delete to authenticated using ((select private.is_owner()));
grant select, insert, update, delete on public.access_roles to authenticated;

-- HPP & margin only with the "hpp" right
do $$ begin
  execute 'create or replace view public.v_sales_order_hpp with (security_invoker = true) as '
    || rtrim(pg_get_viewdef('public.v_sales_order_hpp'::regclass), '; ' || chr(10)) || ' where (select private.can_any(''{hpp}'', 1))';
end $$;

-- ---------- RPC checks: from fixed roles to rights ----------
do $$
declare m record; f record; d text; n text; done int;
begin
  for m in select * from (values
    ('confirm_sales_order',        $a$private.require_role(array['owner', 'sales']::public.user_role[])$a$, $b$private.require_perm(array['sales-order'], 2)$b$),
    ('confirm_so_receipt',         $a$private.require_role(array['owner', 'sales']::public.user_role[])$a$, $b$private.require_perm(array['sales-order'], 2)$b$),
    ('create_draft_order',         $a$private.require_role(array['owner', 'sales']::public.user_role[])$a$, $b$private.require_perm(array['sales-order', 'leads'], 2)$b$),
    ('create_so_from_quotation',   $a$private.require_role(array['owner', 'sales']::public.user_role[])$a$, $b$private.require_perm(array['sales-order'], 2)$b$),
    ('handover_sales_order',       $a$private.require_role(array['owner', 'sales']::public.user_role[])$a$, $b$private.require_perm(array['sales-order'], 2)$b$),
    ('issue_final_invoice',        $a$private.require_role(array['owner', 'sales']::public.user_role[])$a$, $b$private.require_perm(array['sales-order', 'invoice'], 2)$b$),
    ('request_production_release', $a$private.require_role(array['owner', 'sales']::public.user_role[])$a$, $b$private.require_perm(array['sales-order'], 2)$b$),
    ('verify_partnership',         $a$private.require_role(array['owner', 'sales']::public.user_role[])$a$, $b$private.require_perm(array['sales-order'], 2)$b$),
    ('decide_production_release',  $a$private.require_role(array['owner']::public.user_role[])$a$, $b$private.require_perm(array['izin-produksi'], 1)$b$),
    ('reopen_sales_order',         $a$private.require_role(array['owner']::public.user_role[])$a$, $b$private.require_perm(array['sales-order'], 3)$b$),
    ('record_wo_qc',               $a$private.require_role(array['owner', 'production']::public.user_role[])$a$, $b$private.require_perm(array['work-order'], 2)$b$),
    ('hr_require_owner',           $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['sdm'], 2)$b$),
    ('hr_request_cancel',          $a$private.has_role(array['owner']::public.user_role[])$a$, $b$private.can_any(array['sdm'], 2)$b$),
    ('decide_account_request',     $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['pengguna'], 2)$b$),
    ('admin_users',                $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['pengguna'], 1)$b$),
    ('backup_tables',              $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['backup'], 1)$b$),
    ('backup_table',               $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['backup'], 1)$b$),
    ('backup_mark',                $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['backup'], 1)$b$),
    ('match_transfer',             $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['keuangan/mutasi'], 2)$b$),
    ('transfer_between_accounts',  $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['keuangan/mutasi', 'keuangan/kas'], 2)$b$),
    ('cancel_transfer',            $a$not private.has_role(array['owner']::public.user_role[])$a$, $b$not private.can_any(array['keuangan/mutasi', 'keuangan/kas'], 2)$b$),
    ('create_manual_journal',      $a$not private.has_role(array['owner'::public.user_role])$a$, $b$not private.can_any(array['keuangan/jurnal'], 2)$b$),
    ('po_before',                  $a$private.app_role() is distinct from 'owner'$a$, $b$not private.can_any(array['purchase-order'], 3)$b$),
    ('products_accounts_rules',    $a$private.app_role() is distinct from 'owner'$a$, $b$not private.can_any(array['pengaturan'], 2)$b$),
    ('pay_purchase_order',         $a$private.app_role() is distinct from 'owner'$a$, $b$not private.can_any(array['keuangan/mutasi'], 2)$b$),
    ('receive_invoice_payment',    $a$private.app_role() is distinct from 'owner'$a$, $b$not private.can_any(array['keuangan/mutasi'], 2)$b$),
    ('guard_reconcile_columns',    $a$private.app_role() = 'owner'$a$, $b$private.can_any(array['keuangan/mutasi'], 2)$b$),
    ('inventory_valuation',        $a$private.app_role() is not null$a$, $b$private.can_any(array['produk', 'keuangan/neraca', 'keuangan/jurnal'], 1)$b$),
    ('inventory_by_account',       $a$private.app_role() is not null$a$, $b$private.can_any(array['produk', 'keuangan/neraca', 'keuangan/jurnal'], 1)$b$),
    ('stock_card',                 $a$private.app_role() is not null$a$, $b$private.can_any(array['produk', 'keuangan/neraca', 'keuangan/jurnal'], 1)$b$),
    ('hr_payroll_generate',        $a$private.hr_require_owner()$a$, $b$private.hr_require_payroll()$b$),
    ('hr_payroll_line_update',     $a$private.hr_require_owner()$a$, $b$private.hr_require_payroll()$b$),
    ('hr_payroll_post',            $a$private.hr_require_owner()$a$, $b$private.hr_require_payroll()$b$),
    ('hr_payroll_unpost',          $a$private.hr_require_owner()$a$, $b$private.hr_require_payroll()$b$)
  ) v(fn, old_t, new_t) loop
    done := 0;
    for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
             where s.nspname in ('public', 'private') and p.proname = m.fn loop
      d := pg_get_functiondef(f.oid);
      n := replace(d, m.old_t, m.new_t);
      if n <> d then
        n := regexp_replace(n, 'Hanya [Oo]wner yang (boleh|bisa) ', 'Anda tidak punya hak untuk ', 'g');
        n := regexp_replace(n, '''Hanya Owner''', '''Anda tidak punya hak untuk tindakan ini''', 'g');
        execute n; done := done + 1;
      end if;
    end loop;
    if done = 0 then raise exception 'access rewrite: nothing replaced in %', m.fn; end if;
  end loop;
end $$;

-- money functions that write across tables run with the definer's rights; their own check above decides who may call them
alter function public.match_transfer(uuid, uuid, uuid) security definer;
alter function public.transfer_between_accounts(uuid, uuid, date, numeric, text) security definer;
alter function public.cancel_transfer(uuid) security definer;
alter function public.create_manual_journal(date, text, jsonb) security definer;

do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
             where s.nspname = 'public' and p.prokind = 'f' and p.proname not like 'mcp\_%'
               and pg_get_functiondef(p.oid) ~ 'require_role\(|has_role\(array\[''owner''') then
    raise exception 'access rewrite: a public function still checks a fixed role';
  end if;
end $$;
