-- Work Order production flow
-- * WO extra fields (target date, PIC, qty, notes) + stage history log
-- * WO / PO auto numbering
-- * stage timestamps (started_at when leaving persiapan, finished_at on selesai)
-- * material usage: cost snapshot from product, stock deduction / restore, no negative stock
-- * stock adjustments log (opening stock / corrections), owner + production

alter table public.work_orders
  add column if not exists target_date date,
  add column if not exists assigned_to uuid references public.app_users(id),
  add column if not exists notes text;

create table if not exists public.wo_stage_logs (
  id uuid primary key default gen_random_uuid(),
  work_order_id uuid not null references public.work_orders(id) on delete cascade,
  from_stage public.wo_stage,
  to_stage public.wo_stage not null,
  changed_by uuid references public.app_users(id),
  changed_at timestamptz not null default now()
);
create index if not exists wo_stage_logs_wo_idx on public.wo_stage_logs(work_order_id);
create index if not exists wo_material_usage_wo_idx on public.wo_material_usage(work_order_id);
create index if not exists work_orders_so_idx on public.work_orders(sales_order_id);
alter table public.wo_stage_logs enable row level security;
create policy wo_stage_logs_select_active_users on public.wo_stage_logs
  for select to authenticated using ((select private.app_role()) is not null);
-- rows are written only by the trigger below (security definer)

create table if not exists public.stock_adjustments (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  qty_change numeric not null,
  reason text not null,
  recorded_by uuid references public.app_users(id),
  created_at timestamptz not null default now()
);
create index if not exists stock_adjustments_product_idx on public.stock_adjustments(product_id);
alter table public.stock_adjustments enable row level security;
create policy stock_adjustments_select_active_users on public.stock_adjustments
  for select to authenticated using ((select private.app_role()) is not null);
create policy stock_adjustments_insert_owner_production on public.stock_adjustments
  for insert to authenticated
  with check ((select private.has_role(array['owner'::public.user_role, 'production'::public.user_role])));

-- numbering: extend the shared function to WO and PO
create or replace function private.assign_doc_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'quotations' then
    if coalesce(new.quotation_number, '') = '' then new.quotation_number := private.next_doc_number('QT'); end if;
  elsif tg_table_name = 'sales_orders' then
    if coalesce(new.so_number, '') = '' then new.so_number := private.next_doc_number('SO'); end if;
  elsif tg_table_name = 'invoices' then
    if coalesce(new.invoice_number, '') = '' then
      new.invoice_number := private.next_doc_number(case when new.invoice_type = 'dp' then 'INV-DP' else 'INV-PL' end);
    end if;
  elsif tg_table_name = 'work_orders' then
    if coalesce(new.wo_number, '') = '' then new.wo_number := private.next_doc_number('WO'); end if;
  elsif tg_table_name = 'purchase_orders' then
    if coalesce(new.po_number, '') = '' then new.po_number := private.next_doc_number('PO'); end if;
  end if;
  return new;
end $$;

create trigger trg_work_orders_number before insert on public.work_orders
  for each row execute function private.assign_doc_number();
create trigger trg_purchase_orders_number before insert on public.purchase_orders
  for each row execute function private.assign_doc_number();

-- stage timestamps
create or replace function private.wo_stage_timestamps()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.stage <> 'persiapan' and new.started_at is null then new.started_at := now(); end if;
  if new.stage = 'selesai' and new.finished_at is null then new.finished_at := now(); end if;
  if new.stage <> 'selesai' then new.finished_at := null; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger trg_work_orders_stage_ts before insert or update on public.work_orders
  for each row execute function private.wo_stage_timestamps();

create or replace function private.wo_log_stage()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_user uuid := (select u.id from public.app_users u where u.auth_user_id = auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into public.wo_stage_logs (work_order_id, from_stage, to_stage, changed_by) values (new.id, null, new.stage, v_user);
  elsif new.stage is distinct from old.stage then
    insert into public.wo_stage_logs (work_order_id, from_stage, to_stage, changed_by) values (new.id, old.stage, new.stage, v_user);
  end if;
  return null;
end $$;
create trigger trg_work_orders_log_stage after insert or update on public.work_orders
  for each row execute function private.wo_log_stage();

-- material usage: cost snapshot
create or replace function private.wo_usage_cost()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.unit_cost, 0) = 0 then
    select p.unit_cost into new.unit_cost from public.products p where p.id = new.product_id;
  end if;
  new.unit_cost := coalesce(new.unit_cost, 0);
  new.line_cost := round(new.qty_used * new.unit_cost, 2);
  return new;
end $$;
create trigger trg_wo_usage_cost before insert or update on public.wo_material_usage
  for each row execute function private.wo_usage_cost();

-- stock movement helper: refuses to go below zero for stocked products
create or replace function private.move_stock(p_product uuid, p_delta numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_stock numeric; v_stocked boolean; v_name text;
begin
  select current_stock, is_stocked, name into v_stock, v_stocked, v_name
    from public.products where id = p_product for update;
  if not v_stocked then return; end if;
  if v_stock + p_delta < 0 then
    raise exception 'Stok % tidak cukup (tersedia %, butuh %)', v_name, v_stock, -p_delta;
  end if;
  update public.products set current_stock = v_stock + p_delta, updated_at = now() where id = p_product;
end $$;

create or replace function private.wo_usage_stock()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform private.move_stock(old.product_id, old.qty_used); end if;
  if tg_op in ('INSERT', 'UPDATE') then perform private.move_stock(new.product_id, -new.qty_used); end if;
  return null;
end $$;
create trigger trg_wo_usage_stock after insert or update or delete on public.wo_material_usage
  for each row execute function private.wo_usage_stock();

create or replace function private.stock_adjustment_apply()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.move_stock(new.product_id, new.qty_change);
  return null;
end $$;
create trigger trg_stock_adjustments_apply after insert on public.stock_adjustments
  for each row execute function private.stock_adjustment_apply();

-- production may delete a wrong usage line (stock is restored by the trigger)
create policy wo_material_usage_production_delete on public.wo_material_usage
  for delete to authenticated using ((select private.has_role(array['production'::public.user_role])));
