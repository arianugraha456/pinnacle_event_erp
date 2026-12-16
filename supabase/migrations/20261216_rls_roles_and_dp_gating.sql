-- Migration: rls_roles_and_dp_gating
-- Pinnacle Event ERP: RLS per role (owner / sales / production) + gating DP
-- Status: di-apply 2026-12-16 setelah konfirmasi aria.

-- =========================================================
-- 1. Helper role (schema private, tidak terekspos ke API)
-- =========================================================
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.app_role()
returns public.user_role
language sql stable security definer set search_path = ''
as $$
  select u.role from public.app_users u
  where u.auth_user_id = auth.uid() and u.is_active
$$;

create or replace function private.has_role(roles public.user_role[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(private.app_role() = any(roles), false)
$$;

revoke all on function private.app_role() from public, anon;
revoke all on function private.has_role(public.user_role[]) from public, anon;
grant execute on function private.app_role() to authenticated;
grant execute on function private.has_role(public.user_role[]) to authenticated;

-- =========================================================
-- 2. Enable RLS di semua tabel
-- =========================================================
do $$
declare t text;
begin
  foreach t in array array['app_users','contacts','products','chart_of_accounts','bank_accounts',
    'leads','quotations','quotation_items','sales_orders','sales_order_items','invoices','payments',
    'purchase_orders','purchase_order_items','expenses','work_orders','wo_material_usage']
  loop
    execute format('alter table public.%I enable row level security', t);
    -- SELECT: semua user aktif (owner, sales, production) boleh baca semua data
    execute format($p$create policy "%1$s_select_active_users" on public.%1$I
      for select to authenticated
      using ((select private.app_role()) is not null)$p$, t);
    -- Owner: akses penuh
    execute format($p$create policy "%1$s_owner_all" on public.%1$I
      for all to authenticated
      using ((select private.has_role(array['owner']::public.user_role[])))
      with check ((select private.has_role(array['owner']::public.user_role[])))$p$, t);
  end loop;
end $$;

-- app_users: user boleh lihat baris dirinya walau belum aktif (untuk cek status login)
create policy "app_users_select_self" on public.app_users
  for select to authenticated using (auth_user_id = (select auth.uid()));

-- =========================================================
-- 3. Policy tulis per role (selain owner)
-- =========================================================
-- Sales: CRM & penjualan (insert + update)
do $$
declare t text;
begin
  foreach t in array array['contacts','leads','quotations','quotation_items','sales_orders','sales_order_items','invoices']
  loop
    execute format($p$create policy "%1$s_sales_insert" on public.%1$I
      for insert to authenticated
      with check ((select private.has_role(array['sales']::public.user_role[])))$p$, t);
    execute format($p$create policy "%1$s_sales_update" on public.%1$I
      for update to authenticated
      using ((select private.has_role(array['sales']::public.user_role[])))
      with check ((select private.has_role(array['sales']::public.user_role[])))$p$, t);
  end loop;
  -- Sales boleh hapus baris item (edit isi quotation / SO)
  foreach t in array array['quotation_items','sales_order_items']
  loop
    execute format($p$create policy "%1$s_sales_delete" on public.%1$I
      for delete to authenticated
      using ((select private.has_role(array['sales']::public.user_role[])))$p$, t);
  end loop;
end $$;

-- Production: WO, pemakaian bahan, stok produk, PO
do $$
declare t text;
begin
  foreach t in array array['work_orders','wo_material_usage','products','purchase_orders','purchase_order_items']
  loop
    execute format($p$create policy "%1$s_production_insert" on public.%1$I
      for insert to authenticated
      with check ((select private.has_role(array['production']::public.user_role[])))$p$, t);
    execute format($p$create policy "%1$s_production_update" on public.%1$I
      for update to authenticated
      using ((select private.has_role(array['production']::public.user_role[])))
      with check ((select private.has_role(array['production']::public.user_role[])))$p$, t);
  end loop;
end $$;
-- payments, bank_accounts, expenses, chart_of_accounts, app_users: hanya owner (policy owner_all).

-- =========================================================
-- 4. Kolom reconcile hanya boleh diubah owner
--    (invoices.status / amount_paid, sales_orders.dp_reconciled)
-- =========================================================
create or replace function private.guard_reconcile_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Hanya berlaku untuk request user dari API; service_role/postgres & trigger internal dilewati
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 then
    return new;
  end if;
  if private.app_role() = 'owner' then
    return new;
  end if;
  if tg_table_name = 'invoices' then
    if tg_op = 'INSERT' and (new.status <> 'unpaid' or coalesce(new.amount_paid,0) <> 0) then
      raise exception 'Hanya owner yang boleh mencatat pembayaran invoice';
    elsif tg_op = 'UPDATE' and (new.status is distinct from old.status
                                or new.amount_paid is distinct from old.amount_paid) then
      raise exception 'Hanya owner yang boleh reconcile invoice';
    end if;
  elsif tg_table_name = 'sales_orders' then
    if (tg_op = 'INSERT' and new.dp_reconciled)
       or (tg_op = 'UPDATE' and new.dp_reconciled is distinct from old.dp_reconciled) then
      raise exception 'Hanya owner yang boleh reconcile DP';
    end if;
  end if;
  return new;
end $$;

create trigger trg_invoices_guard_reconcile before insert or update on public.invoices
  for each row execute function private.guard_reconcile_columns();
create trigger trg_sales_orders_guard_reconcile before insert or update on public.sales_orders
  for each row execute function private.guard_reconcile_columns();

-- Payment masuk -> hitung ulang amount_paid & status invoice; DP lunas -> sales_orders.dp_reconciled
create or replace function private.sync_invoice_from_payments()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_invoice uuid := coalesce(new.invoice_id, old.invoice_id);
        v_paid numeric; v_amount numeric;
begin
  select coalesce(sum(p.amount),0) into v_paid from public.payments p where p.invoice_id = v_invoice;
  select i.amount into v_amount from public.invoices i where i.id = v_invoice;
  update public.invoices i set amount_paid = v_paid,
    status = case when v_paid >= v_amount then 'paid'::public.invoice_status
                  when v_paid > 0 then 'partial'::public.invoice_status
                  else 'unpaid'::public.invoice_status end,
    updated_at = now()
  where i.id = v_invoice;
  return null;
end $$;

create trigger trg_payments_sync_invoice after insert or update or delete on public.payments
  for each row execute function private.sync_invoice_from_payments();

create or replace function private.sync_dp_reconciled()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.invoice_type = 'dp' then
    update public.sales_orders so set dp_reconciled = (new.status = 'paid'), updated_at = now()
    where so.id = new.sales_order_id and so.dp_reconciled is distinct from (new.status = 'paid');
  end if;
  return null;
end $$;

create trigger trg_invoices_sync_dp after insert or update of status on public.invoices
  for each row execute function private.sync_dp_reconciled();

-- Maksimal 1 invoice DP dan 1 invoice pelunasan per SO
create unique index if not exists invoices_one_per_type_per_so on public.invoices (sales_order_id, invoice_type);

-- =========================================================
-- 5. Gating: WO & PO proyek hanya jika DP sudah reconciled
-- =========================================================
alter table public.purchase_orders
  add constraint purchase_orders_project_needs_so
  check (kind <> 'project' or sales_order_id is not null);

create or replace function private.require_dp_paid(p_sales_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.invoices i
    where i.sales_order_id = p_sales_order_id and i.invoice_type = 'dp' and i.status = 'paid'
  ) then
    raise exception 'Invoice DP untuk sales order ini belum reconciled. WO / PO proyek belum bisa dibuat.';
  end if;
end $$;
revoke all on function private.require_dp_paid(uuid) from public, anon, authenticated;

create or replace function private.gate_work_order()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.sales_order_id is distinct from old.sales_order_id then
    perform private.require_dp_paid(new.sales_order_id);
  end if;
  return new;
end $$;

create or replace function private.gate_project_po()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'project' and (tg_op = 'INSERT'
       or new.kind is distinct from old.kind
       or new.sales_order_id is distinct from old.sales_order_id) then
    perform private.require_dp_paid(new.sales_order_id);  -- PO stok tidak digate
  end if;
  return new;
end $$;

create trigger trg_work_orders_require_dp before insert or update on public.work_orders
  for each row execute function private.gate_work_order();
create trigger trg_purchase_orders_require_dp before insert or update on public.purchase_orders
  for each row execute function private.gate_project_po();

-- =========================================================
-- 6. View HPP ikut RLS pemanggil (fix advisor security_definer_view)
-- =========================================================
alter view public.v_sales_order_hpp set (security_invoker = true);
