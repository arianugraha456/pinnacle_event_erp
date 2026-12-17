-- Read-only reports for the client's ChatGPT (Custom GPT Action).
-- Called only by the edge function `gpt-report` with the service-role key, after it checks
-- the GPT's own API key. STABLE = the function cannot insert, update or delete anything.
-- Contact phone, e-mail and address are never returned; customers/suppliers appear by
-- organization name (or contact name when there is no organization).

create or replace function public.gpt_report(p_report text, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_from date := coalesce(p_from, date_trunc('year', (now() at time zone 'Asia/Jakarta'))::date);
  v_to date := coalesce(p_to, (now() at time zone 'Asia/Jakarta')::date);
  v_month date := date_trunc('month', (now() at time zone 'Asia/Jakarta'))::date;
  v jsonb;
begin
  if v_from > v_to then raise exception 'Tanggal awal (from) harus sebelum tanggal akhir (to)'; end if;
  case p_report

  when 'ringkasan' then
    select jsonb_build_object(
      'tanggal', v_today,
      'penjualan_bulan_ini', (select coalesce(sum(total), 0) from public.sales_orders where status <> 'cancelled' and (created_at at time zone 'Asia/Jakarta')::date >= v_month),
      'jumlah_so_bulan_ini', (select count(*) from public.sales_orders where status <> 'cancelled' and (created_at at time zone 'Asia/Jakarta')::date >= v_month),
      'penjualan_tahun_ini', (select coalesce(sum(total), 0) from public.sales_orders where status <> 'cancelled' and (created_at at time zone 'Asia/Jakarta')::date >= date_trunc('year', v_today::timestamp)::date),
      'piutang_belum_dibayar', (select coalesce(sum(amount - amount_paid), 0) from public.invoices where status <> 'paid'),
      'piutang_lewat_jatuh_tempo', (select coalesce(sum(amount - amount_paid), 0) from public.invoices where status <> 'paid' and due_date < v_today),
      'utang_supplier', (select coalesce(sum(total - amount_paid), 0) from public.purchase_orders where status = 'received' and total > amount_paid),
      'saldo_kas_dan_bank', (select coalesce(sum(l.debit - l.credit), 0) from public.journal_lines l where l.account_id in (select coa_id from public.bank_accounts)),
      'quotation_terbuka', (select jsonb_build_object('jumlah', count(*), 'nilai', coalesce(sum(total), 0)) from public.quotations q
                             where q.status in ('draft', 'sent') and not exists (select 1 from public.quotations r where r.parent_id = q.id)),
      'lead_terbuka', (select count(*) from public.leads where stage not in ('won', 'lost')),
      'work_order_berjalan', (select count(*) from public.work_orders where stage <> 'selesai'),
      'work_order_terlambat', (select count(*) from public.work_orders where stage <> 'selesai' and target_date < v_today)
    ) into v;

  when 'penjualan' then
    with so as (
      select s.so_number, (s.created_at at time zone 'Asia/Jakarta')::date as tanggal, coalesce(c.organization_name, c.name) as customer,
             s.total, s.status::text as status, s.event_date as tanggal_event, (s.delivered_at at time zone 'Asia/Jakarta')::date as dikirim,
             coalesce((select sum(i.amount_paid) from public.invoices i where i.sales_order_id = s.id), 0) as dibayar
        from public.sales_orders s left join public.contacts c on c.id = s.contact_id
       where (s.created_at at time zone 'Asia/Jakarta')::date between v_from and v_to)
    select jsonb_build_object('periode', jsonb_build_object('from', v_from, 'to', v_to),
      'total_penjualan', (select coalesce(sum(total), 0) from so where status <> 'cancelled'),
      'per_bulan', (select coalesce(jsonb_agg(m order by m.bulan), '[]') from (select to_char(tanggal, 'YYYY-MM') as bulan, count(*) as jumlah_so, sum(total) as total from so where status <> 'cancelled' group by 1) m),
      'customer_terbesar', (select coalesce(jsonb_agg(c order by c.total desc), '[]') from (select customer, count(*) as jumlah_so, sum(total) as total from so where status <> 'cancelled' group by 1 order by 3 desc limit 10) c),
      'produk_terlaris', (select coalesce(jsonb_agg(p order by p.nilai desc), '[]') from (
          select pr.sku, pr.name as produk, sum(it.qty) as qty, sum(it.line_total) as nilai
            from public.sales_order_items it join public.sales_orders s on s.id = it.sales_order_id join public.products pr on pr.id = it.product_id
           where s.status <> 'cancelled' and (s.created_at at time zone 'Asia/Jakarta')::date between v_from and v_to
           group by 1, 2 order by 4 desc limit 15) p),
      'daftar_so', (select coalesce(jsonb_agg(so order by so.tanggal desc), '[]') from so)
    ) into v;

  when 'piutang' then
    select jsonb_build_object('tanggal', v_today,
      'total_belum_dibayar', coalesce(sum(i.amount - i.amount_paid), 0),
      'total_lewat_jatuh_tempo', coalesce(sum(i.amount - i.amount_paid) filter (where i.due_date < v_today), 0),
      'invoice', coalesce(jsonb_agg(jsonb_build_object(
          'invoice', i.invoice_number, 'termin', i.invoice_type, 'so', s.so_number, 'customer', coalesce(c.organization_name, c.name),
          'tagihan', i.amount, 'dibayar', i.amount_paid, 'sisa', i.amount - i.amount_paid, 'jatuh_tempo', i.due_date,
          'hari_lewat_jatuh_tempo', greatest(v_today - i.due_date, 0)) order by i.due_date), '[]'))
      into v
      from public.invoices i join public.sales_orders s on s.id = i.sales_order_id left join public.contacts c on c.id = s.contact_id
     where i.status <> 'paid';

  when 'utang' then
    select jsonb_build_object('tanggal', v_today,
      'total_utang_diterima', coalesce(sum(p.total - p.amount_paid) filter (where p.status = 'received'), 0),
      'po', coalesce(jsonb_agg(jsonb_build_object(
          'po', p.po_number, 'jenis', p.kind, 'status', p.status, 'supplier', coalesce(c.organization_name, c.name), 'so', s.so_number,
          'total', p.total, 'dibayar', p.amount_paid, 'sisa', p.total - p.amount_paid,
          'dipesan', (p.ordered_at at time zone 'Asia/Jakarta')::date, 'diterima', (p.received_at at time zone 'Asia/Jakarta')::date,
          'perkiraan_datang', p.expected_date) order by p.created_at), '[]'))
      into v
      from public.purchase_orders p left join public.contacts c on c.id = p.supplier_id left join public.sales_orders s on s.id = p.sales_order_id
     where p.status in ('ordered', 'received') and p.total > p.amount_paid;

  when 'produksi' then
    select jsonb_build_object('tanggal', v_today,
      'per_tahap', (select coalesce(jsonb_agg(t order by t.urutan), '[]') from (
          select st.sort_order as urutan, st.label as tahap, count(w.id) as jumlah
            from public.workflow_stages st left join public.work_orders w on w.stage = st.key
           where st.kind = 'wo' group by 1, 2) t),
      'work_order_berjalan', (select coalesce(jsonb_agg(jsonb_build_object(
          'wo', w.wo_number, 'so', s.so_number, 'customer', coalesce(c.organization_name, c.name),
          'tahap', st.label, 'target', w.target_date, 'hari_terlambat', greatest(v_today - w.target_date, 0),
          'tim', (select count(*) from public.work_order_staff ws where ws.work_order_id = w.id),
          'produk', (select string_agg(pr.name || ' x' || it.qty::text, '; ') from public.sales_order_items it join public.products pr on pr.id = it.product_id
                      where it.sales_order_id = s.id and pr.product_type = 'manufactured')) order by w.target_date nulls last), '[]')
          from public.work_orders w join public.sales_orders s on s.id = w.sales_order_id left join public.contacts c on c.id = s.contact_id
          left join public.workflow_stages st on st.kind = 'wo' and st.key = w.stage
         where w.stage <> 'selesai')
    ) into v;

  when 'lead' then
    select jsonb_build_object('tanggal', v_today, 'periode_masuk', jsonb_build_object('from', v_from, 'to', v_to),
      'per_tahap', (select coalesce(jsonb_agg(t order by t.urutan), '[]') from (
          select st.sort_order as urutan, st.label as tahap, count(l.id) as jumlah, coalesce(sum(l.estimated_value), 0) as estimasi_nilai
            from public.workflow_stages st left join public.leads l on l.stage = st.key
           where st.kind = 'lead' group by 1, 2) t),
      'per_sumber', (select coalesce(jsonb_agg(t), '[]') from (
          select l.source as sumber, count(*) as masuk, count(*) filter (where l.stage = 'won') as won
            from public.leads l where (l.created_at at time zone 'Asia/Jakarta')::date between v_from and v_to group by 1 order by 2 desc) t),
      'lead_terbuka', (select coalesce(jsonb_agg(jsonb_build_object(
          'customer', coalesce(c.organization_name, c.name), 'tahap', st.label, 'prioritas', l.priority, 'sumber', l.source,
          'produk_diminati', l.product_interest, 'estimasi_nilai', l.estimated_value, 'tanggal_event', l.event_date,
          'umur_hari', v_today - (l.created_at at time zone 'Asia/Jakarta')::date,
          'hari_sejak_update', v_today - (coalesce(l.last_activity_at, l.updated_at) at time zone 'Asia/Jakarta')::date,
          'tindak_lanjut', l.next_follow_up, 'sales', u.full_name) order by l.created_at), '[]')
          from public.leads l left join public.contacts c on c.id = l.contact_id left join public.app_users u on u.id = l.sales_id
          left join public.workflow_stages st on st.kind = 'lead' and st.key = l.stage
         where l.stage not in ('won', 'lost'))
    ) into v;

  when 'kas' then
    select jsonb_build_object('periode', jsonb_build_object('from', v_from, 'to', v_to),
      'saldo_per_rekening', (select coalesce(jsonb_agg(jsonb_build_object('rekening', b.name, 'saldo',
            (select coalesce(sum(l.debit - l.credit), 0) from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
              where l.account_id = b.coa_id and e.entry_date <= v_to)) order by b.name), '[]') from public.bank_accounts b),
      'per_bulan', (select coalesce(jsonb_agg(m order by m.bulan), '[]') from (
          select to_char(t.trx_date, 'YYYY-MM') as bulan,
                 sum(t.amount) filter (where t.direction = 'in') as uang_masuk,
                 sum(t.amount) filter (where t.direction = 'out') as uang_keluar,
                 coalesce(sum(t.amount) filter (where t.direction = 'in'), 0) - coalesce(sum(t.amount) filter (where t.direction = 'out'), 0) as bersih
            from public.cash_transactions t
           where t.transfer_id is null and t.trx_date between v_from and v_to group by 1) m),
      'catatan', 'Transfer antar rekening tidak dihitung sebagai uang masuk/keluar.'
    ) into v;

  when 'laba_rugi' then
    with gl as (
      select to_char(e.entry_date, 'YYYY-MM') as bulan, a.code, a.name, a.type, sum(l.credit - l.debit) as kredit_bersih
        from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.chart_of_accounts a on a.id = l.account_id
       where a.type in ('revenue', 'expense') and e.entry_date between v_from and v_to
       group by 1, 2, 3, 4)
    select jsonb_build_object('periode', jsonb_build_object('from', v_from, 'to', v_to),
      'per_bulan', (select coalesce(jsonb_agg(m order by m.bulan), '[]') from (
          select bulan,
                 sum(kredit_bersih) filter (where type = 'revenue') as pendapatan,
                 -sum(kredit_bersih) filter (where code like '5-%') as hpp,
                 -sum(kredit_bersih) filter (where code like '6-%') as beban_operasional,
                 sum(kredit_bersih) as laba_bersih
            from gl group by 1) m),
      'per_akun', (select coalesce(jsonb_agg(a order by a.kode), '[]') from (
          select code as kode, name as akun, case when type = 'revenue' then sum(kredit_bersih) else -sum(kredit_bersih) end as jumlah
            from gl group by code, name, type) a),
      'laba_bersih', (select coalesce(sum(kredit_bersih), 0) from gl)
    ) into v;

  when 'produk' then
    select jsonb_build_object('periode_terjual', jsonb_build_object('from', v_from, 'to', v_to),
      'produk', coalesce(jsonb_agg(jsonb_build_object(
          'sku', p.sku, 'nama', p.name,
          'jenis', case p.product_type when 'manufactured' then 'Produksi sendiri' when 'maklun' then 'Maklun' when 'service' then 'Jasa' else 'Bahan baku' end,
          'satuan', p.uom, 'stok', p.current_stock, 'kapasitas_harian', p.daily_capacity,
          'qty_terjual', (select coalesce(sum(it.qty), 0) from public.sales_order_items it join public.sales_orders s on s.id = it.sales_order_id
                           where it.product_id = p.id and s.status <> 'cancelled' and (s.created_at at time zone 'Asia/Jakarta')::date between v_from and v_to),
          'nilai_terjual', (select coalesce(sum(it.line_total), 0) from public.sales_order_items it join public.sales_orders s on s.id = it.sales_order_id
                           where it.product_id = p.id and s.status <> 'cancelled' and (s.created_at at time zone 'Asia/Jakarta')::date between v_from and v_to)
        ) order by p.sku), '[]'))
      into v from public.products p;

  else
    raise exception 'Laporan tidak dikenal: %. Pilihan: ringkasan, penjualan, piutang, utang, produksi, lead, kas, laba_rugi, produk', p_report;
  end case;
  return v;
end $$;

revoke all on function public.gpt_report(text, date, date) from public, anon, authenticated;
grant execute on function public.gpt_report(text, date, date) to service_role;
