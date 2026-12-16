-- Cash cards & reconciliation.
-- Money is no longer recorded on an invoice or PO. Every receipt or disbursement is first a "card"
-- (cash_transactions: Dana Masuk KM/... or Dana Keluar KK/...) on a bank/cash account. A card is then
-- reconciled (allocated) to one or more invoices (payments) or POs (purchase_payments), in part or in full.
--
-- Accounting (revenue stays cash-based, as before):
--   card in        Dr Kas/Bank            Cr 2-1300 Dana Masuk Belum Dialokasikan
--   → invoice      Dr 2-1300              Cr 4-1000 Pendapatan Penjualan          (dated on the card date)
--   card out       Dr 1-1500 Dana Keluar Belum Dialokasikan   Cr Kas/Bank
--   → PO           Dr 2-1100 Utang Usaha  Cr 1-1500                               (dated on the card date)
-- A fully reconciled card nets to exactly the old journals (Dr Kas / Cr Pendapatan, Dr Utang / Cr Kas).
-- Existing payments and PO payments are converted into cards below.

-- A. accounts ---------------------------------------------------------------------------------
insert into public.chart_of_accounts (code, name, type, is_system) values
  ('1-1500', 'Dana Keluar Belum Dialokasikan', 'asset', true),
  ('2-1300', 'Dana Masuk Belum Dialokasikan', 'liability', true)
on conflict (code) do nothing;

-- numbering by the document's own month
create or replace function private.next_doc_number_at(p_prefix text, p_date date)
returns text language plpgsql security definer set search_path = '' as $$
declare v_period text := to_char(p_date, 'YYYY/MM'); v_n integer;
begin
  insert into private.doc_counters as c (prefix, period, last_value) values (p_prefix, v_period, 1)
  on conflict (prefix, period) do update set last_value = c.last_value + 1
  returning c.last_value into v_n;
  return p_prefix || '/' || v_period || '/' || lpad(v_n::text, 4, '0');
end $$;

-- B. cards ------------------------------------------------------------------------------------
create table if not exists public.cash_transactions (
  id uuid primary key default gen_random_uuid(),
  trx_number text unique,
  direction text not null check (direction in ('in', 'out')),
  bank_account_id uuid not null references public.bank_accounts(id),
  contact_id uuid references public.contacts(id) on delete set null,
  trx_date date not null default ((now() at time zone 'Asia/Jakarta')::date),
  amount numeric(14,2) not null check (amount > 0),
  reference text,
  description text,
  created_by uuid references public.app_users(id) default private.current_app_user(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cash_transactions_date_idx on public.cash_transactions (trx_date);
create index if not exists cash_transactions_contact_idx on public.cash_transactions (contact_id);
create index if not exists cash_transactions_bank_idx on public.cash_transactions (bank_account_id);

alter table public.cash_transactions enable row level security;
drop policy if exists cash_transactions_owner_all on public.cash_transactions;
create policy cash_transactions_owner_all on public.cash_transactions for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])))
  with check ((select private.has_role(array['owner']::public.user_role[])));
drop policy if exists cash_transactions_select_active_users on public.cash_transactions;
create policy cash_transactions_select_active_users on public.cash_transactions for select to authenticated
  using ((select private.app_role()) is not null);
grant select, insert, update, delete on public.cash_transactions to authenticated;

-- C. allocations ------------------------------------------------------------------------------
alter table public.payments add column if not exists cash_transaction_id uuid references public.cash_transactions(id);
create index if not exists payments_cash_transaction_idx on public.payments (cash_transaction_id);

create table if not exists public.purchase_payments (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references public.purchase_orders(id),
  cash_transaction_id uuid not null references public.cash_transactions(id),
  amount numeric(14,2) not null check (amount > 0),
  created_by uuid references public.app_users(id) default private.current_app_user(),
  created_at timestamptz not null default now()
);
create index if not exists purchase_payments_po_idx on public.purchase_payments (purchase_order_id);
create index if not exists purchase_payments_trx_idx on public.purchase_payments (cash_transaction_id);
alter table public.purchase_payments enable row level security;
drop policy if exists purchase_payments_owner_all on public.purchase_payments;
create policy purchase_payments_owner_all on public.purchase_payments for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])))
  with check ((select private.has_role(array['owner']::public.user_role[])));
drop policy if exists purchase_payments_select_active_users on public.purchase_payments;
create policy purchase_payments_select_active_users on public.purchase_payments for select to authenticated
  using ((select private.app_role()) is not null);
grant select, insert, update, delete on public.purchase_payments to authenticated;

alter table public.purchase_orders add column if not exists amount_paid numeric(14,2) not null default 0;

create or replace function private.cash_allocated(p_trx uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(amount) from public.payments where cash_transaction_id = p_trx), 0)
       + coalesce((select sum(amount) from public.purchase_payments where cash_transaction_id = p_trx), 0)
$$;

create or replace view public.v_cash_transactions with (security_invoker = true) as
select t.*,
       coalesce(a.allocated, 0) as allocated,
       t.amount - coalesce(a.allocated, 0) as remaining,
       coalesce(a.n, 0) as allocation_count
from public.cash_transactions t
left join lateral (
  select sum(x.amount) allocated, count(*) n from (
    select p.amount from public.payments p where p.cash_transaction_id = t.id
    union all select q.amount from public.purchase_payments q where q.cash_transaction_id = t.id) x
) a on true;
grant select on public.v_cash_transactions to authenticated;

-- D. card triggers ----------------------------------------------------------------------------
create or replace function private.cash_trx_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_alloc numeric;
begin
  if tg_op = 'DELETE' then
    if private.cash_allocated(old.id) > 0 then
      raise exception 'Kartu % sudah direkonsiliasi. Batalkan rekonsiliasinya dulu sebelum menghapus.', old.trx_number;
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if coalesce(new.trx_number, '') = '' then
      new.trx_number := private.next_doc_number_at(case new.direction when 'in' then 'KM' else 'KK' end, new.trx_date);
    end if;
    return new;
  end if;
  v_alloc := private.cash_allocated(new.id);
  if v_alloc > 0 and new.direction is distinct from old.direction then
    raise exception 'Arah kartu yang sudah direkonsiliasi tidak bisa diubah';
  end if;
  if new.amount < v_alloc then
    raise exception 'Nominal tidak boleh lebih kecil dari yang sudah direkonsiliasi (Rp%)', v_alloc;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_cash_transactions_before on public.cash_transactions;
create trigger trg_cash_transactions_before before insert or update or delete on public.cash_transactions
  for each row execute function private.cash_trx_before();

create or replace function private.cash_trx_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_who text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('cash', old.id); return null; end if;
  select coalesce(c.organization_name, c.name) into v_who from public.contacts c where c.id = new.contact_id;
  if new.direction = 'in' then
    perform private.post_journal('cash', new.id, new.trx_date,
      'Dana masuk ' || new.trx_number || coalesce(' · ' || v_who, '') || coalesce(' · ' || nullif(new.description, ''), ''),
      private.cash_coa(new.bank_account_id), private.coa('2-1300'), new.amount);
  else
    perform private.post_journal('cash', new.id, new.trx_date,
      'Dana keluar ' || new.trx_number || coalesce(' · ' || v_who, '') || coalesce(' · ' || nullif(new.description, ''), ''),
      private.coa('1-1500'), private.cash_coa(new.bank_account_id), new.amount);
  end if;
  -- allocations take the card's date and bank: re-post them when those change
  if tg_op = 'UPDATE' and (new.trx_date is distinct from old.trx_date or new.bank_account_id is distinct from old.bank_account_id
                           or new.trx_number is distinct from old.trx_number) then
    update public.payments set amount = amount where cash_transaction_id = new.id;
    update public.purchase_payments set amount = amount where cash_transaction_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists trg_cash_transactions_after on public.cash_transactions;
create trigger trg_cash_transactions_after after insert or update or delete on public.cash_transactions
  for each row execute function private.cash_trx_after();

-- E. invoice allocation (payments) -------------------------------------------------------------
create or replace function private.payments_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.cash_transactions; v_alloc numeric; v_left numeric;
begin
  if new.cash_transaction_id is null then
    raise exception 'Pembayaran dicatat sebagai kartu Dana Masuk (menu Kas & Rekonsiliasi), lalu direkonsiliasi ke invoice';
  end if;
  select * into t from public.cash_transactions where id = new.cash_transaction_id for update;
  if t.direction <> 'in' then raise exception 'Kartu Dana Keluar tidak bisa direkonsiliasi ke invoice'; end if;
  new.bank_account_id := t.bank_account_id;
  new.paid_at := (t.trx_date + time '12:00') at time zone 'Asia/Jakarta';
  new.recorded_by := coalesce(new.recorded_by, private.current_app_user());
  v_alloc := private.cash_allocated(t.id) - case when tg_op = 'UPDATE' and old.cash_transaction_id = new.cash_transaction_id then old.amount else 0 end;
  if v_alloc + new.amount > t.amount then
    raise exception 'Melebihi sisa dana kartu % (sisa Rp%)', t.trx_number, t.amount - v_alloc;
  end if;
  select i.amount - coalesce((select sum(p.amount) from public.payments p where p.invoice_id = i.id and p.id <> new.id), 0)
    into v_left from public.invoices i where i.id = new.invoice_id;
  if new.amount > v_left then
    raise exception 'Melebihi sisa tagihan invoice (sisa Rp%)', v_left;
  end if;
  return new;
end $$;
drop trigger if exists trg_payments_before on public.payments;
create trigger trg_payments_before before insert or update on public.payments
  for each row execute function private.payments_before();

create or replace function private.gl_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_inv text; v_cust text; v_trx text; v_date date;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('payment', old.id); return null; end if;
  select i.invoice_number, coalesce(c.organization_name, c.name) into v_inv, v_cust
    from public.invoices i join public.sales_orders s on s.id = i.sales_order_id
    join public.contacts c on c.id = s.contact_id where i.id = new.invoice_id;
  select trx_number, trx_date into v_trx, v_date from public.cash_transactions where id = new.cash_transaction_id;
  perform private.post_journal('payment', new.id, coalesce(v_date, (new.paid_at at time zone 'Asia/Jakarta')::date),
    'Rekonsiliasi ' || coalesce(v_trx, '') || ' → ' || coalesce(v_inv, '') || ' · ' || coalesce(v_cust, ''),
    private.coa('2-1300'), private.coa('4-1000'), new.amount);
  return null;
end $$;

-- F. PO allocation (purchase_payments) ---------------------------------------------------------
create or replace function private.purchase_payments_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.cash_transactions; po public.purchase_orders; v_alloc numeric; v_left numeric;
begin
  select * into t from public.cash_transactions where id = new.cash_transaction_id for update;
  if t.direction <> 'out' then raise exception 'Kartu Dana Masuk tidak bisa direkonsiliasi ke PO'; end if;
  select * into po from public.purchase_orders where id = new.purchase_order_id for update;
  if po.status <> 'received' then
    raise exception 'PO % belum diterima. Dana tetap tercatat sebagai Dana Keluar belum dialokasikan sampai barang diterima.', po.po_number;
  end if;
  v_alloc := private.cash_allocated(t.id) - case when tg_op = 'UPDATE' and old.cash_transaction_id = new.cash_transaction_id then old.amount else 0 end;
  if v_alloc + new.amount > t.amount then
    raise exception 'Melebihi sisa dana kartu % (sisa Rp%)', t.trx_number, t.amount - v_alloc;
  end if;
  v_left := po.total - coalesce((select sum(q.amount) from public.purchase_payments q where q.purchase_order_id = po.id and q.id <> new.id), 0);
  if new.amount > v_left then
    raise exception 'Melebihi sisa tagihan PO (sisa Rp%)', v_left;
  end if;
  return new;
end $$;
drop trigger if exists trg_purchase_payments_before on public.purchase_payments;
create trigger trg_purchase_payments_before before insert or update on public.purchase_payments
  for each row execute function private.purchase_payments_before();

create or replace function private.purchase_payments_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_po uuid := coalesce(new.purchase_order_id, old.purchase_order_id);
        v_paid numeric; v_total numeric; v_last record; v_num text; v_sup text; v_trx text; v_date date;
begin
  if tg_op = 'DELETE' then
    perform private.unpost_journal('po_alloc', old.id);
  else
    select po.po_number, coalesce(c.organization_name, c.name) into v_num, v_sup
      from public.purchase_orders po join public.contacts c on c.id = po.supplier_id where po.id = new.purchase_order_id;
    select trx_number, trx_date into v_trx, v_date from public.cash_transactions where id = new.cash_transaction_id;
    perform private.post_journal('po_alloc', new.id, v_date,
      'Rekonsiliasi ' || coalesce(v_trx, '') || ' → ' || coalesce(v_num, '') || ' · ' || coalesce(v_sup, ''),
      private.coa('2-1100'), private.coa('1-1500'), new.amount);
  end if;
  if tg_op = 'UPDATE' and old.purchase_order_id <> new.purchase_order_id then
    perform private.sync_po_paid(old.purchase_order_id);
  end if;
  perform private.sync_po_paid(v_po);
  return null;
end $$;

create or replace function private.sync_po_paid(p_po uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_paid numeric; v_total numeric; v_date date; v_bank uuid;
begin
  select coalesce(sum(q.amount), 0) into v_paid from public.purchase_payments q where q.purchase_order_id = p_po;
  select total into v_total from public.purchase_orders where id = p_po;
  select t.trx_date, t.bank_account_id into v_date, v_bank
    from public.purchase_payments q join public.cash_transactions t on t.id = q.cash_transaction_id
    where q.purchase_order_id = p_po order by t.trx_date desc, q.created_at desc limit 1;
  update public.purchase_orders set amount_paid = v_paid,
    paid_at = case when v_paid >= v_total and v_paid > 0 then (v_date + time '12:00') at time zone 'Asia/Jakarta' end,
    paid_bank_account_id = case when v_paid >= v_total and v_paid > 0 then v_bank end
  where id = p_po and (amount_paid is distinct from v_paid
    or paid_at is distinct from case when v_paid >= v_total and v_paid > 0 then (v_date + time '12:00') at time zone 'Asia/Jakarta' end);
end $$;

drop trigger if exists trg_purchase_payments_after on public.purchase_payments;
create trigger trg_purchase_payments_after after insert or update or delete on public.purchase_payments
  for each row execute function private.purchase_payments_after();

-- PO journals: receipt only. Payment journals now come from cards and their allocations.
create or replace function private.po_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record; v_stock numeric; v_cost numeric; v_sup text; v_debit uuid;
begin
  select coalesce(c.organization_name, c.name) into v_sup from public.contacts c where c.id = new.supplier_id;
  if new.kind = 'project' then v_debit := private.coa('5-2000'); else v_debit := private.coa('1-1400'); end if;

  if new.status = 'received' and (tg_op = 'INSERT' or old.status is distinct from 'received') then
    for r in select i.* from public.purchase_order_items i where i.purchase_order_id = new.id loop
      if new.kind = 'stock' then
        select current_stock, unit_cost into v_stock, v_cost from public.products where id = r.product_id for update;
        if coalesce(v_stock, 0) + r.qty > 0 then
          update public.products
            set unit_cost = round((greatest(v_stock, 0) * v_cost + r.qty * r.unit_cost) / (greatest(v_stock, 0) + r.qty), 2)
            where id = r.product_id;
        end if;
        perform private.move_stock(r.product_id, r.qty);
      end if;
      update public.purchase_order_items set received = true where id = r.id;
    end loop;
    perform private.post_journal('po_receipt', new.id, (new.received_at at time zone 'Asia/Jakarta')::date,
      case when new.kind = 'project' then 'HPP maklun ' else 'Penerimaan ' end || new.po_number || ' · ' || coalesce(v_sup, ''), v_debit, private.coa('2-1100'), new.total);
  elsif tg_op = 'UPDATE' and new.status = 'received' and (new.received_at is distinct from old.received_at or new.po_number is distinct from old.po_number) then
    perform private.post_journal('po_receipt', new.id, (new.received_at at time zone 'Asia/Jakarta')::date,
      case when new.kind = 'project' then 'HPP maklun ' else 'Penerimaan ' end || new.po_number || ' · ' || coalesce(v_sup, ''), v_debit, private.coa('2-1100'), new.total);
  end if;
  return null;
end $$;

-- G. helpers kept for scripts (seed) and quick entry: card + allocation in one step ----------------
create or replace function public.receive_invoice_payment(p_invoice uuid, p_bank uuid, p_amount numeric,
  p_paid_at timestamptz default now(), p_note text default null)
returns uuid language plpgsql set search_path = '' as $$
declare v_trx uuid; v_contact uuid; v_num text;
begin
  if private.app_role() is distinct from 'owner' then raise exception 'Hanya owner yang boleh mencatat dana masuk'; end if;
  select s.contact_id, i.invoice_number into v_contact, v_num
    from public.invoices i join public.sales_orders s on s.id = i.sales_order_id where i.id = p_invoice;
  insert into public.cash_transactions (direction, bank_account_id, contact_id, trx_date, amount, description, created_at)
  values ('in', p_bank, v_contact, (p_paid_at at time zone 'Asia/Jakarta')::date, p_amount, coalesce(p_note, 'Pembayaran ' || v_num), p_paid_at)
  returning id into v_trx;
  insert into public.payments (invoice_id, bank_account_id, amount, paid_at, cash_transaction_id, notes)
  values (p_invoice, p_bank, p_amount, p_paid_at, v_trx, p_note);
  return v_trx;
end $$;

create or replace function public.pay_purchase_order(p_po uuid, p_bank_account uuid, p_paid_at timestamptz default now())
returns void language plpgsql set search_path = '' as $$
declare po public.purchase_orders; v_trx uuid;
begin
  if private.app_role() is distinct from 'owner' then raise exception 'Hanya owner yang boleh membayar PO'; end if;
  select * into po from public.purchase_orders where id = p_po;
  if po.status is distinct from 'received' then raise exception 'PO harus berstatus diterima sebelum dibayar'; end if;
  if po.total - po.amount_paid <= 0 then return; end if;
  insert into public.cash_transactions (direction, bank_account_id, contact_id, trx_date, amount, description, created_at)
  values ('out', p_bank_account, po.supplier_id, (p_paid_at at time zone 'Asia/Jakarta')::date, po.total - po.amount_paid, 'Bayar ' || po.po_number, p_paid_at)
  returning id into v_trx;
  insert into public.purchase_payments (purchase_order_id, cash_transaction_id, amount) values (p_po, v_trx, po.total - po.amount_paid);
end $$;

-- H. convert existing payments into cards -------------------------------------------------------
alter table public.payments disable trigger trg_payments_audit;
alter table public.purchase_orders disable trigger trg_purchase_orders_audit;
do $$
declare r record; v uuid;
begin
  for r in select p.*, s.contact_id, i.invoice_number from public.payments p
           join public.invoices i on i.id = p.invoice_id join public.sales_orders s on s.id = i.sales_order_id
           where p.cash_transaction_id is null order by p.paid_at, p.created_at loop
    insert into public.cash_transactions (direction, bank_account_id, contact_id, trx_date, amount, description, created_by, created_at)
    values ('in', r.bank_account_id, r.contact_id, (r.paid_at at time zone 'Asia/Jakarta')::date, r.amount,
            coalesce(nullif(r.notes, ''), 'Pembayaran') || ' ' || r.invoice_number, r.recorded_by, r.paid_at)
    returning id into v;
    update public.payments set cash_transaction_id = v where id = r.id;
  end loop;

  for r in select po.* from public.purchase_orders po where po.paid_at is not null order by po.paid_at loop
    perform private.unpost_journal('po_payment', r.id);
    insert into public.cash_transactions (direction, bank_account_id, contact_id, trx_date, amount, description, created_by, created_at)
    values ('out', coalesce(r.paid_bank_account_id, (select id from public.bank_accounts order by created_at limit 1)), r.supplier_id,
            (r.paid_at at time zone 'Asia/Jakarta')::date, r.total, 'Bayar ' || r.po_number, r.created_by, r.paid_at)
    returning id into v;
    insert into public.purchase_payments (purchase_order_id, cash_transaction_id, amount, created_by, created_at)
    values (r.id, v, r.total, r.created_by, r.paid_at);
  end loop;
  delete from public.journal_entries where source_type = 'po_payment';
end $$;
alter table public.payments enable trigger trg_payments_audit;
alter table public.purchase_orders enable trigger trg_purchase_orders_audit;
alter table public.payments alter column cash_transaction_id set not null;

-- I. audit ------------------------------------------------------------------------------------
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
  if tg_table_name = 'journal_entries' and coalesce(r ->> 'source_type', '') <> 'manual' then return null; end if;
  if tg_table_name = 'products' then ignore := ignore || array['current_stock', 'unit_cost']; end if;
  if tg_table_name = 'bank_accounts' then ignore := ignore || array['current_balance']; end if;
  if tg_table_name = 'invoices' then ignore := ignore || array['amount_paid', 'status']; end if;
  if tg_table_name = 'purchase_orders' then ignore := ignore || array['amount_paid', 'paid_at', 'paid_bank_account_id']; end if;
  if tg_table_name = 'payments' then ignore := ignore || array['paid_at', 'bank_account_id']; end if;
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
          coalesce(r ->> 'trx_number', r ->> 'so_number', r ->> 'quotation_number', r ->> 'invoice_number', r ->> 'po_number', r ->> 'wo_number',
                   r ->> 'sku', r ->> 'full_name', r ->> 'organization_name', r ->> 'name', r ->> 'label', r ->> 'description',
                   r ->> 'key', r ->> 'reason', r ->> 'product_interest',
                   case when r ? 'amount' then 'Rp' || (r ->> 'amount') end),
          d);
  return null;
end $$;

drop trigger if exists trg_cash_transactions_audit on public.cash_transactions;
create trigger trg_cash_transactions_audit after insert or update or delete on public.cash_transactions
  for each row execute function private.audit_row();
drop trigger if exists trg_purchase_payments_audit on public.purchase_payments;
create trigger trg_purchase_payments_audit after insert or update or delete on public.purchase_payments
  for each row execute function private.audit_row();
