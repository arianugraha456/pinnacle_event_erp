-- HRIS: employees, attendance (clock in/out from the ERP), leave, overtime, employee loans (kasbon),
-- monthly payroll with BPJS and PPh 21 (TER, December annualised), payslips and the payroll journal.
--
-- * Every HR menu is a module that starts switched OFF for the client (rows in app_modules). The Super Admin
--   sees them and switches them on per package.
-- * HR data is Owner only. A user linked to an employee (hr_employees.app_user_id) sees only their own
--   attendance, leave, overtime, kasbon and posted payslips, and acts through the hr_* RPCs (clock in/out,
--   requests).
-- * Payroll: hr_payroll_generate() (re)computes a draft month from the employee data, attendance, approved
--   overtime and active kasbon, keeping the manual fields (bonus, other income, other deduction, note).
--   hr_payroll_post() books one journal entry and the kasbon instalments; hr_payroll_unpost() reverses it.
--     Dr 6-1000 Beban Gaji & Upah            wages (basic, allowances, overtime, bonus, other income, minus absence)
--     Dr 6-1100 Beban BPJS Perusahaan         company BPJS
--        Cr 2-1500 Utang Gaji                 net pay        (cleared by the bank transfer: Mutasi Bank -> akun 2-1500)
--        Cr 2-1600 Utang BPJS                 employee + company BPJS
--        Cr 2-1700 Utang PPh 21               PPh 21
--        Cr 1-1600 Piutang Karyawan (Kasbon)  kasbon instalments (kasbon paid out through Mutasi Bank -> akun 1-1600)
--        Cr 4-9000 Pendapatan Lain-lain       other deductions (fines, ...)
-- * PPh 21: TER monthly rates (PP 58/2023, PMK 168/2023) in hr_ter_rates, editable; category A = TK/0, TK/1, K/0;
--   B = TK/2, TK/3, K/1, K/2; C = K/3. December: yearly tax by Pasal 17 minus the PPh 21 of January–November.

-- ---------- accounts ----------
insert into public.chart_of_accounts (code, name, type, is_system) values
  ('1-1600', 'Piutang Karyawan (Kasbon)', 'asset', true),
  ('2-1500', 'Utang Gaji', 'liability', true),
  ('2-1600', 'Utang BPJS', 'liability', true),
  ('2-1700', 'Utang PPh 21', 'liability', true),
  ('6-1100', 'Beban BPJS Perusahaan', 'expense', true)
on conflict (code) do nothing;

insert into public.app_settings (key, value, description) values
  ('hr_work_start', 8, 'HR: jam masuk kerja (jam, mis. 8 atau 8.5 untuk 08:30)'),
  ('hr_late_tolerance', 10, 'HR: toleransi terlambat (menit)'),
  ('hr_leave_quota', 12, 'HR: jatah cuti tahunan (hari per tahun)'),
  ('hr_absence_deduct', 1, 'HR: potong gaji untuk hari alpha / izin tanpa upah (1 = ya, 0 = tidak)'),
  ('bpjs_kes_emp_pct', 1, 'BPJS Kesehatan: potongan karyawan (%)'),
  ('bpjs_kes_co_pct', 4, 'BPJS Kesehatan: ditanggung perusahaan (%)'),
  ('bpjs_kes_cap', 12000000, 'BPJS Kesehatan: batas upah (Rp)'),
  ('bpjs_jht_emp_pct', 2, 'BPJS TK JHT: potongan karyawan (%)'),
  ('bpjs_jht_co_pct', 3.7, 'BPJS TK JHT: ditanggung perusahaan (%)'),
  ('bpjs_jp_emp_pct', 1, 'BPJS TK JP: potongan karyawan (%)'),
  ('bpjs_jp_co_pct', 2, 'BPJS TK JP: ditanggung perusahaan (%)'),
  ('bpjs_jp_cap', 10547400, 'BPJS TK JP: batas upah (Rp)'),
  ('bpjs_jkk_pct', 0.24, 'BPJS TK JKK: ditanggung perusahaan (%)'),
  ('bpjs_jkm_pct', 0.3, 'BPJS TK JKM: ditanggung perusahaan (%)')
on conflict (key) do nothing;

-- ---------- tables ----------
create sequence private.hr_employee_seq;
create or replace function private.hr_next_code() returns text
language sql security definer set search_path = '' as $$ select 'EMP-' || lpad(nextval('private.hr_employee_seq')::text, 4, '0') $$;
grant execute on function private.hr_next_code() to authenticated;

create table public.hr_employees (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default private.hr_next_code(),
  full_name text not null check (length(btrim(full_name)) > 0),
  nik text, npwp text,
  gender text check (gender in ('L', 'P')),
  birth_place text, birth_date date,
  ptkp text not null default 'TK/0' check (ptkp in ('TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3')),
  address text, phone text, email text, emergency_contact text,
  position text, department text,
  employment_type text not null default 'tetap' check (employment_type in ('tetap', 'kontrak', 'harian', 'magang', 'freelance')),
  join_date date not null default ((now() at time zone 'Asia/Jakarta')::date),
  contract_end date,
  end_date date,
  is_active boolean not null default true,
  app_user_id uuid unique references public.app_users(id) on delete set null,
  staff_id uuid references public.production_staff(id) on delete set null,
  basic_salary numeric(14,2) not null default 0 check (basic_salary >= 0),     -- per month (harian: per day)
  fixed_allowance numeric(14,2) not null default 0 check (fixed_allowance >= 0),
  meal_allowance numeric(14,2) not null default 0 check (meal_allowance >= 0), -- per day present
  transport_allowance numeric(14,2) not null default 0 check (transport_allowance >= 0),
  bpjs_kes boolean not null default true,
  bpjs_tk boolean not null default true,
  pph21 boolean not null default true,
  leave_quota numeric,                                                           -- null = hr_leave_quota
  bank_name text, bank_account text, bank_holder text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hr_holidays (
  date date primary key,
  name text not null check (length(btrim(name)) > 0)
);

create table public.hr_attendance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  date date not null,
  status text not null default 'hadir' check (status in ('hadir', 'dinas', 'izin', 'sakit', 'cuti', 'tanpa_upah', 'alpha', 'libur')),
  check_in timestamptz, check_out timestamptz,
  late_minutes integer not null default 0,
  in_lat numeric, in_lng numeric, out_lat numeric, out_lng numeric,
  note text,
  source text not null default 'admin' check (source in ('self', 'admin', 'leave')),
  leave_id uuid,
  created_at timestamptz not null default now(),
  unique (employee_id, date)
);
create index hr_attendance_date_idx on public.hr_attendance (date);

create table public.hr_leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  kind text not null check (kind in ('tahunan', 'sakit', 'izin', 'khusus', 'tanpa_upah')),
  date_from date not null, date_to date not null check (date_to >= date_from),
  days numeric not null default 0,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid references public.app_users(id) on delete set null,
  decided_at timestamptz, decision_note text,
  created_by uuid default private.current_app_user(),
  created_at timestamptz not null default now()
);
create index hr_leave_employee_idx on public.hr_leave_requests (employee_id, date_from);
alter table public.hr_attendance add constraint hr_attendance_leave_fk foreign key (leave_id) references public.hr_leave_requests(id) on delete cascade;

create table public.hr_overtime (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  date date not null,
  hours numeric(5,2) not null check (hours > 0 and hours <= 24),
  holiday boolean not null default false,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid references public.app_users(id) on delete set null,
  decided_at timestamptz,
  created_by uuid default private.current_app_user(),
  created_at timestamptz not null default now()
);
create index hr_overtime_employee_idx on public.hr_overtime (employee_id, date);

create table public.hr_loans (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  loan_date date not null default ((now() at time zone 'Asia/Jakarta')::date),
  amount numeric(14,2) not null check (amount > 0),
  installment numeric(14,2) not null check (installment > 0),
  note text,
  created_at timestamptz not null default now()
);

create table public.hr_payroll_runs (
  id uuid primary key default gen_random_uuid(),
  period date not null unique check (extract(day from period) = 1),
  status text not null default 'draft' check (status in ('draft', 'posted')),
  pay_date date,
  note text,
  posted_at timestamptz, posted_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.hr_payroll_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.hr_payroll_runs(id) on delete cascade,
  employee_id uuid not null references public.hr_employees(id) on delete restrict,
  full_name text not null, code text not null, position text, department text, ptkp text not null, employment_type text not null,
  work_days numeric not null default 0, employed_days numeric not null default 0, present_days numeric not null default 0,
  paid_leave_days numeric not null default 0, absent_days numeric not null default 0,
  late_minutes integer not null default 0, overtime_hours numeric not null default 0,
  basic numeric(14,2) not null default 0, fixed_allowance numeric(14,2) not null default 0,
  daily_allowance numeric(14,2) not null default 0, overtime_pay numeric(14,2) not null default 0,
  bonus numeric(14,2) not null default 0, other_income numeric(14,2) not null default 0,
  absence_deduction numeric(14,2) not null default 0,
  bpjs_kes_emp numeric(14,2) not null default 0, jht_emp numeric(14,2) not null default 0, jp_emp numeric(14,2) not null default 0,
  bpjs_kes_co numeric(14,2) not null default 0, jht_co numeric(14,2) not null default 0, jp_co numeric(14,2) not null default 0,
  jkk_co numeric(14,2) not null default 0, jkm_co numeric(14,2) not null default 0,
  gross numeric(14,2) not null default 0,          -- penghasilan bruto for PPh 21 (incl. company BPJS Kes/JKK/JKM)
  ter_rate numeric not null default 0,
  pph21 numeric(14,2) not null default 0,
  loan_deduction numeric(14,2) not null default 0,
  other_deduction numeric(14,2) not null default 0,
  net numeric(14,2) not null default 0,
  note text,
  unique (run_id, employee_id)
);
create index hr_payroll_lines_employee_idx on public.hr_payroll_lines (employee_id);

create table public.hr_loan_payments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.hr_loans(id) on delete cascade,
  run_id uuid references public.hr_payroll_runs(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  paid_on date not null,
  note text,
  created_at timestamptz not null default now()
);
create index hr_loan_payments_loan_idx on public.hr_loan_payments (loan_id);
create index hr_loan_payments_run_idx on public.hr_loan_payments (run_id);

create table public.hr_ter_rates (
  category text not null check (category in ('A', 'B', 'C')),
  upto numeric not null,        -- monthly gross up to (inclusive); the last bracket uses 1e15
  rate numeric not null,        -- percent
  primary key (category, upto)
);

insert into public.hr_ter_rates (category, upto, rate) select 'A', u, r from (values
  (5400000,0),(5650000,0.25),(5950000,0.5),(6300000,0.75),(6750000,1),(7500000,1.25),(8550000,1.5),(9650000,1.75),
  (10050000,2),(10350000,2.25),(10700000,2.5),(11050000,3),(11600000,3.5),(12500000,4),(13750000,5),(15100000,6),
  (16950000,7),(19750000,8),(24150000,9),(26450000,10),(28000000,11),(30050000,12),(32400000,13),(35400000,14),
  (39100000,15),(43850000,16),(47800000,17),(51400000,18),(56300000,19),(62200000,20),(68600000,21),(77500000,22),
  (89000000,23),(103000000,24),(125000000,25),(157000000,26),(206000000,27),(337000000,28),(454000000,29),
  (550000000,30),(695000000,31),(910000000,32),(1400000000,33),(1e15,34)) t(u, r);
insert into public.hr_ter_rates (category, upto, rate) select 'B', u, r from (values
  (6200000,0),(6500000,0.25),(6850000,0.5),(7300000,0.75),(9200000,1),(10750000,1.5),(11250000,2),(11600000,2.5),
  (12600000,3),(13600000,4),(14950000,5),(16400000,6),(18450000,7),(21850000,8),(26000000,9),(27700000,10),
  (29350000,11),(31450000,12),(33950000,13),(37100000,14),(41100000,15),(45800000,16),(49500000,17),(53800000,18),
  (58500000,19),(64000000,20),(71000000,21),(80000000,22),(93000000,23),(109000000,24),(129000000,25),(163000000,26),
  (211000000,27),(374000000,28),(459000000,29),(555000000,30),(704000000,31),(957000000,32),(1405000000,33),(1e15,34)) t(u, r);
insert into public.hr_ter_rates (category, upto, rate) select 'C', u, r from (values
  (6600000,0),(6950000,0.25),(7350000,0.5),(7800000,0.75),(8850000,1),(9800000,1.25),(10950000,1.5),(11200000,1.75),
  (12050000,2),(12950000,3),(14150000,4),(15550000,5),(17050000,6),(19500000,7),(22700000,8),(26600000,9),
  (28100000,10),(30100000,11),(32600000,12),(35400000,13),(38900000,14),(43000000,15),(47400000,16),(51200000,17),
  (55800000,18),(60400000,19),(66700000,20),(74500000,21),(83200000,22),(95600000,23),(110000000,24),(134000000,25),
  (169000000,26),(221000000,27),(390000000,28),(463000000,29),(561000000,30),(709000000,31),(965000000,32),
  (1419000000,33),(1e15,34)) t(u, r);

-- ---------- helpers ----------
create or replace function private.hr_setting(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = p_key), p_default)
$$;

create or replace function private.hr_my_employee() returns uuid
language sql stable security definer set search_path = '' as $$
  select e.id from public.hr_employees e where e.app_user_id = private.current_app_user() and e.is_active
$$;

create or replace function private.hr_is_workday(p_date date) returns boolean
language sql stable security definer set search_path = '' as $$
  select extract(isodow from p_date) <= private.hr_setting('work_days_per_week', 6)
     and not exists (select 1 from public.hr_holidays h where h.date = p_date)
$$;

create or replace function private.hr_workdays(p_from date, p_to date) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from generate_series(p_from, p_to, interval '1 day') d where private.hr_is_workday(d::date)
$$;

create or replace function private.hr_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Jakarta')::date $$;

-- for RLS without policies reading each other's tables
create or replace function private.hr_run_posted(p_run uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hr_payroll_runs where id = p_run and status = 'posted')
$$;
create or replace function private.hr_run_mine(p_run uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hr_payroll_lines where run_id = p_run and employee_id = private.hr_my_employee())
$$;

create or replace function private.hr_require_owner() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner yang bisa mengelola SDM'; end if;
end $$;

create or replace function private.hr_ter_category(p_ptkp text) returns text
language sql immutable as $$
  select case when p_ptkp in ('TK/0', 'TK/1', 'K/0') then 'A' when p_ptkp = 'K/3' then 'C' else 'B' end
$$;

create or replace function private.hr_ptkp_amount(p_ptkp text) returns numeric
language sql immutable as $$
  select 54000000 + case when p_ptkp like 'K/%' then 4500000 else 0 end + 4500000 * split_part(p_ptkp, '/', 2)::int
$$;

-- Pasal 17 on a yearly PKP
create or replace function private.hr_pasal17(p_pkp numeric) returns numeric
language sql immutable as $$
  select greatest(0,
      least(p_pkp, 60000000) * 0.05
    + greatest(least(p_pkp, 250000000) - 60000000, 0) * 0.15
    + greatest(least(p_pkp, 500000000) - 250000000, 0) * 0.25
    + greatest(least(p_pkp, 5000000000) - 500000000, 0) * 0.30
    + greatest(p_pkp - 5000000000, 0) * 0.35)
$$;

create or replace function private.hr_overtime_pay(p_hourly numeric, p_hours numeric, p_holiday boolean) returns numeric
language sql immutable as $$
  -- Kepmenakertrans 102/2004: workday 1st hour x1.5, then x2; rest day / holiday (6-day week) first 7 h x2, 8th x3, then x4
  select round(p_hourly * case when not p_holiday
      then 1.5 * least(p_hours, 1) + 2 * greatest(p_hours - 1, 0)
      else 2 * least(p_hours, 7) + 3 * greatest(least(p_hours, 8) - 7, 0) + 4 * greatest(p_hours - 8, 0) end)
$$;

create or replace function private.hr_loan_remaining(p_loan uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select l.amount - coalesce((select sum(p.amount) from public.hr_loan_payments p where p.loan_id = l.id), 0)
    from public.hr_loans l where l.id = p_loan
$$;

-- ---------- self service ----------
create or replace function public.hr_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e public.hr_employees; v_year int := extract(year from private.hr_today());
begin
  select * into e from public.hr_employees where id = private.hr_my_employee();
  if e.id is null then return null; end if;
  return jsonb_build_object(
    'id', e.id, 'code', e.code, 'full_name', e.full_name, 'position', e.position, 'department', e.department,
    'join_date', e.join_date, 'employment_type', e.employment_type,
    'work_start', private.hr_setting('hr_work_start', 8), 'late_tolerance', private.hr_setting('hr_late_tolerance', 10),
    'workday', private.hr_is_workday(private.hr_today()),
    'leave_quota', coalesce(e.leave_quota, private.hr_setting('hr_leave_quota', 12)),
    'leave_used', coalesce((select sum(days) from public.hr_leave_requests where employee_id = e.id and kind = 'tahunan'
                    and status = 'approved' and extract(year from date_from) = v_year), 0),
    'today', (select to_jsonb(a) from public.hr_attendance a where a.employee_id = e.id and a.date = private.hr_today()));
end $$;

create or replace function public.hr_clock(p_kind text, p_lat numeric default null, p_lng numeric default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := private.hr_my_employee(); v_today date := private.hr_today(); a public.hr_attendance;
  v_start timestamptz; v_late int;
begin
  if v_emp is null then raise exception 'Akun Anda belum terhubung ke data karyawan. Hubungi Owner.'; end if;
  select * into a from public.hr_attendance where employee_id = v_emp and date = v_today;
  if p_kind = 'in' then
    if a.check_in is not null then raise exception 'Anda sudah absen masuk hari ini'; end if;
    if a.id is not null and a.status not in ('hadir', 'dinas', 'alpha') then raise exception 'Hari ini tercatat %', a.status; end if;
    v_start := (v_today + make_interval(mins => (private.hr_setting('hr_work_start', 8) * 60)::int)) at time zone 'Asia/Jakarta';
    v_late := greatest(0, floor(extract(epoch from now() - v_start) / 60))::int;
    if v_late <= private.hr_setting('hr_late_tolerance', 10) then v_late := 0; end if;
    insert into public.hr_attendance (employee_id, date, status, check_in, late_minutes, in_lat, in_lng, note, source)
    values (v_emp, v_today, 'hadir', now(), v_late, p_lat, p_lng, nullif(btrim(p_note), ''), 'self')
    on conflict (employee_id, date) do update set status = 'hadir', check_in = excluded.check_in, late_minutes = excluded.late_minutes,
      in_lat = excluded.in_lat, in_lng = excluded.in_lng, note = coalesce(excluded.note, public.hr_attendance.note), source = 'self'
    returning * into a;
  elsif p_kind = 'out' then
    if a.check_in is null then raise exception 'Belum absen masuk hari ini'; end if;
    update public.hr_attendance set check_out = now(), out_lat = p_lat, out_lng = p_lng,
      note = coalesce(nullif(btrim(p_note), ''), note) where id = a.id returning * into a;
  else
    raise exception 'Jenis absen tidak dikenal';
  end if;
  return to_jsonb(a);
end $$;

-- leave request (self, or Owner for any employee)
create or replace function public.hr_leave_request(p_kind text, p_from date, p_to date, p_reason text default null, p_employee uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := coalesce(p_employee, private.hr_my_employee()); v_id uuid; v_days int;
begin
  if p_employee is not null and p_employee is distinct from private.hr_my_employee() then perform private.hr_require_owner(); end if;
  if v_emp is null then raise exception 'Akun Anda belum terhubung ke data karyawan. Hubungi Owner.'; end if;
  if p_to < p_from then raise exception 'Tanggal selesai sebelum tanggal mulai'; end if;
  v_days := private.hr_workdays(p_from, p_to);
  if v_days = 0 then raise exception 'Tidak ada hari kerja di rentang tanggal itu'; end if;
  if exists (select 1 from public.hr_leave_requests where employee_id = v_emp and status in ('pending', 'approved')
              and daterange(date_from, date_to, '[]') && daterange(p_from, p_to, '[]')) then
    raise exception 'Sudah ada pengajuan di tanggal itu';
  end if;
  insert into public.hr_leave_requests (employee_id, kind, date_from, date_to, days, reason)
  values (v_emp, p_kind, p_from, p_to, v_days, nullif(btrim(p_reason), '')) returning id into v_id;
  return v_id;
end $$;

create or replace function public.hr_overtime_request(p_date date, p_hours numeric, p_holiday boolean default false,
  p_reason text default null, p_employee uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := coalesce(p_employee, private.hr_my_employee()); v_id uuid;
begin
  if p_employee is not null and p_employee is distinct from private.hr_my_employee() then perform private.hr_require_owner(); end if;
  if v_emp is null then raise exception 'Akun Anda belum terhubung ke data karyawan. Hubungi Owner.'; end if;
  insert into public.hr_overtime (employee_id, date, hours, holiday, reason)
  values (v_emp, p_date, p_hours, coalesce(p_holiday, not private.hr_is_workday(p_date)), nullif(btrim(p_reason), ''))
  returning id into v_id;
  return v_id;
end $$;

-- the requester cancels a pending request
create or replace function public.hr_request_cancel(p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_kind = 'leave' then
    update public.hr_leave_requests set status = 'cancelled' where id = p_id and status = 'pending'
      and (employee_id = private.hr_my_employee() or private.has_role(array['owner']::public.user_role[]));
  else
    update public.hr_overtime set status = 'cancelled' where id = p_id and status = 'pending'
      and (employee_id = private.hr_my_employee() or private.has_role(array['owner']::public.user_role[]));
  end if;
end $$;

-- ---------- Owner decisions ----------
create or replace function public.hr_leave_decide(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.hr_leave_requests; v_status text; d date;
begin
  perform private.hr_require_owner();
  select * into r from public.hr_leave_requests where id = p_id for update;
  if r.id is null then raise exception 'Pengajuan tidak ditemukan'; end if;
  if r.status = 'approved' and not p_approve then
    delete from public.hr_attendance where leave_id = r.id;       -- approval withdrawn
  end if;
  if p_approve and r.kind = 'tahunan' and r.status <> 'approved' then
    if coalesce((select sum(days) from public.hr_leave_requests where employee_id = r.employee_id and kind = 'tahunan' and status = 'approved'
                  and extract(year from date_from) = extract(year from r.date_from)), 0) + r.days
       > (select coalesce(leave_quota, private.hr_setting('hr_leave_quota', 12)) from public.hr_employees where id = r.employee_id) then
      raise exception 'Sisa cuti tahunan tidak cukup';
    end if;
  end if;
  update public.hr_leave_requests set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = private.current_app_user(), decided_at = now(), decision_note = nullif(btrim(p_note), '') where id = r.id;
  if p_approve then
    v_status := case r.kind when 'sakit' then 'sakit' when 'izin' then 'izin' when 'tanpa_upah' then 'tanpa_upah' else 'cuti' end;
    for d in select g::date from generate_series(r.date_from, r.date_to, interval '1 day') g loop
      if private.hr_is_workday(d) then
        insert into public.hr_attendance (employee_id, date, status, source, leave_id, note)
        values (r.employee_id, d, v_status, 'leave', r.id, r.reason)
        on conflict (employee_id, date) do update set status = excluded.status, source = 'leave', leave_id = excluded.leave_id,
          check_in = null, check_out = null, late_minutes = 0;
      end if;
    end loop;
  end if;
end $$;

create or replace function public.hr_overtime_decide(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.hr_require_owner();
  update public.hr_overtime set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = private.current_app_user(), decided_at = now() where id = p_id;
end $$;

-- ---------- payroll ----------
create or replace function public.hr_payroll_generate(p_run uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  run public.hr_payroll_runs; e public.hr_employees; prev public.hr_payroll_lines;
  d1 date; d2 date; v_month_wd int; v_from date; v_to date; v_emp_wd int;
  v_present numeric; v_paid_leave numeric; v_absent numeric; v_late int; v_ot_hours numeric; v_ot_pay numeric;
  v_basic numeric; v_fixed numeric; v_daily numeric; v_abs_ded numeric; v_wage numeric; v_hourly numeric;
  v_kes_base numeric; v_jp_base numeric;
  v_kes_e numeric; v_jht_e numeric; v_jp_e numeric; v_kes_c numeric; v_jht_c numeric; v_jp_c numeric; v_jkk numeric; v_jkm numeric;
  v_gross numeric; v_rate numeric; v_pph numeric; v_loan numeric; v_count int := 0;
  v_year_gross numeric; v_year_pension numeric; v_year_pph numeric; v_neto numeric; v_pkp numeric;
begin
  perform private.hr_require_owner();
  select * into run from public.hr_payroll_runs where id = p_run for update;
  if run.id is null then raise exception 'Periode gaji tidak ditemukan'; end if;
  if run.status <> 'draft' then raise exception 'Gaji periode ini sudah diposting. Batalkan posting dulu untuk menghitung ulang.'; end if;
  d1 := run.period; d2 := (run.period + interval '1 month - 1 day')::date;
  v_month_wd := greatest(private.hr_workdays(d1, d2), 1);

  -- employees no longer in the period drop out (their manual fields with them)
  delete from public.hr_payroll_lines l using public.hr_employees x
   where l.run_id = run.id and x.id = l.employee_id and (x.join_date > d2 or (x.end_date is not null and x.end_date < d1));

  for e in select * from public.hr_employees x where x.join_date <= d2 and (x.end_date is null or x.end_date >= d1)
             and (x.is_active or x.end_date is not null) order by x.code loop
    select * into prev from public.hr_payroll_lines where run_id = run.id and employee_id = e.id;
    v_from := greatest(d1, e.join_date); v_to := least(d2, coalesce(e.end_date, d2));
    v_emp_wd := private.hr_workdays(v_from, v_to);

    select coalesce(sum(case when status in ('hadir', 'dinas') then 1 else 0 end), 0),
           coalesce(sum(case when status in ('izin', 'sakit', 'cuti') then 1 else 0 end), 0),
           coalesce(sum(case when status in ('alpha', 'tanpa_upah') then 1 else 0 end), 0),
           coalesce(sum(late_minutes), 0)
      into v_present, v_paid_leave, v_absent, v_late
      from public.hr_attendance where employee_id = e.id and date between v_from and v_to;

    if e.employment_type = 'harian' then
      v_basic := e.basic_salary * v_present;
      v_fixed := round(e.fixed_allowance * v_emp_wd / v_month_wd);
      v_abs_ded := 0;
    else
      v_basic := round(e.basic_salary * v_emp_wd / v_month_wd);
      v_fixed := round(e.fixed_allowance * v_emp_wd / v_month_wd);
      v_abs_ded := case when private.hr_setting('hr_absence_deduct', 1) = 1
                        then round((e.basic_salary + e.fixed_allowance) / v_month_wd * v_absent) else 0 end;
    end if;
    v_daily := (e.meal_allowance + e.transport_allowance) * v_present;

    -- upah for BPJS and overtime: monthly basic + fixed allowance (harian: basic x workdays of the month)
    v_wage := case when e.employment_type = 'harian' then e.basic_salary * v_month_wd else e.basic_salary end + e.fixed_allowance;
    v_hourly := v_wage / 173;
    select coalesce(sum(hours), 0), coalesce(sum(private.hr_overtime_pay(v_hourly, hours, holiday)), 0)
      into v_ot_hours, v_ot_pay
      from public.hr_overtime where employee_id = e.id and status = 'approved' and date between v_from and v_to;

    v_kes_base := least(v_wage, private.hr_setting('bpjs_kes_cap', 12000000));
    v_jp_base := least(v_wage, private.hr_setting('bpjs_jp_cap', 10547400));
    v_kes_e := 0; v_kes_c := 0; v_jht_e := 0; v_jht_c := 0; v_jp_e := 0; v_jp_c := 0; v_jkk := 0; v_jkm := 0;
    if e.bpjs_kes then
      v_kes_e := round(v_kes_base * private.hr_setting('bpjs_kes_emp_pct', 1) / 100);
      v_kes_c := round(v_kes_base * private.hr_setting('bpjs_kes_co_pct', 4) / 100);
    end if;
    if e.bpjs_tk then
      v_jht_e := round(v_wage * private.hr_setting('bpjs_jht_emp_pct', 2) / 100);
      v_jht_c := round(v_wage * private.hr_setting('bpjs_jht_co_pct', 3.7) / 100);
      v_jp_e := round(v_jp_base * private.hr_setting('bpjs_jp_emp_pct', 1) / 100);
      v_jp_c := round(v_jp_base * private.hr_setting('bpjs_jp_co_pct', 2) / 100);
      v_jkk := round(v_wage * private.hr_setting('bpjs_jkk_pct', 0.24) / 100);
      v_jkm := round(v_wage * private.hr_setting('bpjs_jkm_pct', 0.3) / 100);
    end if;

    v_gross := v_basic + v_fixed + v_daily + v_ot_pay + coalesce(prev.bonus, 0) + coalesce(prev.other_income, 0) - v_abs_ded
             + v_kes_c + v_jkk + v_jkm;
    v_rate := 0; v_pph := 0;
    if e.pph21 and v_gross > 0 then
      if extract(month from d1) = 12 then
        -- December: yearly tax minus what was withheld January–November
        select coalesce(sum(l.gross), 0), coalesce(sum(l.jht_emp + l.jp_emp), 0), coalesce(sum(l.pph21), 0)
          into v_year_gross, v_year_pension, v_year_pph
          from public.hr_payroll_lines l join public.hr_payroll_runs r on r.id = l.run_id
         where l.employee_id = e.id and r.status = 'posted' and r.id <> run.id
           and extract(year from r.period) = extract(year from d1);
        v_year_gross := v_year_gross + v_gross;
        v_neto := v_year_gross - least(v_year_gross * 0.05, 6000000) - (v_year_pension + v_jht_e + v_jp_e);
        v_pkp := floor(greatest(v_neto - private.hr_ptkp_amount(e.ptkp), 0) / 1000) * 1000;
        v_pph := greatest(round(private.hr_pasal17(v_pkp)) - v_year_pph, 0);
      else
        select rate into v_rate from public.hr_ter_rates
         where category = private.hr_ter_category(e.ptkp) and upto >= v_gross order by upto limit 1;
        v_pph := floor(v_gross * coalesce(v_rate, 0) / 100);
      end if;
    end if;

    select coalesce(sum(least(l.installment, private.hr_loan_remaining(l.id))), 0) into v_loan
      from public.hr_loans l where l.employee_id = e.id and l.loan_date <= d2 and private.hr_loan_remaining(l.id) > 0;

    insert into public.hr_payroll_lines (run_id, employee_id, full_name, code, position, department, ptkp, employment_type,
      work_days, employed_days, present_days, paid_leave_days, absent_days, late_minutes, overtime_hours,
      basic, fixed_allowance, daily_allowance, overtime_pay, bonus, other_income, absence_deduction,
      bpjs_kes_emp, jht_emp, jp_emp, bpjs_kes_co, jht_co, jp_co, jkk_co, jkm_co, gross, ter_rate, pph21,
      loan_deduction, other_deduction, net, note)
    values (run.id, e.id, e.full_name, e.code, e.position, e.department, e.ptkp, e.employment_type,
      v_month_wd, v_emp_wd, v_present, v_paid_leave, v_absent, v_late, v_ot_hours,
      v_basic, v_fixed, v_daily, v_ot_pay, coalesce(prev.bonus, 0), coalesce(prev.other_income, 0), v_abs_ded,
      v_kes_e, v_jht_e, v_jp_e, v_kes_c, v_jht_c, v_jp_c, v_jkk, v_jkm, v_gross, coalesce(v_rate, 0), v_pph,
      least(v_loan, greatest(v_gross - v_kes_c - v_jkk - v_jkm - v_kes_e - v_jht_e - v_jp_e - v_pph - coalesce(prev.other_deduction, 0), 0)),
      coalesce(prev.other_deduction, 0), 0, prev.note)
    on conflict (run_id, employee_id) do update set
      full_name = excluded.full_name, code = excluded.code, position = excluded.position, department = excluded.department,
      ptkp = excluded.ptkp, employment_type = excluded.employment_type, work_days = excluded.work_days,
      employed_days = excluded.employed_days, present_days = excluded.present_days, paid_leave_days = excluded.paid_leave_days,
      absent_days = excluded.absent_days, late_minutes = excluded.late_minutes, overtime_hours = excluded.overtime_hours,
      basic = excluded.basic, fixed_allowance = excluded.fixed_allowance, daily_allowance = excluded.daily_allowance,
      overtime_pay = excluded.overtime_pay, absence_deduction = excluded.absence_deduction,
      bpjs_kes_emp = excluded.bpjs_kes_emp, jht_emp = excluded.jht_emp, jp_emp = excluded.jp_emp,
      bpjs_kes_co = excluded.bpjs_kes_co, jht_co = excluded.jht_co, jp_co = excluded.jp_co, jkk_co = excluded.jkk_co,
      jkm_co = excluded.jkm_co, gross = excluded.gross, ter_rate = excluded.ter_rate, pph21 = excluded.pph21,
      loan_deduction = excluded.loan_deduction;
    v_count := v_count + 1;
  end loop;

  update public.hr_payroll_lines set net = gross - bpjs_kes_co - jkk_co - jkm_co - bpjs_kes_emp - jht_emp - jp_emp
    - pph21 - loan_deduction - other_deduction where run_id = run.id;
  return v_count;
end $$;

-- manual fields of one line; recomputes the run so tax and net follow
create or replace function public.hr_payroll_line_update(p_line uuid, p_bonus numeric, p_other_income numeric,
  p_other_deduction numeric, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_run uuid;
begin
  perform private.hr_require_owner();
  update public.hr_payroll_lines l set bonus = greatest(coalesce(p_bonus, 0), 0), other_income = greatest(coalesce(p_other_income, 0), 0),
    other_deduction = greatest(coalesce(p_other_deduction, 0), 0), note = nullif(btrim(p_note), '')
   from public.hr_payroll_runs r where l.id = p_line and r.id = l.run_id and r.status = 'draft'
  returning l.run_id into v_run;
  if v_run is null then raise exception 'Baris gaji tidak ditemukan atau sudah diposting'; end if;
  perform public.hr_payroll_generate(v_run);
end $$;

create or replace function public.hr_payroll_post(p_run uuid, p_pay_date date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare run public.hr_payroll_runs; t record; v_entry uuid; v_date date; l record; v_left numeric; v_pay numeric; k record;
begin
  perform private.hr_require_owner();
  select * into run from public.hr_payroll_runs where id = p_run for update;
  if run.id is null or run.status <> 'draft' then raise exception 'Periode gaji tidak ditemukan atau sudah diposting'; end if;
  perform public.hr_payroll_generate(run.id);
  if not exists (select 1 from public.hr_payroll_lines where run_id = run.id) then raise exception 'Belum ada karyawan di periode ini'; end if;
  v_date := coalesce(p_pay_date, (run.period + interval '1 month - 1 day')::date);

  select sum(basic + fixed_allowance + daily_allowance + overtime_pay + bonus + other_income - absence_deduction) wages,
         sum(bpjs_kes_co + jht_co + jp_co + jkk_co + jkm_co) bpjs_co,
         sum(bpjs_kes_emp + jht_emp + jp_emp + bpjs_kes_co + jht_co + jp_co + jkk_co + jkm_co) bpjs_all,
         sum(pph21) pph, sum(loan_deduction) loan, sum(other_deduction) other, sum(net) net
    into t from public.hr_payroll_lines where run_id = run.id;

  insert into public.journal_entries (entry_date, description, source_type, source_id, created_by)
  values (v_date, 'Gaji ' || to_char(run.period, 'MM/YYYY'), 'payroll', run.id, private.current_app_user()) returning id into v_entry;
  insert into public.journal_lines (entry_id, account_id, debit, credit)
  select v_entry, private.coa(x.code), x.dr, x.cr from (values
    ('6-1000', t.wages, 0::numeric), ('6-1100', t.bpjs_co, 0), ('2-1500', 0, t.net), ('2-1600', 0, t.bpjs_all),
    ('2-1700', 0, t.pph), ('1-1600', 0, t.loan), ('4-9000', 0, t.other)) x(code, dr, cr)
   where x.dr <> 0 or x.cr <> 0;

  -- kasbon instalments, oldest loan first
  for l in select employee_id, loan_deduction from public.hr_payroll_lines where run_id = run.id and loan_deduction > 0 loop
    v_left := l.loan_deduction;
    for k in select id, installment, private.hr_loan_remaining(id) remaining from public.hr_loans
              where employee_id = l.employee_id and private.hr_loan_remaining(id) > 0 order by loan_date, created_at loop
      exit when v_left <= 0;
      v_pay := least(k.installment, k.remaining, v_left);
      insert into public.hr_loan_payments (loan_id, run_id, amount, paid_on, note) values (k.id, run.id, v_pay, v_date, 'Potong gaji');
      v_left := v_left - v_pay;
    end loop;
  end loop;

  update public.hr_payroll_runs set status = 'posted', pay_date = v_date, posted_at = now(), posted_by = private.current_app_user()
   where id = run.id;
end $$;

create or replace function public.hr_payroll_unpost(p_run uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.hr_require_owner();
  if exists (select 1 from public.hr_payroll_runs where status = 'posted' and period > (select period from public.hr_payroll_runs where id = p_run)) then
    raise exception 'Batalkan dulu posting periode sesudahnya';
  end if;
  delete from public.journal_entries where source_type = 'payroll' and source_id = p_run;
  delete from public.hr_loan_payments where run_id = p_run;
  update public.hr_payroll_runs set status = 'draft', posted_at = null, posted_by = null where id = p_run and status = 'posted';
end $$;

-- a kasbon paid back outside payroll (cash): recorded only; the cash itself goes through Mutasi Bank -> akun 1-1600
create or replace function public.hr_loan_repay(p_loan uuid, p_amount numeric, p_date date default null, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.hr_require_owner();
  if p_amount <= 0 or p_amount > private.hr_loan_remaining(p_loan) then raise exception 'Jumlah melebihi sisa kasbon'; end if;
  insert into public.hr_loan_payments (loan_id, amount, paid_on, note)
  values (p_loan, p_amount, coalesce(p_date, private.hr_today()), coalesce(nullif(btrim(p_note), ''), 'Bayar tunai'));
end $$;

-- ---------- updated_at, audit ----------
create or replace function private.hr_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger trg_hr_employees_touch before update on public.hr_employees for each row execute function private.hr_touch();

create trigger trg_hr_employees_audit after insert or delete or update on public.hr_employees for each row execute function private.audit_row();
create trigger trg_hr_payroll_runs_audit after insert or delete or update on public.hr_payroll_runs for each row execute function private.audit_row();
create trigger trg_hr_loans_audit after insert or delete or update on public.hr_loans for each row execute function private.audit_row();

-- a posted month is frozen
create or replace function private.hr_lines_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.hr_payroll_runs where id = coalesce(new.run_id, old.run_id) and status = 'posted') then
    raise exception 'Gaji periode ini sudah diposting';
  end if;
  return coalesce(new, old);
end $$;
create or replace function private.hr_runs_guard() returns trigger language plpgsql as $$
begin
  if old.status = 'posted' and (tg_op = 'DELETE' or new.period <> old.period) then
    raise exception 'Gaji periode ini sudah diposting. Batalkan posting dulu.';
  end if;
  return coalesce(new, old);
end $$;
create trigger trg_hr_runs_guard before update or delete on public.hr_payroll_runs for each row execute function private.hr_runs_guard();
create trigger trg_hr_lines_guard before insert or update or delete on public.hr_payroll_lines for each row execute function private.hr_lines_guard();

-- ---------- access ----------
alter table public.hr_employees enable row level security;
alter table public.hr_holidays enable row level security;
alter table public.hr_attendance enable row level security;
alter table public.hr_leave_requests enable row level security;
alter table public.hr_overtime enable row level security;
alter table public.hr_loans enable row level security;
alter table public.hr_loan_payments enable row level security;
alter table public.hr_payroll_runs enable row level security;
alter table public.hr_payroll_lines enable row level security;
alter table public.hr_ter_rates enable row level security;

-- Owner: everything
create policy hr_employees_owner on public.hr_employees for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_attendance_owner on public.hr_attendance for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_leave_owner on public.hr_leave_requests for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_overtime_owner on public.hr_overtime for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_loans_owner on public.hr_loans for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_loan_payments_owner on public.hr_loan_payments for select to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_runs_owner on public.hr_payroll_runs for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_lines_owner on public.hr_payroll_lines for select to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_ter_owner on public.hr_ter_rates for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_holidays_read on public.hr_holidays for select to authenticated using ((select private.app_role()) is not null);
create policy hr_holidays_owner on public.hr_holidays for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));

-- employee: own rows, read only (changes go through the RPCs)
create policy hr_attendance_self on public.hr_attendance for select to authenticated using (employee_id = (select private.hr_my_employee()));
create policy hr_leave_self on public.hr_leave_requests for select to authenticated using (employee_id = (select private.hr_my_employee()));
create policy hr_overtime_self on public.hr_overtime for select to authenticated using (employee_id = (select private.hr_my_employee()));
create policy hr_loans_self on public.hr_loans for select to authenticated using (employee_id = (select private.hr_my_employee()));
create policy hr_loan_payments_self on public.hr_loan_payments for select to authenticated
  using (exists (select 1 from public.hr_loans l where l.id = loan_id and l.employee_id = (select private.hr_my_employee())));
create policy hr_lines_self on public.hr_payroll_lines for select to authenticated
  using (employee_id = (select private.hr_my_employee()) and private.hr_run_posted(run_id));
create policy hr_runs_self on public.hr_payroll_runs for select to authenticated
  using (status = 'posted' and private.hr_run_mine(id));

revoke all on public.hr_employees, public.hr_holidays, public.hr_attendance, public.hr_leave_requests, public.hr_overtime,
  public.hr_loans, public.hr_loan_payments, public.hr_payroll_runs, public.hr_payroll_lines, public.hr_ter_rates from anon, authenticated;
grant select, insert, update, delete on public.hr_employees, public.hr_holidays, public.hr_attendance, public.hr_leave_requests,
  public.hr_overtime, public.hr_loans, public.hr_payroll_runs, public.hr_ter_rates to authenticated;
grant select on public.hr_loan_payments, public.hr_payroll_lines to authenticated;
grant all on public.hr_employees, public.hr_holidays, public.hr_attendance, public.hr_leave_requests, public.hr_overtime,
  public.hr_loans, public.hr_loan_payments, public.hr_payroll_runs, public.hr_payroll_lines, public.hr_ter_rates to service_role;

revoke all on function private.hr_setting(text, numeric), private.hr_my_employee(), private.hr_is_workday(date),
  private.hr_workdays(date, date), private.hr_require_owner(), private.hr_loan_remaining(uuid), private.hr_lines_guard()
  from public, anon;
grant execute on function private.hr_my_employee(), private.hr_run_posted(uuid), private.hr_run_mine(uuid) to authenticated;   -- used inside RLS policies

revoke all on function public.hr_me(), public.hr_clock(text, numeric, numeric, text),
  public.hr_leave_request(text, date, date, text, uuid), public.hr_overtime_request(date, numeric, boolean, text, uuid),
  public.hr_request_cancel(text, uuid), public.hr_leave_decide(uuid, boolean, text), public.hr_overtime_decide(uuid, boolean),
  public.hr_payroll_generate(uuid), public.hr_payroll_line_update(uuid, numeric, numeric, numeric, text),
  public.hr_payroll_post(uuid, date), public.hr_payroll_unpost(uuid), public.hr_loan_repay(uuid, numeric, date, text)
  from public, anon;
grant execute on function public.hr_me(), public.hr_clock(text, numeric, numeric, text),
  public.hr_leave_request(text, date, date, text, uuid), public.hr_overtime_request(date, numeric, boolean, text, uuid),
  public.hr_request_cancel(text, uuid), public.hr_leave_decide(uuid, boolean, text), public.hr_overtime_decide(uuid, boolean),
  public.hr_payroll_generate(uuid), public.hr_payroll_line_update(uuid, numeric, numeric, numeric, text),
  public.hr_payroll_post(uuid, date), public.hr_payroll_unpost(uuid), public.hr_loan_repay(uuid, numeric, date, text)
  to authenticated, service_role;

-- ---------- modules: hidden for the client until the Super Admin switches them on ----------
insert into public.app_modules (key, enabled) values
  ('sdm', false), ('sdm/karyawan', false), ('sdm/absensi', false), ('sdm/cuti', false),
  ('sdm/lembur', false), ('sdm/kasbon', false), ('sdm/payroll', false), ('sdm/saya', false)
on conflict (key) do nothing;
