-- Demo data for Pinnacle Event ERP (Jul - Dec 2026), generated through the real business flow.
-- Run as postgres on the live schema. It WIPES all business data first (keeps users, chart of accounts,
-- settings and the Kas Tunai account), then for each lead walks the same functions the app uses:
--   lead -> quotation (some revised via revise_quotation) -> create_so_from_quotation (DP invoice auto)
--   -> DP payment (owner) -> Work Order (production) + material usage + stages
--   -> project PO for maklun items (owner): ordered -> received -> paid via pay_purchase_order (creates a Dana Keluar card + reconciliation)
--   -> private.deliver_sales_order (stock issue, project PO cost to HPP, Pelunasan invoice auto)
--   -> Pelunasan payment
-- Raw materials and the stocked ID card holder are bought through monthly stock POs (production).
-- Afterwards documents are renumbered chronologically and all automatic journals are rebuilt.

-- 0. wipe ------------------------------------------------------------------------------
truncate public.journal_lines, public.journal_entries, public.payments, public.so_stock_issues, public.purchase_payments, public.cash_transactions,
  public.purchase_order_items, public.purchase_orders, public.wo_material_usage, public.wo_stage_logs,
  public.work_orders, public.invoices, public.sales_order_items, public.sales_orders, public.quotation_items,
  public.quotations, public.lead_activities, public.leads, public.audit_log, public.stock_adjustments, public.expenses, public.work_order_staff, public.staff_product_capacity, public.production_staff;
delete from public.products;
delete from public.contacts;
delete from public.bank_accounts where coa_id <> (select id from public.chart_of_accounts where code = '1-1100');
delete from public.chart_of_accounts where code like '1-12__' and code <> '1-1200';
delete from private.doc_counters;

do $$
declare
  u_owner uuid; u_sales uuid; u_prod uuid;          -- app_users.id
  j_owner text; j_sales text; j_prod text;          -- jwt claims, so role checks run as in the app
  v_bca uuid; v_mdr uuid; v_kas uuid; v_je uuid;
  s_bahan uuid; s_tyv uuid; s_wvn uuid; s_cetak uuid;
  orgs text[] := array[
    'BEM FT Universitas Indonesia','HIMA Teknik Sipil ITB','BEM FEB UGM','UKM Paduan Suara ITS','HMJ Akuntansi UNAIR',
    'BEM Fasilkom UI','Himpunan Mahasiswa Arsitektur UNDIP','UKM Basket UNPAD','BEM KM IPB','HIMA Manajemen UNS',
    'Senat Mahasiswa FH UB','UKM Musik Telkom University','HIMA Kedokteran UNHAS','BEM FISIP UNEJ','HIMATIKA UNY',
    'Panitia Dies Natalis UNPAR','OSIS SMAN 8 Jakarta','Panitia Pensi SMA Taruna Nusantara','PT Arunika Event Organizer','Lumina Creative EO',
    'Komunitas Lari Jakarta','Panitia Seminar Nasional HIMAFI','PT Sinar Logistik Nusantara','Yayasan Pendidikan Harapan','IKA Alumni SMAN 3 Bandung',
    'HIMA Teknik Elektro ITS','BEM Universitas Brawijaya','UKM Pecinta Alam UGM','Panitia Wisuda UNESA','Karang Taruna Bina Remaja',
    'PT Kopi Nusantara (Event)','HIMA Psikologi UNPAD','Panitia Expo Kampus Binus','BEM Politeknik Negeri Bandung','Ikatan Dokter Muda RSCM'];
  cats text[] := array[
    'Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus',
    'Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus',
    'Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus',
    'Organisasi kampus','Sekolah','Sekolah','Event organizer','Event organizer',
    'Komunitas','Organisasi kampus','Perusahaan','Instansi / yayasan','Komunitas',
    'Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus','Komunitas',
    'Perusahaan','Organisasi kampus','Organisasi kampus','Organisasi kampus','Instansi / yayasan'];
  pics text[] := array['Rina Ayu','Bagas Pratama','Nadia Putri','Fajar Ramadhan','Salsa Amelia','Dimas Saputra','Aulia Rahma','Rizky Maulana',
    'Citra Lestari','Yoga Firmansyah','Intan Permata','Kevin Wijaya','Tasya Nabila','Gilang Akbar','Putri Ananda','Hafiz Kurniawan','Dinda Safitri'];
  sources public.lead_source[] := array['instagram','instagram','instagram','whatsapp','whatsapp','referral','referral','website','other']::public.lead_source[];
  lost_reasons text[] := array['Harga lebih mahal dari vendor lain','Event dibatalkan','Pilih vendor langganan','Budget dipotong','Tidak ada respon setelah penawaran','Waktu produksi tidak cukup'];
  c_ids uuid[] := '{}'; c_idx integer[] := '{}';
  c uuid; ci integer; l uuid; q uuid; q2 uuid; so uuid; inv uuid; wo uuid; po uuid; r record;
  m integer; i integer; n integer; k integer;
  d timestamptz; d_so timestamptz; d_dp timestamptz; d_fin timestamptz; d_ship timestamptz; d_x timestamptz; age_days integer;
  stage text; wstage text;
  price numeric; pname text; pid uuid; sk text; lanyard_qty integer; gelang_qty integer;
  bank uuid; now_ts timestamptz := now(); staff uuid[]; mat record;
begin
  perform setseed(0.2026);
  select id, '{"role":"authenticated","sub":"' || auth_user_id || '"}' into u_owner, j_owner from public.app_users where role = 'owner' order by created_at limit 1;
  select id, '{"role":"authenticated","sub":"' || auth_user_id || '"}' into u_sales, j_sales from public.app_users where role = 'sales' order by created_at limit 1;
  select id, '{"role":"authenticated","sub":"' || auth_user_id || '"}' into u_prod, j_prod from public.app_users where role = 'production' order by created_at limit 1;
  perform set_config('request.jwt.claims', j_owner, true);

  -- master data ---------------------------------------------------------------------
  select id into v_kas from public.bank_accounts where coa_id = private.coa('1-1100');
  insert into public.bank_accounts (name, bank_name, account_number) values ('BCA Operasional', 'BCA', '5270 8812 34') returning id into v_bca;
  insert into public.bank_accounts (name, bank_name, account_number) values ('Mandiri', 'Mandiri', '137 00 1928 4455') returning id into v_mdr;

  insert into public.journal_entries (entry_date, description, source_type, created_by)
  values ('2026-07-01', 'Setoran modal awal', 'manual', u_owner) returning id into v_je;
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (v_je, (select coa_id from public.bank_accounts where id = v_bca), 45000000, 0),
    (v_je, private.coa('1-1100'), 5000000, 0),
    (v_je, private.coa('1-2100'), 18000000, 0),
    (v_je, private.coa('3-1000'), 0, 68000000);

  insert into public.products (sku, name, product_type, uom, is_stocked, unit_cost, reorder_point) values
    ('BB-TT20', 'Tali tisu 2 cm', 'raw_material', 'meter', true, 1100, 6000),
    ('BB-TT25', 'Tali tisu 2,5 cm', 'raw_material', 'meter', true, 1400, 800),
    ('BB-KOV', 'Kait oval', 'raw_material', 'pcs', true, 850, 6000),
    ('BB-KLB', 'Kait lobster besi', 'raw_material', 'pcs', true, 1300, 800),
    ('BB-STP', 'Stopper plastik', 'raw_material', 'pcs', true, 250, 6000),
    ('BB-KSB', 'Kertas sublim', 'raw_material', 'meter', true, 3800, 400),
    ('BB-TNT', 'Tinta sablon', 'raw_material', 'gram', true, 140, 4000),
    ('BB-PLS', 'Plastik packing OPP', 'raw_material', 'pcs', true, 180, 500),
    ('LY-SB20', 'Lanyard sublim 2 cm full print', 'manufactured', 'pcs', false, 0, 0),
    ('LY-SB25', 'Lanyard sublim 2,5 cm full print', 'manufactured', 'pcs', false, 0, 0),
    ('LY-SL20', 'Lanyard sablon 2 cm 1 warna', 'manufactured', 'pcs', false, 0, 0),
    ('GL-TYV', 'Gelang tyvek custom', 'maklun', 'pcs', false, 0, 0),
    ('GL-WVN', 'Gelang kain woven', 'maklun', 'pcs', false, 0, 0),
    ('ID-PVC', 'ID card PVC cetak 2 sisi', 'maklun', 'pcs', false, 0, 0),
    ('PN-PNT', 'Pin peniti 5,8 cm', 'maklun', 'pcs', false, 0, 0),
    ('AK-HLD', 'Holder ID card plastik bening', 'maklun', 'pcs', true, 0, 300);

  -- opening stock (owner's capital in kind)
  insert into public.stock_adjustments (product_id, qty_change, reason, recorded_by, created_at)
  select id, case sku when 'BB-TT20' then 8000 when 'BB-KOV' then 8000 when 'BB-STP' then 8000 when 'BB-TNT' then 6000
                   when 'BB-KSB' then 600 when 'BB-PLS' then 500 else 1000 end, 'Stok awal', u_owner, '2026-07-01 09:00+07'
  from public.products where product_type = 'raw_material';

  for i in 1..array_length(orgs, 1) loop
    insert into public.contacts (name, organization_name, phone, email, type, created_at)
    values (pics[1 + (i % array_length(pics, 1))], orgs[i], '08' || (1100000000 + floor(random() * 899999999))::bigint,
            lower(split_part(pics[1 + (i % array_length(pics, 1))], ' ', 1)) || i || '@mail.com', 'customer',
            make_timestamptz(2026, 7, 1, 9, 0, 0, 'Asia/Jakarta') + (i * interval '4 days'))
    returning id into c;
    c_ids := c_ids || c; c_idx := c_idx || i;
  end loop;
  insert into public.contacts (name, organization_name, phone, type) values ('Ko Andi', 'Toko Bahan Lanyard Sentosa', '081234500033', 'supplier') returning id into s_bahan;
  insert into public.contacts (name, organization_name, phone, type) values ('Pak Hendra', 'CV Tyvek Jaya', '081234500011', 'supplier') returning id into s_tyv;
  insert into public.contacts (name, organization_name, phone, type) values ('Bu Wulan', 'Konveksi Woven Bandung', '081234500022', 'supplier') returning id into s_wvn;
  insert into public.contacts (name, organization_name, phone, type) values ('Mbak Sari', 'Percetakan Kartu Prima', '081234500044', 'supplier') returning id into s_cetak;

  insert into public.production_staff (name, position, daily_capacity, is_active, notes, created_at) values
    ('Agus Setiawan', 'Operator sublim & press', 250, true, 'Kepala regu produksi', '2026-07-01 08:00+07'),
    ('Dedi Kurnia', 'Operator sablon', 200, true, null, '2026-07-01 08:00+07'),
    ('Rani Oktaviani', 'Finishing & packing', 250, true, null, '2026-07-01 08:00+07'),
    ('Yudi Prakoso', 'Freelance borongan', 150, false, 'Dipanggil saat order padat', '2026-07-01 08:00+07');
  select array_agg(id order by name) into staff from public.production_staff where is_active;

  for m in 7..12 loop
    -- monthly stock PO (production), received on the 2nd, paid by owner -----------------
    perform set_config('request.jwt.claims', j_prod, true);
    d_x := make_timestamptz(2026, m, 2, 10, 0, 0, 'Asia/Jakarta');
    insert into public.purchase_orders (po_number, kind, supplier_id, status, notes, expected_date, ordered_at, created_at)
    values ('', 'stock', s_bahan, 'ordered',
            case when m = 7 then 'Holder ID card untuk stok' else 'Pembelian stok bulanan bahan lanyard' end,
            (d_x - interval '1 day')::date, d_x - interval '3 days', d_x - interval '3 days')
    returning id into po;
    if m > 7 then
      insert into public.purchase_order_items (purchase_order_id, product_id, qty, unit_cost)
      select po, id, case sku when 'BB-TT20' then 7000 when 'BB-KOV' then 7000 when 'BB-STP' then 7000 when 'BB-TNT' then 3000
                              when 'BB-KSB' then 400 when 'BB-PLS' then 300 else 400 end, unit_cost
      from public.products where product_type = 'raw_material';
    end if;
    if m in (7, 10) then
      insert into public.purchase_order_items (purchase_order_id, product_id, qty, unit_cost)
      select po, id, 2500, 650 from public.products where sku = 'AK-HLD';
    end if;
    update public.purchase_orders set status = 'received', received_at = d_x where id = po;
    perform set_config('request.jwt.claims', j_owner, true);
    perform public.pay_purchase_order(po, v_bca, d_x + interval '2 hours');

    -- leads of the month -----------------------------------------------------------------
    n := case m when 12 then 34 else 20 + floor(random() * 5)::int end;
    for i in 1..n loop
      d := make_timestamptz(2026, m, 1 + floor(random() * (case m when 12 then 15 else 27 end))::int, 9 + floor(random() * 8)::int, floor(random() * 60)::int, 0, 'Asia/Jakarta');
      if d > now_ts - interval '1 hour' then d := now_ts - interval '2 days'; end if;
      age_days := extract(day from now_ts - d)::int;
      ci := 1 + floor(random() * array_length(c_ids, 1))::int;
      c := c_ids[ci];
      if age_days > 25 then
        stage := case when random() < 0.68 then 'won' else 'lost' end;
      elsif age_days > 10 then
        stage := (array['won','won','won','negotiation','lost','follow_up'])[1 + floor(random() * 6)::int];
      else
        stage := (array['new','follow_up','negotiation','won','won','follow_up','won'])[1 + floor(random() * 7)::int];
      end if;
      lanyard_qty := (array[100, 150, 200, 250, 300, 400, 500, 750, 1000])[1 + floor(random() * 9)::int];
      gelang_qty := case when random() < 0.45 then (array[200, 300, 500, 1000])[1 + floor(random() * 4)::int] else 0 end;

      perform set_config('request.jwt.claims', j_sales, true);
      insert into public.leads (contact_id, sales_id, source, priority, stage, event_date, product_interest, estimated_value,
                                lost_reason, notes, customer_category, created_at, updated_at)
      values (c, u_sales, sources[1 + floor(random() * array_length(sources, 1))::int],
              (array['low','medium','medium','high'])[1 + floor(random() * 4)::int]::public.lead_priority,
              case when stage = 'won' then 'negotiation' else stage end,
              (d + interval '30 days' + floor(random() * 20) * interval '1 day')::date,
              'Lanyard ' || lanyard_qty || ' pcs' || case when gelang_qty > 0 then ' + gelang ' || gelang_qty || ' pcs' else '' end,
              lanyard_qty * 12000 + gelang_qty * 3500,
              case when stage = 'lost' then lost_reasons[1 + floor(random() * array_length(lost_reasons, 1))::int] end,
              case when stage in ('follow_up', 'negotiation') then 'Sudah kirim contoh desain, menunggu konfirmasi bendahara.' end,
              cats[ci], d, d)
      returning id into l;
      continue when stage in ('new', 'follow_up');

      -- quotation
      insert into public.quotations (lead_id, contact_id, quotation_number, valid_until, discount, notes, status, created_at)
      values (l, c, '', (d + interval '16 days')::date,
              case when random() < 0.35 then (array[50000, 100000, 150000, 250000])[1 + floor(random() * 4)::int] else 0 end,
              'DP 50% sebelum produksi, pelunasan setelah barang dikirim.', 'draft', d + interval '1 day')
      returning id into q;
      sk := (array['LY-SB20', 'LY-SB25', 'LY-SL20', 'LY-SB20'])[1 + floor(random() * 4)::int];
      select id, name into pid, pname from public.products where sku = sk;
      price := case when pname like '%sablon%' then 7500 when pname like '%2,5%' then 13500 else 11500 end
               + case when lanyard_qty >= 500 then -1000 else 0 end;
      insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price) values (q, pid, pname || ' + kait', lanyard_qty, price);
      if gelang_qty > 0 then
        sk := (array['GL-TYV', 'GL-WVN'])[1 + floor(random() * 2)::int];
        select id, name into pid, pname from public.products where sku = sk;
        insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
        values (q, pid, pname, gelang_qty, case when sk = 'GL-TYV' then 3500 else 6500 end);
      end if;
      if random() < 0.22 then
        sk := (array['ID-PVC', 'PN-PNT'])[1 + floor(random() * 2)::int];
        select id, name into pid, pname from public.products where sku = sk;
        insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
        values (q, pid, pname, least(lanyard_qty, 300), case when sk = 'ID-PVC' then 6000 else 5000 end);
      end if;
      if random() < 0.15 then
        select id, name into pid, pname from public.products where sku = 'AK-HLD';
        insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
        values (q, pid, pname, least(lanyard_qty, 200), 1500);
      end if;
      update public.quotations set status = 'sent' where id = q;

      -- a third of the quotations get revised (new version -R1, old one kept as 'revised')
      if random() < 0.3 then
        q2 := public.revise_quotation(q);
        update public.quotation_items set unit_price = unit_price - 500 where quotation_id = q2 and unit_price > 5000;
        update public.quotations set status = 'sent', created_at = d + interval '3 days', notes = 'Revisi harga setelah negosiasi.' where id = q2;
        q := q2;
      end if;

      if stage = 'lost' then update public.quotations set status = 'rejected' where id = q; continue; end if;
      continue when stage = 'negotiation';

      -- won: sales order from quotation (DP invoice created automatically)
      d_so := d + (2 + floor(random() * 4)) * interval '1 day';
      if d_so > now_ts then d_so := now_ts - interval '3 hours'; end if;
      so := public.create_so_from_quotation(q, null, 'https://drive.google.com/drive/folders/demo-' || substr(md5(l::text), 1, 10));
      update public.sales_orders set created_at = d_so where id = so;
      update public.invoices set created_at = d_so, due_date = (d_so + interval '7 days')::date where sales_order_id = so;
      update public.leads set updated_at = d_so where id = l;

      age_days := extract(day from now_ts - d_so)::int;
      continue when age_days < 2 and random() < 0.7;

      -- DP paid (owner reconciles)
      perform set_config('request.jwt.claims', j_owner, true);
      d_dp := least(d_so + (1 + floor(random() * 4)) * interval '1 day', now_ts - interval '1 hour');
      bank := (array[v_bca, v_bca, v_bca, v_mdr, v_kas])[1 + floor(random() * 5)::int];
      perform public.receive_invoice_payment(id, bank, amount, d_dp, 'Transfer DP')
      from public.invoices where sales_order_id = so and invoice_type = 'dp';

      -- project PO per supplier for maklun items without stock (owner)
      d_ship := null;
      for r in
        select case p.sku when 'GL-TYV' then s_tyv when 'GL-WVN' then s_wvn else s_cetak end sup
        from public.sales_order_items it join public.products p on p.id = it.product_id
        where it.sales_order_id = so and p.product_type = 'maklun' and not p.is_stocked group by 1
      loop
        d_x := d_dp + interval '5 hours';
        insert into public.purchase_orders (po_number, kind, sales_order_id, supplier_id, status, notes, expected_date, ordered_at, created_at)
        values ('', 'project', so, r.sup, 'ordered', 'Maklun untuk ' || (select so_number from public.sales_orders where id = so),
                (d_x + interval '5 days')::date, d_x, d_x - interval '1 hour')
        returning id into po;
        insert into public.purchase_order_items (purchase_order_id, product_id, qty, unit_cost)
        select po, p.id, sum(it.qty), case p.sku when 'GL-TYV' then 2200 when 'GL-WVN' then 4200 when 'ID-PVC' then 3800 else 3000 end
        from public.sales_order_items it join public.products p on p.id = it.product_id
        where it.sales_order_id = so and p.product_type = 'maklun' and not p.is_stocked
          and (case p.sku when 'GL-TYV' then s_tyv when 'GL-WVN' then s_wvn else s_cetak end) = r.sup
        group by p.id, p.sku;
        d_x := d_x + (3 + floor(random() * 4)) * interval '1 day';
        if d_x < now_ts - interval '2 hours' then
          update public.purchase_orders set status = 'received', received_at = d_x where id = po;
          d_ship := greatest(coalesce(d_ship, d_x), d_x);
          if d_x + interval '12 days' < now_ts then
            perform public.pay_purchase_order(po, case when random() < 0.7 then v_bca else v_mdr end,
                                              d_x + floor(random() * 9) * interval '1 day' + interval '3 hours');
          end if;
        else
          d_ship := 'infinity';
        end if;
      end loop;

      -- Work Order (production)
      perform set_config('request.jwt.claims', j_prod, true);
      wstage := case when age_days > 15 then 'selesai' when age_days > 9 then 'finishing' when age_days > 4 then 'produksi' else 'persiapan' end;
      insert into public.work_orders (sales_order_id, wo_number, drive_link, target_date, assigned_to, notes, created_at)
      select so, '', s.drive_link, least(s.event_date, (d_dp + interval '14 days')::date), u_prod,
             'Cek warna pantone dengan desain sebelum cetak. Packing per 50 pcs.', d_dp + interval '3 hours'
      from public.sales_orders s where s.id = so
      returning id into wo;
      -- team: 1 to 2 people per WO
      insert into public.work_order_staff (work_order_id, staff_id)
      select distinct wo, staff[1 + floor(random() * array_length(staff, 1))::int] from generate_series(1, 1 + floor(random() * 2)::int)
      on conflict do nothing;
      d_fin := null;
      if wstage <> 'persiapan' then
        k := (select coalesce(sum(it.qty), 0) from public.sales_order_items it join public.products p on p.id = it.product_id
              where it.sales_order_id = so and p.product_type = 'manufactured')::int;
        -- material short? production places an urgent stock PO first (received next day, paid by owner)
        for mat in select p.id, p.current_stock, round(k * v.f * 1.06) need, p.unit_cost
                 from (values ('BB-TT20', 0.92), ('BB-KOV', 1.0), ('BB-STP', 1.0), ('BB-KSB', 0.05), ('BB-PLS', 0.02)) as v(sku, f)
                 join public.products p on p.sku = v.sku where k > 0 loop
          if mat.current_stock < mat.need then
            insert into public.purchase_orders (po_number, kind, supplier_id, status, notes, expected_date, ordered_at, created_at)
            values ('', 'stock', s_bahan, 'ordered', 'Restock mendesak, stok tidak cukup untuk WO', (d_dp + interval '1 day')::date,
                    d_dp + interval '4 hours', d_dp + interval '4 hours') returning id into po;
            insert into public.purchase_order_items (purchase_order_id, product_id, qty, unit_cost)
            values (po, mat.id, greatest(round(mat.need * 3, -2), 1000), mat.unit_cost);
            update public.purchase_orders set status = 'received', received_at = d_dp + interval '1 day' where id = po;
            perform set_config('request.jwt.claims', j_owner, true);
            perform public.pay_purchase_order(po, v_bca, d_dp + interval '1 day 2 hours');
            perform set_config('request.jwt.claims', j_prod, true);
          end if;
        end loop;
        insert into public.wo_material_usage (work_order_id, product_id, qty_used, unit_cost, line_cost, recorded_at)
        select wo, p.id, round(k * x.f * (0.95 + random() * 0.1)), 0, 0, d_dp + interval '2 days'
        from (values ('BB-TT20', 0.92), ('BB-KOV', 1.0), ('BB-STP', 1.0), ('BB-KSB', 0.05), ('BB-PLS', 0.02)) as x(sku, f)
        join public.products p on p.sku = x.sku where k > 0;
        update public.work_orders set stage = 'produksi' where id = wo;
        update public.work_orders set started_at = d_dp + interval '2 days' where id = wo;
        if wstage in ('finishing', 'selesai') then update public.work_orders set stage = 'finishing' where id = wo; end if;
        if wstage = 'selesai' then
          d_fin := least(d_dp + (8 + floor(random() * 8)) * interval '1 day', now_ts - interval '1 hour');
          update public.work_orders set stage = 'selesai' where id = wo;
          update public.work_orders set finished_at = d_fin where id = wo;
        end if;
        update public.wo_stage_logs set changed_by = u_prod, changed_at = case to_stage
            when 'persiapan' then d_dp + interval '3 hours'
            when 'produksi' then d_dp + interval '2 days'
            when 'finishing' then least(d_dp + interval '6 days', now_ts - interval '2 hours')
            else d_fin end
        where work_order_id = wo;
      else
        update public.wo_stage_logs set changed_at = d_dp + interval '3 hours', changed_by = u_prod where work_order_id = wo;
      end if;

      -- delivery once production is done and all maklun has arrived (one SO finished but kept for the demo)
      continue when d_fin is null or d_ship = 'infinity';
      d_ship := greatest(d_fin, coalesce(d_ship, d_fin)) + interval '4 hours';
      continue when d_ship > now_ts - interval '1 day' or (m = 12 and random() < 0.3);
      inv := private.deliver_sales_order(so, d_ship, u_prod);

      -- Pelunasan payment
      if inv is not null and (extract(day from now_ts - d_ship) > 8 or random() < 0.3) then
        perform public.receive_invoice_payment(inv, bank, amount, least(d_ship + (1 + floor(random() * 6)) * interval '1 day', now_ts - interval '1 hour'), 'Pelunasan')
        from public.invoices where id = inv;
      end if;
    end loop;
  end loop;

  -- December: one stock PO on the way, one draft
  perform set_config('request.jwt.claims', j_prod, true);
  insert into public.purchase_orders (po_number, kind, supplier_id, status, notes, expected_date, ordered_at, created_at)
  values ('', 'stock', s_bahan, 'ordered', 'Tambahan tali tisu & kait untuk order akhir tahun', (now_ts + interval '3 days')::date,
          now_ts - interval '1 day', now_ts - interval '1 day') returning id into po;
  insert into public.purchase_order_items (purchase_order_id, product_id, qty, unit_cost)
  select po, id, 5000, unit_cost from public.products where sku in ('BB-TT20', 'BB-KOV');
  insert into public.purchase_orders (po_number, kind, supplier_id, status, notes, created_at)
  values ('', 'stock', s_bahan, 'draft', 'Restock kertas sublim & plastik (cek harga dulu)', now_ts - interval '3 hours') returning id into po;
  insert into public.purchase_order_items (purchase_order_id, product_id, qty, unit_cost)
  select po, id, case sku when 'BB-KSB' then 300 else 400 end, unit_cost from public.products where sku in ('BB-KSB', 'BB-PLS');

  -- monthly operating expenses (owner)
  for m in 7..12 loop
    insert into public.expenses (coa_id, bank_account_id, description, amount, expense_date, recorded_by) values
      (private.coa('6-2000'), v_bca, 'Sewa workshop produksi', 3500000, make_date(2026, m, 1), u_owner),
      (private.coa('6-5000'), v_bca, 'Listrik, air & internet workshop', 650000 + floor(random() * 250000), make_date(2026, m, 5), u_owner),
      (private.coa('6-4000'), v_mdr, 'Iklan Instagram & TikTok Ads', 1200000 + floor(random() * 1300000), make_date(2026, m, 8), u_owner),
      (private.coa('6-3000'), v_kas, 'Ongkir JNE/J&T pengiriman customer', 600000 + floor(random() * 900000), make_date(2026, m, 18), u_owner),
      (private.coa('6-6000'), v_kas, 'ATK & perlengkapan kantor', 150000 + floor(random() * 200000), make_date(2026, m, 12), u_owner);
    if m < 12 or extract(day from now_ts) >= 25 then
      insert into public.expenses (coa_id, bank_account_id, description, amount, expense_date, recorded_by) values
        (private.coa('6-1000'), v_bca, 'Gaji & upah tim (2 produksi, 1 sales)', 11500000, make_date(2026, m, 25), u_owner);
    end if;
  end loop;
end $$;

update public.quotations set updated_at = created_at;

-- renumber documents chronologically per month ------------------------------------------
update public.quotations set quotation_number = 'tmp-' || id;
with r as (
  select id, 'QT/' || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.quotations where parent_id is null)
update public.quotations q set quotation_number = r.n from r where r.id = q.id;
update public.quotations q set quotation_number = p.quotation_number || '-R' || q.revision
from public.quotations p where q.parent_id = p.id;

update public.sales_orders set so_number = 'tmp-' || id;
with r as (
  select id, 'SO/' || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.sales_orders)
update public.sales_orders s set so_number = r.n from r where r.id = s.id;

update public.invoices set invoice_number = 'tmp-' || id;
with r as (
  select id, case invoice_type when 'dp' then 'INV-DP/' else 'INV-PL/' end || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by invoice_type, to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.invoices)
update public.invoices i set invoice_number = r.n from r where r.id = i.id;

update public.work_orders set wo_number = 'tmp-' || id;
with r as (
  select id, 'WO/' || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.work_orders)
update public.work_orders w set wo_number = r.n from r where r.id = w.id;

update public.purchase_orders set po_number = 'tmp-' || id;
with r as (
  select id, 'PO/' || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.purchase_orders)
update public.purchase_orders p set po_number = r.n from r where r.id = p.id;
update public.purchase_orders p set notes = 'Maklun untuk ' || s.so_number from public.sales_orders s where s.id = p.sales_order_id;

update public.cash_transactions set trx_number = 'tmp-' || id;
with r as (
  select id, case direction when 'in' then 'KM/' else 'KK/' end || to_char(trx_date, 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by direction, to_char(trx_date, 'YYYY/MM') order by trx_date, created_at)::text, 4, '0') n
  from public.cash_transactions)
update public.cash_transactions t set trx_number = r.n from r where r.id = t.id;

delete from private.doc_counters;
insert into private.doc_counters (prefix, period, last_value)
select split_part(n, '/', 1), split_part(n, '/', 2) || '/' || split_part(n, '/', 3), max(split_part(split_part(n, '/', 4), '-', 1)::int)
from (select quotation_number n from public.quotations union all select so_number from public.sales_orders
      union all select invoice_number from public.invoices union all select wo_number from public.work_orders
      union all select po_number from public.purchase_orders union all select trx_number from public.cash_transactions) x
group by 1, 2;

-- rebuild automatic journals with final numbers ------------------------------------------
delete from public.journal_entries where source_type <> 'manual';
do $$
declare r record;
begin
  for r in select a.*, p.unit_cost, p.name pname from public.stock_adjustments a join public.products p on p.id = a.product_id loop
    perform private.post_journal('stock_adjustment', r.id, (r.created_at at time zone 'Asia/Jakarta')::date,
      'Stok ' || r.pname || ' · ' || r.reason, private.coa('1-1400'), private.coa('3-1000'), round(r.qty_change * r.unit_cost, 2));
  end loop;
  for r in select u.*, p.name pname, w.wo_number from public.wo_material_usage u join public.products p on p.id = u.product_id
           join public.work_orders w on w.id = u.work_order_id loop
    perform private.post_journal('wo_material', r.id, (r.recorded_at at time zone 'Asia/Jakarta')::date,
      'Pemakaian ' || r.pname || ' · ' || r.wo_number, private.coa('5-1000'), private.coa('1-1400'), r.line_cost);
  end loop;
  for r in select po.*, coalesce(c.organization_name, c.name) sup, s.delivered_at, s.so_number
           from public.purchase_orders po join public.contacts c on c.id = po.supplier_id
           left join public.sales_orders s on s.id = po.sales_order_id loop
    if r.status = 'received' then
      perform private.post_journal('po_receipt', r.id, (r.received_at at time zone 'Asia/Jakarta')::date,
        case when r.kind = 'project' then 'HPP maklun ' else 'Penerimaan ' end || r.po_number || ' · ' || r.sup,
        case when r.kind = 'stock' then private.coa('1-1400') else private.coa('5-2000') end,
        private.coa('2-1100'), r.total);
    end if;
  end loop;
  for r in select i.*, p.name pname, s.so_number from public.so_stock_issues i join public.products p on p.id = i.product_id
           join public.sales_orders s on s.id = i.sales_order_id loop
    perform private.post_journal('so_issue', r.id, (r.issued_at at time zone 'Asia/Jakarta')::date,
      'Pengiriman ' || r.pname || ' · ' || r.so_number, private.coa('5-2000'), private.coa('1-1400'), r.line_cost);
  end loop;
end $$;
update public.cash_transactions set amount = amount;
update public.payments set amount = amount;
update public.purchase_payments set amount = amount;
update public.expenses set amount = amount;
