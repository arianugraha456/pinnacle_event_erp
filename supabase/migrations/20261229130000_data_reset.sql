-- One-time "delete all transaction data" for the Owner, to clear dummy data before real use.
-- Master data stays: products/SKUs, chart of accounts, bank accounts, users, roles, settings, CRM options, staff.
-- It locks itself after one run; only a Super Admin can open it again.

-- not in app_settings: that table can be edited by anyone with settings rights
create table private.data_reset (id boolean primary key default true check (id), is_open boolean not null default true, last_at timestamptz, last_by uuid);
insert into private.data_reset default values;
revoke all on private.data_reset from public, anon, authenticated;

create function public.data_reset_status() returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.is_owner() then (select jsonb_build_object('open', is_open, 'last_at', last_at) from private.data_reset) end
$$;

create function public.data_reset_reopen() returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_superadmin() then raise exception 'Hanya Super Admin yang bisa membuka lagi'; end if;
  update private.data_reset set is_open = true where id;
end $$;

create function public.reset_operational_data(p_confirm text) returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid := private.current_app_user();
begin
  if not private.is_owner() then raise exception 'Hanya Owner yang bisa menghapus semua data'; end if;
  if p_confirm is distinct from 'HAPUS SEMUA' then raise exception 'Ketik HAPUS SEMUA untuk melanjutkan'; end if;
  perform 1 from private.data_reset where is_open for update;
  if not found then raise exception 'Hapus data sudah dikunci'; end if;
  if not exists (select 1 from public.app_settings where key = 'last_backup_at' and value >= extract(epoch from now()) - 3600) then
    raise exception 'Unduh backup dulu (berlaku 1 jam)';
  end if;

  -- no CASCADE: a table that is not listed but points here makes this fail instead of being emptied
  truncate table
    public.sales_orders, public.sales_order_items, public.quotations, public.quotation_items, public.invoices, public.payments,
    public.purchase_orders, public.purchase_order_items, public.purchase_payments,
    public.work_orders, public.work_order_staff, public.wo_material_usage, public.wo_stage_logs, public.so_stock_issues, public.stock_adjustments,
    public.cash_transactions, public.cash_account_lines, public.journal_entries, public.journal_lines,
    public.leads, public.lead_activities, public.crm_outbound, public.crm_accounts, public.contacts, public.contact_persons, public.tasks,
    public.hr_attendance, public.hr_leave_requests, public.hr_overtime, public.hr_loans, public.hr_loan_payments, public.hr_payroll_runs, public.hr_payroll_lines,
    public.audit_log, private.doc_counters;

  update public.products set current_stock = 0 where current_stock <> 0;
  update public.bank_accounts set statement_balance = null, statement_date = null where true;
  update private.data_reset set is_open = false, last_at = now(), last_by = v_user where id;
  insert into public.audit_log (user_id, user_name, action, table_name, label)
  values (v_user, (select full_name from public.app_users where id = v_user), 'delete', 'data_reset', 'Semua data transaksi dihapus');
end $$;

revoke all on function public.data_reset_status(), public.data_reset_reopen(), public.reset_operational_data(text) from public, anon;
grant execute on function public.data_reset_status(), public.data_reset_reopen(), public.reset_operational_data(text) to authenticated;
