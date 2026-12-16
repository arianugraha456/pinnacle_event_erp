-- Receivables on the balance sheet (accrual), instead of revenue only when cash arrives.
--   DP invoice issued        Dr 1-1300 Piutang Usaha       / Cr 2-1400 Uang Muka Pelanggan   (invoice date)
--   SO delivered             Dr 2-1400 Uang Muka Pelanggan / Cr 4-1000 Pendapatan           (DP part, delivery date)
--   Pelunasan invoice issued Dr 1-1300 Piutang Usaha       / Cr 4-1000 Pendapatan           (created at delivery)
--   Match to an invoice      Dr 2-1300 Dana Masuk Belum Dialokasikan / Cr 1-1300 Piutang Usaha
-- Revenue is therefore recognised when the order is delivered. Piutang = invoices not yet paid,
-- Uang Muka Pelanggan = DP billed for orders not yet delivered.

insert into public.chart_of_accounts (code, name, type, is_system)
select '2-1400', 'Uang Muka Pelanggan', 'liability', true
where not exists (select 1 from public.chart_of_accounts where code = '2-1400');

create or replace function private.post_invoice_gl(p_inv uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.invoices; s public.sales_orders; v_cust text;
begin
  select * into i from public.invoices where id = p_inv;
  if not found then perform private.unpost_journal('invoice', p_inv); return; end if;
  select * into s from public.sales_orders where id = i.sales_order_id;
  -- a cancelled order's unpaid bill is not a receivable
  if s.status = 'cancelled' and coalesce(i.amount_paid, 0) = 0 then perform private.unpost_journal('invoice', p_inv); return; end if;
  select coalesce(c.organization_name, c.name) into v_cust from public.contacts c where c.id = s.contact_id;
  perform private.post_journal('invoice', i.id, (i.created_at at time zone 'Asia/Jakarta')::date,
    case when i.invoice_type = 'dp' then 'Invoice DP ' else 'Invoice pelunasan ' end || i.invoice_number || ' · ' || coalesce(v_cust, ''),
    private.coa('1-1300'), case when i.invoice_type = 'dp' then private.coa('2-1400') else private.coa('4-1000') end, i.amount);
end $$;

create or replace function private.post_so_revenue(p_so uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.sales_orders; v_dp numeric; v_cust text;
begin
  select * into s from public.sales_orders where id = p_so;
  if not found or s.delivered_at is null or s.status = 'cancelled' then perform private.unpost_journal('so_revenue', p_so); return; end if;
  select coalesce(sum(amount), 0) into v_dp from public.invoices where sales_order_id = p_so and invoice_type = 'dp';
  select coalesce(c.organization_name, c.name) into v_cust from public.contacts c where c.id = s.contact_id;
  perform private.post_journal('so_revenue', p_so, (s.delivered_at at time zone 'Asia/Jakarta')::date,
    'Pengakuan pendapatan DP ' || s.so_number || ' (barang dikirim) · ' || coalesce(v_cust, ''),
    private.coa('2-1400'), private.coa('4-1000'), v_dp);
end $$;

create or replace function private.gl_invoice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform private.unpost_journal('invoice', old.id);
    perform private.post_so_revenue(old.sales_order_id);
    return null;
  end if;
  if tg_op = 'UPDATE' and new.amount = old.amount and new.created_at = old.created_at
     and new.invoice_number = old.invoice_number and new.sales_order_id = old.sales_order_id
     and (new.amount_paid > 0) = (old.amount_paid > 0) then
    return null; -- only payment status moved: nothing to re-post
  end if;
  perform private.post_invoice_gl(new.id);
  if new.invoice_type = 'dp' then perform private.post_so_revenue(new.sales_order_id); end if;
  return null;
end $$;
drop trigger if exists trg_invoices_gl on public.invoices;
create trigger trg_invoices_gl after insert or update or delete on public.invoices
  for each row execute function private.gl_invoice();

create or replace function private.gl_sales_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if new.delivered_at is distinct from old.delivered_at or new.status is distinct from old.status
     or new.so_number is distinct from old.so_number or new.contact_id is distinct from old.contact_id then
    perform private.post_so_revenue(new.id);
    for r in select id from public.invoices where sales_order_id = new.id loop perform private.post_invoice_gl(r.id); end loop;
  end if;
  return null;
end $$;
drop trigger if exists trg_sales_orders_gl on public.sales_orders;
create trigger trg_sales_orders_gl after update on public.sales_orders
  for each row execute function private.gl_sales_order();

-- matching money to an invoice now settles the receivable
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
    'Pelunasan piutang ' || coalesce(v_inv, '') || ' dari ' || coalesce(v_trx, '') || ' · ' || coalesce(v_cust, ''),
    private.coa('2-1300'), private.coa('1-1300'), new.amount);
  return null;
end $$;

-- receivable and customer-advance accounts cannot be used as a direct counter-account
create or replace function private.cash_account_lines_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.cash_transactions; v_alloc numeric; v_code text;
begin
  select * into t from public.cash_transactions where id = new.cash_transaction_id for update;
  select code into v_code from public.chart_of_accounts where id = new.account_id and is_active;
  if v_code is null then raise exception 'Akun tidak ditemukan atau tidak aktif'; end if;
  if v_code in ('1-1200', '1-1300', '1-1500', '2-1100', '2-1300', '2-1400', '4-1000')
     or exists (select 1 from public.bank_accounts b where b.coa_id = new.account_id) then
    raise exception 'Akun % tidak bisa dipakai di sini. Piutang & penjualan lewat invoice, utang supplier lewat PO, dan akun kas/bank tidak bisa jadi lawan mutasi.', v_code;
  end if;
  v_alloc := private.cash_allocated(t.id) - case when tg_op = 'UPDATE' and old.cash_transaction_id = new.cash_transaction_id then old.amount else 0 end;
  if v_alloc + new.amount > t.amount then
    raise exception 'Melebihi sisa mutasi % (sisa Rp%)', t.trx_number, t.amount - v_alloc;
  end if;
  return new;
end $$;

-- rebuild existing data under the new rules
do $$
declare r record;
begin
  for r in select id from public.invoices loop perform private.post_invoice_gl(r.id); end loop;
  for r in select id from public.sales_orders loop perform private.post_so_revenue(r.id); end loop;
  update public.payments set amount = amount;
end $$;
