-- Intake rules: one validated way into a Draft SO, quotations always tied to an Opportunity,
-- no hand-made Accounts, Account choice carried from the Opportunity to the order.

alter table public.sales_orders add column request_id uuid unique;

-- the Opportunity an order or quotation belongs to: the chosen one, or a new one when the need is written down
create function private.resolve_opportunity(p_contact uuid, p_lead uuid, p_need text) returns uuid language plpgsql security definer set search_path = '' as $$
declare l public.leads; v_id uuid;
begin
  if p_lead is not null then
    select * into l from public.leads where id = p_lead;
    if not found then raise exception 'Opportunity tidak ditemukan'; end if;
    return l.id;
  end if;
  if not exists (select 1 from public.contacts where id = p_contact) then raise exception 'Pilih pelanggan dulu'; end if;
  if coalesce(btrim(p_need), '') = '' then raise exception 'Pilih Opportunity, atau isi kebutuhan pelanggan untuk Opportunity baru'; end if;
  insert into public.leads (contact_id, stage, product_interest, sales_id)
  values (p_contact, 'follow_up', btrim(p_need), private.current_app_user()) returning id into v_id;
  -- the Account PIC keeps an old account's new business
  update public.leads x set sales_id = a.sales_id from public.crm_accounts a where x.id = v_id and a.id = x.account_id and a.sales_id is not null;
  return v_id;
end $$;

drop function public.create_draft_order(uuid, uuid);
create function public.create_draft_order(p_contact uuid default null, p_lead uuid default null, p_need text default null, p_request uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid := private.require_perm(array['sales-order', 'leads'], 2); l public.leads; v_so uuid; v_lead uuid; v_contact uuid;
begin
  v_contact := coalesce(p_contact, (select contact_id from public.leads where id = p_lead));
  if v_contact is null then raise exception 'Pilih pelanggan dulu'; end if;
  -- one at a time per customer, so a double click or a retry finds the first order
  perform 1 from public.contacts where id = v_contact for update;
  select id into v_so from public.sales_orders
   where (p_request is not null and request_id = p_request) or (p_lead is not null and lead_id = p_lead and status = 'draft') limit 1;
  if v_so is not null then return v_so; end if;
  v_lead := private.resolve_opportunity(v_contact, p_lead, p_need);
  select * into l from public.leads where id = v_lead;
  insert into public.sales_orders (lead_id, contact_id, so_number, status, event_date, sales_id, notes, request_id)
  values (v_lead, v_contact, '', 'draft', l.event_date, coalesce(l.sales_id, v_user),
          nullif(concat_ws(E'\n', l.product_interest, case when l.qty_estimate is not null then 'Perkiraan jumlah: ' || l.qty_estimate end, l.spec_notes), ''), p_request)
  returning id into v_so;
  return v_so;
end $$;

create function public.create_quotation(p_contact uuid, p_lead uuid default null, p_need text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_lead uuid; v_id uuid;
begin
  perform private.require_perm(array['quotation'], 2);
  v_lead := private.resolve_opportunity(p_contact, p_lead, p_need);
  insert into public.quotations (contact_id, lead_id, quotation_number, status) values (p_contact, v_lead, '', 'draft') returning id into v_id;
  return v_id;
end $$;

-- every quotation belongs to an Opportunity of the same customer
create function private.quotation_crm_check() returns trigger language plpgsql security definer set search_path = '' as $$
declare l public.leads;
begin
  if new.parent_id is not null then return new; end if; -- a revision keeps what its parent had
  if new.lead_id is null then raise exception 'Setiap Quotation harus terhubung ke Opportunity'; end if;
  select * into l from public.leads where id = new.lead_id;
  if l.contact_id is distinct from new.contact_id then raise exception 'Opportunity itu milik customer lain'; end if;
  if tg_op = 'INSERT' then
    if l.stage in ('won', 'lost') then raise exception 'Opportunity sudah % ; buat Opportunity baru', initcap(l.stage); end if;
    if l.archived_at is not null then raise exception 'Prospect ini diarsipkan. Aktifkan lagi dan catat kebutuhannya dulu.'; end if;
    if l.stage = 'new' then
      if coalesce(btrim(l.product_interest), '') = '' then raise exception 'Catat kebutuhan Prospect dulu (Produk yang diminati)'; end if;
      update public.leads set stage = 'follow_up' where id = l.id;
    end if;
  end if;
  return new;
end $$;
create trigger trg_quotations_crm_check before insert or update of lead_id, contact_id on public.quotations
  for each row execute function private.quotation_crm_check();

-- the single rule for Draft SOs, whichever button or request created them
create or replace function private.so_crm_check() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.contacts; l public.leads; v_other text;
  v_link boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then v_link := (new.lead_id, new.contact_id) is distinct from (old.lead_id, old.contact_id); end if;
  select * into c from public.contacts where id = new.contact_id;
  if v_link then
    if not exists (select 1 from public.contact_persons p where p.contact_id = c.id and p.removed_at is null) then
      raise exception 'Lengkapi identitas Customer dulu: minimal satu kontak dengan No. WhatsApp';
    end if;
    if new.lead_id is null then raise exception 'Setiap Draft SO harus terhubung ke Opportunity'; end if;
    select * into l from public.leads where id = new.lead_id for update;
    if l.contact_id is distinct from new.contact_id then raise exception 'Opportunity itu milik customer lain'; end if;
    if l.stage in ('won', 'lost') then raise exception 'Opportunity sudah % ; buat Opportunity baru', initcap(l.stage); end if;
    if l.archived_at is not null then raise exception 'Prospect ini diarsipkan. Aktifkan lagi dan catat kebutuhannya dulu.'; end if;
    if l.stage = 'new' and coalesce(btrim(l.product_interest), '') = '' then raise exception 'Catat kebutuhan Prospect dulu (Produk yang diminati)'; end if;
    select so_number into v_other from public.sales_orders where lead_id = new.lead_id and status = 'draft' and id <> new.id limit 1;
    if v_other is not null then raise exception 'Opportunity ini sudah punya Draft SO %', v_other; end if;
  end if;
  if c.customer_since is null and c.account_id is null and coalesce(btrim(c.planned_account), '') = '' then
    update public.contacts set account_id = (select account_id from public.leads where id = new.lead_id)
      where id = c.id returning account_id into c.account_id;
  end if;
  if tg_op = 'UPDATE' and new.status = 'confirmed' and old.status = 'draft'
     and c.customer_since is null and c.account_id is null and coalesce(btrim(c.planned_account), '') = '' then
    raise exception 'Pilih Account dulu: Account yang sudah ada atau Account baru';
  end if;
  return new;
end $$;
drop trigger trg_sales_orders_crm_check on public.sales_orders;
create trigger trg_sales_orders_crm_check before insert or update of status, lead_id, contact_id on public.sales_orders
  for each row execute function private.so_crm_check();

-- the Account picked on an Opportunity follows the not-yet-paying contact
create function private.lead_account_sync() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.account_id is not distinct from old.account_id then return null; end if;
  elsif new.account_id is null then return null;
  end if;
  update public.contacts set account_id = new.account_id, planned_account = case when new.account_id is null then planned_account end
    where id = new.contact_id and customer_since is null and account_id is distinct from new.account_id;
  return null;
end $$;
create trigger trg_leads_account_sync after insert or update of account_id on public.leads for each row execute function private.lead_account_sync();

-- only refill the Account from the contact for a new or re-pointed Opportunity, so it can also be cleared
create or replace function private.leads_defaults() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.contacts;
begin
  if new.contact_id is not null then select * into c from public.contacts where id = new.contact_id; end if;
  if tg_op = 'INSERT' then new.account_id := coalesce(new.account_id, c.account_id);
  elsif new.contact_id is distinct from old.contact_id then new.account_id := c.account_id;
  end if;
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

create or replace function public.crm_set_account(p_contact uuid, p_account uuid default null, p_new_name text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm(array['sales-order', 'leads', 'kontak'], 2);
  if p_account is null then
    if coalesce(btrim(p_new_name), '') = '' then raise exception 'Pilih Account atau isi nama Account baru'; end if;
    if exists (select 1 from public.crm_accounts where private.name_norm(name) = private.name_norm(p_new_name)) then
      raise exception 'Account "%" sudah ada. Pilih dari daftar Account.', btrim(p_new_name);
    end if;
  end if;
  update public.leads set account_id = p_account where contact_id = p_contact and stage not in ('won', 'lost');
  update public.contacts set account_id = p_account, planned_account = case when p_account is null then btrim(p_new_name) end where id = p_contact;
end $$;

-- Accounts are only created by the first verified payment; two payments at once must not make two
drop policy crm_accounts_insert on public.crm_accounts;
create or replace function private.payment_crm() returns trigger language plpgsql security definer set search_path = '' as $$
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
      insert into public.crm_accounts (name, sales_id) values (btrim(v_name), s.sales_id) on conflict do nothing returning id into v_acc;
    end if;
    if v_acc is null then -- another payment created it a moment ago
      select id into v_acc from public.crm_accounts where private.name_norm(name) = private.name_norm(v_name);
    end if;
  end if;
  update public.contacts set account_id = v_acc, customer_since = new.paid_at, planned_account = null,
    type = case when type = 'supplier' then 'both'::public.contact_type else type end where id = c.id;
  update public.leads set account_id = v_acc where contact_id = c.id and account_id is null;
  return null;
end $$;
create or replace function public.crm_metrics(p_from date, p_to date, p_sales uuid default null)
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
  -- retention and frequency count only purchases whose money has been verified
  paid as (select * from mine x where exists (select 1 from public.invoices i join public.payments p on p.invoice_id = i.id where i.sales_order_id = x.id)),
  paid_cur as (select * from paid where d between p_from and p_to),
  prev_acc as (select distinct acc from paid where acc is not null and d between v_prev and p_from - 1),
  cur_acc as (select distinct acc from paid_cur where acc is not null),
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
    'buyers', (select count(distinct cust) from paid_cur),
    'repeat_buyers', (select count(*) from (select cust from paid_cur group by cust having count(*) >= 2) z),
    'orders', (select count(*) from paid_cur where acc is not null),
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

revoke all on function private.resolve_opportunity(uuid, uuid, text), private.quotation_crm_check(), private.lead_account_sync() from public, anon, authenticated;
revoke all on function public.create_draft_order(uuid, uuid, text, uuid), public.create_quotation(uuid, uuid, text) from public, anon;
grant execute on function public.create_draft_order(uuid, uuid, text, uuid), public.create_quotation(uuid, uuid, text) to authenticated;
