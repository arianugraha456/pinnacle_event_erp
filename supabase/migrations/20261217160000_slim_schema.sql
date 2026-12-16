-- Slim the schema without changing behaviour.
-- * expenses: replaced by statement lines (cash_account_lines) and empty since then.
-- * work_orders.staff_id: replaced by work_order_staff (a WO can have several people).
-- * bank_accounts.current_balance: never written or read; balances come from the GL.
-- * duplicate or never-used indexes.
drop table if exists public.expenses cascade;
drop function if exists private.gl_expense();
alter table public.work_orders drop column if exists staff_id;
alter table public.bank_accounts drop column if exists current_balance;
drop index if exists public.idx_wo_so;                    -- same as work_orders_so_idx
drop index if exists public.idx_po_so;                    -- same as purchase_orders_sales_order_id_idx
drop index if exists public.cash_transactions_dedupe_idx; -- statement import dedupes in the browser
drop index if exists public.idx_audit_log_user;           -- audit log is small; filter by user scans it
