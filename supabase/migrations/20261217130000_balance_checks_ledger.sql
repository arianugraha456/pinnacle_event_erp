-- Balance checks for the balance sheet and P&L, and a general ledger per account (owner: journal RLS applies).

-- general ledger of one account: opening row, then entries with a running balance
create or replace function public.account_ledger(p_account uuid, p_from date default null, p_to date default null)
returns table (entry_id uuid, entry_date date, description text, source_type text, source_id uuid, debit numeric, credit numeric, balance numeric)
language sql stable set search_path = '' as $$
  with acc as (select type in ('asset', 'expense') as debit_side from public.chart_of_accounts where id = p_account),
  open as (
    select coalesce(sum(case when (select debit_side from acc) then l.debit - l.credit else l.credit - l.debit end), 0) v
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    where l.account_id = p_account and p_from is not null and e.entry_date < p_from
  ),
  rows as (
    select e.id, e.entry_date, e.description, e.source_type, e.source_id, l.debit, l.credit, e.created_at,
           case when (select debit_side from acc) then l.debit - l.credit else l.credit - l.debit end as delta
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    where l.account_id = p_account and (p_from is null or e.entry_date >= p_from) and (p_to is null or e.entry_date <= p_to)
  )
  select entry_id, entry_date, description, source_type, source_id, debit, credit, balance from (
    select 0::bigint seq, null::uuid entry_id, p_from entry_date, 'Saldo awal'::text description, null::text source_type, null::uuid source_id,
           null::numeric debit, null::numeric credit, (select v from open) balance
    union all
    select row_number() over (order by entry_date, created_at, id), id, entry_date, description, source_type, source_id, debit, credit,
           (select v from open) + sum(delta) over (order by entry_date, created_at, id)
    from rows
  ) z order by seq
$$;

-- balance sheet accounts compared with the documents behind them (current position)
create or replace function public.balance_checks()
returns table (sort int, code text, label text, book numeric, source text, amount numeric, diff numeric, link text)
language sql stable set search_path = '' as $$
  with b as (select a.code, a.id, coalesce(sum(case when a.type in ('asset', 'expense') then l.debit - l.credit else l.credit - l.debit end), 0) v
             from public.chart_of_accounts a left join public.journal_lines l on l.account_id = a.id group by a.code, a.id),
  bk as (select code, v from b),
  x as (
    select 10 s, '1-1300' c, 'Piutang Usaha' lbl, 'Sisa tagihan invoice yang belum dibayar' src,
      (select coalesce(sum(i.amount - i.amount_paid), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where not (so.status = 'cancelled' and i.amount_paid = 0)) amt, '/invoice' lnk
    union all select 20, '2-1400', 'Uang Muka Pelanggan', 'Invoice DP dari pesanan yang belum dikirim',
      (select coalesce(sum(i.amount), 0) from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where i.invoice_type = 'dp' and so.delivered_at is null and not (so.status = 'cancelled' and i.amount_paid = 0)), '/sales-order'
    union all select 30, '2-1100', 'Utang Usaha', 'PO diterima yang belum dibayar',
      (select coalesce(sum(total - amount_paid), 0) from public.purchase_orders where status = 'received'), '/purchase-order'
    union all select 40, '1-1400', 'Persediaan Bahan Baku', 'Stok × harga pokok rata-rata di Produk & Stok',
      (select coalesce(round(sum(greatest(current_stock, 0) * unit_cost), 2), 0) from public.products where product_type <> 'manufactured'), '/produk'
    union all select 50, '2-1300', 'Dana Masuk Belum Dialokasikan', 'Mutasi masuk yang belum dicocokkan',
      (select coalesce(sum(remaining), 0) from public.v_cash_transactions where direction = 'in'), '/keuangan/mutasi'
    union all select 60, '1-1500', 'Dana Keluar Belum Dialokasikan', 'Mutasi keluar yang belum dicocokkan',
      (select coalesce(sum(remaining), 0) from public.v_cash_transactions where direction = 'out'), '/keuangan/mutasi'
    union all select 70, '1-1900', 'Dana dalam Perjalanan', 'Transfer antar rekening harus selalu nol', 0, '/keuangan/kas'
  )
  select x.s, x.c, x.lbl, coalesce(bk.v, 0), x.src, x.amt, coalesce(bk.v, 0) - x.amt, x.lnk from x left join bk on bk.code = x.c
  union all
  select 80 + row_number() over (order by ba.created_at)::int, a.code, ba.name, bookv.v,
         'Saldo rekening koran per ' || to_char(ba.statement_date, 'DD-MM-YYYY'), ba.statement_balance, bookv.v - ba.statement_balance, '/keuangan/kas'
  from public.bank_accounts ba join public.chart_of_accounts a on a.id = ba.coa_id
  cross join lateral (select coalesce(sum(l.debit - l.credit), 0) v from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
                      where l.account_id = ba.coa_id and e.entry_date <= ba.statement_date) bookv
  where ba.statement_balance is not null and ba.statement_date is not null
  union all
  select 99, 'D=K', 'Total debit = total kredit', (select coalesce(sum(debit), 0) from public.journal_lines), 'Total kredit semua jurnal',
         (select coalesce(sum(credit), 0) from public.journal_lines), (select coalesce(sum(debit - credit), 0) from public.journal_lines), '/keuangan/jurnal'
  order by 1
$$;

-- P&L accounts for a period compared with the documents that create them
create or replace function public.pnl_checks(p_from date, p_to date)
returns table (sort int, code text, label text, book numeric, source text, amount numeric, diff numeric, link text)
language sql stable set search_path = '' as $$
  with mv as (
    select a.code, a.type, coalesce(sum(case when a.type = 'revenue' then l.credit - l.debit else l.debit - l.credit end), 0) v
    from public.chart_of_accounts a
    left join public.journal_lines l on l.account_id = a.id
      and exists (select 1 from public.journal_entries e where e.id = l.entry_id and e.entry_date between p_from and p_to)
    group by a.code, a.type
  )
  select 10, '4-1000', 'Pendapatan Penjualan', (select v from mv where code = '4-1000'), 'Nilai pesanan yang dikirim di periode ini',
    x.v, (select v from mv where code = '4-1000') - x.v, '/sales-order'
  from (select coalesce(sum(i.amount), 0) v from public.invoices i join public.sales_orders so on so.id = i.sales_order_id
        where so.status <> 'cancelled' and so.delivered_at is not null
          and (so.delivered_at at time zone 'Asia/Jakarta')::date between p_from and p_to
          and (i.invoice_type = 'dp' or (i.created_at at time zone 'Asia/Jakarta')::date between p_from and p_to)) x
  union all
  select 20, '5-1000', 'HPP Bahan Baku', (select v from mv where code = '5-1000'), 'Pemakaian bahan di Work Order',
    x.v, (select v from mv where code = '5-1000') - x.v, '/work-order'
  from (select coalesce(sum(line_cost), 0) v from public.wo_material_usage where (recorded_at at time zone 'Asia/Jakarta')::date between p_from and p_to) x
  union all
  select 30, '5-2000', 'HPP Maklun / Pembelian Proyek', (select v from mv where code = '5-2000'), 'PO maklun diterima + barang stok yang dikirim',
    x.v, (select v from mv where code = '5-2000') - x.v, '/purchase-order'
  from (select (select coalesce(sum(total), 0) from public.purchase_orders where kind = 'project' and status = 'received'
                  and (received_at at time zone 'Asia/Jakarta')::date between p_from and p_to)
             + (select coalesce(sum(line_cost), 0) from public.so_stock_issues where (issued_at at time zone 'Asia/Jakarta')::date between p_from and p_to) v) x
  union all
  select 40, '6-xxxx', 'Beban operasional', (select coalesce(sum(v), 0) from mv where code like '6-%' and code <> '6-8000'), 'Mutasi bank yang dicocokkan ke akun biaya',
    x.v, (select coalesce(sum(v), 0) from mv where code like '6-%' and code <> '6-8000') - x.v, '/keuangan/kas'
  from (select coalesce(sum(cl.amount), 0) v from public.cash_account_lines cl join public.cash_transactions t on t.id = cl.cash_transaction_id
        join public.chart_of_accounts a on a.id = cl.account_id
        where a.code like '6-%' and a.code <> '6-8000' and t.trx_date between p_from and p_to) x
  order by 1
$$;

grant execute on function public.account_ledger(uuid, date, date) to authenticated;
grant execute on function public.balance_checks() to authenticated;
grant execute on function public.pnl_checks(date, date) to authenticated;
revoke execute on function public.account_ledger(uuid, date, date) from anon;
revoke execute on function public.balance_checks() from anon;
revoke execute on function public.pnl_checks(date, date) from anon;
