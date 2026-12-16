-- "Rekening & Kas": bank statement balance check, transfers between own accounts, and expenses
-- recorded only as bank statement lines (Mutasi Bank) matched to an expense account.

-- 1. balance printed on the bank statement, to compare with the books
alter table public.bank_accounts add column if not exists statement_balance numeric(16,2);
alter table public.bank_accounts add column if not exists statement_date date;

-- 2. transfers: an out line on one account and an in line on the other, both matched to 1-1900
insert into public.chart_of_accounts (code, name, type, is_system)
select '1-1900', 'Dana dalam Perjalanan (Transfer Antar Rekening)', 'asset', true
where not exists (select 1 from public.chart_of_accounts where code = '1-1900');

alter table public.cash_transactions add column if not exists transfer_id uuid;
create index if not exists cash_transactions_transfer_idx on public.cash_transactions (transfer_id);

create or replace function public.transfer_between_accounts(p_from uuid, p_to uuid, p_date date, p_amount numeric, p_note text default null)
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid := gen_random_uuid(); v_out uuid; v_in uuid; v_from text; v_to text; v_coa uuid := private.coa('1-1900');
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya owner yang boleh mencatat transfer'; end if;
  if p_from = p_to then raise exception 'Rekening asal dan tujuan harus berbeda'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Nominal harus lebih dari 0'; end if;
  select name into v_from from public.bank_accounts where id = p_from;
  select name into v_to from public.bank_accounts where id = p_to;
  if v_from is null or v_to is null then raise exception 'Rekening tidak ditemukan'; end if;
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, transfer_id)
  values ('out', p_from, p_date, p_amount, 'Transfer ke ' || v_to || coalesce(' · ' || nullif(p_note, ''), ''), v_id) returning id into v_out;
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, transfer_id)
  values ('in', p_to, p_date, p_amount, 'Transfer dari ' || v_from || coalesce(' · ' || nullif(p_note, ''), ''), v_id) returning id into v_in;
  insert into public.cash_account_lines (cash_transaction_id, account_id, amount, note) values (v_out, v_coa, p_amount, 'Transfer antar rekening');
  insert into public.cash_account_lines (cash_transaction_id, account_id, amount, note) values (v_in, v_coa, p_amount, 'Transfer antar rekening');
  return v_id;
end $$;

create or replace function public.cancel_transfer(p_transfer uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya owner yang boleh membatalkan transfer'; end if;
  delete from public.cash_account_lines where cash_transaction_id in (select id from public.cash_transactions where transfer_id = p_transfer);
  delete from public.cash_transactions where transfer_id = p_transfer;
end $$;
revoke all on function public.transfer_between_accounts(uuid, uuid, date, numeric, text) from public, anon;
revoke all on function public.cancel_transfer(uuid) from public, anon;
grant execute on function public.transfer_between_accounts(uuid, uuid, date, numeric, text) to authenticated;
grant execute on function public.cancel_transfer(uuid) to authenticated;

-- 3. existing expenses become statement lines matched to their expense account (balances unchanged)
alter table public.expenses disable trigger trg_expenses_audit;
alter table public.cash_transactions disable trigger trg_cash_transactions_audit;
alter table public.cash_account_lines disable trigger trg_cash_account_lines_audit;
do $$
declare e record; v_trx uuid;
begin
  for e in select * from public.expenses order by expense_date, created_at loop
    insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, created_by, created_at)
    values ('out', e.bank_account_id, e.expense_date, e.amount, e.description, e.recorded_by, e.created_at) returning id into v_trx;
    insert into public.cash_account_lines (cash_transaction_id, account_id, amount, created_by, created_at)
    values (v_trx, coalesce(e.coa_id, private.coa('6-9000')), e.amount, e.recorded_by, e.created_at);
  end loop;
  delete from public.expenses;
end $$;
alter table public.expenses enable trigger trg_expenses_audit;
alter table public.cash_transactions enable trigger trg_cash_transactions_audit;
alter table public.cash_account_lines enable trigger trg_cash_account_lines_audit;

-- expenses are recorded in Mutasi Bank from now on; the old table stays read-only for reference
revoke insert, update, delete, truncate on public.expenses from authenticated;

-- the view was created with t.* before transfer_id existed: recreate it so the column shows
drop view if exists public.v_cash_transactions;
create view public.v_cash_transactions with (security_invoker = true) as
select t.*,
       coalesce(a.allocated, 0) as allocated,
       t.amount - coalesce(a.allocated, 0) as remaining,
       coalesce(a.n, 0) as allocation_count
from public.cash_transactions t
left join lateral (
  select sum(x.amount) allocated, count(*) n from (
    select p.amount from public.payments p where p.cash_transaction_id = t.id
    union all select q.amount from public.purchase_payments q where q.cash_transaction_id = t.id
    union all select l.amount from public.cash_account_lines l where l.cash_transaction_id = t.id) x
) a on true;
grant select on public.v_cash_transactions to authenticated;
