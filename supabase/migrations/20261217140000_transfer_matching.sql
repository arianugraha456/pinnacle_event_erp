-- Transfers between own accounts can be matched from Mutasi Bank:
-- a statement line is paired with the opposite line on the other account (or a pair is created),
-- both matched to 1-1900, so the transfer shows and reconciles on both accounts.
-- 1-1900 can only be used through these functions, so the clearing account always nets to 0.

alter table public.cash_transactions add column if not exists transfer_auto boolean not null default false;
update public.cash_transactions set transfer_auto = true where transfer_id is not null;

create or replace function private.cash_account_lines_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.cash_transactions; v_alloc numeric; v_code text;
begin
  select * into t from public.cash_transactions where id = new.cash_transaction_id for update;
  select code into v_code from public.chart_of_accounts where id = new.account_id and is_active;
  if v_code is null then raise exception 'Akun tidak ditemukan atau tidak aktif'; end if;
  if v_code = '1-1900' and coalesce(current_setting('app.transfer', true), '') <> 'on' then
    raise exception 'Akun 1-1900 hanya dipakai lewat "Transfer antar rekening".';
  end if;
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

-- pair two lines (both already on the statement) or one line plus a generated counterpart
create or replace function private.link_transfer(p_out uuid, p_in uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := gen_random_uuid(); v_coa uuid := private.coa('1-1900'); v_amt numeric;
begin
  select amount into v_amt from public.cash_transactions where id = p_out;
  update public.cash_transactions set transfer_id = v_id where id in (p_out, p_in);
  perform set_config('app.transfer', 'on', true);
  insert into public.cash_account_lines (cash_transaction_id, account_id, amount, note) values
    (p_out, v_coa, v_amt, 'Transfer antar rekening'), (p_in, v_coa, v_amt, 'Transfer antar rekening');
  perform set_config('app.transfer', '', true);
  return v_id;
end $$;

create or replace function public.transfer_between_accounts(p_from uuid, p_to uuid, p_date date, p_amount numeric, p_note text default null)
returns uuid language plpgsql set search_path = '' as $$
declare v_out uuid; v_in uuid; v_from text; v_to text;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya owner yang boleh mencatat transfer'; end if;
  if p_from = p_to then raise exception 'Rekening asal dan tujuan harus berbeda'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Nominal harus lebih dari 0'; end if;
  select name into v_from from public.bank_accounts where id = p_from;
  select name into v_to from public.bank_accounts where id = p_to;
  if v_from is null or v_to is null then raise exception 'Rekening tidak ditemukan'; end if;
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, transfer_auto)
  values ('out', p_from, p_date, p_amount, 'Transfer ke ' || v_to || coalesce(' · ' || nullif(p_note, ''), ''), true) returning id into v_out;
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, transfer_auto)
  values ('in', p_to, p_date, p_amount, 'Transfer dari ' || v_from || coalesce(' · ' || nullif(p_note, ''), ''), true) returning id into v_in;
  return private.link_transfer(v_out, v_in);
end $$;

-- match a statement line as a transfer to/from another own account.
-- p_other: the opposite line already on that account's statement; null = create it.
create or replace function public.match_transfer(p_line uuid, p_bank uuid, p_other uuid default null)
returns uuid language plpgsql set search_path = '' as $$
declare l public.cash_transactions; o public.cash_transactions; v_this text; v_that text; v_other uuid;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya owner yang boleh mencocokkan mutasi'; end if;
  select * into l from public.cash_transactions where id = p_line for update;
  if l.id is null then raise exception 'Mutasi tidak ditemukan'; end if;
  if l.transfer_id is not null then raise exception 'Mutasi % sudah tercatat sebagai transfer', l.trx_number; end if;
  if private.cash_allocated(l.id) > 0 then raise exception 'Mutasi % sudah dicocokkan sebagian. Batalkan pencocokannya dulu.', l.trx_number; end if;
  if p_bank = l.bank_account_id then raise exception 'Rekening lawan harus berbeda'; end if;
  select name into v_this from public.bank_accounts where id = l.bank_account_id;
  select name into v_that from public.bank_accounts where id = p_bank;
  if v_that is null then raise exception 'Rekening lawan tidak ditemukan'; end if;

  if p_other is not null then
    select * into o from public.cash_transactions where id = p_other for update;
    if o.id is null or o.bank_account_id <> p_bank then raise exception 'Mutasi pasangan tidak ada di rekening %', v_that; end if;
    if o.direction = l.direction then raise exception 'Mutasi pasangan harus berlawanan arah'; end if;
    if o.amount <> l.amount then raise exception 'Nominal pasangan (Rp%) harus sama dengan Rp%', o.amount, l.amount; end if;
    if o.transfer_id is not null or private.cash_allocated(o.id) > 0 then raise exception 'Mutasi pasangan % sudah dicocokkan', o.trx_number; end if;
    v_other := o.id;
  else
    insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, transfer_auto)
    values (case when l.direction = 'out' then 'in' else 'out' end, p_bank, l.trx_date, l.amount,
            case when l.direction = 'out' then 'Transfer dari ' else 'Transfer ke ' end || v_this || ' · ' || l.trx_number, true)
    returning id into v_other;
  end if;

  return case when l.direction = 'out' then private.link_transfer(l.id, v_other) else private.link_transfer(v_other, l.id) end;
end $$;

-- undo: lines from the statement stay (unmatched), lines created for the transfer are removed
create or replace function public.cancel_transfer(p_transfer uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya owner yang boleh membatalkan transfer'; end if;
  delete from public.cash_account_lines where cash_transaction_id in (select id from public.cash_transactions where transfer_id = p_transfer);
  delete from public.cash_transactions where transfer_id = p_transfer and transfer_auto;
  update public.cash_transactions set transfer_id = null where transfer_id = p_transfer;
end $$;

revoke all on function private.link_transfer(uuid, uuid) from public, anon, authenticated;
revoke all on function public.match_transfer(uuid, uuid, uuid) from public, anon;
grant execute on function public.match_transfer(uuid, uuid, uuid) to authenticated;
revoke all on function public.transfer_between_accounts(uuid, uuid, date, numeric, text) from public, anon;
grant execute on function public.transfer_between_accounts(uuid, uuid, date, numeric, text) to authenticated;
revoke all on function public.cancel_transfer(uuid) from public, anon;
grant execute on function public.cancel_transfer(uuid) to authenticated;

-- v_cash_transactions uses t.*: recreate so transfer_auto shows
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
