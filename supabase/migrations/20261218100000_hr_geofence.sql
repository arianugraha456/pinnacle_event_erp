-- HRIS: limit self clock in/out to office locations (geofence).
-- * hr_locations: offices with a radius. While hr_geofence = 1 and at least one active location exists,
--   hr_clock() accepts a self clock in/out only within the radius of an active location.
-- * hr_employees.remote_allowed: employees who may clock in anywhere (field sales, frequent travel).
-- * The browser must give the location; a GPS fix worse than hr_gps_max_accuracy metres is refused.
-- * The Owner's manual entries in Absensi are not limited.
-- * The distance at clock in/out is kept on the attendance row.

insert into public.app_settings (key, value, description) values
  ('hr_geofence', 1, 'HR: batasi absen mandiri ke lokasi kantor (1 = ya, 0 = tidak)'),
  ('hr_gps_max_accuracy', 150, 'HR: akurasi GPS terburuk yang diterima saat absen (meter)')
on conflict (key) do nothing;

create table public.hr_locations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  lat numeric not null check (lat between -90 and 90),
  lng numeric not null check (lng between -180 and 180),
  radius_m integer not null default 100 check (radius_m between 20 and 5000),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.hr_employees add column remote_allowed boolean not null default false;
alter table public.hr_attendance add column in_distance_m integer, add column out_distance_m integer;

alter table public.hr_locations enable row level security;
create policy hr_locations_owner on public.hr_locations for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[]))) with check ((select private.has_role(array['owner']::public.user_role[])));
create policy hr_locations_read on public.hr_locations for select to authenticated using ((select private.app_role()) is not null);
revoke all on public.hr_locations from anon, authenticated;
grant select, insert, update, delete on public.hr_locations to authenticated;
grant all on public.hr_locations to service_role;
create trigger trg_hr_locations_audit after insert or delete or update on public.hr_locations for each row execute function private.audit_row();

-- great-circle distance in metres
create or replace function private.hr_distance_m(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric) returns numeric
language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- distance to the nearest active location and whether it is inside that location's radius;
-- null when no check applies (geofence off, no active location, or the employee may clock in anywhere)
create or replace function private.hr_geofence_check(p_emp uuid, p_lat numeric, p_lng numeric, p_accuracy numeric)
returns integer language plpgsql stable security definer set search_path = '' as $$
declare v_max numeric := private.hr_setting('hr_gps_max_accuracy', 150); n record;
begin
  if private.hr_setting('hr_geofence', 1) <> 1
     or not exists (select 1 from public.hr_locations where is_active)
     or (select remote_allowed from public.hr_employees where id = p_emp) then
    return case when p_lat is null or p_lng is null then null else (
      select round(min(private.hr_distance_m(p_lat, p_lng, l.lat, l.lng)))::int from public.hr_locations l where l.is_active) end;
  end if;
  if p_lat is null or p_lng is null then
    raise exception 'Lokasi tidak terbaca. Izinkan akses lokasi di browser/HP Anda, lalu coba lagi.';
  end if;
  if p_accuracy is not null and p_accuracy > v_max then
    raise exception 'Sinyal GPS kurang akurat (±% m). Coba lagi di dekat jendela atau di luar ruangan.', round(p_accuracy);
  end if;
  select l.name, l.radius_m, private.hr_distance_m(p_lat, p_lng, l.lat, l.lng) d,
         private.hr_distance_m(p_lat, p_lng, l.lat, l.lng) <= l.radius_m inside
    into n from public.hr_locations l where l.is_active
   order by (private.hr_distance_m(p_lat, p_lng, l.lat, l.lng) <= l.radius_m) desc, private.hr_distance_m(p_lat, p_lng, l.lat, l.lng)
   limit 1;
  if not n.inside then
    raise exception 'Anda berada ± % dari % (batas % m). Absen hanya bisa di lokasi kantor.',
      case when n.d >= 1000 then replace(round(n.d / 1000, 1)::text, '.', ',') || ' km' else round(n.d) || ' m' end, n.name, n.radius_m;
  end if;
  return round(n.d)::int;
end $$;
revoke all on function private.hr_geofence_check(uuid, numeric, numeric, numeric) from public, anon;

drop function public.hr_clock(text, numeric, numeric, text);
create function public.hr_clock(p_kind text, p_lat numeric default null, p_lng numeric default null, p_note text default null,
  p_accuracy numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := private.hr_my_employee(); v_today date := private.hr_today(); a public.hr_attendance;
  v_start timestamptz; v_late int; v_dist int;
begin
  if v_emp is null then raise exception 'Akun Anda belum terhubung ke data karyawan. Hubungi Owner.'; end if;
  if p_kind not in ('in', 'out') then raise exception 'Jenis absen tidak dikenal'; end if;
  select * into a from public.hr_attendance where employee_id = v_emp and date = v_today;
  if p_kind = 'in' then
    if a.check_in is not null then raise exception 'Anda sudah absen masuk hari ini'; end if;
    if a.id is not null and a.status not in ('hadir', 'dinas', 'alpha') then raise exception 'Hari ini tercatat %', a.status; end if;
  elsif a.check_in is null then
    raise exception 'Belum absen masuk hari ini';
  end if;
  v_dist := private.hr_geofence_check(v_emp, p_lat, p_lng, p_accuracy);
  if p_kind = 'in' then
    v_start := (v_today + make_interval(mins => (private.hr_setting('hr_work_start', 8) * 60)::int)) at time zone 'Asia/Jakarta';
    v_late := greatest(0, floor(extract(epoch from now() - v_start) / 60))::int;
    if v_late <= private.hr_setting('hr_late_tolerance', 10) then v_late := 0; end if;
    insert into public.hr_attendance (employee_id, date, status, check_in, late_minutes, in_lat, in_lng, in_distance_m, note, source)
    values (v_emp, v_today, 'hadir', now(), v_late, p_lat, p_lng, v_dist, nullif(btrim(p_note), ''), 'self')
    on conflict (employee_id, date) do update set status = 'hadir', check_in = excluded.check_in, late_minutes = excluded.late_minutes,
      in_lat = excluded.in_lat, in_lng = excluded.in_lng, in_distance_m = excluded.in_distance_m,
      note = coalesce(excluded.note, public.hr_attendance.note), source = 'self'
    returning * into a;
  else
    update public.hr_attendance set check_out = now(), out_lat = p_lat, out_lng = p_lng, out_distance_m = v_dist,
      note = coalesce(nullif(btrim(p_note), ''), note) where id = a.id returning * into a;
  end if;
  return to_jsonb(a);
end $$;
revoke all on function public.hr_clock(text, numeric, numeric, text, numeric) from public, anon;
grant execute on function public.hr_clock(text, numeric, numeric, text, numeric) to authenticated, service_role;

-- hr_me also tells the page where the employee may clock in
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
    'today', (select to_jsonb(a) from public.hr_attendance a where a.employee_id = e.id and a.date = private.hr_today()),
    'geofence', case when private.hr_setting('hr_geofence', 1) = 1 and not e.remote_allowed
                     then (select jsonb_agg(jsonb_build_object('name', l.name, 'radius_m', l.radius_m) order by l.name)
                             from public.hr_locations l where l.is_active) end);
end $$;
