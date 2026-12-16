-- Demo data for Pinnacle Event ERP (Jul - Dec 2026). Run on an empty transactional DB as postgres.
-- Creates contacts, products, opening stock/cash, ~120 leads with quotations, SOs, DP & final invoices,
-- payments, work orders with material usage, monthly expenses; then fixes dates, numbers and journals.
do $$
declare
  v_sales uuid := (select id from public.app_users where role = 'sales' order by created_at limit 1);
  v_prod uuid := (select id from public.app_users where role = 'production' order by created_at limit 1);
  v_owner uuid := (select id from public.app_users where role = 'owner' order by created_at limit 1);
  v_bca uuid; v_mdr uuid; v_kas uuid;
  orgs text[] := array[
    'BEM FT Universitas Indonesia','HIMA Teknik Sipil ITB','BEM FEB UGM','UKM Paduan Suara ITS','HMJ Akuntansi UNAIR',
    'BEM Fasilkom UI','Himpunan Mahasiswa Arsitektur UNDIP','UKM Basket UNPAD','BEM KM IPB','HIMA Manajemen UNS',
    'Senat Mahasiswa FH UB','UKM Musik Telkom University','HIMA Kedokteran UNHAS','BEM FISIP UNEJ','HIMATIKA UNY',
    'Panitia Dies Natalis UNPAR','OSIS SMAN 8 Jakarta','Panitia Pensi SMA Taruna Nusantara','PT Arunika Event Organizer','Lumina Creative EO',
    'Komunitas Lari Jakarta','Panitia Seminar Nasional HIMAFI','PT Sinar Logistik Nusantara','Yayasan Pendidikan Harapan','IKA Alumni SMAN 3 Bandung',
    'HIMA Teknik Elektro ITS','BEM Universitas Brawijaya','UKM Pecinta Alam UGM','Panitia Wisuda UNESA','Karang Taruna Bina Remaja',
    'PT Kopi Kenangan Mantan (Event)','HIMA Psikologi UNPAD','Panitia Expo Kampus Binus','BEM Politeknik Negeri Bandung','Ikatan Dokter Muda RSCM'];
  pics text[] := array['Rina Ayu','Bagas Pratama','Nadia Putri','Fajar Ramadhan','Salsa Amelia','Dimas Saputra','Aulia Rahma','Rizky Maulana',
    'Citra Lestari','Yoga Firmansyah','Intan Permata','Kevin Wijaya','Tasya Nabila','Gilang Akbar','Putri Ananda','Hafiz Kurniawan','Dinda Safitri'];
  sources public.lead_source[] := array['instagram','instagram','instagram','whatsapp','whatsapp','referral','referral','website','other']::public.lead_source[];
  lost_reasons text[] := array['Harga lebih mahal dari vendor lain','Event dibatalkan','Pilih vendor langganan','Budget dipotong','Tidak ada respon setelah penawaran','Waktu produksi tidak cukup'];
  c_ids uuid[] := '{}';
  p record; c uuid; l uuid; q uuid; so uuid; inv uuid; wo uuid;
  m integer; i integer; n integer; k integer;
  d timestamptz; d_so timestamptz; d_dp timestamptz; d_pl timestamptz; age_days integer;
  stage public.lead_stage; wstage public.wo_stage;
  price numeric; product_name text; pid uuid;
  lanyard_qty integer; gelang_qty integer;
  bank uuid; v_je uuid; sk text;
  now_ts timestamptz := now();
begin
  perform setseed(0.2026);

  -- banks (trigger creates COA 1-1201, 1-1202)
  select id into v_kas from public.bank_accounts where coa_id = private.coa('1-1100');
  insert into public.bank_accounts (name, bank_name, account_number) values ('BCA Operasional', 'BCA', '5270 8812 34') returning id into v_bca;
  insert into public.bank_accounts (name, bank_name, account_number) values ('Mandiri', 'Mandiri', '137 00 1928 4455') returning id into v_mdr;

  -- opening capital
  insert into public.journal_entries (entry_date, description, source_type, created_by)
  values ('2026-07-01', 'Setoran modal awal', 'manual', v_owner) returning id into v_je;
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (v_je, (select coa_id from public.bank_accounts where id = v_bca), 45000000, 0),
    (v_je, private.coa('1-1100'), 5000000, 0),
    (v_je, private.coa('1-2100'), 18000000, 0),
    (v_je, private.coa('3-1000'), 0, 68000000);

  -- products
  insert into public.products (sku, name, product_type, uom, is_stocked, unit_cost) values
    ('BB-TT20', 'Tali tisu 2 cm', 'raw_material', 'meter', true, 1100),
    ('BB-TT25', 'Tali tisu 2,5 cm', 'raw_material', 'meter', true, 1400),
    ('BB-KOV', 'Kait oval', 'raw_material', 'pcs', true, 850),
    ('BB-KLB', 'Kait lobster besi', 'raw_material', 'pcs', true, 1300),
    ('BB-STP', 'Stopper plastik', 'raw_material', 'pcs', true, 250),
    ('BB-KSB', 'Kertas sublim', 'raw_material', 'meter', true, 3800),
    ('BB-TNT', 'Tinta sablon', 'raw_material', 'gram', true, 140),
    ('BB-PLS', 'Plastik packing OPP', 'raw_material', 'pcs', true, 180),
    ('LY-SB20', 'Lanyard sublim 2 cm full print', 'manufactured', 'pcs', false, 0),
    ('LY-SB25', 'Lanyard sublim 2,5 cm full print', 'manufactured', 'pcs', false, 0),
    ('LY-SL20', 'Lanyard sablon 2 cm 1 warna', 'manufactured', 'pcs', false, 0),
    ('GL-TYV', 'Gelang tyvek custom', 'maklun', 'pcs', false, 0),
    ('GL-WVN', 'Gelang kain woven', 'maklun', 'pcs', false, 0),
    ('ID-PVC', 'ID card PVC cetak 2 sisi', 'maklun', 'pcs', false, 0),
    ('PN-PNT', 'Pin peniti 5,8 cm', 'maklun', 'pcs', false, 0);

  -- opening stock + monthly restock
  insert into public.stock_adjustments (product_id, qty_change, reason, recorded_by, created_at)
  select id, case sku when 'BB-TT20' then 8000 when 'BB-KOV' then 8000 when 'BB-STP' then 8000 when 'BB-TNT' then 6000
                   when 'BB-KSB' then 600 when 'BB-PLS' then 500 else 1000 end, 'Stok awal', v_owner, '2026-07-01 09:00+07'
  from public.products where product_type = 'raw_material';
  for m in 8..12 loop
    insert into public.stock_adjustments (product_id, qty_change, reason, recorded_by, created_at)
    select id, case sku when 'BB-TT20' then 7000 when 'BB-KOV' then 7000 when 'BB-STP' then 7000 when 'BB-TNT' then 3000
                   when 'BB-KSB' then 400 when 'BB-PLS' then 300 else 400 end, 'Pembelian stok bulanan', v_prod,
           make_timestamptz(2026, m, 2, 10, 0, 0, 'Asia/Jakarta')
    from public.products where product_type = 'raw_material';
  end loop;

  -- contacts
  for i in 1..array_length(orgs, 1) loop
    insert into public.contacts (name, organization_name, phone, email, type, created_at)
    values (pics[1 + (i % array_length(pics, 1))], orgs[i], '08' || (1100000000 + floor(random() * 899999999))::bigint,
            lower(replace(split_part(pics[1 + (i % array_length(pics, 1))], ' ', 1), ' ', '')) || i || '@mail.com', 'customer',
            make_timestamptz(2026, 7, 1, 9, 0, 0, 'Asia/Jakarta') + (i * interval '4 days'))
    returning id into c;
    c_ids := c_ids || c;
  end loop;
  insert into public.contacts (name, organization_name, phone, type) values
    ('Pak Hendra', 'CV Tyvek Jaya (supplier gelang)', '081234500011', 'supplier'),
    ('Bu Wulan', 'Konveksi Woven Bandung', '081234500022', 'supplier');

  -- leads / quotations / SO / invoices / payments / WO
  for m in 7..12 loop
    n := case m when 12 then 26 else 20 + floor(random() * 5)::int end;
    for i in 1..n loop
      d := make_timestamptz(2026, m, 1 + floor(random() * (case m when 12 then 15 else 27 end))::int, 9 + floor(random() * 8)::int, floor(random() * 60)::int, 0, 'Asia/Jakarta');
      if d > now_ts - interval '1 hour' then d := now_ts - interval '2 days'; end if;
      age_days := extract(day from now_ts - d)::int;
      c := c_ids[1 + floor(random() * array_length(c_ids, 1))::int];

      -- stage by age
      if age_days > 25 then
        stage := case when random() < 0.68 then 'won' else 'lost' end;
      elsif age_days > 10 then
        stage := (array['won','won','won','negotiation','lost','follow_up'])[1 + floor(random() * 6)::int]::public.lead_stage;
      else
        stage := (array['new','new','follow_up','follow_up','negotiation','won'])[1 + floor(random() * 6)::int]::public.lead_stage;
      end if;

      lanyard_qty := (array[100, 150, 200, 250, 300, 400, 500, 750, 1000])[1 + floor(random() * 9)::int];
      gelang_qty := case when random() < 0.45 then (array[200, 300, 500, 1000])[1 + floor(random() * 4)::int] else 0 end;

      insert into public.leads (contact_id, sales_id, source, priority, stage, event_date, product_interest, estimated_value, lost_reason, notes, created_at, updated_at)
      values (c, v_sales, sources[1 + floor(random() * array_length(sources, 1))::int],
              (array['low','medium','medium','high'])[1 + floor(random() * 4)::int]::public.lead_priority,
              stage, (d + interval '30 days' + floor(random() * 20) * interval '1 day')::date,
              'Lanyard ' || lanyard_qty || ' pcs' || case when gelang_qty > 0 then ' + gelang ' || gelang_qty || ' pcs' else '' end,
              lanyard_qty * 12000 + gelang_qty * 3500,
              case when stage = 'lost' then lost_reasons[1 + floor(random() * array_length(lost_reasons, 1))::int] end,
              case when stage in ('follow_up', 'negotiation') then 'Sudah kirim contoh desain, menunggu konfirmasi bendahara.' end,
              d, d)
      returning id into l;

      continue when stage in ('new', 'follow_up');

      -- quotation
      insert into public.quotations (lead_id, contact_id, quotation_number, valid_until, discount, notes, status, revision, created_at)
      values (l, c, '', (d + interval '16 days')::date,
              case when random() < 0.35 then (array[50000, 100000, 150000, 250000])[1 + floor(random() * 4)::int] else 0 end,
              'DP 50% sebelum produksi, pelunasan sebelum barang dikirim.',
              case stage when 'won' then 'accepted' when 'lost' then 'rejected' else 'sent' end::public.quotation_status,
              case when random() < 0.3 then 1 else 0 end, d + interval '1 day')
      returning id into q;

      sk := (array['LY-SB20', 'LY-SB25', 'LY-SL20', 'LY-SB20'])[1 + floor(random() * 4)::int];
      select id, name into pid, product_name from public.products where sku = sk;
      price := case when product_name like '%sablon%' then 7500 when product_name like '%2,5%' then 13500 else 11500 end
               + case when lanyard_qty >= 500 then -1000 else 0 end;
      insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
      values (q, pid, product_name || ' + kait', lanyard_qty, price);
      if gelang_qty > 0 then
        sk := (array['GL-TYV', 'GL-WVN'])[1 + floor(random() * 2)::int];
        select id, name into pid, product_name from public.products where sku = sk;
        insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
        values (q, pid, product_name, gelang_qty, case when product_name like '%tyvek%' then 3500 else 6500 end);
      end if;
      if random() < 0.25 then
        sk := (array['ID-PVC', 'PN-PNT'])[1 + floor(random() * 2)::int];
        select id, name into pid, product_name from public.products where sku = sk;
        insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
        values (q, pid, product_name, least(lanyard_qty, 300), case when product_name like 'ID%' then 6000 else 5000 end);
      end if;

      continue when stage <> 'won';

      -- sales order (copy items), DP invoice is created by trigger
      d_so := d + (2 + floor(random() * 4)) * interval '1 day';
      if d_so > now_ts then d_so := now_ts - interval '3 hours'; end if;
      insert into public.sales_orders (quotation_id, lead_id, contact_id, so_number, status, event_date, drive_link, discount, created_at)
      select q, l, c, '', 'confirmed', (select event_date from public.leads where id = l),
             'https://drive.google.com/drive/folders/demo-' || substr(md5(l::text), 1, 10), qq.discount, d_so
      from public.quotations qq where qq.id = q
      returning id into so;
      insert into public.sales_order_items (sales_order_id, product_id, description, qty, unit_price)
      select so, product_id, description, qty, unit_price from public.quotation_items where quotation_id = q;
      update public.invoices set created_at = d_so, due_date = (d_so + interval '7 days')::date where sales_order_id = so;

      age_days := extract(day from now_ts - d_so)::int;
      continue when age_days < 2 and random() < 0.7;

      -- DP payment
      select id into inv from public.invoices where sales_order_id = so and invoice_type = 'dp';
      d_dp := least(d_so + (1 + floor(random() * 4)) * interval '1 day', now_ts - interval '1 hour');
      bank := (array[v_bca, v_bca, v_bca, v_mdr, v_kas])[1 + floor(random() * 5)::int];
      insert into public.payments (invoice_id, bank_account_id, amount, paid_at, recorded_by, notes)
      select inv, bank, amount, d_dp, v_owner, 'Transfer DP' from public.invoices where id = inv;

      -- work order
      wstage := case when age_days > 18 then 'selesai' when age_days > 12 then 'finishing' when age_days > 6 then 'produksi' else 'persiapan' end;
      insert into public.work_orders (sales_order_id, wo_number, drive_link, target_date, assigned_to, notes, created_at)
      select so, '', s.drive_link, (least(s.event_date, (d_dp + interval '14 days')::date)), v_prod,
             'Cek warna pantone dengan desain sebelum cetak. Packing per 50 pcs.', d_dp + interval '3 hours'
      from public.sales_orders s where s.id = so
      returning id into wo;

      if wstage <> 'persiapan' then
        -- material usage
        k := (select coalesce(sum(soi.qty), 0) from public.sales_order_items soi join public.products pp on pp.id = soi.product_id
              where soi.sales_order_id = so and pp.product_type = 'manufactured')::int;
        insert into public.wo_material_usage (work_order_id, product_id, qty_used, unit_cost, line_cost, recorded_at)
        select wo, pp.id, round(k * x.factor * (0.95 + random() * 0.1)), 0, 0, d_dp + interval '2 days'
        from (values ('BB-TT20', 0.92), ('BB-KOV', 1.0), ('BB-STP', 1.0), ('BB-KSB', 0.05), ('BB-PLS', 0.02)) as x(sku, factor)
        join public.products pp on pp.sku = x.sku
        where k > 0;
        update public.work_orders set stage = 'produksi' where id = wo;
        update public.work_orders set started_at = d_dp + interval '2 days' where id = wo;
        if wstage in ('finishing', 'selesai') then update public.work_orders set stage = 'finishing' where id = wo; end if;
        if wstage = 'selesai' then
          update public.work_orders set stage = 'selesai' where id = wo;
          update public.work_orders set finished_at = least(d_dp + (8 + floor(random() * 8)) * interval '1 day', now_ts - interval '1 hour') where id = wo;
        end if;
        -- spread stage log timestamps
        update public.wo_stage_logs set changed_at = case to_stage
            when 'persiapan' then d_dp + interval '3 hours'
            when 'produksi' then d_dp + interval '2 days'
            when 'finishing' then least(d_dp + interval '6 days', now_ts - interval '2 hours')
            else (select finished_at from public.work_orders where id = wo) end,
          changed_by = v_prod
        where work_order_id = wo;
      else
        update public.wo_stage_logs set changed_at = d_dp + interval '3 hours', changed_by = v_prod where work_order_id = wo;
      end if;

      -- final invoice for finished jobs, mostly paid
      if wstage = 'selesai' then
        d_pl := least((select finished_at from public.work_orders where id = wo), now_ts - interval '1 hour');
        insert into public.invoices (sales_order_id, invoice_number, invoice_type, amount, due_date, created_at)
        select so, '', 'pelunasan', s.total - (select amount from public.invoices where sales_order_id = so and invoice_type = 'dp'),
               (d_pl + interval '7 days')::date, d_pl
        from public.sales_orders s where s.id = so
        returning id into inv;
        if extract(day from now_ts - d_pl) > 6 or random() < 0.4 then
          insert into public.payments (invoice_id, bank_account_id, amount, paid_at, recorded_by, notes)
          select inv, bank, amount, least(d_pl + (1 + floor(random() * 6)) * interval '1 day', now_ts - interval '1 hour'), v_owner, 'Pelunasan'
          from public.invoices where id = inv;
        end if;
      end if;
    end loop;
  end loop;

  -- monthly operating expenses
  for m in 7..12 loop
    insert into public.expenses (coa_id, bank_account_id, description, amount, expense_date, recorded_by) values
      (private.coa('6-2000'), v_bca, 'Sewa workshop produksi', 3500000, make_date(2026, m, 1), v_owner),
      (private.coa('6-5000'), v_bca, 'Listrik, air & internet workshop', 650000 + floor(random() * 250000), make_date(2026, m, 5), v_owner),
      (private.coa('6-4000'), v_mdr, 'Iklan Instagram & TikTok Ads', 1200000 + floor(random() * 1300000), make_date(2026, m, 8), v_owner),
      (private.coa('6-3000'), v_kas, 'Ongkir JNE/J&T pengiriman customer', 600000 + floor(random() * 900000), make_date(2026, m, 18), v_owner),
      (private.coa('6-6000'), v_kas, 'ATK & perlengkapan kantor', 150000 + floor(random() * 200000), make_date(2026, m, 12), v_owner);
    if m < 12 or extract(day from now_ts) >= 25 then
      insert into public.expenses (coa_id, bank_account_id, description, amount, expense_date, recorded_by) values
        (private.coa('6-1000'), v_bca, 'Gaji & upah tim (2 produksi, 1 sales)', 11500000, make_date(2026, m, 25), v_owner);
    end if;
  end loop;
end $$;

-- leads touched by the SO trigger flow keep their seeded timestamps
update public.quotations set updated_at = created_at;

-- renumber documents chronologically per month and reset counters
with r as (
  select id, 'QT/' || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.quotations)
update public.quotations q set quotation_number = 'tmp-' || q.id from r where r.id = q.id;
with r as (
  select id, 'QT/' || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.quotations)
update public.quotations q set quotation_number = r.n from r where r.id = q.id;

update public.sales_orders s set so_number = 'tmp-' || s.id;
with r as (
  select id, 'SO/' || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.sales_orders)
update public.sales_orders s set so_number = r.n from r where r.id = s.id;

update public.invoices i set invoice_number = 'tmp-' || i.id;
with r as (
  select id, case invoice_type when 'dp' then 'INV-DP/' else 'INV-PL/' end || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by invoice_type, to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.invoices)
update public.invoices i set invoice_number = r.n from r where r.id = i.id;

update public.work_orders w set wo_number = 'tmp-' || w.id;
with r as (
  select id, 'WO/' || to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') || '/' ||
         lpad(row_number() over (partition by to_char(created_at at time zone 'Asia/Jakarta', 'YYYY/MM') order by created_at)::text, 4, '0') n
  from public.work_orders)
update public.work_orders w set wo_number = r.n from r where r.id = w.id;

delete from private.doc_counters;
insert into private.doc_counters (prefix, period, last_value)
select split_part(n, '/', 1), split_part(n, '/', 2) || '/' || split_part(n, '/', 3), max(split_part(n, '/', 4)::int)
from (select quotation_number n from public.quotations union all select so_number from public.sales_orders
      union all select invoice_number from public.invoices union all select wo_number from public.work_orders) x
group by 1, 2;

-- rebuild automatic journals with the final dates and numbers
delete from public.journal_entries where source_type <> 'manual';
update public.invoices set amount = amount;
update public.payments set amount = amount;
update public.wo_material_usage set qty_used = qty_used;
do $$
declare r record;
begin
  for r in select s.*, p.unit_cost, p.name pname from public.stock_adjustments s join public.products p on p.id = s.product_id loop
    perform private.post_journal('stock_adjustment', r.id, (r.created_at at time zone 'Asia/Jakarta')::date,
      'Stok ' || r.pname || ' · ' || r.reason, private.coa('1-1400'),
      case when r.reason = 'Pembelian stok bulanan'
           then (select coa_id from public.bank_accounts where name = 'BCA Operasional') else private.coa('3-1000') end,
      round(r.qty_change * r.unit_cost, 2));
  end loop;
end $$;
update public.expenses set amount = amount;
