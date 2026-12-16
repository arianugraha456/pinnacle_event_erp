-- Bank statement matching: a statement line (cash_transactions) can also be matched to a GL account
-- (bank fees, salaries, other income, owner capital...), not only to invoices and POs.
--   in  line → Dr 2-1300 Dana Masuk Belum Dialokasikan / Cr <account>
--   out line → Dr <account> / Cr 1-1500 Dana Keluar Belum Dialokasikan
-- Not allowed: cash/bank accounts, 1-1500, 2-1300, and 4-1000 (sales revenue goes through invoices).

create table if not exists public.cash_account_lines (
  id uuid primary key default gen_random_uuid(),
  cash_transaction_id uuid not null references public.cash_transactions(id),
  account_id uuid not null references public.chart_of_accounts(id),
  amount numeric(14,2) not null check (amount > 0),
  note text,
  created_by uuid references public.app_users(id) default private.current_app_user(),
  created_at timestamptz not null default now()
);
create index if not exists cash_account_lines_trx_idx on public.cash_account_lines (cash_transaction_id);
create index if not exists cash_account_lines_account_idx on public.cash_account_lines (account_id);
alter table public.cash_account_lines enable row level security;
drop policy if exists cash_account_lines_owner_all on public.cash_account_lines;
create policy cash_account_lines_owner_all on public.cash_account_lines for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])))
  with check ((select private.has_role(array['owner']::public.user_role[])));
drop policy if exists cash_account_lines_select_active_users on public.cash_account_lines;
create policy cash_account_lines_select_active_users on public.cash_account_lines for select to authenticated
  using ((select private.app_role()) is not null);
grant select, insert, update, delete on public.cash_account_lines to authenticated;

create or replace function private.cash_allocated(p_trx uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(amount) from public.payments where cash_transaction_id = p_trx), 0)
       + coalesce((select sum(amount) from public.purchase_payments where cash_transaction_id = p_trx), 0)
       + coalesce((select sum(amount) from public.cash_account_lines where cash_transaction_id = p_trx), 0)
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
    union all select q.amount from public.purchase_payments q where q.cash_transaction_id = t.id
    union all select l.amount from public.cash_account_lines l where l.cash_transaction_id = t.id) x
) a on true;
grant select on public.v_cash_transactions to authenticated;

create or replace function private.cash_account_lines_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.cash_transactions; v_alloc numeric; v_code text;
begin
  select * into t from public.cash_transactions where id = new.cash_transaction_id for update;
  select code into v_code from public.chart_of_accounts where id = new.account_id and is_active;
  if v_code is null then raise exception 'Akun tidak ditemukan atau tidak aktif'; end if;
  if v_code in ('1-1500', '2-1300', '4-1000', '1-1200')
     or exists (select 1 from public.bank_accounts b where b.coa_id = new.account_id) then
    raise exception 'Akun % tidak bisa dipakai di sini. Penjualan lewat invoice, pembelian lewat PO, dan akun kas/bank tidak bisa jadi lawan mutasi.', v_code;
  end if;
  v_alloc := private.cash_allocated(t.id) - case when tg_op = 'UPDATE' and old.cash_transaction_id = new.cash_transaction_id then old.amount else 0 end;
  if v_alloc + new.amount > t.amount then
    raise exception 'Melebihi sisa mutasi % (sisa Rp%)', t.trx_number, t.amount - v_alloc;
  end if;
  return new;
end $$;
drop trigger if exists trg_cash_account_lines_before on public.cash_account_lines;
create trigger trg_cash_account_lines_before before insert or update on public.cash_account_lines
  for each row execute function private.cash_account_lines_before();

create or replace function private.cash_account_lines_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.cash_transactions; v_acc text; v_desc text;
begin
  if tg_op = 'DELETE' then perform private.unpost_journal('cash_acct', old.id); return null; end if;
  select * into t from public.cash_transactions where id = new.cash_transaction_id;
  select code || ' ' || name into v_acc from public.chart_of_accounts where id = new.account_id;
  v_desc := 'Rekonsiliasi ' || t.trx_number || ' → ' || coalesce(v_acc, '')
            || coalesce(' · ' || nullif(coalesce(new.note, t.description), ''), '');
  if t.direction = 'in' then
    perform private.post_journal('cash_acct', new.id, t.trx_date, v_desc, private.coa('2-1300'), new.account_id, new.amount);
  else
    perform private.post_journal('cash_acct', new.id, t.trx_date, v_desc, new.account_id, private.coa('1-1500'), new.amount);
  end if;
  return null;
end $$;
drop trigger if exists trg_cash_account_lines_after on public.cash_account_lines;
create trigger trg_cash_account_lines_after after insert or update or delete on public.cash_account_lines
  for each row execute function private.cash_account_lines_after();

drop trigger if exists trg_cash_account_lines_audit on public.cash_account_lines;
create trigger trg_cash_account_lines_audit after insert or update or delete on public.cash_account_lines
  for each row execute function private.audit_row();

-- statement lines re-post their matches when date, bank or number changes (now including account lines)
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
  if tg_op = 'UPDATE' and (new.trx_date is distinct from old.trx_date or new.bank_account_id is distinct from old.bank_account_id
                           or new.trx_number is distinct from old.trx_number or new.description is distinct from old.description) then
    update public.payments set amount = amount where cash_transaction_id = new.id;
    update public.purchase_payments set amount = amount where cash_transaction_id = new.id;
    update public.cash_account_lines set amount = amount where cash_transaction_id = new.id;
  end if;
  return null;
end $$;

-- skip duplicate statement lines on upload: same bank, date, direction, amount and description
create index if not exists cash_transactions_dedupe_idx
  on public.cash_transactions (bank_account_id, trx_date, direction, amount);
