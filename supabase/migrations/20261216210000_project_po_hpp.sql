-- Project PO cost is the HPP of its sales order.
-- A project PO (maklun bought for one SO) no longer goes into general stock:
--   receipt  : Dr 1-1410 Persediaan Barang Proyek / Cr 2-1100 Utang Usaha
--              (straight to 5-2000 if the SO was already delivered)
--   delivery : Dr 5-2000 HPP Maklun / Cr 1-1410 for every received project PO of the SO
-- Items of the SO not covered by a project PO are still issued from general stock at moving average cost.
-- Delivery is blocked while a project PO of the SO is still draft/ordered.

insert into public.chart_of_accounts (code, name, type, parent_id, is_system)
values ('1-1410', 'Persediaan Barang Proyek (maklun)', 'asset', null, true)
on conflict (code) do nothing;

create or replace function private.po_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record; v_stock numeric; v_cost numeric; v_sup text; v_debit uuid;
begin
  select coalesce(c.organization_name, c.name) into v_sup from public.contacts c where c.id = new.supplier_id;

  if new.kind = 'project' then
    v_debit := case when exists (select 1 from public.sales_orders s where s.id = new.sales_order_id and s.delivered_at is not null)
                    then private.coa('5-2000') else private.coa('1-1410') end;
  else
    v_debit := private.coa('1-1400');
  end if;

  if new.status = 'received' and (tg_op = 'INSERT' or old.status is distinct from 'received') then
    for r in select i.* from public.purchase_order_items i where i.purchase_order_id = new.id loop
      if new.kind = 'stock' then
        select current_stock, unit_cost into v_stock, v_cost from public.products where id = r.product_id for update;
        if coalesce(v_stock, 0) + r.qty > 0 then
          update public.products
            set unit_cost = round((greatest(v_stock, 0) * v_cost + r.qty * r.unit_cost) / (greatest(v_stock, 0) + r.qty), 2)
            where id = r.product_id;
        end if;
        perform private.move_stock(r.product_id, r.qty);
      end if;
      update public.purchase_order_items set received = true where id = r.id;
    end loop;
    perform private.post_journal('po_receipt', new.id, (new.received_at at time zone 'Asia/Jakarta')::date,
      'Penerimaan ' || new.po_number || ' · ' || coalesce(v_sup, ''), v_debit, private.coa('2-1100'), new.total);
  elsif tg_op = 'UPDATE' and new.status = 'received' and new.received_at is distinct from old.received_at then
    perform private.post_journal('po_receipt', new.id, (new.received_at at time zone 'Asia/Jakarta')::date,
      'Penerimaan ' || new.po_number || ' · ' || coalesce(v_sup, ''), v_debit, private.coa('2-1100'), new.total);
  end if;

  if new.paid_at is not null and (tg_op = 'INSERT' or old.paid_at is distinct from new.paid_at
       or old.paid_bank_account_id is distinct from new.paid_bank_account_id or old.total is distinct from new.total) then
    perform private.post_journal('po_payment', new.id, (new.paid_at at time zone 'Asia/Jakarta')::date,
      'Bayar ' || new.po_number || ' · ' || coalesce(v_sup, ''), private.coa('2-1100'), private.cash_coa(new.paid_bank_account_id), new.total);
  elsif tg_op = 'UPDATE' and new.paid_at is null and old.paid_at is not null then
    perform private.unpost_journal('po_payment', new.id);
  end if;
  return null;
end $$;

create or replace function private.deliver_sales_order(p_so uuid, p_at timestamptz, p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.sales_orders%rowtype; r record; v_issue uuid; v_inv uuid; v_dp numeric; v_open text;
  v_days integer := coalesce((select value from public.app_settings where key = 'pelunasan_due_days'), 7)::integer;
begin
  select * into s from public.sales_orders where id = p_so for update;
  if not found then raise exception 'Sales Order tidak ditemukan'; end if;
  if s.status = 'cancelled' then raise exception 'Sales Order dibatalkan'; end if;
  if s.delivered_at is not null then raise exception 'Sales Order % sudah dikirim', s.so_number; end if;
  perform private.require_dp_paid(p_so);
  if exists (select 1 from public.sales_order_items i join public.products p on p.id = i.product_id
             where i.sales_order_id = p_so and p.product_type = 'manufactured')
     and not exists (select 1 from public.work_orders w where w.sales_order_id = p_so and w.stage = 'selesai') then
    raise exception 'Work Order untuk % belum selesai', s.so_number;
  end if;
  select string_agg(po_number, ', ') into v_open from public.purchase_orders
    where sales_order_id = p_so and kind = 'project' and status in ('draft', 'ordered');
  if v_open is not null then
    raise exception 'PO proyek % belum diterima. Barang maklun harus datang dulu sebelum dikirim.', v_open;
  end if;

  -- project PO cost becomes this order's HPP
  for r in select po.id, po.po_number, po.total from public.purchase_orders po
           where po.sales_order_id = p_so and po.kind = 'project' and po.status = 'received' loop
    perform private.post_journal('po_project_cost', r.id, (p_at at time zone 'Asia/Jakarta')::date,
      'HPP ' || r.po_number || ' · ' || s.so_number, private.coa('5-2000'), private.coa('1-1410'), r.total);
  end loop;

  -- items without a project PO come out of general stock
  for r in select i.product_id, sum(i.qty) qty, p.unit_cost, p.name
           from public.sales_order_items i join public.products p on p.id = i.product_id
           where i.sales_order_id = p_so and p.product_type <> 'manufactured'
             and not exists (select 1 from public.purchase_order_items pi join public.purchase_orders po on po.id = pi.purchase_order_id
                             where po.sales_order_id = p_so and po.kind = 'project' and po.status = 'received'
                               and pi.product_id = i.product_id)
           group by i.product_id, p.unit_cost, p.name loop
    perform private.move_stock(r.product_id, -r.qty);
    insert into public.so_stock_issues (sales_order_id, product_id, qty, unit_cost, line_cost, issued_at)
    values (p_so, r.product_id, r.qty, r.unit_cost, round(r.qty * r.unit_cost, 2), p_at) returning id into v_issue;
    perform private.post_journal('so_issue', v_issue, (p_at at time zone 'Asia/Jakarta')::date,
      'Pengiriman ' || r.name || ' · ' || s.so_number, private.coa('5-2000'), private.coa('1-1400'), round(r.qty * r.unit_cost, 2));
  end loop;

  update public.sales_orders set delivered_at = p_at, delivered_by = p_user where id = p_so;

  select id into v_inv from public.invoices where sales_order_id = p_so and invoice_type = 'pelunasan';
  if v_inv is null then
    select coalesce(sum(amount), 0) into v_dp from public.invoices where sales_order_id = p_so and invoice_type = 'dp';
    if s.total - v_dp > 0 then
      insert into public.invoices (sales_order_id, invoice_number, invoice_type, amount, due_date, created_at)
      values (p_so, '', 'pelunasan', s.total - v_dp, (p_at at time zone 'Asia/Jakarta')::date + v_days, p_at)
      returning id into v_inv;
    end if;
  end if;
  return v_inv;
end $$;

-- HPP per sales order: material (WO) + maklun (project PO, committed once ordered) + goods issued from stock
drop view if exists public.v_sales_order_hpp;
create view public.v_sales_order_hpp with (security_invoker = true) as
select so.id as sales_order_id, so.so_number,
  coalesce(m.cost, 0) as material_cost,
  coalesce(po.cost, 0) as maklun_cost,
  coalesce(g.cost, 0) as goods_cost,
  coalesce(m.cost, 0) + coalesce(po.cost, 0) + coalesce(g.cost, 0) as total_hpp,
  coalesce(po.open_count, 0) as po_open
from public.sales_orders so
left join (select wo.sales_order_id, sum(u.line_cost) cost from public.work_orders wo
           join public.wo_material_usage u on u.work_order_id = wo.id group by 1) m on m.sales_order_id = so.id
left join (select sales_order_id, sum(total) filter (where status <> 'cancelled') cost,
                  count(*) filter (where status in ('draft', 'ordered')) open_count
           from public.purchase_orders where kind = 'project' group by 1) po on po.sales_order_id = so.id
left join (select sales_order_id, sum(line_cost) cost from public.so_stock_issues group by 1) g on g.sales_order_id = so.id;
grant select on public.v_sales_order_hpp to authenticated;
