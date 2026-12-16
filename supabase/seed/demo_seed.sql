-- Demo data for Pinnacle Event ERP (Jul - Dec 2026) built on the client's 45 master SKUs
-- (LAN / TIC / MERCH / PACK / ADD). Run as postgres on the live schema, in ONE session.
--
-- It WIPES every transaction and contact, deletes every product that is not a client SKU,
-- keeps users, chart of accounts, settings and the three cash/bank accounts, then walks the
-- same functions the app uses:
--   lead -> quotation (some revised) -> create_so_from_quotation (DP invoice) -> DP payment
--   -> project PO per supplier for maklun items (ordered -> received -> paid)
--   -> Work Order only when the order has manufactured SKUs (lanyard, gelang lanyard, MERCH004)
--   -> private.deliver_sales_order (pelunasan invoice + revenue) -> pelunasan payment.
-- Money moves as statement lines (Mutasi Bank): opening capital, monthly expenses matched to
-- 6-xxxx accounts, monthly transfers between accounts, and a few unmatched December lines.
-- Afterwards documents are renumbered chronologically and all automatic journals are rebuilt.
--
-- The client has no raw-material SKUs yet, so manufactured items carry no material cost (HPP
-- only comes from maklun POs) and there are no stock POs.

select set_config('seed.t0', now()::text, false);
-- renumbering re-posts transfer lines (account 1-1900), which only transfer code may touch
select set_config('app.transfer', 'on', false);

-- 0. wipe ------------------------------------------------------------------------------
truncate public.journal_lines, public.journal_entries, public.payments, public.purchase_payments, public.cash_account_lines,
  public.so_stock_issues, public.cash_transactions, public.purchase_order_items, public.purchase_orders,
  public.wo_material_usage, public.wo_stage_logs, public.work_order_staff, public.work_orders, public.invoices,
  public.sales_order_items, public.sales_orders, public.quotation_items, public.quotations, public.lead_activities,
  public.leads, public.stock_adjustments, public.expenses, public.staff_product_capacity, public.production_staff;
delete from public.contacts;
delete from public.products where sku !~ '^(LAN|TIC|MERCH|PACK|ADD)[0-9]{3}$';
update public.products set current_stock = 0, unit_cost = 0, reorder_point = 0, is_stocked = false,
  daily_capacity = case when sku between 'LAN001' and 'LAN004' then 500
                        when sku between 'LAN008' and 'LAN011' then 700
                        when sku between 'TIC008' and 'TIC011' then 800
                        when sku = 'MERCH004' then 400 end;
update public.bank_accounts set statement_balance = null, statement_date = null;
delete from private.doc_counters;

-- price list used by the generator: selling price and maklun cost (supplier group)
drop table if exists pg_temp.seed_price;
create temp table seed_price (sku text primary key, sell numeric, cost numeric, sup text);
insert into seed_price values
  ('LAN001', 19000, null, null), ('LAN002', 18000, null, null), ('LAN003', 16500, null, null), ('LAN004', 15500, null, null),
  ('LAN005', 6500, 3900, 'card'), ('LAN006', 5000, 3000, 'card'), ('LAN007', 3500, 2000, 'card'),
  ('LAN008', 11500, null, null), ('LAN009', 10500, null, null), ('LAN010', 13500, null, null), ('LAN011', 12500, null, null),
  ('LAN012', 3500, 2000, 'card'), ('LAN013', 2000, 1100, 'card'),
  ('TIC001', 3200, 1800, 'tic'), ('TIC002', 3000, 1700, 'tic'), ('TIC003', 2400, 1300, 'tic'), ('TIC004', 2200, 1200, 'tic'),
  ('TIC005', 600, 300, 'tic'), ('TIC006', 700, 350, 'tic'), ('TIC007', 500, 250, 'tic'),
  ('TIC008', 5500, null, null), ('TIC009', 6500, null, null), ('TIC010', 6000, null, null), ('TIC011', 7000, null, null),
  ('TIC012', 2500, 1400, 'tic'), ('TIC013', 1800, 900, 'tic'), ('TIC014', 800, 400, 'tic'),
  ('MERCH001', 6000, 3200, 'merch'), ('MERCH002', 7500, 4000, 'merch'), ('MERCH003', 9000, 5000, 'merch'),
  ('MERCH004', 8500, null, null), ('MERCH005', 12000, 6500, 'merch'), ('MERCH006', 5500, 3000, 'merch'), ('MERCH007', 6500, 3500, 'merch'),
  ('PACK001', 4500, 2400, 'pack'), ('PACK002', 6500, 3600, 'pack'), ('PACK003', 3500, 1800, 'pack'), ('PACK004', 3500, 1800, 'pack'),
  ('PACK005', 3000, 1500, 'pack'), ('PACK006', 2500, 1200, 'pack'), ('PACK007', 2500, 1200, 'pack'), ('PACK008', 1500, 700, 'pack'),
  ('ADD001', 250000, null, null), ('ADD002', 150000, null, null), ('ADD003', 0, null, null);

drop table if exists pg_temp.seed_lead;
create temp table seed_lead (lead_id uuid primary key, d_stage timestamptz);

-- an expense paid from a bank account: statement line + match to an expense account
create or replace function pg_temp.spend(p_bank uuid, p_date date, p_code text, p_amount numeric, p_desc text)
returns void language plpgsql as $f$
declare t uuid; ts timestamptz := (p_date + time '10:00') at time zone 'Asia/Jakarta';
begin
  if ts > now() then return; end if;
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, created_at)
  values ('out', p_bank, p_date, p_amount, p_desc, ts) returning id into t;
  insert into public.cash_account_lines (cash_transaction_id, account_id, amount, note, created_at)
  values (t, private.coa(p_code), p_amount, p_desc, ts);
end $f$;

do $$
declare
  u_owner uuid; u_sales uuid; u_prod uuid;
  j_owner text; j_sales text; j_prod text;
  v_bca uuid; v_mdr uuid; v_kas uuid; v_je uuid; t uuid;
  s_card uuid; s_tic uuid; s_merch uuid; s_pack uuid;
  orgs text[] := array[
    'BEM FT Universitas Indonesia','HIMA Teknik Sipil ITB','BEM FEB UGM','UKM Paduan Suara ITS','HMJ Akuntansi UNAIR',
    'BEM Fasilkom UI','Himpunan Mahasiswa Arsitektur UNDIP','UKM Basket UNPAD','BEM KM IPB','HIMA Manajemen UNS',
    'Senat Mahasiswa FH UB','UKM Musik Telkom University','HIMA Kedokteran UNHAS','BEM FISIP UNEJ','HIMATIKA UNY',
    'Panitia Dies Natalis UNPAR','OSIS SMAN 8 Jakarta','Panitia Pensi SMA Taruna Nusantara','PT Arunika Event Organizer','Lumina Creative EO',
    'Komunitas Lari Jakarta','Panitia Seminar Nasional HIMAFI','PT Sinar Logistik Nusantara','Yayasan Pendidikan Harapan','IKA Alumni SMAN 3 Bandung',
    'HIMA Teknik Elektro ITS','BEM Universitas Brawijaya','UKM Pecinta Alam UGM','Panitia Wisuda UNESA','Karang Taruna Bina Remaja',
    'Soundwave Music Festival','HIMA Psikologi UNPAD','Panitia Expo Kampus Binus','BEM Politeknik Negeri Bandung','Panitia Konser Amal Nada Kita'];
  cats text[] := array[
    'Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus',
    'Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus',
    'Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus',
    'Organisasi kampus','Sekolah','Sekolah','Event organizer','Event organizer',
    'Komunitas','Organisasi kampus','Perusahaan','Instansi / yayasan','Komunitas',
    'Organisasi kampus','Organisasi kampus','Organisasi kampus','Organisasi kampus','Komunitas',
    'Event organizer','Organisasi kampus','Organisasi kampus','Organisasi kampus','Komunitas'];
  pics text[] := array['Rina Ayu','Bagas Pratama','Nadia Putri','Fajar Ramadhan','Salsa Amelia','Dimas Saputra','Aulia Rahma','Rizky Maulana',
    'Citra Lestari','Yoga Firmansyah','Intan Permata','Kevin Wijaya','Tasya Nabila','Gilang Akbar','Putri Ananda','Hafiz Kurniawan','Dinda Safitri'];
  sources public.lead_source[] := array['instagram','instagram','instagram','whatsapp','whatsapp','referral','referral','website','other']::public.lead_source[];
  lost_reasons text[] := array['Harga lebih mahal dari vendor lain','Event dibatalkan','Pilih vendor langganan','Budget dipotong','Tidak ada respon setelah penawaran','Waktu produksi tidak cukup'];
  follow_notes text[] := array['Sudah kirim contoh desain & pricelist, menunggu konfirmasi bendahara.',
    'Klien minta sample fisik sebelum deal.','Menunggu jumlah peserta final dari panitia.','Klien membandingkan harga dengan vendor lain.'];
  c_ids uuid[] := '{}';
  c uuid; ci integer; l uuid; q uuid; q2 uuid; so uuid; inv uuid; wo uuid; po uuid; r record;
  m integer; i integer; j integer; n integer; qty integer;
  d timestamptz; d_so timestamptz; d_dp timestamptz; d_fin timestamptz; d_ship timestamptz; d_x timestamptz; d_stage timestamptz;
  age_days integer; stage text; wstage text; x numeric; sk text; sk2 text;
  it_sku text[]; it_qty integer[]; sub numeric; est numeric; interest text; has_mfg boolean;
  bank uuid; now_ts timestamptz := now(); staff uuid[];
begin
  perform setseed(0.2026);
  select id, '{"role":"authenticated","sub":"' || auth_user_id || '"}' into u_owner, j_owner from public.app_users where role = 'owner' order by created_at limit 1;
  select id, '{"role":"authenticated","sub":"' || auth_user_id || '"}' into u_sales, j_sales from public.app_users where role = 'sales' order by created_at limit 1;
  select id, '{"role":"authenticated","sub":"' || auth_user_id || '"}' into u_prod, j_prod from public.app_users where role = 'production' order by created_at limit 1;
  perform set_config('request.jwt.claims', j_owner, true);

  select id into v_kas from public.bank_accounts where coa_id = private.coa('1-1100');
  select id into v_bca from public.bank_accounts where name ilike '%BCA%' limit 1;
  select id into v_mdr from public.bank_accounts where name ilike '%Mandiri%' limit 1;

  -- opening capital: cash arrives on the statement and is matched to Modal; equipment by manual journal
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, created_at)
  values ('in', v_bca, '2026-07-01', 45000000, 'Setoran modal awal pemilik', '2026-07-01 09:00+07') returning id into t;
  insert into public.cash_account_lines (cash_transaction_id, account_id, amount, note, created_at)
  values (t, private.coa('3-1000'), 45000000, 'Setoran modal awal', '2026-07-01 09:00+07');
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, created_at)
  values ('in', v_kas, '2026-07-01', 5000000, 'Setoran modal awal (kas kecil)', '2026-07-01 09:05+07') returning id into t;
  insert into public.cash_account_lines (cash_transaction_id, account_id, amount, note, created_at)
  values (t, private.coa('3-1000'), 5000000, 'Setoran modal awal', '2026-07-01 09:05+07');
  insert into public.journal_entries (entry_date, description, source_type, created_by)
  values ('2026-07-01', 'Modal awal berupa peralatan produksi (mesin press & sublim)', 'manual', u_owner) returning id into v_je;
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (v_je, private.coa('1-2100'), 18000000, 0),
    (v_je, private.coa('3-1000'), 0, 18000000);

  for i in 1..array_length(orgs, 1) loop
    insert into public.contacts (name, organization_name, phone, email, type, created_at)
    values (pics[1 + (i % array_length(pics, 1))], orgs[i], '08' || (1100000000 + floor(random() * 899999999))::bigint,
            lower(split_part(pics[1 + (i % array_length(pics, 1))], ' ', 1)) || i || '@mail.com', 'customer',
            make_timestamptz(2026, 7, 1, 9, 0, 0, 'Asia/Jakarta') + (i * interval '4 days'))
    returning id into c;
    c_ids := c_ids || c;
  end loop;
  insert into public.contacts (name, organization_name, phone, type) values ('Mbak Sari', 'Percetakan Kartu Prima', '081234500044', 'supplier') returning id into s_card;
  insert into public.contacts (name, organization_name, phone, type) values ('Pak Hendra', 'CV Cetak Tiket Nusantara', '081234500011', 'supplier') returning id into s_tic;
  insert into public.contacts (name, organization_name, phone, type) values ('Mas Bayu', 'Studio Akrilik Kreasi', '081234500022', 'supplier') returning id into s_merch;
  insert into public.contacts (name, organization_name, phone, type) values ('Bu Wulan', 'Kemasan Prima Packaging', '081234500033', 'supplier') returning id into s_pack;

  insert into public.production_staff (name, position, daily_capacity, is_active, notes, created_at) values
    ('Agus Setiawan', 'Operator sublim & press', 250, true, 'Kepala regu produksi', '2026-07-01 08:00+07'),
    ('Dedi Kurnia', 'Operator jahit & stopper', 200, true, null, '2026-07-01 08:00+07'),
    ('Rani Oktaviani', 'Finishing & packing', 250, true, null, '2026-07-01 08:00+07'),
    ('Yudi Prakoso', 'Freelance borongan', 150, false, 'Dipanggil saat order padat', '2026-07-01 08:00+07');
  select array_agg(id order by name) into staff from public.production_staff where is_active;

  for m in 7..12 loop
    n := case m when 12 then 30 else 18 + floor(random() * 5)::int end;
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

      -- what the customer orders -------------------------------------------------------
      it_sku := '{}'; it_qty := '{}';
      x := random();
      if x < 0.45 then                                   -- lanyard: paket or tali
        if random() < 0.6 then sk := (array['LAN001', 'LAN002', 'LAN003', 'LAN004'])[1 + floor(random() * 4)::int];
        else sk := (array['LAN008', 'LAN009', 'LAN010', 'LAN011'])[1 + floor(random() * 4)::int]; end if;
        qty := (array[100, 150, 200, 250, 300, 400, 500, 750, 1000])[1 + floor(random() * 9)::int];
        it_sku := array[sk]; it_qty := array[qty];
        if sk >= 'LAN008' and random() < 0.4 then
          it_sku := it_sku || ('LAN00' || (5 + floor(random() * 3)::int)); it_qty := it_qty || qty;
        elsif sk >= 'LAN008' and random() < 0.2 then
          it_sku := it_sku || (array['LAN012', 'LAN013'])[1 + floor(random() * 2)::int]; it_qty := it_qty || qty;
        end if;
        if sk <= 'LAN004' and random() < 0.25 then
          it_sku := it_sku || (array['PACK005', 'PACK008'])[1 + floor(random() * 2)::int]; it_qty := it_qty || qty;
        end if;
      elsif x < 0.70 then                                -- tiket gelang
        if random() < 0.6 then
          sk := 'TIC00' || (1 + floor(random() * 4)::int);
          qty := (array[300, 500, 1000, 1500, 2000, 3000])[1 + floor(random() * 6)::int];
          it_sku := array[sk]; it_qty := array[qty];
          if random() < 0.3 then it_sku := it_sku || (array['TIC005', 'TIC006'])[1 + floor(random() * 2)::int]; it_qty := it_qty || qty; end if;
          if random() < 0.4 then it_sku := it_sku || 'TIC007'::text; it_qty := it_qty || qty; end if;
        else
          sk := (array['TIC008', 'TIC009', 'TIC010', 'TIC011'])[1 + floor(random() * 4)::int];
          qty := (array[200, 300, 500, 1000])[1 + floor(random() * 4)::int];
          it_sku := array[sk]; it_qty := array[qty];
          if random() < 0.5 then it_sku := it_sku || 'TIC012'::text; it_qty := it_qty || qty; end if;
        end if;
      elsif x < 0.85 then                                -- merchandise
        sk := 'MERCH00' || (1 + floor(random() * 7)::int);
        qty := (array[50, 100, 150, 200, 300, 500])[1 + floor(random() * 6)::int];
        it_sku := array[sk]; it_qty := array[qty];
        if random() < 0.4 then
          sk2 := 'MERCH00' || (1 + floor(random() * 7)::int);
          if sk2 <> sk then it_sku := it_sku || sk2; it_qty := it_qty || qty; end if;
        end if;
        if random() < 0.2 then it_sku := it_sku || (array['PACK006', 'PACK007', 'PACK003'])[1 + floor(random() * 3)::int]; it_qty := it_qty || qty; end if;
      else                                               -- tiket offline
        qty := (array[500, 1000, 2000, 3000])[1 + floor(random() * 4)::int];
        it_sku := array['TIC013']; it_qty := array[qty];
        if random() < 0.4 then it_sku := it_sku || 'TIC014'::text; it_qty := it_qty || qty; end if;
        if random() < 0.4 then it_sku := it_sku || 'TIC007'::text; it_qty := it_qty || qty; end if;
      end if;
      if random() < 0.3 then it_sku := it_sku || 'ADD001'::text; it_qty := it_qty || 1; end if;
      if it_qty[1] <= 150 and random() < 0.5 then it_sku := it_sku || 'ADD002'::text; it_qty := it_qty || 1; end if;
      if random() < 0.1 then it_sku := it_sku || 'ADD003'::text; it_qty := it_qty || 1; end if;

      select coalesce(sum(u.q * p.sell), 0) into sub from unnest(it_sku, it_qty) u(s, q) join seed_price p on p.sku = u.s;
      est := sub + case when 'ADD003' = any(it_sku) then round(sub * 0.15, -3) else 0 end;
      select string_agg(split_part(p.name, ' · ', 1) || ' ' || u.q || ' pcs', ' + ' order by u.o) into interest
      from unnest(it_sku, it_qty) with ordinality u(s, q, o) join public.products p on p.sku = u.s where p.product_type <> 'service';

      perform set_config('request.jwt.claims', j_sales, true);
      insert into public.leads (contact_id, sales_id, source, priority, stage, event_date, product_interest, estimated_value,
                                lost_reason, notes, customer_category, created_at, updated_at)
      values (c, u_sales, sources[1 + floor(random() * array_length(sources, 1))::int],
              (array['low','medium','medium','high'])[1 + floor(random() * 4)::int]::public.lead_priority,
              case when stage = 'won' then 'negotiation' else stage end,
              (d + interval '30 days' + floor(random() * 20) * interval '1 day')::date,
              interest, est,
              case when stage = 'lost' then lost_reasons[1 + floor(random() * array_length(lost_reasons, 1))::int] end,
              case when stage in ('follow_up', 'negotiation') then follow_notes[1 + floor(random() * array_length(follow_notes, 1))::int] end,
              cats[ci], d, d)
      returning id into l;
      d_stage := case stage when 'new' then d when 'follow_up' then d + interval '1 day' when 'negotiation' then d + interval '2 days'
                            when 'lost' then least(d + (4 + floor(random() * 8)) * interval '1 day', now_ts - interval '3 hours') else null end;
      if stage in ('follow_up', 'negotiation') then
        insert into public.lead_activities (lead_id, kind, note, next_action, next_action_date, created_at)
        values (l, 'catatan', follow_notes[1 + floor(random() * array_length(follow_notes, 1))::int],
                case when stage = 'follow_up' then 'Telepon PIC untuk konfirmasi' else 'Follow up keputusan harga' end,
                (least(d_stage, now_ts) + (2 + floor(random() * 5)) * interval '1 day')::date, least(d_stage, now_ts - interval '1 hour'));
      end if;
      if stage in ('new', 'follow_up') then insert into seed_lead values (l, d_stage); continue; end if;

      -- quotation
      insert into public.quotations (lead_id, contact_id, quotation_number, valid_until, discount, notes, status, created_at)
      values (l, c, '', (d + interval '16 days')::date,
              case when sub > 3000000 and random() < 0.35 then (array[50000, 100000, 150000, 250000])[1 + floor(random() * 4)::int] else 0 end,
              'DP 50% sebelum produksi, pelunasan setelah barang dikirim.', 'draft', d + interval '1 day')
      returning id into q;
      for j in 1..array_length(it_sku, 1) loop
        insert into public.quotation_items (quotation_id, product_id, description, qty, unit_price)
        select q, p.id, p.name, it_qty[j],
               case when p.sku = 'ADD003' then round(sub * 0.15, -3)
                    when it_qty[j] >= 1000 and sp.sell >= 3000 then sp.sell - round(sp.sell * 0.05, -2) else sp.sell end
        from public.products p join seed_price sp on sp.sku = p.sku where p.sku = it_sku[j];
      end loop;
      update public.quotations set status = 'sent' where id = q;

      if random() < 0.3 then
        q2 := public.revise_quotation(q);
        update public.quotation_items qi set unit_price = round(unit_price * 0.95, -2)
        from public.products p where qi.quotation_id = q2 and p.id = qi.product_id and p.product_type <> 'service' and qi.unit_price >= 2000;
        update public.quotations set status = 'sent', created_at = d + interval '3 days', notes = 'Revisi harga setelah negosiasi.' where id = q2;
        q := q2;
      end if;

      if stage = 'lost' then update public.quotations set status = 'rejected' where id = q; insert into seed_lead values (l, d_stage); continue; end if;
      if stage = 'negotiation' then insert into seed_lead values (l, d_stage); continue; end if;

      -- won: sales order from quotation (DP invoice created automatically)
      d_so := d + (2 + floor(random() * 4)) * interval '1 day';
      if d_so > now_ts then d_so := now_ts - interval '3 hours'; end if;
      so := public.create_so_from_quotation(q, null, 'https://drive.google.com/drive/folders/demo-' || substr(md5(l::text), 1, 10));
      update public.sales_orders set created_at = d_so where id = so;
      update public.invoices set created_at = d_so, due_date = (d_so + interval '7 days')::date where sales_order_id = so;
      insert into seed_lead values (l, d_so);

      age_days := extract(day from now_ts - d_so)::int;
      continue when age_days < 2 and random() < 0.7;

      -- DP paid (owner)
      perform set_config('request.jwt.claims', j_owner, true);
      d_dp := least(d_so + (1 + floor(random() * 4)) * interval '1 day', now_ts - interval '1 hour');
      bank := (array[v_bca, v_bca, v_bca, v_mdr, v_mdr, v_kas])[1 + floor(random() * 6)::int];
      perform public.receive_invoice_payment(id, bank, amount, d_dp, 'DP')
      from public.invoices where sales_order_id = so and invoice_type = 'dp';

      -- project PO per supplier for maklun items (owner)
      d_ship := null;
      for r in
        select sp.sup from public.sales_order_items it join public.products p on p.id = it.product_id join seed_price sp on sp.sku = p.sku
        where it.sales_order_id = so and p.product_type = 'maklun' group by 1
      loop
        d_x := d_dp + interval '5 hours';
        insert into public.purchase_orders (po_number, kind, sales_order_id, supplier_id, status, notes, expected_date, ordered_at, created_at)
        values ('', 'project', so, case r.sup when 'card' then s_card when 'tic' then s_tic when 'merch' then s_merch else s_pack end,
                'ordered', 'Maklun', (d_x + interval '5 days')::date, d_x, d_x - interval '1 hour')
        returning id into po;
        insert into public.purchase_order_items (purchase_order_id, product_id, qty, unit_cost)
        select po, p.id, sum(it.qty), sp.cost
        from public.sales_order_items it join public.products p on p.id = it.product_id join seed_price sp on sp.sku = p.sku
        where it.sales_order_id = so and p.product_type = 'maklun' and sp.sup = r.sup
        group by p.id, sp.cost;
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

      -- Work Order only when the order has products made in-house
      select exists (select 1 from public.sales_order_items it join public.products p on p.id = it.product_id
                     where it.sales_order_id = so and p.product_type = 'manufactured') into has_mfg;
      d_fin := null;
      if has_mfg then
        perform set_config('request.jwt.claims', j_prod, true);
        wstage := case when age_days > 15 then 'selesai' when age_days > 9 then 'finishing' when age_days > 4 then 'produksi' else 'persiapan' end;
        insert into public.work_orders (sales_order_id, wo_number, drive_link, target_date, assigned_to, notes, created_at)
        select so, '', s.drive_link, least(s.event_date, (d_dp + interval '14 days')::date), u_prod,
               'Cek warna pantone dengan desain sebelum cetak. Packing per 50 pcs.', d_dp + interval '3 hours'
        from public.sales_orders s where s.id = so
        returning id into wo;
        insert into public.work_order_staff (work_order_id, staff_id)
        select distinct wo, staff[1 + floor(random() * array_length(staff, 1))::int] from generate_series(1, 1 + floor(random() * 2)::int)
        on conflict do nothing;
        if wstage <> 'persiapan' then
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
        perform set_config('request.jwt.claims', j_owner, true);
      elsif d_dp + interval '1 day' < now_ts then
        d_fin := d_dp + interval '1 day';
      end if;

      -- delivery once production is done and all maklun has arrived
      continue when d_fin is null or d_ship = 'infinity';
      d_ship := greatest(d_fin, coalesce(d_ship, d_fin)) + interval '4 hours';
      continue when d_ship > now_ts - interval '1 day' or (m = 12 and random() < 0.3);
      inv := private.deliver_sales_order(so, d_ship, u_prod);

      if inv is not null and (extract(day from now_ts - d_ship) > 8 or random() < 0.3) then
        perform public.receive_invoice_payment(inv, bank, amount, least(d_ship + (1 + floor(random() * 6)) * interval '1 day', now_ts - interval '1 hour'), 'Pelunasan')
        from public.invoices where id = inv;
      end if;
    end loop;

    -- monthly operating costs and transfers, all as statement lines (owner)
    perform set_config('request.jwt.claims', j_owner, true);
    perform pg_temp.spend(v_bca, make_date(2026, m, 1), '6-2000', 3500000, 'Sewa workshop produksi');
    perform pg_temp.spend(v_bca, make_date(2026, m, 5), '6-5000', 650000 + round((random() * 250000)::numeric, -3), 'PLN, PDAM & internet workshop');
    perform pg_temp.spend(v_mdr, make_date(2026, m, 8), '6-4000', 1200000 + round((random() * 1300000)::numeric, -3), 'Iklan Instagram & TikTok Ads');
    perform pg_temp.spend(v_kas, make_date(2026, m, 12), '6-6000', 150000 + round((random() * 200000)::numeric, -3), 'ATK & perlengkapan kantor');
    perform pg_temp.spend(v_kas, make_date(2026, m, 15), '6-3000', 600000 + round((random() * 900000)::numeric, -3), 'Ongkir JNE/J&T pengiriman customer');
    perform pg_temp.spend(v_bca, make_date(2026, m, 25), '6-1000', 11500000, 'Gaji & upah tim (2 produksi, 1 sales)');
    if make_date(2026, m, 10) <= now_ts::date then
      perform public.transfer_between_accounts(v_bca, v_kas, make_date(2026, m, 10), 2000000, 'Isi kas kecil');
    end if;
    if m in (9, 11) then
      perform public.transfer_between_accounts(v_mdr, v_bca, make_date(2026, m, 28), 10000000, 'Pindah dana ke rekening operasional');
    end if;
  end loop;
end $$;

-- transfer_between_accounts resets the flag inside the transaction; turn it back on
select set_config('app.transfer', 'on', false);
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

-- statement descriptions with the final document numbers
update public.cash_transactions t
set description = case when i.invoice_type = 'dp' then 'Transfer DP ' else 'Transfer pelunasan ' end || i.invoice_number || ' · ' || coalesce(c.organization_name, c.name)
from public.payments p join public.invoices i on i.id = p.invoice_id join public.sales_orders s on s.id = i.sales_order_id
join public.contacts c on c.id = s.contact_id where p.cash_transaction_id = t.id;
update public.payments p set notes = null;
update public.cash_transactions t set description = 'Bayar ' || po.po_number || ' · ' || coalesce(c.organization_name, c.name)
from public.purchase_payments pp join public.purchase_orders po on po.id = pp.purchase_order_id join public.contacts c on c.id = po.supplier_id
where pp.cash_transaction_id = t.id;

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

-- a few December statement lines still waiting to be matched in Mutasi Bank
do $$
declare r record; v_bca uuid; k integer := 0;
begin
  perform set_config('request.jwt.claims', (select '{"role":"authenticated","sub":"' || auth_user_id || '"}' from public.app_users where role = 'owner' order by created_at limit 1), true);
  select id into v_bca from public.bank_accounts where name ilike '%BCA%' limit 1;
  for r in select i.invoice_number, i.amount - i.amount_paid amt, s.contact_id, coalesce(c.organization_name, c.name) org
           from public.invoices i join public.sales_orders s on s.id = i.sales_order_id join public.contacts c on c.id = s.contact_id
           where i.amount_paid = 0 and i.created_at >= now() - interval '12 days' and i.created_at < now() - interval '1 day'
           order by i.created_at limit 2 loop
    k := k + 1;
    insert into public.cash_transactions (direction, bank_account_id, contact_id, trx_date, amount, description, created_at)
    values ('in', v_bca, r.contact_id, (now() at time zone 'Asia/Jakarta')::date - k, r.amt,
            'TRSF E-BANKING CR ' || r.invoice_number || ' ' || upper(r.org), now() - k * interval '1 day');
  end loop;
  insert into public.cash_transactions (direction, bank_account_id, trx_date, amount, description, created_at)
  values ('out', v_bca, (now() at time zone 'Asia/Jakarta')::date - 1, 15000, 'BIAYA ADM BULANAN', now() - interval '1 day');
end $$;

-- rebuild automatic journals with final numbers ------------------------------------------
delete from public.journal_entries where source_type <> 'manual';
do $$
declare r record;
begin
  for r in select po.*, coalesce(c.organization_name, c.name) sup from public.purchase_orders po join public.contacts c on c.id = po.supplier_id
           where po.status = 'received' loop
    perform private.post_journal('po_receipt', r.id, (r.received_at at time zone 'Asia/Jakarta')::date,
      case when r.kind = 'project' then 'HPP maklun ' else 'Penerimaan ' end || r.po_number || ' · ' || r.sup,
      case when r.kind = 'stock' then private.coa('1-1400') else private.coa('5-2000') end,
      private.coa('2-1100'), r.total);
  end loop;
  for r in select id from public.invoices loop perform private.post_invoice_gl(r.id); end loop;
  for r in select id from public.sales_orders loop perform private.post_so_revenue(r.id); end loop;
end $$;
update public.cash_transactions set amount = amount;
update public.payments set amount = amount;
update public.purchase_payments set amount = amount;
update public.cash_account_lines set amount = amount;
select set_config('app.transfer', '', false);

-- bank statements up to date: statement balance = all lines on the statement
update public.bank_accounts b set statement_date = (now() at time zone 'Asia/Jakarta')::date,
  statement_balance = (select coalesce(sum(case direction when 'in' then amount else -amount end), 0)
                       from public.cash_transactions t where t.bank_account_id = b.id);

-- lead timestamps follow the story, not the time the seed ran
alter table public.leads disable trigger trg_leads_before;
update public.leads l set stage_changed_at = sl.d_stage from seed_lead sl where sl.lead_id = l.id;
update public.lead_activities a set created_at = sl.d_stage from seed_lead sl where sl.lead_id = a.lead_id and a.kind = 'tahap';
update public.leads l set last_activity_at = x.at, updated_at = x.at
from (select lead_id, max(created_at) at from public.lead_activities group by 1) x where x.lead_id = l.id;
alter table public.leads enable trigger trg_leads_before;

-- the seed's own audit trail is noise
delete from public.audit_log where at >= current_setting('seed.t0')::timestamptz;
