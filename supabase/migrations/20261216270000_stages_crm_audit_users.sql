-- Client requests 2026-12-16:
--   A. Configurable stages for CRM leads and Work Orders (workflow_stages), with SLA days per lead stage and
--      progress % per WO stage. System stages (lead new/won/lost, WO persiapan/selesai) can be renamed but not deleted.
--   B. Lead aging, SLA and activity history (lead_activities, leads.last_activity_at / stage_changed_at / next_follow_up).
--   C. User activity history (audit_log) for the main tables plus login/logout.
--   D. User management: emails and preferences on app_users, self-registration requests approved by the owner,
--      and a guard so the last active owner cannot be removed.

-- ============ helpers ============
create or replace function private.current_app_user()
returns uuid language sql stable security definer set search_path = '' as $$
  select u.id from public.app_users u where u.auth_user_id = auth.uid()
$$;

-- ============ A. workflow stages ============
create table if not exists public.workflow_stages (
  kind text not null check (kind in ('lead', 'wo')),
  key text not null check (key ~ '^[a-z0-9_]+$'),
  label text not null check (length(trim(label)) > 0),
  hint text,
  sort_order integer not null default 0,
  color text not null default 'abu',
  sla_days integer check (sla_days is null or sla_days >= 0),       -- lead: max days in this stage
  progress integer check (progress is null or progress between 0 and 100),  -- wo: % of work done at this stage
  is_system boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (kind, key)
);
alter table public.workflow_stages enable row level security;
drop policy if exists workflow_stages_select on public.workflow_stages;
create policy workflow_stages_select on public.workflow_stages for select to authenticated
  using ((select private.app_role()) is not null);
drop policy if exists workflow_stages_owner on public.workflow_stages;
create policy workflow_stages_owner on public.workflow_stages for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])))
  with check ((select private.has_role(array['owner']::public.user_role[])));
grant select, insert, update, delete on public.workflow_stages to authenticated;

insert into public.workflow_stages (kind, key, label, hint, sort_order, color, sla_days, progress, is_system) values
  ('lead', 'new', 'Lead Baru', 'Lead masuk, belum dihubungi', 10, 'abu', 1, null, true),
  ('lead', 'follow_up', 'Follow Up', 'Sudah dihubungi, menunggu kebutuhan / desain', 20, 'biru-muda', 3, null, false),
  ('lead', 'negotiation', 'Negosiasi', 'Quotation dikirim, negosiasi harga', 30, 'biru', 7, null, false),
  ('lead', 'won', 'Won', 'Deal, quotation diterima', 90, 'lime', null, null, true),
  ('lead', 'lost', 'Lost', 'Tidak jadi order', 99, 'hitam', null, null, true),
  ('wo', 'persiapan', 'Persiapan', 'Cek desain, siapkan bahan & PO', 10, 'abu', null, 0, true),
  ('wo', 'produksi', 'Produksi', 'Cetak / sablon / jahit', 20, 'biru', null, 40, false),
  ('wo', 'finishing', 'Finishing', 'Pasang aksesoris, QC, packing', 30, 'biru-muda', null, 80, false),
  ('wo', 'selesai', 'Selesai', 'Siap kirim / diambil', 90, 'lime', null, 100, true)
on conflict do nothing;

-- system stages: key and kind fixed, cannot be deleted; non-system stages in use cannot be deleted (FK below)
create or replace function private.workflow_stages_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.is_system then raise exception 'Tahap "%" adalah tahap sistem dan tidak bisa dihapus', old.label; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.is_system and (new.key <> old.key or new.kind <> old.kind or not new.is_system) then
    raise exception 'Kode tahap sistem tidak bisa diubah (nama boleh diganti)';
  end if;
  if tg_op = 'INSERT' then new.is_system := false; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_workflow_stages_guard on public.workflow_stages;
create trigger trg_workflow_stages_guard before insert or update or delete on public.workflow_stages
  for each row execute function private.workflow_stages_guard();

-- enum -> text, constrained by workflow_stages through a constant kind column
alter table public.leads alter column stage drop default;
alter table public.leads alter column stage type text using stage::text;
alter table public.leads alter column stage set default 'new';
alter table public.leads add column if not exists stage_kind text generated always as ('lead') stored;
alter table public.leads drop constraint if exists leads_stage_fk;
alter table public.leads add constraint leads_stage_fk foreign key (stage_kind, stage)
  references public.workflow_stages (kind, key);

alter table public.work_orders alter column stage drop default;
alter table public.work_orders alter column stage type text using stage::text;
alter table public.work_orders alter column stage set default 'persiapan';
alter table public.work_orders add column if not exists stage_kind text generated always as ('wo') stored;
alter table public.work_orders drop constraint if exists work_orders_stage_fk;
alter table public.work_orders add constraint work_orders_stage_fk foreign key (stage_kind, stage)
  references public.workflow_stages (kind, key);

alter table public.wo_stage_logs alter column from_stage type text using from_stage::text;
alter table public.wo_stage_logs alter column to_stage type text using to_stage::text;

-- ============ B. lead aging, SLA, activity history ============
alter table public.leads add column if not exists last_activity_at timestamptz not null default now();
alter table public.leads add column if not exists stage_changed_at timestamptz not null default now();
alter table public.leads add column if not exists next_follow_up date;
update public.leads set last_activity_at = updated_at, stage_changed_at = updated_at;
create index if not exists idx_leads_last_activity on public.leads (last_activity_at);

create table if not exists public.lead_activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  kind text not null default 'catatan'
    check (kind in ('catatan', 'telepon', 'whatsapp', 'email', 'meeting', 'kunjungan', 'quotation', 'tahap', 'sistem')),
  note text not null check (length(trim(note)) > 0),
  next_action text,
  next_action_date date,
  is_system boolean not null default false,
  created_by uuid references public.app_users(id) on delete set null default private.current_app_user(),
  created_at timestamptz not null default now()
);
create index if not exists idx_lead_activities_lead on public.lead_activities (lead_id, created_at desc);
create index if not exists idx_lead_activities_created_by on public.lead_activities (created_by);
alter table public.lead_activities enable row level security;
drop policy if exists lead_activities_select on public.lead_activities;
create policy lead_activities_select on public.lead_activities for select to authenticated
  using ((select private.app_role()) is not null);
drop policy if exists lead_activities_insert on public.lead_activities;
create policy lead_activities_insert on public.lead_activities for insert to authenticated
  with check ((select private.has_role(array['owner', 'sales']::public.user_role[])) and not is_system);
drop policy if exists lead_activities_update on public.lead_activities;
create policy lead_activities_update on public.lead_activities for update to authenticated
  using (not is_system and ((select private.has_role(array['owner']::public.user_role[])) or created_by = (select private.current_app_user())))
  with check (not is_system);
drop policy if exists lead_activities_delete on public.lead_activities;
create policy lead_activities_delete on public.lead_activities for delete to authenticated
  using (not is_system and ((select private.has_role(array['owner']::public.user_role[])) or created_by = (select private.current_app_user())));
grant select, insert, update, delete on public.lead_activities to authenticated;

-- a new (non-system) activity bumps the lead's last activity and sets its next follow-up plan
create or replace function private.lead_activity_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.is_system then
    update public.leads
       set last_activity_at = greatest(last_activity_at, new.created_at),
           next_follow_up = new.next_action_date
     where id = new.lead_id;
  end if;
  return null;
end $$;
drop trigger if exists trg_lead_activities_after on public.lead_activities;
create trigger trg_lead_activities_after after insert on public.lead_activities
  for each row execute function private.lead_activity_after();

create or replace function private.leads_before()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.stage_changed_at := coalesce(new.created_at, now()); new.last_activity_at := coalesce(new.created_at, now());
  elsif new.stage is distinct from old.stage then
    new.stage_changed_at := now(); new.last_activity_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_leads_before on public.leads;
create trigger trg_leads_before before insert or update on public.leads
  for each row execute function private.leads_before();

create or replace function private.leads_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_from text; v_to text;
begin
  if tg_op = 'INSERT' then
    insert into public.lead_activities (lead_id, kind, note, is_system, created_at)
    values (new.id, 'sistem', 'Lead dibuat', true, new.created_at);
  elsif new.stage is distinct from old.stage then
    select label into v_from from public.workflow_stages where kind = 'lead' and key = old.stage;
    select label into v_to from public.workflow_stages where kind = 'lead' and key = new.stage;
    insert into public.lead_activities (lead_id, kind, note, is_system)
    values (new.id, 'tahap', 'Tahap: ' || coalesce(v_from, old.stage) || ' → ' || coalesce(v_to, new.stage)
              || case when new.stage = 'lost' and new.lost_reason is not null then ' (' || new.lost_reason || ')' else '' end, true);
  end if;
  return null;
end $$;
drop trigger if exists trg_leads_after on public.leads;
create trigger trg_leads_after after insert or update of stage on public.leads
  for each row execute function private.leads_after();

-- history for existing leads
insert into public.lead_activities (lead_id, kind, note, is_system, created_by, created_at)
select l.id, 'sistem', 'Lead dibuat', true, null, l.created_at from public.leads l
where not exists (select 1 from public.lead_activities a where a.lead_id = l.id);
insert into public.lead_activities (lead_id, kind, note, is_system, created_by, created_at)
select l.id, 'tahap', 'Tahap saat ini: ' || s.label, true, null, l.updated_at
from public.leads l join public.workflow_stages s on s.kind = 'lead' and s.key = l.stage
where l.stage <> 'new' and l.updated_at > l.created_at;

insert into public.app_settings (key, value, description) values
  ('lead_idle_days', 3, 'Lead terbuka tanpa update lebih dari sekian hari ditandai perlu ditindaklanjuti'),
  ('allow_registration', 0, 'Pendaftaran akun mandiri dari halaman login: 1 = dibuka (perlu persetujuan Owner), 0 = ditutup')
on conflict (key) do nothing;

-- ============ C. audit log ============
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references public.app_users(id) on delete set null,
  user_name text,
  action text not null check (action in ('insert', 'update', 'delete', 'login', 'logout')),
  table_name text,
  record_id text,
  label text,
  changes jsonb
);
create index if not exists idx_audit_log_at on public.audit_log (at desc);
create index if not exists idx_audit_log_record on public.audit_log (table_name, record_id);
create index if not exists idx_audit_log_user on public.audit_log (user_id, at desc);
alter table public.audit_log enable row level security;
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log for select to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])) or user_id = (select private.current_app_user()));
grant select on public.audit_log to authenticated;

create or replace function private.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  d jsonb := '{}'::jsonb;
  k text;
  ignore text[] := array['updated_at', 'stage_kind', 'last_activity_at', 'last_seen_at'];
  v_uid uuid; v_name text;
begin
  -- automatic journals are traced through their source document; only manual ones are logged
  if tg_table_name = 'journal_entries' and coalesce(r ->> 'source_type', '') <> 'manual' then return null; end if;
  -- system-maintained columns
  if tg_table_name = 'products' then ignore := ignore || array['current_stock', 'unit_cost']; end if;
  if tg_table_name = 'bank_accounts' then ignore := ignore || array['current_balance']; end if;
  if tg_table_name = 'invoices' then ignore := ignore || array['amount_paid', 'status']; end if;
  if tg_table_name in ('quotations', 'sales_orders') then ignore := ignore || array['subtotal', 'total']; end if;

  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if not (k = any (ignore)) and (o -> k) is distinct from (n -> k) then
        d := d || jsonb_build_object(k, jsonb_build_array(o -> k, n -> k));
      end if;
    end loop;
    if d = '{}'::jsonb then return null; end if;
  elsif tg_op = 'DELETE' then
    d := o;
  else
    d := null;
  end if;

  select u.id, u.full_name into v_uid, v_name from public.app_users u where u.auth_user_id = auth.uid();
  insert into public.audit_log (user_id, user_name, action, table_name, record_id, label, changes)
  values (v_uid, coalesce(v_name, case when auth.uid() is null then 'Sistem' else 'Tidak dikenal' end), lower(tg_op), tg_table_name,
          coalesce(r ->> 'id', r ->> 'key', r ->> 'code'),
          coalesce(r ->> 'so_number', r ->> 'quotation_number', r ->> 'invoice_number', r ->> 'po_number', r ->> 'wo_number',
                   r ->> 'sku', r ->> 'full_name', r ->> 'organization_name', r ->> 'name', r ->> 'label', r ->> 'description',
                   r ->> 'key', r ->> 'reason', r ->> 'product_interest'),
          d);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['leads', 'contacts', 'quotations', 'sales_orders', 'invoices', 'payments', 'work_orders',
    'purchase_orders', 'products', 'expenses', 'stock_adjustments', 'production_staff', 'app_users', 'company_profile',
    'app_settings', 'bank_accounts', 'chart_of_accounts', 'journal_entries', 'workflow_stages'] loop
    execute format('drop trigger if exists trg_%1$s_audit on public.%1$I', t);
    execute format('create trigger trg_%1$s_audit after insert or update or delete on public.%1$I for each row execute function private.audit_row()', t);
  end loop;
end $$;

-- login / logout entries, written by the app
create or replace function public.log_event(p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; v_name text;
begin
  if p_action not in ('login', 'logout') then raise exception 'Aksi tidak dikenal'; end if;
  select u.id, u.full_name into v_uid, v_name from public.app_users u where u.auth_user_id = auth.uid();
  if v_uid is null then return; end if;
  insert into public.audit_log (user_id, user_name, action, table_name, record_id, label)
  values (v_uid, v_name, p_action, 'app_users', v_uid::text, v_name);
  update public.app_users set last_seen_at = now() where id = v_uid;
end $$;
revoke all on function public.log_event(text) from public, anon;
grant execute on function public.log_event(text) to authenticated;

-- ============ D. users ============
alter table public.app_users add column if not exists email text;
alter table public.app_users add column if not exists phone text;
alter table public.app_users add column if not exists preferences jsonb not null default '{}'::jsonb;
alter table public.app_users add column if not exists last_seen_at timestamptz;
update public.app_users u set email = a.email from auth.users a where a.id = u.auth_user_id and u.email is null;

-- the last active owner cannot be demoted, deactivated or deleted; nobody can deactivate or demote themselves
create or replace function private.app_users_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.role = 'owner' and old.is_active
     and (tg_op = 'DELETE' or new.role <> 'owner' or not new.is_active)
     and not exists (select 1 from public.app_users u where u.role = 'owner' and u.is_active and u.id <> old.id) then
    raise exception 'Harus ada minimal satu Owner aktif';
  end if;
  if tg_op = 'UPDATE' and old.auth_user_id = auth.uid() and (new.role <> old.role or not new.is_active) then
    raise exception 'Anda tidak bisa mengubah peran atau menonaktifkan akun Anda sendiri';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_app_users_guard on public.app_users;
create trigger trg_app_users_guard before update or delete on public.app_users
  for each row execute function private.app_users_guard();

-- own profile and preferences (theme etc.)
create or replace function public.update_my_profile(p_full_name text default null, p_phone text default null, p_preferences jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.app_users
     set full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
         phone = case when p_phone is null then phone else nullif(trim(p_phone), '') end,
         preferences = coalesce(p_preferences, preferences)
   where auth_user_id = auth.uid();
end $$;
revoke all on function public.update_my_profile(text, text, jsonb) from public, anon;
grant execute on function public.update_my_profile(text, text, jsonb) to authenticated;

-- owner: list users with login info
create or replace function public.admin_users()
returns table (id uuid, auth_user_id uuid, full_name text, role public.user_role, is_active boolean, email text, phone text,
               created_at timestamptz, last_sign_in_at timestamptz, last_seen_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  return query
    select u.id, u.auth_user_id, u.full_name, u.role, u.is_active, coalesce(u.email, a.email::text), u.phone, u.created_at,
           a.last_sign_in_at, u.last_seen_at
      from public.app_users u left join auth.users a on a.id = u.auth_user_id
     order by u.is_active desc, u.full_name;
end $$;
revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;

-- self-registration requests
create table if not exists public.account_requests (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  phone text,
  note text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.app_users(id) on delete set null
);
alter table public.account_requests enable row level security;
drop policy if exists account_requests_owner on public.account_requests;
create policy account_requests_owner on public.account_requests for select to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])));
grant select on public.account_requests to authenticated;

create or replace function public.registration_open()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select value = 1 from public.app_settings where key = 'allow_registration'), false)
$$;
grant execute on function public.registration_open() to anon, authenticated;

create or replace function private.on_auth_user_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- accounts created by the owner (admin-users edge function) get their app_users row there
  if coalesce(new.raw_app_meta_data ->> 'created_by_admin', '') = 'true'
     or exists (select 1 from public.app_users u where u.auth_user_id = new.id) then
    return new;
  end if;
  if not public.registration_open() then
    raise exception 'Pendaftaran akun sedang ditutup. Hubungi Owner.';
  end if;
  insert into public.account_requests (auth_user_id, email, full_name, phone, note)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'phone', new.raw_user_meta_data ->> 'note')
  on conflict (auth_user_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created_request on auth.users;
create trigger on_auth_user_created_request after insert on auth.users
  for each row execute function private.on_auth_user_created();

create or replace function public.decide_account_request(p_id uuid, p_approve boolean, p_role public.user_role default 'sales', p_full_name text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.account_requests%rowtype;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  select * into r from public.account_requests where id = p_id for update;
  if not found then raise exception 'Permintaan tidak ditemukan'; end if;
  if r.status <> 'pending' then raise exception 'Permintaan ini sudah diproses'; end if;
  if p_approve then
    insert into public.app_users (auth_user_id, full_name, role, is_active, email, phone)
    values (r.auth_user_id, coalesce(nullif(trim(p_full_name), ''), r.full_name, r.email), p_role, true, r.email, r.phone);
  end if;
  update public.account_requests set status = case when p_approve then 'approved' else 'rejected' end,
         decided_at = now(), decided_by = private.current_app_user() where id = p_id;
end $$;
revoke all on function public.decide_account_request(uuid, boolean, public.user_role, text) from public, anon;
grant execute on function public.decide_account_request(uuid, boolean, public.user_role, text) to authenticated;
