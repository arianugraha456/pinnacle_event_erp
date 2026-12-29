-- CRM revision: Opportunities, Outbound/Retention, Customers/Accounts, My Tasks, CRM metrics.
-- Kept small on purpose: leads = Opportunities, contacts = Customers (existing documents keep pointing at them);
-- new tables only for what did not exist. Due/Overdue and system tasks are derived, not stored.

-- ============ master data ============
create table public.crm_master (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('segment', 'channel', 'method')),
  name text not null check (btrim(name) <> ''),
  is_active boolean not null default true,
  sort_order int not null default 0
);
create unique index crm_master_name_key on public.crm_master (kind, lower(name));
insert into public.crm_master (kind, name, sort_order)
select k, n, o::int from (values
  ('segment', array['Organisasi kampus', 'Sekolah', 'Perusahaan', 'Event organizer', 'Komunitas', 'Instansi / yayasan', 'Lainnya']),
  ('channel', array['Instagram', 'Referral', 'Website', 'WhatsApp', 'Lainnya']),
  ('method', array['WhatsApp', 'Telepon', 'Email', 'DM Instagram', 'Tatap muka'])
) v(k, names), unnest(v.names) with ordinality u(n, o);

-- ============ accounts, customers, contacts ============
create table public.crm_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  customer_type text check (customer_type in ('end_user', 'business_partner')),
  segment_id uuid references public.crm_master(id),
  sales_id uuid references public.app_users(id),
  notes text,
  retention_enabled boolean not null default false,
  retention_pattern text check (retention_pattern in ('recurring', 'interval', 'custom')),
  retention_every int check (retention_every > 0),
  retention_unit text check (retention_unit in ('day', 'week', 'month')),
  retention_date date,
  retention_decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index crm_accounts_name_key on public.crm_accounts (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));
create index crm_accounts_sales_idx on public.crm_accounts (sales_id);

alter table public.contacts
  add column account_id uuid references public.crm_accounts(id),
  add column customer_since timestamptz,
  add column planned_account text;
create index contacts_account_idx on public.contacts (account_id);

create table public.contact_persons (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  whatsapp text not null check (btrim(whatsapp) <> ''),
  position text,
  notes text,
  removed_at timestamptz,
  created_at timestamptz not null default now()
);
create index contact_persons_contact_idx on public.contact_persons (contact_id);

create function private.wa_norm(p text) returns text language sql immutable set search_path = '' as $$
  select regexp_replace(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '^0', '62')
$$;
create function private.name_norm(p text) returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'))
$$;
create function private.today() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Jakarta')::date
$$;

-- one-time input: the name and number typed on the customer become its first contact
create function private.contact_person_sync() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.type <> 'supplier' and private.wa_norm(new.phone) <> ''
     and not exists (select 1 from public.contact_persons p where p.contact_id = new.id and private.wa_norm(p.whatsapp) = private.wa_norm(new.phone)) then
    insert into public.contact_persons (contact_id, name, whatsapp) values (new.id, new.name, btrim(new.phone));
  end if;
  return null;
end $$;
create trigger trg_contacts_person after insert or update of phone on public.contacts
  for each row execute function private.contact_person_sync();

-- ============ opportunities (leads) ============
alter table public.leads
  add column origin text not null default 'inbound' check (origin in ('inbound', 'outbound')),
  add column opp_type text check (opp_type in ('new', 'existing')),
  add column channel_id uuid references public.crm_master(id),
  add column method_id uuid references public.crm_master(id),
  add column account_id uuid references public.crm_accounts(id),
  add column was_prospect boolean not null default false,
  add column opportunity_at timestamptz,
  add column archived_at timestamptz;
alter table public.leads alter column source set default 'other';
create index leads_account_idx on public.leads (account_id);

-- fixed pipeline: Prospect, Inquiry, Negotiation, Order Confirmation, Won, Lost (keys of the old stages are kept)
insert into public.workflow_stages (kind, key, label, hint, sort_order, color, sla_days, is_system)
values ('lead', 'order_confirmation', 'Order Confirmation', 'Draft SO dibuat, menunggu konfirmasi', 40, 'biru', 3, true)
on conflict (kind, key) do nothing;
update public.workflow_stages set label = 'Prospect', hint = 'Kontak masuk, kebutuhan belum diketahui', sort_order = 10, is_system = true where kind = 'lead' and key = 'new';
insert into public.workflow_stages (kind, key, label, sort_order, color, is_system)
values ('lead', 'follow_up', 'Inquiry', 20, 'biru-muda', true), ('lead', 'negotiation', 'Negotiation', 30, 'biru', true)
on conflict (kind, key) do nothing;
update public.workflow_stages set label = 'Inquiry', hint = 'Kebutuhan sudah jelas', sort_order = 20, is_system = true where kind = 'lead' and key = 'follow_up';
update public.workflow_stages set label = 'Negotiation', hint = 'Penawaran & negosiasi', sort_order = 30, is_system = true where kind = 'lead' and key = 'negotiation';
update public.leads set stage = 'follow_up' where stage not in ('new', 'follow_up', 'negotiation', 'order_confirmation', 'won', 'lost');
delete from public.workflow_stages where kind = 'lead' and key not in ('new', 'follow_up', 'negotiation', 'order_confirmation', 'won', 'lost');
alter table public.workflow_stages add constraint workflow_stages_lead_fixed check (kind <> 'lead' or key in ('new', 'follow_up', 'negotiation', 'order_confirmation', 'won', 'lost'));

create function private.lead_has_so(p_lead uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sales_orders where lead_id = p_lead and status <> 'cancelled')
$$;

-- what a user may do by hand; automatic moves come from definer functions/triggers and skip these rules
create function private.leads_rules() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'INSERT' then
    if new.stage not in ('new', 'follow_up', 'negotiation') then raise exception 'Opportunity baru dimulai dari Prospect, Inquiry, atau Negotiation'; end if;
  elsif new.stage is distinct from old.stage then
    if new.stage in ('order_confirmation', 'won') then raise exception 'Order Confirmation dan Won berpindah otomatis dari Sales Order'; end if;
    if old.stage = 'won' then raise exception 'Opportunity yang sudah Won tidak bisa dipindah'; end if;
    if old.stage = 'order_confirmation' and new.stage <> 'lost' then raise exception 'Dari Order Confirmation hanya bisa ke Lost'; end if;
    if new.stage = 'new' then raise exception 'Opportunity tidak bisa kembali menjadi Prospect'; end if;
    if old.stage = 'new' and new.stage = 'lost' then raise exception 'Prospect tidak bisa Lost; arsipkan saja'; end if;
    if old.stage = 'new' and new.stage <> 'follow_up' then raise exception 'Prospect hanya bisa dipindah ke Inquiry'; end if;
    if new.stage = 'lost' then
      if coalesce(btrim(new.lost_reason), '') = '' then raise exception 'Isi alasan Lost'; end if;
      if private.lead_has_so(old.id) then raise exception 'Masih ada Sales Order aktif. Batalkan Sales Order-nya dulu.'; end if;
    end if;
  end if;
  return new;
end $$;

-- defaults that follow from history: PIC, account, type, when it became an opportunity
create function private.leads_defaults() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.contacts;
begin
  if new.contact_id is not null then select * into c from public.contacts where id = new.contact_id; end if;
  new.account_id := coalesce(new.account_id, c.account_id);
  if tg_op = 'INSERT' then
    new.sales_id := coalesce(new.sales_id, (select sales_id from public.crm_accounts where id = new.account_id), private.current_app_user());
    new.was_prospect := new.stage = 'new';
  end if;
  if new.stage <> 'new' then
    new.archived_at := null;
    if new.opportunity_at is null and (new.stage <> 'lost' or tg_op = 'INSERT') then new.opportunity_at := coalesce(new.created_at, now());
      if tg_op = 'UPDATE' then new.opportunity_at := now(); end if;
    end if;
    if new.opp_type is null then
      new.opp_type := case when c.customer_since is not null
        or exists (select 1 from public.contacts x where x.account_id = new.account_id and x.customer_since is not null)
        then 'existing' else 'new' end;
    end if;
  end if;
  return new;
end $$;

-- ============ outbound & retention ============
create table public.crm_outbound (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('acquisition', 'retention')),
  status text not null default 'scheduled' check (status in ('scheduled', 'contacted', 'responded', 'converted', 'closed', 'skipped', 'cancelled')),
  contact_id uuid references public.contacts(id),
  account_id uuid references public.crm_accounts(id),
  sales_id uuid references public.app_users(id),
  method_id uuid references public.crm_master(id),
  lead_id uuid references public.leads(id) on delete set null,
  scheduled_date date not null default current_date,
  anchor_date date,
  next_follow_up date,
  follow_count int not null default 0,
  contacted_at timestamptz,
  responded_at timestamptz,
  closed_at timestamptz,
  notes text,
  log jsonb not null default '[]'::jsonb,
  created_by uuid references public.app_users(id),
  created_at timestamptz not null default now(),
  check (case type when 'retention' then account_id is not null else contact_id is not null end)
);
-- one open approach per target
create unique index crm_outbound_open_retention on public.crm_outbound (account_id) where type = 'retention' and status in ('scheduled', 'contacted', 'responded');
create unique index crm_outbound_open_acquisition on public.crm_outbound (contact_id) where type = 'acquisition' and status in ('scheduled', 'contacted', 'responded');
create index crm_outbound_sales_idx on public.crm_outbound (sales_id, scheduled_date);
create index crm_outbound_lead_idx on public.crm_outbound (lead_id);

create function private.outbound_defaults() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.contacts;
begin
  if current_user <> 'postgres' and pg_trigger_depth() = 1 then
    new.status := 'scheduled'; new.contacted_at := null; new.responded_at := null; new.closed_at := null;
    new.lead_id := null; new.log := '[]'::jsonb; new.follow_count := 0;
  end if;
  if new.contact_id is not null then select * into c from public.contacts where id = new.contact_id; end if;
  if new.type = 'acquisition' then
    if c.customer_since is not null then raise exception 'Sudah pernah membeli: pakai Retention, bukan Acquisition'; end if;
  else
    new.account_id := coalesce(new.account_id, c.account_id);
    if not exists (select 1 from public.contacts x where x.account_id = new.account_id and x.customer_since is not null) then
      raise exception 'Retention hanya untuk Account yang sudah pernah membeli';
    end if;
  end if;
  new.sales_id := coalesce(new.sales_id, (select sales_id from public.crm_accounts where id = new.account_id), private.current_app_user());
  new.created_by := coalesce(new.created_by, private.current_app_user());
  new.anchor_date := coalesce(new.anchor_date, new.scheduled_date);
  return new;
end $$;
create trigger trg_outbound_defaults before insert on public.crm_outbound for each row execute function private.outbound_defaults();

create function private.crm_step(d date, every int, unit text) returns date language sql immutable set search_path = '' as $$
  select (d + case unit when 'day' then make_interval(days => every) when 'week' then make_interval(weeks => every) else make_interval(months => every) end)::date
$$;

-- create the next reminder of an account (at most one open); p_anchor = previous cycle / completed order
create function private.retention_plan(p_account uuid, p_anchor date default null) returns void language plpgsql security definer set search_path = '' as $$
declare a public.crm_accounts; d date; t date := private.today();
begin
  select * into a from public.crm_accounts where id = p_account;
  if not coalesce(a.retention_enabled, false) then return; end if;
  if exists (select 1 from public.crm_outbound where account_id = p_account and type = 'retention' and status in ('scheduled', 'contacted', 'responded')) then return; end if;
  if a.retention_pattern = 'custom' then
    if a.retention_date is null or a.retention_date < t
       or exists (select 1 from public.crm_outbound where account_id = p_account and anchor_date = a.retention_date and status <> 'cancelled') then return; end if;
    d := a.retention_date;
  elsif a.retention_pattern = 'recurring' then
    if p_anchor is null then d := coalesce(a.retention_date, private.crm_step(t, a.retention_every, a.retention_unit));
    else
      d := private.crm_step(p_anchor, a.retention_every, a.retention_unit);
      while d <= t loop d := private.crm_step(d, a.retention_every, a.retention_unit); end loop;
    end if;
  else
    d := private.crm_step(coalesce(p_anchor, t), a.retention_every, a.retention_unit);
  end if;
  insert into public.crm_outbound (type, account_id, sales_id, scheduled_date, anchor_date) values ('retention', p_account, a.sales_id, d, d);
end $$;

create function public.crm_retention_set(p_account uuid, p_enabled boolean, p_pattern text default null, p_every int default null, p_unit text default null, p_date date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_last date;
begin
  perform private.require_perm(array['leads', 'kontak'], 2);
  if p_enabled then
    if p_pattern is null then raise exception 'Pilih pola Retention'; end if;
    if p_pattern = 'custom' and (p_date is null or p_date < private.today()) then raise exception 'Isi tanggal yang belum lewat'; end if;
    if p_pattern <> 'custom' and (coalesce(p_every, 0) <= 0 or p_unit is null) then raise exception 'Isi jarak waktu'; end if;
    update public.crm_accounts set retention_enabled = true, retention_pattern = p_pattern,
      retention_every = case when p_pattern <> 'custom' then p_every end, retention_unit = case when p_pattern <> 'custom' then p_unit end,
      retention_date = case when p_pattern <> 'interval' then p_date end, retention_decided_at = now() where id = p_account;
  else
    update public.crm_accounts set retention_enabled = false, retention_decided_at = now() where id = p_account;
  end if;
  -- reminders not acted on yet follow the new setting; history stays
  update public.crm_outbound set status = 'cancelled', closed_at = now(),
    log = log || jsonb_build_object('at', now(), 'by', private.current_app_user(), 'kind', 'cancelled', 'note', case when p_enabled then 'Pengaturan Retention diubah' else 'Retention dinonaktifkan' end)
    where account_id = p_account and type = 'retention' and status = 'scheduled';
  if p_enabled then
    select max(o.scheduled_date) into v_last from public.crm_outbound o where o.account_id = p_account and o.status in ('converted', 'closed', 'skipped');
    perform private.retention_plan(p_account, case when p_pattern = 'interval' then private.today() end);
  end if;
end $$;

-- every action on an approach, so history and KPI rules live in one place
create function public.crm_outbound_action(p_id uuid, p_action text, p_date date default null, p_note text default null, p_method uuid default null, p_contact uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_perm(array['leads'], 2);
  o public.crm_outbound; v_lead uuid; v_contact uuid; v_next date; v_gap int; v_max int;
  t date := private.today(); v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into o from public.crm_outbound where id = p_id for update;
  if not found then raise exception 'Data Outbound tidak ditemukan'; end if;
  if o.status not in ('scheduled', 'contacted', 'responded') then raise exception 'Siklus pendekatan ini sudah selesai'; end if;
  select value::int into v_gap from public.app_settings where key = 'crm_followup_interval_days';
  select value::int into v_max from public.app_settings where key = 'crm_followup_max';
  v_next := coalesce(p_date, case when coalesce(v_gap, 0) > 0 then t + v_gap end);

  if p_action = 'contact' then
    if o.contacted_at is not null then raise exception 'Pendekatan pertama sudah dicatat; pakai Follow-up'; end if;
    update public.crm_outbound set status = 'contacted', contacted_at = now(), method_id = coalesce(p_method, method_id), next_follow_up = v_next where id = p_id;
  elsif p_action = 'respond' then
    if o.contacted_at is null then raise exception 'Catat pendekatan pertama dulu'; end if;
    update public.crm_outbound set status = 'responded', responded_at = coalesce(responded_at, now()), next_follow_up = coalesce(p_date, next_follow_up) where id = p_id;
  elsif p_action = 'followup' then
    if o.contacted_at is null then raise exception 'Catat pendekatan pertama dulu'; end if;
    if coalesce(v_max, 0) > 0 and o.follow_count >= v_max then raise exception 'Sudah mencapai batas % follow-up', v_max; end if;
    update public.crm_outbound set follow_count = follow_count + 1,
      next_follow_up = case when coalesce(v_max, 0) > 0 and o.follow_count + 1 >= v_max then null else v_next end where id = p_id;
  elsif p_action = 'reschedule' then
    if o.status <> 'scheduled' then raise exception 'Hanya jadwal yang belum dikerjakan yang bisa dipindah'; end if;
    if p_date is null then raise exception 'Isi tanggal baru'; end if;
    update public.crm_outbound set scheduled_date = p_date where id = p_id;
  elsif p_action = 'skip' then
    if o.type <> 'retention' or o.status <> 'scheduled' then raise exception 'Skip hanya untuk Reminder Retention yang belum dikerjakan'; end if;
    update public.crm_outbound set status = 'skipped', closed_at = now() where id = p_id;
  elsif p_action = 'close' then
    update public.crm_outbound set status = 'closed', closed_at = now(), next_follow_up = null where id = p_id;
  elsif p_action = 'convert' then
    v_contact := coalesce(p_contact, o.contact_id,
      (select c.id from public.contacts c where c.account_id = o.account_id order by c.customer_since desc nulls last limit 1));
    if v_contact is null then raise exception 'Pilih Customer'; end if;
    insert into public.leads (contact_id, account_id, sales_id, stage, origin, method_id, product_interest)
    values (v_contact, o.account_id, o.sales_id, 'follow_up', 'outbound', coalesce(p_method, o.method_id), v_note) returning id into v_lead;
    update public.crm_outbound set status = 'converted', contact_id = v_contact, lead_id = v_lead, closed_at = now(), next_follow_up = null,
      contacted_at = coalesce(contacted_at, now()), responded_at = coalesce(responded_at, now()) where id = p_id;
  else
    raise exception 'Aksi tidak dikenal';
  end if;

  update public.crm_outbound set log = log || jsonb_strip_nulls(jsonb_build_object('at', now(), 'by', v_user, 'kind', p_action, 'note', v_note,
      'due', case when p_action = 'followup' then o.next_follow_up end, 'date', p_date,
      'from', case when p_action = 'reschedule' then o.scheduled_date end))
    where id = p_id;
  if o.type = 'retention' and p_action in ('skip', 'close', 'convert') then
    perform private.retention_plan(o.account_id, case when (select retention_pattern from public.crm_accounts where id = o.account_id) = 'recurring' then o.anchor_date else t end);
  end if;
  return v_lead;
end $$;

-- ============ Sales Order -> CRM ============
create function private.so_crm_check() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.contacts;
begin
  select * into c from public.contacts where id = new.contact_id;
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.contact_persons p where p.contact_id = c.id and p.removed_at is null) then
      raise exception 'Lengkapi identitas Customer dulu: minimal satu kontak dengan No. WhatsApp';
    end if;
  elsif new.status = 'confirmed' and old.status = 'draft' then
    if c.customer_since is null and c.account_id is null and coalesce(btrim(c.planned_account), '') = '' then
      raise exception 'Pilih Account dulu: Account yang sudah ada atau Account baru';
    end if;
  end if;
  return new;
end $$;
create trigger trg_sales_orders_crm_check before insert or update of status on public.sales_orders
  for each row execute function private.so_crm_check();

create function private.so_crm() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.lead_id is null then return null; end if;
  if new.status = 'draft' then
    update public.leads set stage = 'order_confirmation', estimated_value = coalesce(nullif(new.total, 0), estimated_value)
      where id = new.lead_id and (stage in ('new', 'follow_up', 'negotiation') or (tg_op = 'UPDATE' and stage = 'won' and old.status = 'confirmed'));
    update public.leads set estimated_value = new.total where id = new.lead_id and stage = 'order_confirmation' and new.total > 0 and estimated_value is distinct from new.total;
  elsif new.status = 'confirmed' then
    update public.leads set stage = 'won', estimated_value = new.total where id = new.lead_id and (stage <> 'won' or estimated_value is distinct from new.total);
  elsif new.status = 'cancelled' and not private.lead_has_so(new.lead_id) then
    update public.leads set stage = 'negotiation' where id = new.lead_id and stage in ('order_confirmation', 'won');
  end if;
  return null;
end $$;
create trigger trg_sales_orders_crm_new after insert on public.sales_orders for each row execute function private.so_crm();
-- no column list: the total is recalculated by another trigger when items change
create trigger trg_sales_orders_crm after update on public.sales_orders for each row
  when ((old.status, old.total, old.lead_id) is distinct from (new.status, new.total, new.lead_id)) execute function private.so_crm();

-- first verified payment: the Customer and (if needed) the Account come into being
create function private.payment_crm() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.contacts; s public.sales_orders; v_acc uuid; v_name text;
begin
  select o.* into s from public.invoices i join public.sales_orders o on o.id = i.sales_order_id where i.id = new.invoice_id;
  select * into c from public.contacts where id = s.contact_id for update;
  if c.id is null or c.customer_since is not null then return null; end if;
  v_acc := c.account_id;
  if v_acc is null then
    v_name := coalesce(nullif(btrim(c.planned_account), ''), nullif(btrim(c.organization_name), ''), c.name);
    select id into v_acc from public.crm_accounts where private.name_norm(name) = private.name_norm(v_name);
    if v_acc is null then
      insert into public.crm_accounts (name, sales_id) values (btrim(v_name), s.sales_id) returning id into v_acc;
    end if;
  end if;
  update public.contacts set account_id = v_acc, customer_since = new.paid_at, planned_account = null,
    type = case when type = 'supplier' then 'both'::public.contact_type else type end where id = c.id;
  update public.leads set account_id = v_acc where contact_id = c.id and account_id is null;
  return null;
end $$;
create trigger trg_payments_crm after insert on public.payments for each row execute function private.payment_crm();

-- "Completed" = handed over, fully paid and partnership duties done
create function private.so_completed(s public.sales_orders) returns boolean language sql stable security definer set search_path = '' as $$
  select s.status = 'confirmed' and s.delivered_at is not null
    and exists (select 1 from public.invoices i where i.sales_order_id = s.id)
    and not exists (select 1 from public.invoices i where i.sales_order_id = s.id and i.status <> 'paid')
    and (not s.is_partnership or ((not s.follow_required or s.follow_verified_at is not null) and (not s.content_required or s.content_done_at is not null)))
$$;

-- interval retention counts from the last completed order
create function private.completion_crm() returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.sales_orders; a public.crm_accounts; d date;
begin
  if tg_table_name = 'invoices' then select * into s from public.sales_orders where id = new.sales_order_id;
  else s := new; end if;
  if not private.so_completed(s) then return null; end if;
  select x.* into a from public.contacts c join public.crm_accounts x on x.id = c.account_id where c.id = s.contact_id;
  if a.retention_enabled and a.retention_pattern = 'interval' then
    d := private.crm_step(private.today(), a.retention_every, a.retention_unit);
    update public.crm_outbound set scheduled_date = d, anchor_date = d where account_id = a.id and type = 'retention' and status = 'scheduled';
    perform private.retention_plan(a.id, private.today());
  end if;
  return null;
end $$;
create trigger trg_sales_orders_completion after update of delivered_at, follow_verified_at, content_done_at on public.sales_orders
  for each row execute function private.completion_crm();
create trigger trg_invoices_completion after update of status on public.invoices
  for each row when (new.status = 'paid' and old.status <> 'paid') execute function private.completion_crm();

-- choose the account before the order is confirmed
create function public.crm_set_account(p_contact uuid, p_account uuid default null, p_new_name text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm(array['sales-order', 'leads', 'kontak'], 2);
  if p_account is null then
    if coalesce(btrim(p_new_name), '') = '' then raise exception 'Pilih Account atau isi nama Account baru'; end if;
    if exists (select 1 from public.crm_accounts where private.name_norm(name) = private.name_norm(p_new_name)) then
      raise exception 'Account "%" sudah ada. Pilih dari daftar Account.', btrim(p_new_name);
    end if;
  end if;
  update public.contacts set account_id = p_account, planned_account = case when p_account is null then btrim(p_new_name) end where id = p_contact;
  update public.leads set account_id = p_account where contact_id = p_contact and p_account is not null;
end $$;

-- duplicate check before creating a customer / account
create function public.crm_duplicates(p_name text default null, p_phone text default null, p_except uuid default null)
returns table (kind text, id uuid, name text) language sql stable security definer set search_path = '' as $$
  select 'account', a.id, a.name from public.crm_accounts a
   where private.can_any(array['leads', 'kontak'], 1) and private.name_norm(p_name) <> '' and private.name_norm(a.name) = private.name_norm(p_name)
  union all
  select 'customer', c.id, coalesce(c.organization_name, c.name) from public.contacts c
   where private.can_any(array['leads', 'kontak'], 1) and c.type <> 'supplier' and c.id is distinct from p_except
     and ((private.name_norm(p_name) <> '' and private.name_norm(coalesce(nullif(c.organization_name, ''), c.name)) = private.name_norm(p_name))
       or (length(private.wa_norm(p_phone)) >= 8 and exists (select 1 from public.contact_persons p where p.contact_id = c.id and private.wa_norm(p.whatsapp) = private.wa_norm(p_phone))))
$$;

-- Owner moves work to another Sales PIC; closed history keeps its original PIC
create function public.crm_reassign(p_to uuid, p_from uuid default null, p_account uuid default null, p_lead uuid default null, p_outbound uuid default null)
returns int language plpgsql security definer set search_path = '' as $$
declare n int := 0; k int;
begin
  if not private.is_owner() then raise exception 'Hanya Owner yang bisa mengganti Sales PIC secara massal'; end if;
  if not exists (select 1 from public.app_users where id = p_to and is_active) then raise exception 'Sales PIC tujuan tidak aktif'; end if;
  if num_nonnulls(p_from, p_account, p_lead, p_outbound) <> 1 then raise exception 'Pilih satu sasaran'; end if;
  update public.crm_accounts set sales_id = p_to where (sales_id = p_from or id = p_account); get diagnostics k = row_count; n := n + k;
  update public.leads set sales_id = p_to where stage not in ('won', 'lost') and (sales_id = p_from or account_id = p_account or id = p_lead); get diagnostics k = row_count; n := n + k;
  update public.crm_outbound set sales_id = p_to where status in ('scheduled', 'contacted', 'responded') and (sales_id = p_from or account_id = p_account or id = p_outbound or lead_id = p_lead); get diagnostics k = row_count; n := n + k;
  if p_from is not null then
    update public.tasks set assignee_id = p_to where assignee_id = p_from and done_at is null; get diagnostics k = row_count; n := n + k;
  end if;
  return n;
end $$;

-- ============ My Tasks ============
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (btrim(title) <> ''),
  description text,
  assignee_id uuid not null references public.app_users(id),
  due_date date not null,
  priority public.lead_priority not null default 'medium',
  attachment_url text,
  done_at timestamptz,
  created_by uuid references public.app_users(id),
  created_at timestamptz not null default now()
);
create index tasks_assignee_idx on public.tasks (assignee_id, due_date) where done_at is null;

create function public.task_done(p_id uuid, p_done boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks set done_at = case when p_done then now() end
   where id = p_id and (assignee_id = private.current_app_user() or private.is_owner());
  if not found then raise exception 'Hanya PIC tugas yang bisa menyelesaikan'; end if;
end $$;

-- own work up to Saturday of this week; system tasks come straight from the CRM records, so they close by themselves
create function public.my_tasks(p_user uuid default null, p_all boolean default false)
returns table (kind text, id uuid, title text, detail text, due date, user_id uuid, user_name text, priority text, link text, attachment_url text)
language sql stable security definer set search_path = '' as $$
  with me as (select private.current_app_user() as id, private.today() as t, private.is_owner() as owner),
  x as (
    select 'manual' as kind, k.id, k.title, k.description as detail, k.due_date as due, k.assignee_id as user_id, k.priority::text as priority,
           null::text as link, k.attachment_url
      from public.tasks k where k.done_at is null
    union all
    select 'followup', l.id, 'Follow-up: ' || coalesce(c.organization_name, c.name, 'Prospect'), l.product_interest, l.next_follow_up, l.sales_id, l.priority::text,
           '/leads?id=' || l.id, null
      from public.leads l left join public.contacts c on c.id = l.contact_id
     where l.next_follow_up is not null and l.stage not in ('won', 'lost') and l.archived_at is null
    union all
    select case o.type when 'retention' then 'retention' else 'outbound' end, o.id,
           case when o.contacted_at is null then case o.type when 'retention' then 'Reminder Retention: ' else 'Outbound: ' end else 'Follow-up Outbound: ' end
             || coalesce(a.name, c.organization_name, c.name), o.notes,
           case when o.contacted_at is null then o.scheduled_date else o.next_follow_up end, o.sales_id, 'medium', '/outbound?id=' || o.id, null
      from public.crm_outbound o left join public.crm_accounts a on a.id = o.account_id left join public.contacts c on c.id = o.contact_id
     where o.status in ('scheduled', 'contacted', 'responded') and (o.contacted_at is null or o.next_follow_up is not null)
    union all
    select 'retention_setup', a.id, 'Tentukan Retention: ' || a.name, 'Order pertama sudah selesai', (select t from me), a.sales_id, 'medium', '/kontak?account=' || a.id, null
      from public.crm_accounts a
     where a.retention_decided_at is null and exists (select 1 from public.contacts c join public.sales_orders s on s.contact_id = c.id
       where c.account_id = a.id and private.so_completed(s))
    union all
    select 'work_order', w.id, 'Work Order ' || w.wo_number, null, w.target_date, w.assigned_to, 'medium', '/work-order/' || w.id, null
      from public.work_orders w where w.assigned_to is not null and w.target_date is not null and w.stage <> 'selesai'
  )
  select x.kind, x.id, x.title, x.detail, x.due, x.user_id, u.full_name, x.priority, x.link, x.attachment_url
    from x cross join me left join public.app_users u on u.id = x.user_id
   where me.id is not null
     and x.due <= (date_trunc('week', me.t)::date + 5)
     and case when me.owner and p_all then true
              when me.owner and p_user is not null then x.user_id = p_user
              else x.user_id = me.id end
   order by x.due, x.priority
$$;

-- ============ CRM metrics (computed, nothing stored) ============
create function public.crm_metrics(p_from date, p_to date, p_sales uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := private.current_app_user(); r jsonb; t date := private.today(); v_prev date := p_from - (p_to - p_from + 1);
begin
  if v_me is null or not private.can_any(array['leads', 'kontak'], 1) then raise exception 'Anda tidak punya hak untuk melihat angka CRM'; end if;
  if not private.is_owner() then p_sales := v_me; end if;
  with
  buy as ( -- confirmed orders, with their customer and account
    select s.id, s.total, (coalesce(s.confirmed_at, s.created_at) at time zone 'Asia/Jakarta')::date as d, c.id as cust, c.account_id as acc, c.customer_since, a.sales_id
      from public.sales_orders s join public.contacts c on c.id = s.contact_id left join public.crm_accounts a on a.id = c.account_id
     where s.status = 'confirmed'),
  mine as (select * from buy where p_sales is null or sales_id = p_sales),
  first as (select acc, min(d) as d from buy where acc is not null group by acc),
  cur as (select * from mine where d between p_from and p_to),
  prev_acc as (select distinct acc from mine where acc is not null and d between v_prev and p_from - 1),
  cur_acc as (select distinct acc from cur where acc is not null),
  opp as (select * from public.leads l where l.opportunity_at is not null and (l.opportunity_at at time zone 'Asia/Jakarta')::date between p_from and p_to
            and (p_sales is null or l.sales_id = p_sales)),
  pros as (select * from public.leads l where l.was_prospect and (l.created_at at time zone 'Asia/Jakarta')::date between p_from and p_to
            and (p_sales is null or l.sales_id = p_sales)),
  ob as (select * from public.crm_outbound o where (p_sales is null or o.sales_id = p_sales)),
  sent as (select * from ob where (contacted_at at time zone 'Asia/Jakarta')::date between p_from and p_to),
  fu as (
    select (e ->> 'due')::date as due, ((e ->> 'at')::timestamptz at time zone 'Asia/Jakarta')::date as done
      from ob, jsonb_array_elements(ob.log) e where e ->> 'kind' = 'followup' and e ? 'due' and (e ->> 'due')::date between p_from and p_to
    union all
    select next_follow_up, null from ob where status in ('contacted', 'responded') and next_follow_up between p_from and least(p_to, t - 1)),
  ret as (select * from ob where type = 'retention' and status not in ('cancelled', 'skipped') and anchor_date between p_from and least(p_to, t))
  select jsonb_build_object(
    'new_customers', (select count(*) from public.contacts c left join public.crm_accounts a on a.id = c.account_id
        where (c.customer_since at time zone 'Asia/Jakarta')::date between p_from and p_to and (p_sales is null or a.sales_id = p_sales)),
    'new_accounts', (select count(*) from first f join public.crm_accounts a on a.id = f.acc where f.d between p_from and p_to and (p_sales is null or a.sales_id = p_sales)),
    'prospects', (select count(*) from pros),
    'prospects_converted', (select count(*) from pros where opportunity_at is not null),
    'acquisition_revenue', (select coalesce(sum(c.total), 0) from cur c join first f on f.acc = c.acc where f.d >= p_from),
    'retention_revenue', (select coalesce(sum(c.total), 0) from cur c join first f on f.acc = c.acc where f.d < p_from),
    'lifetime_revenue', (select coalesce(sum(total), 0) from mine where acc is not null),
    'revenue', (select coalesce(sum(total), 0) from cur where acc is not null),
    'revenue_prev', (select coalesce(sum(total), 0) from mine where acc is not null and d between v_prev and p_from - 1),
    'accounts_prev', (select count(*) from prev_acc),
    'accounts_retained', (select count(*) from prev_acc join cur_acc using (acc)),
    'buyers', (select count(distinct cust) from cur),
    'repeat_buyers', (select count(*) from (select cust from cur group by cust having count(*) >= 2) z),
    'orders', (select count(*) from cur where acc is not null),
    'buying_accounts', (select count(*) from cur_acc),
    'opportunities', (select count(*) from opp),
    'won', (select count(*) from opp where stage = 'won'),
    'lost', (select count(*) from opp where stage = 'lost'),
    'pipeline_value', (select coalesce(sum(estimated_value), 0) from public.leads where stage in ('follow_up', 'negotiation', 'order_confirmation') and (p_sales is null or sales_id = p_sales)),
    'won_value', (select coalesce(sum(s.total), 0) from public.sales_orders s where s.status = 'confirmed'
        and (s.confirmed_at at time zone 'Asia/Jakarta')::date between p_from and p_to and (p_sales is null or s.sales_id = p_sales)),
    'cycle_days', (select round(avg(extract(epoch from stage_changed_at - opportunity_at) / 86400)::numeric, 1) from opp where stage = 'won'),
    'lost_reasons', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'n', n) order by n desc), '[]') from
        (select coalesce(nullif(btrim(lost_reason), ''), '-') as reason, count(*) as n from opp where stage = 'lost' group by 1) z),
    'channels', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'n', n, 'won', w) order by n desc), '[]') from
        (select coalesce(m.name, 'Belum diisi') as name, count(*) as n, count(*) filter (where o.stage = 'won') as w from opp o left join public.crm_master m on m.id = o.channel_id group by 1) z),
    'outbound_acquisition', (select count(*) from sent where type = 'acquisition'),
    'outbound_retention', (select count(*) from sent where type = 'retention'),
    'outbound_today', (select count(*) from ob where (contacted_at at time zone 'Asia/Jakarta')::date = t),
    'outbound_responded', (select count(*) from sent where responded_at is not null),
    'outbound_converted', (select count(*) from sent where lead_id is not null),
    'followup_due', (select count(*) from fu),
    'followup_ontime', (select count(*) from fu where done <= due),
    'retention_due', (select count(*) from ret),
    'retention_ontime', (select count(*) from ret where (contacted_at at time zone 'Asia/Jakarta')::date <= anchor_date),
    'daily_target', (select value from public.app_settings where key = 'crm_outbound_daily_target')
  ) into r;
  return r;
end $$;

-- ============ security ============
alter table public.crm_master enable row level security;
alter table public.crm_accounts enable row level security;
alter table public.contact_persons enable row level security;
alter table public.crm_outbound enable row level security;
alter table public.tasks enable row level security;
revoke all on public.crm_master, public.crm_accounts, public.contact_persons, public.crm_outbound, public.tasks from anon;
grant select, insert, update, delete on public.crm_master, public.crm_accounts, public.contact_persons, public.crm_outbound, public.tasks to authenticated, service_role;

create policy crm_master_select on public.crm_master for select to authenticated using ((select private.current_app_user()) is not null);
create policy crm_master_insert on public.crm_master for insert to authenticated with check ((select private.is_owner()));
create policy crm_master_update on public.crm_master for update to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));
create policy crm_master_delete on public.crm_master for delete to authenticated using ((select private.is_owner()));

do $$
declare t text;
begin
  foreach t in array array['crm_accounts', 'contact_persons'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select private.can_any(array[''kontak'',''leads'',''sales-order''], 1)))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.can_any(array[''kontak'',''leads''], 2)))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select private.can_any(array[''kontak'',''leads''], 2))) with check ((select private.can_any(array[''kontak'',''leads''], 2)))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select private.can_any(array[''kontak''], 3)))', t || '_delete', t);
  end loop;
end $$;

-- approaches change only through crm_outbound_action
create policy crm_outbound_select on public.crm_outbound for select to authenticated using ((select private.can_any(array['leads'], 1)));
create policy crm_outbound_insert on public.crm_outbound for insert to authenticated with check ((select private.can_any(array['leads'], 2)));
create policy crm_outbound_delete on public.crm_outbound for delete to authenticated using ((select private.can_any(array['leads'], 3)));

create policy tasks_select on public.tasks for select to authenticated using (
  (select private.is_owner()) or assignee_id = (select private.current_app_user()) or created_by = (select private.current_app_user()));
create policy tasks_insert on public.tasks for insert to authenticated with check (
  created_by = (select private.current_app_user()) and done_at is null
  and (assignee_id = (select private.current_app_user()) or (select private.can_any(array['tugas'], 1))));
create policy tasks_update on public.tasks for update to authenticated
  using ((select private.is_owner()) or created_by = (select private.current_app_user()))
  with check ((select private.is_owner()) or (created_by = (select private.current_app_user())
    and (assignee_id = created_by or (select private.can_any(array['tugas'], 1)))));
create policy tasks_delete on public.tasks for delete to authenticated using ((select private.is_owner()) or created_by = (select private.current_app_user()));
alter table public.tasks alter column created_by set default private.current_app_user();

create trigger trg_leads_defaults before insert or update on public.leads for each row execute function private.leads_defaults();
create trigger trg_leads_rules before insert or update on public.leads for each row execute function private.leads_rules();
create trigger trg_crm_master_audit after insert or update or delete on public.crm_master for each row execute function private.audit_row();
create trigger trg_crm_accounts_audit after insert or update or delete on public.crm_accounts for each row execute function private.audit_row();
create trigger trg_contact_persons_audit after insert or update or delete on public.contact_persons for each row execute function private.audit_row();
create trigger trg_crm_outbound_audit after insert or update or delete on public.crm_outbound for each row execute function private.audit_row();
create trigger trg_tasks_audit after insert or update or delete on public.tasks for each row execute function private.audit_row();

do $$
declare t text;
begin
  if exists (select 1 from pg_roles where rolname = 'erp_mcp_reader') then
    foreach t in array array['crm_master', 'crm_accounts', 'contact_persons', 'crm_outbound', 'tasks'] loop
      execute format('grant select on public.%I to erp_mcp_reader', t);
      execute format('create policy %I on public.%I for select to erp_mcp_reader using (true)', t || '_mcp', t);
    end loop;
  end if;
end $$;

revoke all on function private.contact_person_sync(), private.lead_has_so(uuid), private.leads_rules(), private.leads_defaults(), private.outbound_defaults(),
  private.retention_plan(uuid, date), private.so_crm_check(), private.so_crm(), private.payment_crm(), private.so_completed(public.sales_orders), private.completion_crm(),
  private.wa_norm(text), private.name_norm(text), private.today(), private.crm_step(date, int, text) from public, anon;
grant execute on function private.lead_has_so(uuid), private.wa_norm(text), private.name_norm(text), private.today() to authenticated, service_role;
revoke all on function public.crm_retention_set(uuid, boolean, text, int, text, date), public.crm_outbound_action(uuid, text, date, text, uuid, uuid),
  public.crm_set_account(uuid, uuid, text), public.crm_duplicates(text, text, uuid), public.crm_reassign(uuid, uuid, uuid, uuid, uuid),
  public.task_done(uuid, boolean), public.my_tasks(uuid, boolean), public.crm_metrics(date, date, uuid) from public, anon;
grant execute on function public.crm_retention_set(uuid, boolean, text, int, text, date), public.crm_outbound_action(uuid, text, date, text, uuid, uuid),
  public.crm_set_account(uuid, uuid, text), public.crm_duplicates(text, text, uuid), public.crm_reassign(uuid, uuid, uuid, uuid, uuid),
  public.task_done(uuid, boolean), public.my_tasks(uuid, boolean), public.crm_metrics(date, date, uuid) to authenticated, service_role;

-- facts the system derives cannot be typed in by hand
create function private.crm_protect() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 then return new; end if;
  if tg_table_name = 'contacts' then
    if tg_op = 'INSERT' then new.customer_since := null;
    elsif new.customer_since is distinct from old.customer_since then raise exception 'Customer terbentuk otomatis dari pembayaran yang diverifikasi';
    end if;
  elsif tg_table_name = 'leads' then
    if tg_op = 'INSERT' then new.opp_type := null; new.opportunity_at := null;
    else new.opp_type := old.opp_type; new.opportunity_at := old.opportunity_at; new.was_prospect := old.was_prospect; new.origin := old.origin;
    end if;
  elsif tg_op = 'UPDATE' and (new.retention_enabled, new.retention_pattern, new.retention_every, new.retention_unit, new.retention_date, new.retention_decided_at)
      is distinct from (old.retention_enabled, old.retention_pattern, old.retention_every, old.retention_unit, old.retention_date, old.retention_decided_at) then
    raise exception 'Ubah Retention lewat pengaturan Retention';
  end if;
  return new;
end $$;
revoke all on function private.crm_protect() from public, anon;
create trigger trg_contacts_protect before insert or update on public.contacts for each row execute function private.crm_protect();
create trigger trg_accounts_protect before update on public.crm_accounts for each row execute function private.crm_protect();
-- "0" so it runs before the other lead triggers
create trigger trg_leads_0_protect before insert or update on public.leads for each row execute function private.crm_protect();

-- ============ existing data ============
insert into public.contact_persons (contact_id, name, whatsapp)
select id, name, btrim(phone) from public.contacts where type <> 'supplier' and private.wa_norm(phone) <> '';

-- contacts that already paid are Customers; one Account per organisation name
with paid as (
  select c.id, coalesce(nullif(btrim(c.organization_name), ''), c.name) as acc_name, min(p.paid_at) as since,
         (array_agg(s.sales_id order by s.created_at desc) filter (where s.sales_id is not null))[1] as sales_id
    from public.contacts c join public.sales_orders s on s.contact_id = c.id join public.invoices i on i.sales_order_id = s.id
    join public.payments p on p.invoice_id = i.id group by c.id),
acc as (
  insert into public.crm_accounts (name, sales_id, created_at)
  select min(btrim(acc_name)), (array_agg(sales_id order by since desc) filter (where sales_id is not null))[1], min(since)
    from paid group by private.name_norm(acc_name) returning id, name)
update public.contacts c set customer_since = paid.since, account_id = acc.id
  from paid join acc on private.name_norm(acc.name) = private.name_norm(paid.acc_name) where c.id = paid.id;

update public.leads l set
  channel_id = (select id from public.crm_master m where m.kind = 'channel' and m.name = case l.source::text
     when 'instagram' then 'Instagram' when 'referral' then 'Referral' when 'website' then 'Website' when 'whatsapp' then 'WhatsApp' else 'Lainnya' end),
  account_id = (select account_id from public.contacts c where c.id = l.contact_id),
  was_prospect = l.stage = 'new',
  opportunity_at = case when l.stage <> 'new' then l.created_at end,
  opp_type = case when l.stage <> 'new' then case when exists (select 1 from public.contacts c where c.id = l.contact_id and c.customer_since::date < l.created_at::date) then 'existing' else 'new' end end;

update public.crm_accounts a set segment_id = (
  select m.id from public.leads l join public.crm_master m on m.kind = 'segment' and m.name = l.customer_category
   where l.account_id = a.id order by l.created_at desc limit 1);

update public.leads l set stage = 'order_confirmation'
 where l.stage in ('new', 'follow_up', 'negotiation') and exists (select 1 from public.sales_orders s where s.lead_id = l.id and s.status = 'draft');
