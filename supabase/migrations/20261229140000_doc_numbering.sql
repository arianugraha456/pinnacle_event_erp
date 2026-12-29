-- Document numbering set in Pengaturan → Penomoran. Defaults give exactly the numbers used before.
create table public.doc_numbering (
  doc text primary key check (doc in ('QT', 'SO', 'INV-DP', 'INV-PL', 'PO', 'WO')),
  code text not null check (code ~ '^[A-Za-z0-9-]{1,12}$'),
  format text not null default '{KODE}/{TAHUN}/{BULAN}/{NO}'
    check (length(format) <= 60 and format ~ '^[A-Za-z0-9/._ {}-]+$' and position('{NO}' in format) > 0),
  digits int not null default 4 check (digits between 1 and 8),
  reset text not null default 'month' check (reset in ('month', 'year', 'never')),
  -- a counter that starts again needs the period in the number, or numbers would repeat
  check (reset = 'never' or position('{TAHUN}' in format) > 0 or position('{TH}' in format) > 0),
  check (reset <> 'month' or position('{BULAN}' in format) > 0)
);
insert into public.doc_numbering (doc, code) select d, d from unnest(array['QT', 'SO', 'INV-DP', 'INV-PL', 'PO', 'WO']) d;

alter table public.doc_numbering enable row level security;
revoke all on public.doc_numbering from anon, authenticated;
grant select, update on public.doc_numbering to authenticated;
create policy doc_numbering_select on public.doc_numbering for select to authenticated using ((select private.can_any('{*}'::text[], 1)));
create policy doc_numbering_update on public.doc_numbering for update to authenticated
  using ((select private.can_any('{pengaturan}'::text[], 2))) with check ((select private.can_any('{pengaturan}'::text[], 2)));

create function private.doc_period(p_reset text) returns text language sql stable set search_path = '' as $$
  select case p_reset when 'year' then to_char(now() at time zone 'Asia/Jakarta', 'YYYY')
    when 'never' then 'all' else to_char(now() at time zone 'Asia/Jakarta', 'YYYY/MM') end
$$;

create or replace function private.next_doc_number(p_prefix text) returns text language plpgsql security definer set search_path = '' as $$
declare f public.doc_numbering; v_now timestamp := now() at time zone 'Asia/Jakarta'; v_n integer; v_no text; v_used boolean;
begin
  select * into f from public.doc_numbering where doc = p_prefix;
  if not found then f.code := p_prefix; f.format := '{KODE}/{TAHUN}/{BULAN}/{NO}'; f.digits := 4; f.reset := 'month'; end if;
  loop
    insert into private.doc_counters as c (prefix, period, last_value) values (p_prefix, private.doc_period(f.reset), 1)
    on conflict (prefix, period) do update set last_value = c.last_value + 1
    returning c.last_value into v_n;
    v_no := replace(replace(replace(replace(replace(f.format, '{KODE}', f.code), '{TAHUN}', to_char(v_now, 'YYYY')),
      '{TH}', to_char(v_now, 'YY')), '{BULAN}', to_char(v_now, 'MM')), '{NO}', lpad(v_n::text, greatest(f.digits, length(v_n::text)), '0'));
    -- skip numbers that already exist (after the format or the next number was changed)
    v_used := case p_prefix
      when 'QT' then exists (select 1 from public.quotations where quotation_number = v_no)
      when 'SO' then exists (select 1 from public.sales_orders where so_number = v_no)
      when 'INV-DP' then exists (select 1 from public.invoices where invoice_number = v_no)
      when 'INV-PL' then exists (select 1 from public.invoices where invoice_number = v_no)
      when 'PO' then exists (select 1 from public.purchase_orders where po_number = v_no)
      when 'WO' then exists (select 1 from public.work_orders where wo_number = v_no)
      else false end;
    exit when not v_used;
  end loop;
  return v_no;
end $$;

create function public.doc_next_numbers() returns table (doc text, next int) language sql stable security definer set search_path = '' as $$
  select n.doc, coalesce(c.last_value, 0) + 1 from public.doc_numbering n
    left join private.doc_counters c on c.prefix = n.doc and c.period = private.doc_period(n.reset)
   where private.can_any(array['pengaturan'], 1)
$$;

create function public.doc_set_next(p_doc text, p_next int) returns void language plpgsql security definer set search_path = '' as $$
declare f public.doc_numbering;
begin
  perform private.require_perm(array['pengaturan'], 2);
  if p_next is null or p_next < 1 or p_next > 99999999 then raise exception 'Nomor berikutnya harus 1 atau lebih'; end if;
  select * into f from public.doc_numbering where doc = p_doc;
  if not found then raise exception 'Jenis dokumen tidak dikenal'; end if;
  insert into private.doc_counters (prefix, period, last_value) values (p_doc, private.doc_period(f.reset), p_next - 1)
  on conflict (prefix, period) do update set last_value = excluded.last_value;
end $$;

revoke all on function private.doc_period(text) from public, anon, authenticated;
revoke all on function public.doc_next_numbers(), public.doc_set_next(text, int) from public, anon;
grant execute on function public.doc_next_numbers(), public.doc_set_next(text, int) to authenticated;
