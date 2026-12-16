-- Accounting core: chart of accounts, double-entry journal auto-posted from operations,
-- and report functions for Profit & Loss (Laba Rugi) and Balance Sheet (Neraca).
--
-- Posting rules (accrual, simple):
--   invoice issued        Dr Piutang Usaha          / Cr Pendapatan Penjualan
--   payment received      Dr Kas/Bank (account)     / Cr Piutang Usaha
--   WO material usage     Dr HPP Bahan Baku         / Cr Persediaan Bahan Baku
--   stock adjustment +    Dr Persediaan             / Cr Modal Pemilik (saldo awal)
--   stock adjustment -    Dr Beban Selisih Persediaan / Cr Persediaan
--   expense               Dr Beban (coa)            / Cr Kas/Bank (account)
--   manual journal        any balanced lines (owner), e.g. setoran modal, saldo awal bank

-- 1. Chart of accounts ---------------------------------------------------------
alter table public.chart_of_accounts add column if not exists is_system boolean not null default false;
create unique index if not exists chart_of_accounts_code_key on public.chart_of_accounts(code);

insert into public.chart_of_accounts (code, name, type, is_system) values
  ('1-1100', 'Kas Tunai', 'asset', true),
  ('1-1200', 'Bank', 'asset', true),
  ('1-1300', 'Piutang Usaha', 'asset', true),
  ('1-1400', 'Persediaan Bahan Baku', 'asset', true),
  ('1-2100', 'Peralatan Produksi', 'asset', false),
  ('2-1100', 'Utang Usaha', 'liability', true),
  ('2-1200', 'Utang Lain-lain', 'liability', false),
  ('3-1000', 'Modal Pemilik', 'equity', true),
  ('3-2000', 'Prive Pemilik', 'equity', false),
  ('3-3000', 'Laba Ditahan', 'equity', true),
  ('4-1000', 'Pendapatan Penjualan', 'revenue', true),
  ('4-9000', 'Pendapatan Lain-lain', 'revenue', false),
  ('5-1000', 'HPP Bahan Baku', 'expense', true),
  ('5-2000', 'HPP Maklun / Pembelian Proyek', 'expense', false),
  ('6-1000', 'Beban Gaji & Upah', 'expense', false),
  ('6-2000', 'Beban Sewa', 'expense', false),
  ('6-3000', 'Beban Pengiriman & Transport', 'expense', false),
  ('6-4000', 'Beban Pemasaran', 'expense', false),
  ('6-5000', 'Beban Listrik, Air & Internet', 'expense', false),
  ('6-6000', 'Beban Perlengkapan Kantor', 'expense', false),
  ('6-8000', 'Beban Selisih Persediaan', 'expense', true),
  ('6-9000', 'Beban Lain-lain', 'expense', true)
on conflict (code) do nothing;

create or replace function private.coa(p_code text)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.chart_of_accounts where code = p_code
$$;

-- cash/bank accounts get their own ledger account automatically
create or replace function private.bank_account_coa()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_n integer; v_code text;
begin
  if new.coa_id is null then
    select count(*) + 1 into v_n from public.chart_of_accounts where code like '1-12__' and code <> '1-1200';
    v_code := '1-12' || lpad(v_n::text, 2, '0');
    insert into public.chart_of_accounts (code, name, type, parent_id, is_system)
    values (v_code, 'Bank ' || new.name, 'asset', private.coa('1-1200'), true)
    returning id into new.coa_id;
  end if;
  return new;
end $$;
create trigger trg_bank_accounts_coa before insert on public.bank_accounts
  for each row execute function private.bank_account_coa();

insert into public.bank_accounts (name, bank_name, coa_id)
select 'Kas Tunai', null, private.coa('1-1100')
where not exists (select 1 from public.bank_accounts where coa_id = private.coa('1-1100'));

-- 2. Journal -------------------------------------------------------------------
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null default (now() at time zone 'Asia/Jakarta')::date,
  description text not null,
  source_type text not null default 'manual',
  source_id uuid,
  created_by uuid references public.app_users(id),
  created_at timestamptz not null default now()
);
create index if not exists journal_entries_source_idx on public.journal_entries(source_type, source_id);
create index if not exists journal_entries_date_idx on public.journal_entries(entry_date);

create table if not exists public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.journal_entries(id) on delete cascade,
  account_id uuid not null references public.chart_of_accounts(id),
  debit numeric not null default 0 check (debit >= 0),
  credit numeric not null default 0 check (credit >= 0),
  memo text
);
create index if not exists journal_lines_entry_idx on public.journal_lines(entry_id);
create index if not exists journal_lines_account_idx on public.journal_lines(account_id);

alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security;
-- financial ledger: owner only (reads and manual writes); auto-posting runs as definer
create policy journal_entries_owner_all on public.journal_entries for all to authenticated
  using ((select private.has_role(array['owner'::public.user_role])))
  with check ((select private.has_role(array['owner'::public.user_role])));
create policy journal_lines_owner_all on public.journal_lines for all to authenticated
  using ((select private.has_role(array['owner'::public.user_role])))
  with check ((select private.has_role(array['owner'::public.user_role])));

-- (re)post one source document: delete previous entry, insert new balanced lines
create or replace function private.post_journal(
  p_source_type text, p_source_id uuid, p_date date, p_description text,
  p_debit uuid, p_credit uuid, p_amount numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_entry uuid;
begin
  delete from public.journal_entries where source_type = p_source_type and source_id = p_source_id;
  if coalesce(p_amount, 0) = 0 then return; end if;
  insert into public.journal_entries (entry_date, description, source_type, source_id)
  values (p_date, p_description, p_source_type, p_source_id) returning id into v_entry;
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (v_entry, case when p_amount > 0 then p_debit else p_credit end, abs(p_amount), 0),
    (v_entry, case when p_amount > 0 then p_credit else p_debit end, 0, abs(p_amount));
end $$;

create or replace function private.unpost_journal(p_source_type text, p_source_id uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.journal_entries where source_type = p_source_type and source_id = p_source_id
$$;

create or replace function private.cash_coa(p_bank uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((select coa_id from public.bank_accounts where id = p_bank), private.coa('1-1200'))
$$;

-- 3. Posting triggers ------------------------------------------------------------
create or replace function private.gl_invoice()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_so text; v_cust text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('invoice', old.id); return null; end if;
  select s.so_number, coalesce(c.organization_name, c.name) into v_so, v_cust
    from public.sales_orders s join public.contacts c on c.id = s.contact_id where s.id = new.sales_order_id;
  perform private.post_journal('invoice', new.id, (new.created_at at time zone 'Asia/Jakarta')::date,
    new.invoice_number || ' · ' || coalesce(v_cust, '') || ' · ' || coalesce(v_so, ''),
    private.coa('1-1300'), private.coa('4-1000'), new.amount);
  return null;
end $$;
create trigger trg_invoices_gl after insert or update of amount, invoice_number or delete on public.invoices
  for each row execute function private.gl_invoice();

create or replace function private.gl_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_inv text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('payment', old.id); return null; end if;
  select invoice_number into v_inv from public.invoices where id = new.invoice_id;
  perform private.post_journal('payment', new.id, (new.paid_at at time zone 'Asia/Jakarta')::date,
    'Pembayaran ' || coalesce(v_inv, '') || coalesce(' · ' || new.notes, ''),
    private.cash_coa(new.bank_account_id), private.coa('1-1300'), new.amount);
  return null;
end $$;
create trigger trg_payments_gl after insert or update or delete on public.payments
  for each row execute function private.gl_payment();

create or replace function private.gl_material_usage()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_wo text; v_item text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('wo_material', old.id); return null; end if;
  select wo_number into v_wo from public.work_orders where id = new.work_order_id;
  select name into v_item from public.products where id = new.product_id;
  perform private.post_journal('wo_material', new.id, (new.recorded_at at time zone 'Asia/Jakarta')::date,
    'Pemakaian ' || coalesce(v_item, '') || ' · ' || coalesce(v_wo, ''),
    private.coa('5-1000'), private.coa('1-1400'), new.line_cost);
  return null;
end $$;
create trigger trg_wo_material_usage_gl after insert or update or delete on public.wo_material_usage
  for each row execute function private.gl_material_usage();

create or replace function private.gl_stock_adjustment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_cost numeric; v_item text; v_value numeric;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('stock_adjustment', old.id); return null; end if;
  select unit_cost, name into v_cost, v_item from public.products where id = new.product_id;
  v_value := round(new.qty_change * coalesce(v_cost, 0), 2);
  if v_value >= 0 then
    perform private.post_journal('stock_adjustment', new.id, (new.created_at at time zone 'Asia/Jakarta')::date,
      'Stok ' || coalesce(v_item, '') || ' · ' || new.reason, private.coa('1-1400'), private.coa('3-1000'), v_value);
  else
    perform private.post_journal('stock_adjustment', new.id, (new.created_at at time zone 'Asia/Jakarta')::date,
      'Stok ' || coalesce(v_item, '') || ' · ' || new.reason, private.coa('6-8000'), private.coa('1-1400'), -v_value);
  end if;
  return null;
end $$;
create trigger trg_stock_adjustments_gl after insert or delete on public.stock_adjustments
  for each row execute function private.gl_stock_adjustment();

create or replace function private.gl_expense()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('expense', old.id); return null; end if;
  perform private.post_journal('expense', new.id, new.expense_date, new.description,
    coalesce(new.coa_id, private.coa('6-9000')), private.cash_coa(new.bank_account_id), new.amount);
  return null;
end $$;
create trigger trg_expenses_gl after insert or update or delete on public.expenses
  for each row execute function private.gl_expense();

-- 4. Manual journal (owner) ------------------------------------------------------
create or replace function public.create_manual_journal(p_date date, p_description text, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_entry uuid; v_d numeric; v_c numeric;
begin
  if not private.has_role(array['owner'::public.user_role]) then
    raise exception 'Hanya owner yang boleh membuat jurnal';
  end if;
  select coalesce(sum((l->>'debit')::numeric), 0), coalesce(sum((l->>'credit')::numeric), 0)
    into v_d, v_c from jsonb_array_elements(p_lines) l;
  if v_d = 0 or v_d <> v_c then
    raise exception 'Jurnal tidak seimbang: debit % vs kredit %', v_d, v_c;
  end if;
  insert into public.journal_entries (entry_date, description, source_type, created_by)
  values (p_date, p_description, 'manual', (select id from public.app_users where auth_user_id = auth.uid()))
  returning id into v_entry;
  insert into public.journal_lines (entry_id, account_id, debit, credit, memo)
  select v_entry, (l->>'account_id')::uuid, coalesce((l->>'debit')::numeric, 0), coalesce((l->>'credit')::numeric, 0), l->>'memo'
  from jsonb_array_elements(p_lines) l;
  return v_entry;
end $$;
revoke execute on function public.create_manual_journal(date, text, jsonb) from public, anon;
grant execute on function public.create_manual_journal(date, text, jsonb) to authenticated;

-- 5. Reports ----------------------------------------------------------------------
-- balances per account for a date range (security invoker: RLS limits to owner)
create or replace function public.account_balances(p_from date default null, p_to date default null)
returns table (account_id uuid, code text, name text, type public.coa_type, debit numeric, credit numeric, balance numeric)
language sql stable security invoker set search_path = '' as $$
  select a.id, a.code, a.name, a.type,
         coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0),
         case when a.type in ('asset', 'expense') then coalesce(sum(l.debit - l.credit), 0)
              else coalesce(sum(l.credit - l.debit), 0) end
  from public.chart_of_accounts a
  left join public.journal_lines l on l.account_id = a.id
    and exists (select 1 from public.journal_entries e where e.id = l.entry_id
                and (p_from is null or e.entry_date >= p_from) and (p_to is null or e.entry_date <= p_to))
  group by a.id, a.code, a.name, a.type
  order by a.code
$$;
revoke execute on function public.account_balances(date, date) from public, anon;
grant execute on function public.account_balances(date, date) to authenticated;

-- monthly revenue / expense totals for charts
create or replace function public.monthly_profit(p_months integer default 12)
returns table (month date, revenue numeric, cogs numeric, expense numeric, net numeric)
language sql stable security invoker set search_path = '' as $$
  with m as (
    select generate_series(date_trunc('month', (now() at time zone 'Asia/Jakarta')::date) - make_interval(months => p_months - 1),
                           date_trunc('month', (now() at time zone 'Asia/Jakarta')::date), interval '1 month')::date as month
  ), t as (
    select date_trunc('month', e.entry_date)::date as month, a.type, a.code, sum(l.debit) d, sum(l.credit) c
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    join public.chart_of_accounts a on a.id = l.account_id
    where a.type in ('revenue', 'expense')
    group by 1, 2, 3
  )
  select m.month,
    coalesce(sum(t.c - t.d) filter (where t.type = 'revenue'), 0),
    coalesce(sum(t.d - t.c) filter (where t.type = 'expense' and t.code like '5-%'), 0),
    coalesce(sum(t.d - t.c) filter (where t.type = 'expense' and t.code not like '5-%'), 0),
    coalesce(sum(t.c - t.d) filter (where t.type = 'revenue'), 0) - coalesce(sum(t.d - t.c) filter (where t.type = 'expense'), 0)
  from m left join t on t.month = m.month
  group by m.month order by m.month
$$;
revoke execute on function public.monthly_profit(integer) from public, anon;
grant execute on function public.monthly_profit(integer) to authenticated;

-- 6. Backfill existing documents -------------------------------------------------
do $$
declare r record;
begin
  for r in select * from public.invoices loop
    perform private.post_journal('invoice', r.id, (r.created_at at time zone 'Asia/Jakarta')::date,
      r.invoice_number, private.coa('1-1300'), private.coa('4-1000'), r.amount);
  end loop;
  for r in select * from public.payments loop
    perform private.post_journal('payment', r.id, (r.paid_at at time zone 'Asia/Jakarta')::date,
      'Pembayaran', private.cash_coa(r.bank_account_id), private.coa('1-1300'), r.amount);
  end loop;
  for r in select * from public.wo_material_usage loop
    perform private.post_journal('wo_material', r.id, (r.recorded_at at time zone 'Asia/Jakarta')::date,
      'Pemakaian bahan', private.coa('5-1000'), private.coa('1-1400'), r.line_cost);
  end loop;
  for r in select s.*, p.unit_cost from public.stock_adjustments s join public.products p on p.id = s.product_id loop
    if r.qty_change * r.unit_cost >= 0 then
      perform private.post_journal('stock_adjustment', r.id, (r.created_at at time zone 'Asia/Jakarta')::date,
        'Stok · ' || r.reason, private.coa('1-1400'), private.coa('3-1000'), r.qty_change * r.unit_cost);
    else
      perform private.post_journal('stock_adjustment', r.id, (r.created_at at time zone 'Asia/Jakarta')::date,
        'Stok · ' || r.reason, private.coa('6-8000'), private.coa('1-1400'), -r.qty_change * r.unit_cost);
    end if;
  end loop;
end $$;
