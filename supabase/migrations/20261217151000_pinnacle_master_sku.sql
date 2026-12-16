-- Services never touch stock.
create or replace function private.move_stock(p_product uuid, p_delta numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_stock numeric; v_type public.product_type; v_name text;
begin
  select current_stock, product_type, name into v_stock, v_type, v_name
    from public.products where id = p_product for update;
  if v_type is null or v_type in ('manufactured', 'service') then return; end if;
  if v_stock + p_delta < 0 then
    raise exception 'Stok % tidak cukup (tersedia %, butuh %)', v_name, v_stock, -p_delta;
  end if;
  update public.products set current_stock = v_stock + p_delta, updated_at = now() where id = p_product;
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

  -- items without a project PO come out of general stock
  for r in select i.product_id, sum(i.qty) qty, p.unit_cost, p.name
           from public.sales_order_items i join public.products p on p.id = i.product_id
           where i.sales_order_id = p_so and p.product_type not in ('manufactured', 'service')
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


-- Pinnacle master SKU (client sheet "Master SKU", 45 items).
-- Produksi sendiri = everything made from lanyard strap; Jasa = ADD-xxx; the rest is maklun.
insert into public.products (sku, name, product_type, uom, is_stocked) values
  ('LAN001', 'Paket ID Card + Lanyard · Casing akrilik, dengan stopper', 'manufactured', 'pcs', false),
  ('LAN002', 'Paket ID Card + Lanyard · Casing akrilik, tanpa stopper', 'manufactured', 'pcs', false),
  ('LAN003', 'Paket ID Card + Lanyard · Casing plastik, dengan stopper', 'manufactured', 'pcs', false),
  ('LAN004', 'Paket ID Card + Lanyard · Casing plastik, tanpa stopper', 'manufactured', 'pcs', false),
  ('LAN005', 'ID Card · Casing akrilik', 'maklun', 'pcs', false),
  ('LAN006', 'ID Card · Casing plastik', 'maklun', 'pcs', false),
  ('LAN007', 'ID Card · Tanpa casing', 'maklun', 'pcs', false),
  ('LAN008', 'Tali Lanyard · Lebar 2 cm, dengan stopper', 'manufactured', 'pcs', false),
  ('LAN009', 'Tali Lanyard · Lebar 2 cm, tanpa stopper', 'manufactured', 'pcs', false),
  ('LAN010', 'Tali Lanyard · Lebar 2.5 cm, dengan stopper', 'manufactured', 'pcs', false),
  ('LAN011', 'Tali Lanyard · Lebar 2.5 cm, tanpa stopper', 'manufactured', 'pcs', false),
  ('LAN012', 'Casing ID Card · Casing akrilik', 'maklun', 'pcs', false),
  ('LAN013', 'Casing ID Card · Casing plastik', 'maklun', 'pcs', false),
  ('TIC001', 'Tiket Gelang Kertas · Dengan laminasi, dengan perforasi', 'maklun', 'pcs', false),
  ('TIC002', 'Tiket Gelang Kertas · Dengan laminasi, tanpa perforasi', 'maklun', 'pcs', false),
  ('TIC003', 'Tiket Gelang Kertas · Tanpa laminasi, dengan perforasi', 'maklun', 'pcs', false),
  ('TIC004', 'Tiket Gelang Kertas · Tanpa laminasi, tanpa perforasi', 'maklun', 'pcs', false),
  ('TIC005', 'Add-on Foil · Foil pada tiket gelang kertas', 'maklun', 'pcs', false),
  ('TIC006', 'Add-on Emboss · Emboss pada tiket gelang kertas', 'maklun', 'pcs', false),
  ('TIC007', 'Add-on QR Code · QR Code pada tiket gelang kertas dan tiket offline', 'maklun', 'pcs', false),
  ('TIC008', 'Tiket Gelang Lanyard · Lebar 1.5 cm, cetak 1 sisi', 'manufactured', 'pcs', false),
  ('TIC009', 'Tiket Gelang Lanyard · Lebar 1.5 cm, cetak 2 sisi', 'manufactured', 'pcs', false),
  ('TIC010', 'Tiket Gelang Lanyard · Lebar 2 cm, cetak 1 sisi', 'manufactured', 'pcs', false),
  ('TIC011', 'Tiket Gelang Lanyard · Lebar 2 cm, cetak 2 sisi', 'manufactured', 'pcs', false),
  ('TIC012', 'Tag PVC QR Code · Tag PVC QR Code untuk tiket gelang lanyard', 'maklun', 'pcs', false),
  ('TIC013', 'Tiket Offline · Cutting standar', 'maklun', 'pcs', false),
  ('TIC014', 'Add-on Cutting Custom · Cutting custom untuk tiket offline', 'maklun', 'pcs', false),
  ('MERCH001', 'Pin Akrilik · 3 × 3 cm', 'maklun', 'pcs', false),
  ('MERCH002', 'Pin Akrilik · 4 × 4 cm', 'maklun', 'pcs', false),
  ('MERCH003', 'Gantungan Kunci Akrilik · 5 × 5 cm', 'maklun', 'pcs', false),
  ('MERCH004', 'Gantungan Kunci Lanyard · Dengan snaphook', 'manufactured', 'pcs', false),
  ('MERCH005', 'Sticker Pack · Die cut, A5', 'maklun', 'pcs', false),
  ('MERCH006', 'Kipas Tangan · Gagang lurus', 'maklun', 'pcs', false),
  ('MERCH007', 'Kipas Tangan · Gagang kerang', 'maklun', 'pcs', false),
  ('PACK001', 'Packaging Flipbook · Standard cutting', 'maklun', 'pcs', false),
  ('PACK002', 'Packaging Flipbook · Laser cutting', 'maklun', 'pcs', false),
  ('PACK003', 'Packaging Passport · Portrait', 'maklun', 'pcs', false),
  ('PACK004', 'Packaging Passport · Landscape', 'maklun', 'pcs', false),
  ('PACK005', 'Packaging Fashion ID · Standard cutting', 'maklun', 'pcs', false),
  ('PACK006', 'Packaging Postcard · Portrait', 'maklun', 'pcs', false),
  ('PACK007', 'Packaging Postcard · Landscape', 'maklun', 'pcs', false),
  ('PACK008', 'Packaging Care Sheet · Standard cutting', 'maklun', 'pcs', false),
  ('ADD001', 'Jasa Desain · Pembuatan desain produk', 'service', 'pcs', false),
  ('ADD002', 'Additional Layout Fee · Kuantitas di bawah minimum per desain', 'service', 'pcs', false),
  ('ADD003', 'Express Production · Percepatan waktu produksi', 'service', 'pcs', false)
on conflict (sku) do update set name = excluded.name, product_type = excluded.product_type;
